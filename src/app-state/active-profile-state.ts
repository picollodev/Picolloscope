import {Profile} from '../lib/profile'
import {getProfileToView} from './getters'
import {flattenRecursionAtom, profileGroupAtom, diffViewAtom} from '.'
import {FlamechartViewState, SandwichViewState, getProfileGroupToView} from './profile-group'
import {useAtom} from '../lib/atom'

export interface ApplicationState {}

export interface ActiveProfileState {
  profile: Profile
  chronoViewState: FlamechartViewState
  leftHeavyViewState: FlamechartViewState
  sandwichViewState: SandwichViewState
}

export function useActiveProfileState(): ActiveProfileState | null {
  const flattenRecursion = useAtom(flattenRecursionAtom)
  const showDiff = useAtom(diffViewAtom)
  const profileGroupState = getProfileGroupToView(useAtom(profileGroupAtom), showDiff)

  const profileState = profileGroupState?.activeProfile
  if (!profileState) return null

  return {
    ...profileState,
    profile: getProfileToView({
      profile: profileState.profile,
      flattenRecursion,
    }),
  }
}
