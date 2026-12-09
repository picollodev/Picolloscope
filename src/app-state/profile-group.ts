import {Atom} from '../lib/atom'
import {Rect, Vec2} from '../lib/math'
import {CallTreeNode, NativeFrameMode, ProfileFrame, Profile, ProfileGroup} from '../lib/profile'
import {attachBaseProfile} from '../lib/profile/frame-matching'
import {MethodScope} from '../lib/profile/method-scope'
import {objectsHaveShallowEquality} from '../lib/utils'
import {ViewMode} from '../lib/view-mode'
import {diffViewAtom, nativeFrameModeAtom, searchIsActiveAtom, viewModeAtom} from '.'

export interface FlamechartViewState {
  hover: {
    node: CallTreeNode
    event: MouseEvent
  } | null
  selectedNode: CallTreeNode | null
  logicalSpaceViewportSize: Vec2
  configSpaceViewportRect: Rect
}

export interface CallerCalleeState {
  selectedFrame: ProfileFrame
  invertedCallerFlamegraph: FlamechartViewState
  calleeFlamegraph: FlamechartViewState
}

export interface SandwichViewState {
  callerCallee: CallerCalleeState | null
}

export interface ProfileState {
  profile: Profile
  chronoViewState: FlamechartViewState
  leftHeavyViewState: FlamechartViewState
  sandwichViewState: SandwichViewState
  callTreeViewState?: CallTreeViewState
}

interface ThreadSelection {
  ids: ReadonlySet<string>
  threads: readonly Profile[]
  profile: Profile | null
}

const emptyThreadSelection: ThreadSelection = {ids: new Set(), threads: [], profile: null}

export type ProfileGroupState = {
  source: ProfileGroup
  baseState?: ProfileGroupState
  comparisonInverted?: boolean
  callTreeViewState?: CallTreeViewState
  nativeFrameMode: NativeFrameMode
  name: string
  threadSelection: ThreadSelection
  scope?: MethodScope
  activeProfile: ProfileState | null
  savedViews: WeakMap<Profile, ProfileState>
  groupCallTreeByThreads: boolean
  projectProfile: (profile: Profile) => Profile
} | null

export interface CallTreeViewState {
  filter?: string
  // Thread roots start expanded, so their entries mark collapsed roots.
  expanded: Set<CallTreeNode>
  selected: CallTreeNode | null
  selectionToRestore?: {tid: string; path: number[]}
}

export enum FlamechartID {
  LEFT_HEAVY = 'LEFT_HEAVY',
  CHRONO = 'CHRONO',
  SANDWICH_INVERTED_CALLERS = 'SANDWICH_INVERTED_CALLERS',
  SANDWICH_CALLEES = 'SANDWICH_CALLEES',
}

let initialFlameChartViewState: FlamechartViewState = {
  hover: null,
  selectedNode: null,
  configSpaceViewportRect: Rect.empty,
  logicalSpaceViewportSize: Vec2.zero,
}

export function getProfileGroupToView(state: ProfileGroupState, showDiff: boolean): ProfileGroupState {
  return showDiff && state?.comparisonInverted && state.baseState ? state.baseState : state
}

export function getCallTreeProfiles(state: NonNullable<ProfileGroupState>, groupByThreads: boolean): Profile[] {
  const {threads} = state.threadSelection
  if (groupByThreads && threads.length > 1) {
    return threads.map(thread => state.projectProfile(state.scope?.applyTo(thread) ?? thread))
  }
  return [state.activeProfile!.profile]
}

export function getInitialCallTreeViewState(profile: Profile): CallTreeViewState {
  const expanded = new Set<CallTreeNode>()
  const total = profile.getTotalNonIdleWeight()
  let selected = profile.groupedCalltreeRoot
  while (total > 0 && selected.children.length && selected.children[0].totalWeight / total > 0.9) {
    selected = selected.children[0]
    expanded.add(selected)
  }
  return {expanded, selected}
}

