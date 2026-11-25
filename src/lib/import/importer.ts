import { readObjectsFromFile, readObjectsFromUrl } from './reader'
import { InputFormat } from '../input-format-spec'
import {Profile, ProfileGroup} from '../profile'
import {preserveFrameColorAssignments} from '../frame-colors'
import {matchProfileFrames} from '../profile/frame-matching'

export interface ImportOptions {
  trimUnknownLeafs?: boolean
  trimUnknownRoots?: boolean
  ignoredNamespacePrefixes?: readonly string[]
}

export async function importProfilesFromFile(file: File, options: ImportOptions = {}): Promise<ProfileGroup | null> {
  return importProfilesFromChunks(readObjectsFromFile(file), file.name, options);
}

export async function importProfilesFromUrl(
  url: string,
  baseProfileURL?: string,
  options: ImportOptions = {},
): Promise<ProfileGroup | null> {
  let fileName = new URL(url, window.location.href).pathname
  if (fileName.includes('/')) {
    fileName = fileName.slice(fileName.lastIndexOf('/') + 1)
  }

  const profileGroup = await importProfilesFromChunks(readObjectsFromUrl(url), fileName, options)
  if (!baseProfileURL || profileGroup == null) return profileGroup

  const baseProfileGroup = await importProfilesFromUrl(baseProfileURL, undefined, options)
  if (baseProfileGroup == null || baseProfileGroup.profiles.length === 0) {
    throw new Error(`Base profile URL did not contain any profiles: ${baseProfileURL}`)
  }

  attachBaseProfileGroup(profileGroup, baseProfileGroup)
  return profileGroup
}

export function attachBaseProfileGroup(profileGroup: ProfileGroup, baseProfileGroup: ProfileGroup): void {
  preserveFrameColorAssignments(profileGroup.metadata)
  preserveFrameColorAssignments(baseProfileGroup.metadata)
  for (const [profile, baseProfile] of getMatchingProfiles(profileGroup.profiles, baseProfileGroup.profiles)) {
    attachBaseProfile(profile, baseProfile)
  }
  profileGroup.baseProfileGroup = baseProfileGroup
  baseProfileGroup.baseProfileGroup = profileGroup
}

function getMatchingProfiles(profiles: readonly Profile[], baseProfiles: readonly Profile[]): [Profile, Profile][] {
  const uniqueProfiles = (profiles: readonly Profile[]) => {
    const byName = new Map<string, Profile | null>()
    for (const profile of profiles) {
      byName.set(profile.name, byName.has(profile.name) ? null : profile)
    }
    return byName
  }
  const baseProfilesByName = uniqueProfiles(baseProfiles)
  const pairs: [Profile, Profile][] = []
  for (const [name, profile] of uniqueProfiles(profiles)) {
    const baseProfile = baseProfilesByName.get(name)
    if (profile && baseProfile) pairs.push([profile, baseProfile])
  }
  return pairs
}

function attachBaseProfile(profile: Profile, baseProfile: Profile): void {
  if (profile.getWeightUnit() !== baseProfile.getWeightUnit()) {
    throw new Error(
      `Cannot compare profile "${profile.name}" with base profile using different weight unit: ` +
        `${profile.getWeightUnit()} !== ${baseProfile.getWeightUnit()}`,
    )
  }

  // Matching annotations and links are computed once; original weights,
  // metadata, samples, and trees remain unchanged.
  const matches = matchProfileFrames(profile, baseProfile)
  profile.frameMatches = baseProfile.frameMatches = matches
  profile.baseProfile = baseProfile
  baseProfile.baseProfile = profile
  profile.matchingDirection = 1
  baseProfile.matchingDirection = -1
  profile.setBaseTotalNonIdleWeight(baseProfile.getTotalNonIdleWeight())
  baseProfile.setBaseTotalNonIdleWeight(profile.getTotalNonIdleWeight())
}

async function importProfilesFromChunks(
  chunks: AsyncIterable<InputFormat.InputChunk>,
  fileName: string | null = null,
  options: ImportOptions = {},
): Promise<ProfileGroup | null> {
  let profileGroup: ProfileGroup | null = null;

  for await (const chunk of chunks) {

    if (profileGroup == null) {
      profileGroup = new ProfileGroup(chunk.name ?? fileName ?? 'Profile', options.ignoredNamespacePrefixes)
      profileGroup.subtitle = chunk.name || undefined
      profileGroup.fileName = fileName || undefined
    }

    profileGroup.indexToView = chunk.activeProfileIndex ?? profileGroup.indexToView;
    profileGroup.updateMetadata(chunk.metadata);

    for (const inputProfile of chunk.profiles) {
      var profile = profileGroup.getOrCreateProfile(inputProfile);
      profile.appendInputChunk(inputProfile, options.trimUnknownLeafs, options.trimUnknownRoots)
    }
    // TODO Report progress
  }

  return profileGroup;
}
