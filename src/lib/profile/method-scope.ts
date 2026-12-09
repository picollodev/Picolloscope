import {attachBaseProfile} from './frame-matching'
import {Profile} from './profile'

// Each level owns the unprojected results for the aggregate and its individual thread roots.
export class MethodScope {
  private readonly profiles = new WeakMap<Profile, Profile>()

  constructor(
    readonly parent: MethodScope | undefined,
    readonly name: string,
    readonly frameId: number | null,
    readonly baseFrameId: number | null | undefined,
  ) {}

  // A scope created before opening Diff has only current-capture IDs.
  withBaseline(current: Profile): MethodScope {
    if (this.baseFrameId !== undefined) return this
    const parent = this.parent?.withBaseline(current)
    const input = parent?.applyTo(current) ?? current
    const match = this.frameId === null ? undefined : input.getFrame(this.frameId)?.matchingFrame
    return new MethodScope(parent, this.name, this.frameId, match?.moduleKind === 'managed' ? match.key : null)
  }

  applyTo(source: Profile): Profile {
    const cached = this.profiles.get(source)
    if (cached) return cached

    const current = source.matchingDirection === -1 ? source.baseProfile! : source
    const input = this.parent?.applyTo(current) ?? current
    const scoped = input.getProfileForScope(this.frameId)
    this.profiles.set(current, scoped)
    if (current.baseProfile && input.baseProfile) {
      const base = input.baseProfile.getProfileForScope(this.baseFrameId ?? null)
      attachBaseProfile(scoped, base)
      this.profiles.set(current.baseProfile, base)
      if (source !== current) return base
    }
    return scoped
  }
}