function isNativeSelectionFrame(frame: ProfileFrame, originalFrameCount: number): boolean {
  // Native aggregates are appended after the original frames.
  return frame.isNative || frame.key >= originalFrameCount
}

function saveCallTreeSelection(previous: NonNullable<ProfileGroupState>, groupByThreads: boolean): CallTreeViewState | undefined {
  const activeProfile = previous.activeProfile?.profile
  if (!activeProfile) return
  const profiles = getCallTreeProfiles(previous, groupByThreads)
  const state = previous.callTreeViewState ?? getInitialCallTreeViewState(profiles[0])
  if (state.selectionToRestore) return state
  if (!state.selected) return

  const originalFrameCount = previous.source.metadata.frames.length
  const path: number[] = []
  let root = state.selected
  while (root.parent) {
    if (!isNativeSelectionFrame(root.frame, originalFrameCount)) path.push(root.frame.key)
    root = root.parent
  }
  path.reverse()

  const profile = profiles.find(profile => profile.groupedCalltreeRoot === root)
  if (!profile) return
  return {
    expanded: new Set(),
    selected: null,
    filter: state.filter,
    selectionToRestore: {tid: profile.tid, path},
  }
}

export function restoreCallTreeSelection(
  state: CallTreeViewState,
  profiles: readonly Profile[],
  originalFrameCount: number,
): CallTreeViewState {
  if (!state.selectionToRestore) return state
  const {tid, path} = state.selectionToRestore
  const root = profiles.find(profile => profile.tid === tid)?.groupedCalltreeRoot
  if (!root) return {...state, selectionToRestore: undefined}

  let selected = root
  let matchedDepth = 0
  const visit = (node: CallTreeNode, depth: number) => {
    if (depth === path.length) return
    for (const child of node.children) {
      if (child.frame.key === path[depth]) {
        const childDepth = depth + 1
        const betterMatch = childDepth > matchedDepth || (childDepth === matchedDepth && child.totalWeight > selected.totalWeight)
        if (betterMatch && !child.hidden) {
          selected = child
          matchedDepth = childDepth
        }
        visit(child, childDepth)
      } else if (isNativeSelectionFrame(child.frame, originalFrameCount)) {
        visit(child, depth)
      }
    }
  }
  visit(root, 0)

  const expanded = new Set<CallTreeNode>()
  for (let node = selected.parent; node && !node.isRoot; node = node.parent) expanded.add(node)
  return {expanded, selected, filter: state.filter}
}

function createNativeProfileGetter(group: ProfileGroup, mode: NativeFrameMode): (profile: Profile) => Profile {
  if (mode === NativeFrameMode.Method) return profile => profile

  const buildCurrent = Profile.createNativeFrameTransform(group.metadata, mode)
  const base = group.baseProfileGroup
  const buildBase = base && Profile.createNativeFrameTransform(base.metadata, mode)

  const profiles = new WeakMap<Profile, Profile>()
  return source => {
    const existing = profiles.get(source)
    if (existing) return existing

    const currentSource = source.matchingDirection === -1 ? source.baseProfile : source
    if (buildBase && currentSource?.baseProfile) {
      const current = buildCurrent(currentSource)
      const baseline = buildBase(currentSource.baseProfile)
      attachBaseProfile(current, baseline)
      profiles.set(currentSource, current)
      profiles.set(currentSource.baseProfile, baseline)
      return source === currentSource ? current : baseline
    }

    const profile = (buildBase && source.metadata === base?.metadata ? buildBase : buildCurrent)(source)
    profiles.set(source, profile)
    return profile
  }
}

function createProfileState(source: Profile | null, project: (source: Profile) => Profile): ProfileState | null {
  return source && {
    get profile() { return project(source) },
    chronoViewState: initialFlameChartViewState,
    leftHeavyViewState: initialFlameChartViewState,
    sandwichViewState: {callerCallee: null},
  }
}

