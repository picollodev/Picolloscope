import {InputFormat} from '../input-format-spec'
import {formatTypeMetadata, getFrameFullName, MetadataFormatting} from '../metadata-formatting'
import type {Profile} from './profile'
import {FrameComparisonStatus, ProfileFrame} from './types'

export interface MethodFrame {
  frame: ProfileFrame
  parameters?: readonly InputFormat.ParameterMetadata[]
}

export function indexMethodFrames(profile: Profile): Map<string, MethodFrame[]> {
  const methods = new Map<string, MethodFrame[]>()
  profile.forEachFrame(frame => {
    const info = frame.frameInfo
    const method = info.methodMetadata
    let name: string
    if (method) {
      name = `${formatTypeMetadata(method.declaringType, MetadataFormatting.FULL)}.${method.name}`
    } else {
      const args = info.name.indexOf('(')
      name = args < 0 ? info.name : info.name.slice(0, args)
    }
    const key = `${info.file ?? ''}!${name}`
    const entry = {frame, parameters: method?.parameters}
    const bucket = methods.get(key)
    if (bucket) bucket.push(entry)
    else methods.set(key, [entry])
  })
  return methods
}

export function hasMatchingParameter(
  current: readonly InputFormat.ParameterMetadata[],
  base: readonly InputFormat.ParameterMetadata[],
): boolean {
  for (const a of current) {
    for (const b of base) {
      if (a.modifier === b.modifier && a.type.namespace === b.type.namespace && a.type.name === b.type.name) {
        return true
      }
    }
  }
  return false
}

export function matchProfileFrames(current: Profile, base: Profile): Map<string, MethodFrame[]> {
  const methods = new Map<string, MethodFrame[]>()
  for (const [name, frames] of current.getMethodFrames()) {
    methods.set(name, frames.slice())
    for (const {frame} of frames) {
      frame.comparisonStatus = FrameComparisonStatus.New
      frame.matchingFrame = undefined
    }
  }
  const match = (frame: ProfileFrame, other: ProfileFrame) => {
    frame.comparisonStatus = other.comparisonStatus = FrameComparisonStatus.Matched
    frame.matchingFrame = other
    other.matchingFrame = frame
  }
  const baseMethods = base.getMethodFrames()
  for (const [name, frames] of baseMethods) {
    for (const {frame} of frames) {
      frame.comparisonStatus = FrameComparisonStatus.Out
      frame.matchingFrame = undefined
      const fullName = getFrameFullName(frame.frameInfo)
      const other = methods.get(name)?.find(entry => entry.frame.comparisonStatus === FrameComparisonStatus.New
        && getFrameFullName(entry.frame.frameInfo) === fullName)
      if (other) match(other.frame, frame)
    }
  }

  for (const [name, others] of baseMethods) {
    let frames = methods.get(name)
    if (!frames) methods.set(name, frames = [])
    for (const entry of others) {
      if (entry.frame.comparisonStatus === FrameComparisonStatus.Matched) continue
      let candidate: MethodFrame | undefined
      if (entry.parameters) {
        for (const other of frames) {
          if (other.frame.comparisonStatus !== FrameComparisonStatus.New || !other.parameters
            || !hasMatchingParameter(entry.parameters, other.parameters)) continue
          if (candidate) { candidate = undefined; break }
          candidate = other
        }
      }
      // The current candidate must also have only one unmatched base candidate.
      if (candidate) {
        for (const other of others) {
          if (other !== entry && other.frame.comparisonStatus === FrameComparisonStatus.Out && other.parameters
            && hasMatchingParameter(candidate.parameters!, other.parameters)) {
            candidate = undefined
            break
          }
        }
      }
      if (candidate) match(candidate.frame, entry.frame)
      else frames.push(entry)
    }
  }
  return methods
}

export function attachBaseProfile(profile: Profile, baseProfile: Profile): void {
  const matches = matchProfileFrames(profile, baseProfile)
  profile.frameMatches = baseProfile.frameMatches = matches
  profile.baseProfile = baseProfile
  baseProfile.baseProfile = profile
  profile.matchingDirection = 1
  baseProfile.matchingDirection = -1
  profile.setBaseTotalNonIdleWeight(baseProfile.getTotalNonIdleWeight())
  baseProfile.setBaseTotalNonIdleWeight(profile.getTotalNonIdleWeight())
}

