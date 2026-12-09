import { readObjectsFromFile, readObjectsFromUrl } from './reader'
import { InputFormat } from '../input-format-spec'
import {Profile, ProfileGroup} from '../profile'
import {preserveFrameColorAssignments} from '../frame-colors'
import {attachBaseProfile} from '../profile/frame-matching'
import {formatTypeMetadata, MetadataFormatting} from '../metadata-formatting'

export interface ImportOptions {
  trimUnknownLeafs?: boolean
  trimUnknownRoots?: boolean
  ignoredNamespacePrefixes?: readonly string[]
  ignoredSubtreeMethods?: readonly string[]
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
  if (baseProfileGroup == null) {
    throw new Error(`Base profile URL did not contain any profiles: ${baseProfileURL}`)
  }

  attachBaseProfileGroup(profileGroup, baseProfileGroup)
  return profileGroup
}

export function attachBaseProfileGroup(profileGroup: ProfileGroup, baseProfileGroup: ProfileGroup): boolean {
  const pairs = getMatchingProfiles(profileGroup.profiles, baseProfileGroup.profiles)
  if (pairs.size === 0) {
    // TODO Report that the baseline has no matching threads.
    return false
  }

  for (const [profile, baseProfile] of pairs) {
    if (profile.getWeightUnit() !== baseProfile.getWeightUnit()) {
      throw new Error(
        `Cannot compare profile "${profile.name}" with base profile using different weight unit: ` +
        `${profile.getWeightUnit()} !== ${baseProfile.getWeightUnit()}`,
      )
    }
  }

  const matched = new Set(pairs.values())
  const selected = baseProfileGroup.profiles[baseProfileGroup.indexToView]
  const retained = baseProfileGroup.profiles.filter(profile => matched.has(profile))
  baseProfileGroup.profiles.splice(0, baseProfileGroup.profiles.length, ...retained)
  baseProfileGroup.indexToView = Math.max(0, retained.indexOf(selected))

  preserveFrameColorAssignments(profileGroup.metadata)
  preserveFrameColorAssignments(baseProfileGroup.metadata)
  for (let index = 0; index < profileGroup.profiles.length; index++) {
    const profile = profileGroup.profiles[index]
    const baseProfile = pairs.get(profile)
    if (!baseProfile) continue
    // Publish a new profile identity for caches that predate the comparison.
    const current = profile.shallowClone()
    attachBaseProfile(current, baseProfile)
    const scope = profileGroup.methodScopes.get(profile)
    if (scope) profileGroup.methodScopes.set(current, scope.withBaseline(current))
    profileGroup.profiles[index] = current
  }
  profileGroup.baseProfileGroup = baseProfileGroup
  baseProfileGroup.baseProfileGroup = profileGroup
  return true
}

function getMatchingProfiles(profiles: readonly Profile[], baseProfiles: readonly Profile[]): Map<Profile, Profile> {
  const uniqueProfiles = (profiles: readonly Profile[]) => {
    const byName = new Map<string, Profile | null>()
    for (const profile of profiles) {
      byName.set(profile.name, byName.has(profile.name) ? null : profile)
    }
    return byName
  }
  const baseProfilesByName = uniqueProfiles(baseProfiles)
  const pairs = new Map<Profile, Profile>()
  for (const [name, profile] of uniqueProfiles(profiles)) {
    const baseProfile = baseProfilesByName.get(name)
    if (profile && baseProfile) pairs.set(profile, baseProfile)
  }
  return pairs
}

async function importProfilesFromChunks(
  chunks: AsyncIterable<InputFormat.InputChunk>,
  fileName: string | null = null,
  options: ImportOptions = {},
): Promise<ProfileGroup | null> {
  let profileGroup: ProfileGroup | null = null;
  const {ignoredSubtreeMethods} = options
  let ignoredSubtreeFrames: Uint8Array | null = null

  for await (const chunk of chunks) {

    if (profileGroup == null) {
      profileGroup = new ProfileGroup(chunk.name ?? fileName ?? 'Profile', options.ignoredNamespacePrefixes)
      profileGroup.subtitle = chunk.name || undefined
      profileGroup.fileName = fileName || undefined
    }

    profileGroup.indexToView = chunk.activeProfileIndex ?? profileGroup.indexToView;
    const previousFrames = profileGroup.metadata.frames
    profileGroup.updateMetadata(chunk.metadata);
    const frames = profileGroup.metadata.frames
    if (ignoredSubtreeMethods && (frames !== previousFrames || frames.length !== ignoredSubtreeFrames?.length)) {
      const previousFlags = frames === previousFrames ? ignoredSubtreeFrames : null
      ignoredSubtreeFrames = new Uint8Array(frames.length)
      if (previousFlags) ignoredSubtreeFrames.set(previousFlags)

      for (let i = previousFlags?.length ?? 0; i < frames.length; i++) {
        const method = frames[i].methodMetadata
        if (method) {
          const name = `${formatTypeMetadata(method.declaringType, MetadataFormatting.FULL)}.${method.name}`
          if (ignoredSubtreeMethods.includes(name)) ignoredSubtreeFrames[i] = 1
        }
      }
    }

    for (const inputProfile of chunk.profiles) {
      var profile = profileGroup.getOrCreateProfile(inputProfile);
      profile.appendInputChunk(inputProfile, options.trimUnknownLeafs, options.trimUnknownRoots, ignoredSubtreeFrames)
    }
    // TODO Report progress
  }

  return profileGroup;
}
