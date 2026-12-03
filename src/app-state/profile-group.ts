import {Atom} from '../lib/atom'
import {clamp, Rect, Vec2} from '../lib/math'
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
}

export type ProfileGroupState = {
  source: ProfileGroup
  baseState?: ProfileGroupState
  comparisonInverted?: boolean
  callTreeViewState?: CallTreeViewState
  nativeFrameMode: NativeFrameMode
  name: string

  // The index within the list of profiles currently being viewed
  indexToView: number

  profiles: ProfileState[]
} | null

export interface CallTreeViewState {
  filter?: string
  // Thread roots start expanded, so their entries mark collapsed roots.
  expanded: Set<CallTreeNode>
  selected: CallTreeNode | null
  allThreads: boolean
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
  return {expanded, selected, allThreads: false}
}

function isNativeSelectionFrame(frame: ProfileFrame, originalFrameCount: number): boolean {
  // Native aggregates are appended after the original frames.
  return frame.isNative || frame.key >= originalFrameCount
}

function saveCallTreeSelection(previous: NonNullable<ProfileGroupState>): CallTreeViewState | undefined {
  const activeProfile = previous.profiles[previous.indexToView]?.profile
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

  const profile = state.allThreads
    ? previous.profiles.find(({profile}) => profile.groupedCalltreeRoot === root)?.profile
    : activeProfile
  if (profile?.groupedCalltreeRoot !== root) return
  return {
    expanded: new Set(),
    selected: null,
    allThreads: state.allThreads,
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
  return {expanded, selected, allThreads: state.allThreads}
}

function createNativeProfileGetter(group: ProfileGroup, mode: NativeFrameMode): (profile: Profile) => Profile {
  if (mode === NativeFrameMode.Method) return profile => profile

  const buildCurrent = Profile.createNativeFrameTransform(group.metadata, mode)
  const base = group.baseProfileGroup
  const buildBase = base && Profile.createNativeFrameTransform(base.metadata, mode)

  const profiles = new Map<Profile, Profile>()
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

function createProfileGroupState(group: ProfileGroup, mode: NativeFrameMode): NonNullable<ProfileGroupState> {
  const getProfile = createNativeProfileGetter(group, mode)
  const createState = (source: ProfileGroup): NonNullable<ProfileGroupState> => ({
    source,
    name: source.name,
    nativeFrameMode: mode,
    indexToView: source.indexToView,
    profiles: source.profiles.map(profile => ({
      get profile() { return getProfile(profile) },
      chronoViewState: initialFlameChartViewState,
      leftHeavyViewState: initialFlameChartViewState,
      sandwichViewState: {callerCallee: null},
    })),
  })
  const state = createState(group)
  if (group.baseProfileGroup) state.baseState = createState(group.baseProfileGroup)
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
    const state = this.getViewState()
    return state?.profiles[state.indexToView] || null
  }

  setProfileGroup = (group: ProfileGroup) => {
    this.set(createProfileGroupState(group, nativeFrameModeAtom.get()))
  }

  setProfileIndexToView = (indexToView: number) => {
    const state = this.getViewState()
    if (state == null) return

    indexToView = clamp(indexToView, 0, state.profiles.length - 1)

    this.setViewState({
      ...state,
      indexToView,
    })
  }

  private updateActiveProfileState(fn: (profileState: ProfileState) => ProfileState) {
    const state = this.getViewState()
    if (state == null) return
    const {indexToView, profiles} = state
    this.setViewState({
      ...state,
      profiles: profiles.map((p, i) => {
        if (i != indexToView) return p
        return fn(p)
      }),
    })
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
    const next = createProfileGroupState(previous.source, mode)
    next.indexToView = previous.indexToView
    next.comparisonInverted = previous.comparisonInverted
    if (next.baseState && previous.baseState) next.baseState.indexToView = previous.baseState.indexToView
    if (viewModeAtom.get() === ViewMode.CALL_TREE) {
      const showDiff = diffViewAtom.get()
      const previousView = getProfileGroupToView(previous, showDiff)!
      const nextView = getProfileGroupToView(next, showDiff)!
      nextView.callTreeViewState = saveCallTreeSelection(previousView)
    }
    this.set(next)
    nativeFrameModeAtom.set(mode)
  }
}