function createThreadSelection(threads: readonly Profile[]): ThreadSelection {
  const ids = new Set(threads.map(thread => thread.tid))
  const first = threads[0]
  let profile: Profile | null = first ?? null
  if (threads.length > 1) {
    profile = threads.every(thread => thread.getWeightUnit() === first.getWeightUnit()) ? Profile.mergeThreads(threads) : null
  }
  return {ids, threads, profile}
}

function scopedSource(selection: ThreadSelection, scope?: MethodScope): Profile | null {
  return selection.profile && (scope?.applyTo(selection.profile) ?? selection.profile)
}

function mapScopeNode(selected: CallTreeNode, destination: Profile, frameId: number | null,
  entering: boolean, previousSelection?: CallTreeNode | null): CallTreeNode | null {
  if (selected.isRoot) return destination.groupedCalltreeRoot
  const path: number[] = []
  for (let node: CallTreeNode | null = selected; node && !node.isRoot; node = node.parent) {
    path.push(node.frame.key)
  }
  if (entering) {
    // Keep the suffix starting at the outermost occurrence, including recursive calls.
    const start = frameId === null ? -1 : path.lastIndexOf(frameId)
    if (start < 0) return null
    path.length = start + 1
  }

  let preferred: CallTreeNode | undefined
  for (let node = previousSelection; node && !node.isRoot; node = node.parent) {
    if (node.frame.key === frameId) preferred = node
  }
  const roots = entering ? destination.groupedCalltreeRoot.children : destination.getScopeRoots(frameId)
  let best: CallTreeNode | null = null
  for (const root of roots) {
    if (root.frame.key !== path[path.length - 1]) continue
    let node: CallTreeNode | undefined = root
    for (let i = path.length - 2; i >= 0 && node; i--) {
      node = node.children.find(child => child.frame.key === path[i])
    }
    if (!node) continue
    if (root === preferred) return node
    if (!best || node.totalWeight > best.totalWeight) best = node
  }
  return best
}

function withScope(previous: NonNullable<ProfileGroupState>, scope: MethodScope | undefined,
  groupByThreads: boolean, callTreeOpen: boolean): NonNullable<ProfileGroupState> {
  if (previous.scope === scope) return previous
  const next = withActiveProfile(previous, previous.threadSelection, scope)
  if (!previous.activeProfile || !next.activeProfile) return next
  const before = previous.activeProfile.profile
  const after = next.activeProfile.profile
  const frame = previous.activeProfile.sandwichViewState.callerCallee?.selectedFrame
  const owner = frame && before.getFrameOwner(frame) !== before ? after.baseProfile : after
  // The Sandwich table creates its own synthetic root row.
  const mappedFrame = frame?.key === -1 ? frame : frame && owner?.getFrame(frame.key)
  next.activeProfile = {...next.activeProfile, sandwichViewState: sandwichSelection(mappedFrame)}

  if (previous.callTreeViewState || callTreeOpen) {
    const oldRoots = getCallTreeProfiles(previous, groupByThreads)
    const tree = previous.callTreeViewState ?? getInitialCallTreeViewState(oldRoots[0])
    const saved = next.activeProfile.callTreeViewState
    const entering = !!scope && scope.parent === previous.scope
    let selected: CallTreeNode | null = null
    if (tree.selected) {
      let root = tree.selected
      while (root.parent) root = root.parent
      const index = oldRoots.findIndex(profile => profile.groupedCalltreeRoot === root)
      if (index >= 0) {
        const level = entering ? scope : previous.scope!
        const destination = getCallTreeProfiles(next, groupByThreads)[index]
        const frameId = destination.matchingDirection === -1 ? level.baseFrameId : level.frameId
        selected = mapScopeNode(tree.selected, destination, frameId ?? null, entering, saved?.selected)
      }
    }
    const expanded = new Set(entering ? undefined : saved?.expanded)
    if (selected && tree.selected && (entering ? !selected.isRoot : tree.expanded.has(tree.selected))) expanded.add(selected)
    for (let node = selected?.parent; node; node = node.parent) {
      if (node.isRoot) expanded.delete(node)
      else expanded.add(node)
    }
    next.callTreeViewState = {selected, expanded, filter: tree.filter}
    previous.savedViews.set(scopedSource(previous.threadSelection, previous.scope)!, {...previous.activeProfile, callTreeViewState: tree})
  }
  next.savedViews.set(scopedSource(next.threadSelection, scope)!, next.activeProfile)
  return next
}

