import {Atom} from '../lib/atom'
import {Rect, Vec2} from '../lib/math'
import {CallTreeNode, NativeFrameMode, ProfileFrame, Profile, ProfileGroup} from '../lib/profile'
import {attachBaseProfile} from '../lib/profile/frame-matching'
import {objectsHaveShallowEquality} from '../lib/utils'
import {ViewMode} from '../lib/view-mode'
import {diffViewAtom, nativeFrameModeAtom, viewModeAtom} from '.'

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
  const state = previous.callTreeViewState ?? getInitialCallTreeViewState(activeProfile)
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

  const {threads} = previous.threadSelection
  const profile = groupByThreads && threads.length > 1
    ? threads.find(thread => previous.projectProfile(thread).groupedCalltreeRoot === root)
    : activeProfile.groupedCalltreeRoot === root ? activeProfile : undefined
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

function withActiveProfile(state: NonNullable<ProfileGroupState>, threadSelection: ThreadSelection): NonNullable<ProfileGroupState> {
  const source = threadSelection.profile
  const activeProfile = source && (state.savedViews.get(source) ?? createProfileState(source, state.projectProfile))
  let callTreeViewState = state.callTreeViewState
  const previous = state.threadSelection
  if (previous.threads.length === 1 && threadSelection.threads.length === 1 && previous.profile !== source && activeProfile) {
    if (callTreeViewState && state.activeProfile) {
      state.savedViews.set(previous.threads[0], {...state.activeProfile, callTreeViewState})
    }
    const filter = callTreeViewState?.filter
    const saved = activeProfile.callTreeViewState
    callTreeViewState = saved?.filter === filter ? saved : {...(saved ?? getInitialCallTreeViewState(activeProfile.profile)), filter}
  }
  return {...state, threadSelection, activeProfile, callTreeViewState}
}

function withThreadSelection(state: NonNullable<ProfileGroupState>, ids: ReadonlySet<string>, showDiff: boolean): NonNullable<ProfileGroupState> {
  const compare = showDiff && state.baseState
  const profiles = state.source.profiles
  const threads = profiles.filter(thread => ids.has(thread.tid) && (!compare || thread.baseProfile))
  if (compare && ids.size && !threads.length) {
    const first = profiles.find(thread => thread.baseProfile)
    if (first) threads.push(first)
  }
  const selection = createThreadSelection(threads)
  const next = withActiveProfile(state, selection)
  if (compare) {
    const baseIds = new Set(threads.map(thread => thread.baseProfile!.tid))
    const baseline = createThreadSelection(compare.source.profiles.filter(thread => baseIds.has(thread.tid)))
    if (threads.length > 1 && selection.profile && baseline.profile) attachBaseProfile(selection.profile, baseline.profile)
    next.baseState = withActiveProfile(compare, baseline)
  }
  return next
}

function createProfileGroupState(group: ProfileGroup, mode: NativeFrameMode,
  selection = emptyThreadSelection, baseSelection = emptyThreadSelection): NonNullable<ProfileGroupState> {
  const projectProfile = createNativeProfileGetter(group, mode)
  const createState = (source: ProfileGroup, threadSelection: ThreadSelection): NonNullable<ProfileGroupState> => ({
    source,
    name: source.name,
    nativeFrameMode: mode,
    projectProfile,
    threadSelection,
    activeProfile: createProfileState(threadSelection.profile, projectProfile),
    savedViews: new WeakMap(),
    groupCallTreeByThreads: false,
  })
  const state = createState(group, selection)
  if (group.baseProfileGroup) state.baseState = createState(group.baseProfileGroup, baseSelection)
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
    this.set(withThreadSelection(createProfileGroupState(group, nativeFrameModeAtom.get()), ids, diffViewAtom.get()))
  }

  toggleDiff = () => {
    const state = this.state
    if (!state?.baseState) return
    const showDiff = !diffViewAtom.get()
    const baseline = state.baseState.threadSelection.profile
    if (showDiff && !(baseline && state.threadSelection.profile?.baseProfile === baseline)) {
      this.set(withThreadSelection(state, state.threadSelection.ids, true))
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
    state.savedViews.set(state.threadSelection.profile!, activeProfile)
    this.setViewState({...state, activeProfile})
  }

  private updateActiveSandwichViewState(fn: (sandwichViewState: SandwichViewState) => SandwichViewState) {
    this.updateActiveProfileState(p => ({
      ...p,
      sandwichViewState: fn(p.sandwichViewState),
    }))
  }

  setSelectedFrame = (frame: ProfileFrame | null) => {
    if (this.state == null) return

    const profile = this.getActiveProfile()
    if (profile == null) {
      return
    }

    this.updateActiveSandwichViewState(sandwichViewState => {
      if (frame == null) {
        return {callerCallee: null}
      }
      return {
        callerCallee: {
          invertedCallerFlamegraph: initialFlameChartViewState,
          calleeFlamegraph: initialFlameChartViewState,
          selectedFrame: frame,
        },
      }
    })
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
}
