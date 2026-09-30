import {Atom} from '../lib/atom'
import {clamp, Rect, Vec2} from '../lib/math'
import {CallTreeNode, ProfileFrame, Profile, ProfileGroup} from '../lib/profile'
import {objectsHaveShallowEquality} from '../lib/utils'
import {diffViewAtom} from '.'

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
  name: string

  // The index within the list of profiles currently being viewed
  indexToView: number

  profiles: ProfileState[]
} | null

export interface CallTreeViewState {
  filter?: string
  expanded: Set<CallTreeNode>
  selected: CallTreeNode | null
  allThreads: boolean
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

function createProfileGroupState(group: ProfileGroup): NonNullable<ProfileGroupState> {
  return {
    source: group,
    name: group.name,
    indexToView: group.indexToView,
    profiles: group.profiles.map(profile => ({
      profile,
      chronoViewState: initialFlameChartViewState,
      leftHeavyViewState: initialFlameChartViewState,
      sandwichViewState: {callerCallee: null},
    })),
  }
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
    this.set({
      ...createProfileGroupState(group),
      baseState: group.baseProfileGroup ? createProfileGroupState(group.baseProfileGroup) : undefined,
    })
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
}