function sandwichSelection(frame?: ProfileFrame | null): SandwichViewState {
  return {callerCallee: frame ? {
    selectedFrame: frame,
    invertedCallerFlamegraph: initialFlameChartViewState,
    calleeFlamegraph: initialFlameChartViewState,
  } : null}
}

function withActiveProfile(state: NonNullable<ProfileGroupState>, threadSelection: ThreadSelection, scope?: MethodScope): NonNullable<ProfileGroupState> {
  const source = scopedSource(threadSelection, scope)
  const activeProfile = source && (state.savedViews.get(source) ?? createProfileState(source, state.projectProfile))
  let callTreeViewState = state.callTreeViewState
  const previous = state.threadSelection
  if (previous.threads.length === 1 && threadSelection.threads.length === 1 && previous.profile !== threadSelection.profile && activeProfile) {
    if (callTreeViewState && state.activeProfile) {
      state.savedViews.set(scopedSource(previous, state.scope)!, {...state.activeProfile, callTreeViewState})
    }
    const filter = callTreeViewState?.filter
    const saved = activeProfile.callTreeViewState
    callTreeViewState = saved?.filter === filter ? saved : {...(saved ?? getInitialCallTreeViewState(activeProfile.profile)), filter}
  }
  return {...state, threadSelection, activeProfile, callTreeViewState, scope}
}

function withThreadSelection(state: NonNullable<ProfileGroupState>, ids: ReadonlySet<string>, showDiff: boolean, existingScope?: MethodScope): NonNullable<ProfileGroupState> {
  const compare = showDiff && state.baseState
  const profiles = state.source.profiles
  const threads = profiles.filter(thread => ids.has(thread.tid) && (!compare || thread.baseProfile))
  if (compare && ids.size && !threads.length) {
    const first = profiles.find(thread => thread.baseProfile)
    if (first) threads.push(first)
  }
  const selection = createThreadSelection(threads)
  let scope = selection.profile ? state.source.methodScopes.get(selection.profile) : undefined
  let baseState = state.baseState
  if (compare) {
    const baseIds = new Set(threads.map(thread => thread.baseProfile!.tid))
    const baseline = createThreadSelection(compare.source.profiles.filter(thread => baseIds.has(thread.tid)))
    if (threads.length > 1 && selection.profile && baseline.profile) attachBaseProfile(selection.profile, baseline.profile)
    if (selection.profile && baseline.profile) {
      if (threads.length > 1 && threads.length === ids.size) scope ??= existingScope
      if (scope) {
        scope = scope.withBaseline(selection.profile)
        state.source.methodScopes.set(selection.profile, scope)
      }
    }
    baseState = withActiveProfile(compare, baseline, scope)
  }
  return {...withActiveProfile(state, selection, scope), baseState}
}

function createProfileGroupState(group: ProfileGroup, mode: NativeFrameMode,
  selection = emptyThreadSelection, baseSelection = emptyThreadSelection): NonNullable<ProfileGroupState> {
  const projectProfile = createNativeProfileGetter(group, mode)
  const scope = selection.profile ? group.methodScopes.get(selection.profile) : undefined
  const createState = (source: ProfileGroup, threadSelection: ThreadSelection, scope?: MethodScope): NonNullable<ProfileGroupState> => ({
    source,
    name: source.name,
    nativeFrameMode: mode,
    projectProfile,
    threadSelection,
    scope,
    activeProfile: createProfileState(scopedSource(threadSelection, scope), projectProfile),
    savedViews: new WeakMap(),
    groupCallTreeByThreads: false,
  })
  const state = createState(group, selection, scope)
  if (group.baseProfileGroup) {
    const baseScope = selection.profile?.baseProfile === baseSelection.profile ? scope : undefined
    state.baseState = createState(group.baseProfileGroup, baseSelection, baseScope)
  }
  return state
}

