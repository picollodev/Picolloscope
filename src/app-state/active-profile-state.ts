import {Profile} from '../lib/profile'
import {getProfileToView} from './getters'
import {flattenRecursionAtom, profileGroupAtom, diffViewAtom} from '.'
import {FlamechartViewState, SandwichViewState, getProfileGroupToView} from './profile-group'
import {useAtom} from '../lib/atom'

export interface ApplicationState {}

export interface ActiveProfileState {
  profile: Profile
  index: number
  chronoViewState: FlamechartViewState
  leftHeavyViewState: FlamechartViewState
  sandwichViewState: SandwichViewState
}

export function useActiveProfileState(): ActiveProfileState | null {
  const flattenRecursion = useAtom(flattenRecursionAtom)
  const profileGroupState = getProfileGroupToView(useAtom(profileGroupAtom), useAtom(diffViewAtom))

  if (!profileGroupState) return null
  if (profileGroupState.indexToView >= profileGroupState.profiles.length) return null

  const index = profileGroupState.indexToView
  const profileState = profileGroupState.profiles[index]
  return {
    ...profileGroupState.profiles[profileGroupState.indexToView],
    profile: getProfileToView({
      profile: profileState.profile,
      flattenRecursion,
    }),
    index: profileGroupState.indexToView,
  }
}