export class ProfileGroupAtom extends Atom<ProfileGroupState> {
  private getViewState() {
    return getProfileGroupToView(this.state, diffViewAtom.get())
  }

  private setViewState(state: NonNullable<ProfileGroupState>) {
    if (this.state?.comparisonInverted && diffViewAtom.get() && this.state.baseState) {
      this.set({...this.state, baseState: state})
    } else {
      this.set(state)
    }
  }

  toggleComparisonInverted = () => {
    if (this.state?.baseState && diffViewAtom.get()) {
      this.set({...this.state, comparisonInverted: !this.state.comparisonInverted})
    }
  }

  setCallTreeViewState = (callTreeViewState: CallTreeViewState) => {
    const state = this.getViewState()
    if (state) this.setViewState({...state, callTreeViewState})
  }
  set(newState: ProfileGroupState) {
    const oldState = this.state
    if (oldState != null && newState != null && objectsHaveShallowEquality(oldState, newState)) {
      return
    }
    super.set(newState)
  }

  getActiveProfile(): ProfileState | null {
    return this.getViewState()?.activeProfile ?? null
  }

  setProfileGroup = (group: ProfileGroup) => {
    const initial = group.profiles[group.indexToView]
    const ids = this.state?.source === group ? this.state.threadSelection.ids : new Set(initial ? [initial.tid] : [])
    const scope = this.state?.source === group ? this.state.scope : undefined
    this.set(withThreadSelection(createProfileGroupState(group, nativeFrameModeAtom.get()), ids, diffViewAtom.get(), scope))
  }

  toggleDiff = () => {
    const state = this.state
    if (!state?.baseState) return
    const showDiff = !diffViewAtom.get()
    const baseline = state.baseState.threadSelection.profile
    if (showDiff && !(baseline && state.threadSelection.profile?.baseProfile === baseline && state.scope === state.baseState.scope)) {
      this.set(withThreadSelection(state, state.threadSelection.ids, true, state.scope))
    }
    diffViewAtom.set(showDiff)
  }

  setSelectedThreadIds = (ids: ReadonlySet<string>) => {
    const state = this.state
    if (!state) return

    if (diffViewAtom.get() && state.comparisonInverted && state.baseState) {
      ids = new Set(state.source.profiles.filter(thread => thread.baseProfile && ids.has(thread.baseProfile.tid)).map(thread => thread.tid))
    }
    if (state.threadSelection.ids.size === ids.size && [...ids].every(id => state.threadSelection.ids.has(id))) return
    this.set(withThreadSelection(state, ids, diffViewAtom.get()))
  }

  stepThread(offset: -1 | 1) {
    const state = this.getViewState()
    if (!state) return
    const showDiff = diffViewAtom.get()
    const {threads} = state.threadSelection
    if (threads.length !== 1) return
    const profiles = state.source.profiles
    for (let index = profiles.indexOf(threads[0]) + offset; index >= 0 && index < profiles.length; index += offset) {
      const thread = profiles[index]
      if (showDiff && state.source.baseProfileGroup && !thread.baseProfile) continue
      this.setSelectedThreadIds(new Set([thread.tid]))
      return
    }
  }

  setGroupCallTreeByThreads(groupCallTreeByThreads: boolean) {
    if (this.state) this.set({...this.state, groupCallTreeByThreads})
  }

  private updateActiveProfileState(fn: (profileState: ProfileState) => ProfileState) {
    const state = this.getViewState()
    if (!state?.activeProfile) return
    const activeProfile = fn(state.activeProfile)
    state.savedViews.set(scopedSource(state.threadSelection, state.scope)!, activeProfile)
    this.setViewState({...state, activeProfile})
  }

  private updateActiveSandwichViewState(fn: (sandwichViewState: SandwichViewState) => SandwichViewState) {
    this.updateActiveProfileState(p => ({
      ...p,
      sandwichViewState: fn(p.sandwichViewState),
    }))
  }

  setSelectedFrame = (frame: ProfileFrame | null) => {
    this.updateActiveSandwichViewState(() => sandwichSelection(frame))
  }

  private updateFlamechartState(id: FlamechartID, fn: (flamechartViewState: FlamechartViewState) => FlamechartViewState) {
    switch (id) {
      case FlamechartID.CHRONO: {
        this.updateActiveProfileState(p => ({
          ...p,
          chronoViewState: fn(p.chronoViewState),
        }))
        break
      }

      case FlamechartID.LEFT_HEAVY: {
        this.updateActiveProfileState(p => ({
          ...p,
          leftHeavyViewState: fn(p.leftHeavyViewState),
        }))
        break
      }

      case FlamechartID.SANDWICH_CALLEES: {
        this.updateActiveSandwichViewState(s => ({
          ...s,
          callerCallee:
            s.callerCallee == null
              ? null
              : {
                  ...s.callerCallee,
                  calleeFlamegraph: fn(s.callerCallee.calleeFlamegraph),
                },
        }))
        break
      }

      case FlamechartID.SANDWICH_INVERTED_CALLERS: {
        this.updateActiveSandwichViewState(s => ({
          ...s,
          callerCallee:
            s.callerCallee == null
              ? null
              : {
                  ...s.callerCallee,
                  invertedCallerFlamegraph: fn(s.callerCallee.invertedCallerFlamegraph),
                },
        }))
        break
      }
    }
  }

  setFlamechartHoveredNode(id: FlamechartID, hover: {node: CallTreeNode; event: MouseEvent} | null) {
    this.updateFlamechartState(id, f => ({
      ...f,
      hover,
    }))
  }

  setSelectedNode(id: FlamechartID, selectedNode: CallTreeNode | null) {
    this.updateFlamechartState(id, f => ({
      ...f,
      selectedNode,
    }))
  }

  setConfigSpaceViewportRect(id: FlamechartID, configSpaceViewportRect: Rect) {
    this.updateFlamechartState(id, f => ({
      ...f,
      configSpaceViewportRect,
    }))
  }

  setLogicalSpaceViewportSize(id: FlamechartID, logicalSpaceViewportSize: Vec2) {
    this.updateFlamechartState(id, f => ({
      ...f,
      logicalSpaceViewportSize,
    }))
  }

  clearHoverNode() {
    // TODO(jlfwong): This causes 4 separate observer events. This is probably
    // fine, since I hope that Preact/React are smart about batching re-renders?
    this.setFlamechartHoveredNode(FlamechartID.CHRONO, null)
    this.setFlamechartHoveredNode(FlamechartID.LEFT_HEAVY, null)
    this.setFlamechartHoveredNode(FlamechartID.SANDWICH_CALLEES, null)
    this.setFlamechartHoveredNode(FlamechartID.SANDWICH_INVERTED_CALLERS, null)
  }

  cycleNativeFrameMode() {
    const previous = this.state
    if (!previous) return
    const mode = previous.nativeFrameMode === NativeFrameMode.Module
      ? NativeFrameMode.Method
      : previous.nativeFrameMode + 1
    const next = createProfileGroupState(previous.source, mode, previous.threadSelection, previous.baseState?.threadSelection)
    next.groupCallTreeByThreads = previous.groupCallTreeByThreads
    next.comparisonInverted = previous.comparisonInverted
    if (viewModeAtom.get() === ViewMode.CALL_TREE) {
      const showDiff = diffViewAtom.get()
      const previousView = getProfileGroupToView(previous, showDiff)!
      const nextView = getProfileGroupToView(next, showDiff)!
      nextView.callTreeViewState = saveCallTreeSelection(previousView, previous.groupCallTreeByThreads)
    }
    this.set(next)
    nativeFrameModeAtom.set(mode)
  }

  scopeSelectedMethod() {
    const state = this.state
    const view = this.getViewState()
    const raw = state?.threadSelection.profile
    if (!raw || !view?.activeProfile) return
    const profile = view.activeProfile.profile
    let frame: ProfileFrame | null | undefined
    let fromBase = profile.matchingDirection === -1
    let counterpart: ProfileFrame | undefined
    if (viewModeAtom.get() === ViewMode.CALL_TREE) {
      if (!profile.groupedCalltreeRoot.children.length) return
      const tree = view.callTreeViewState ?? getInitialCallTreeViewState(getCallTreeProfiles(view, state.groupCallTreeByThreads)[0])
      frame = tree.selected?.frame
      // Match against the selected aggregate even when the row belongs to a thread root.
      if (frame) counterpart = profile.getFrame(frame.key)?.matchingFrame
    } else if (viewModeAtom.get() === ViewMode.SANDWICH_VIEW) {
      frame = view.activeProfile.sandwichViewState.callerCallee?.selectedFrame
      if (frame) {
        const owner = profile.getFrameOwner(frame)
        if (owner !== profile && !diffViewAtom.get()) return
        fromBase = owner.matchingDirection === -1
        counterpart = frame.matchingFrame
      }
    }
    if (frame?.moduleKind !== 'managed') return
    if (frame.key === (fromBase ? state.scope?.baseFrameId : state.scope?.frameId)) return
    const otherId = counterpart?.moduleKind === 'managed' ? counterpart.key : null
    const currentId = fromBase ? otherId : frame.key
    const baseId = fromBase ? frame.key : raw.baseProfile ? otherId : undefined
    this.setScope(new MethodScope(state.scope, frame.frameInfo.methodMetadata?.name ?? frame.name,
      currentId, baseId))
  }

  popScope() {
    if (this.state?.scope) this.setScope(this.state.scope.parent)
  }

  clearScopes = () => {
    if (this.state?.scope) this.setScope(undefined)
  }

  private setScope(scope: MethodScope | undefined) {
    const state = this.state
    const raw = state?.threadSelection.profile
    if (!state || !raw) return
    let next = state
    const inverted = diffViewAtom.get() && state.comparisonInverted
    const treeOpen = viewModeAtom.get() === ViewMode.CALL_TREE
    // Clear follows the same caller paths as successive pops, publishing only the final state.
    while (next.scope !== scope) {
      const previousScope = next.scope
      const level = scope && scope.parent === previousScope ? scope : previousScope!.parent
      const base = next.baseState
      next = withScope(next, level, state.groupCallTreeByThreads, treeOpen && !inverted)
      if (base && raw.baseProfile === base.threadSelection.profile) {
        next.baseState = base.scope === previousScope
          ? withScope(base, level, state.groupCallTreeByThreads, treeOpen && !!inverted)
          : withActiveProfile(base, base.threadSelection, level)
      }
    }
    if (scope) state.source.methodScopes.set(raw, scope)
    else state.source.methodScopes.delete(raw)
    this.set(next)
  }

  clearSelectionOrPopScope() {
    const view = this.getViewState()
    const mode = viewModeAtom.get()
    if (!view?.activeProfile || (mode !== ViewMode.CALL_TREE && mode !== ViewMode.SANDWICH_VIEW)) return
    if (searchIsActiveAtom.get()) {
      searchIsActiveAtom.set(false)
      return
    }
    if (mode === ViewMode.CALL_TREE) {
      const tree = view.callTreeViewState ?? getInitialCallTreeViewState(getCallTreeProfiles(view, this.state!.groupCallTreeByThreads)[0])
      if (tree.filter) {
        this.setCallTreeViewState({...tree, filter: undefined})
        return
      }
      if (tree.selected && (!view.scope || view.activeProfile.profile.groupedCalltreeRoot.children.length > 0)) {
        this.setCallTreeViewState({...tree, selected: null})
        return
      }
    } else if (view.activeProfile.sandwichViewState.callerCallee) {
      this.setSelectedFrame(null)
      return
    }
    this.popScope()
  }
}
