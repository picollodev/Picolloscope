import { InputFormat } from "../input-format-spec";
import {formatMethodMetadata, getFrameFullName, MetadataFormatting} from '../metadata-formatting'
import { createValueFormatter } from "../value-formatters";
import { Profile } from "./profile";
import type {MethodScope} from './method-scope'

const unknownName = /unknown/i

function normalizeProfileName(name: string, tid: string): string {
  const trimmedName = name.trimEnd()
  if (!trimmedName.endsWith(')')) return name

  const openParenIndex = trimmedName.lastIndexOf('(')
  if (openParenIndex === -1) return name

  const parenthesizedSuffix = trimmedName.slice(openParenIndex + 1, -1)
  if (!parenthesizedSuffix.includes(tid)) return name

  return trimmedName.slice(0, openParenIndex).trimEnd()
}

export class ProfileGroup {
  subtitle?: string
  fileName?: string
  baseProfileGroup?: ProfileGroup
  // A reference to metadata passed into profiles, so inside arrays can be replaced or pushed into
  readonly metadata: InputFormat.Metadata = { frames: [] }
  readonly profiles: Profile[] = []
  readonly methodScopes = new WeakMap<Profile, MethodScope>()
  indexToView: number = 0;

  constructor(public name: string, private readonly ignoredNamespacePrefixes?: readonly string[]) {
  }

  updateMetadata(newMetadata: InputFormat.Metadata) {
    if (newMetadata.frames.length > 0) {
      if (this.metadata.frames.length == 0) {
        this.metadata.frames = newMetadata.frames;
      } else if (newMetadata.frames.length < this.metadata.frames.length) {
        // Frames cannot disappear, a new chunk has incremental frames
        this.metadata.frames.push(...newMetadata.frames)
      } else {
        if (getFrameFullName(newMetadata.frames[0]) == getFrameFullName(this.metadata.frames[0])) {
          // Replace frames with new ones, they are not incremental
          if (newMetadata.frames.length > this.metadata.frames.length)
            this.metadata.frames = newMetadata.frames;
        } else {
          this.metadata.frames.push(...newMetadata.frames)
        }
      }
    }

    // types are fixed and must be set at the start
    if (!this.metadata.frameTypes && newMetadata.frameTypes) {
      this.metadata.frameTypes = newMetadata.frameTypes;
    }
  }

  getOrCreateProfile(inputChunkProfile: InputFormat.IProfile): Profile {
    const {tid} = inputChunkProfile
    let profile = this.profiles.find(x => x.tid == tid)
    if (!profile) {
      profile = new Profile(tid, this.metadata, 0, this.ignoredNamespacePrefixes)
      this.profiles.push(profile)
    }
    profile.name = normalizeProfileName(inputChunkProfile.name, tid)
    profile.setValueFormatter(createValueFormatter(inputChunkProfile.unit))
    return profile;
  }
}

export class HasWeights {
  private _selfWeight = 0;
  private _totalWeight = 0;

  get selfWeight() {
    return this._selfWeight;
  }

  get totalWeight() {
    return this._totalWeight;
  }

  addToTotalWeight(delta: number) {
    this._totalWeight += delta;
  }
  addToSelfWeight(delta: number) {
    this._selfWeight += delta;
  }

  overwriteWeightWith(other: HasWeights) {
    this._selfWeight = other._selfWeight;
    this._totalWeight = other._totalWeight;
  }
}

export enum FrameComparisonStatus {
  Out = -1,
  Matched = 0,
  New = 1,
}

export enum ProfileKind {
  Normal = 0,
  Subprofile = 1,
  InvertedSubprofile = 2,
}

export enum NativeFrameMode {
  Method,
  Hidden,
  Collapsed,
  Module,
}

export enum FrameVisibility {
  Visible = 0,
  Zero = 1,
  TrivialRoot = 2,
}

export class ProfileFrame extends HasWeights {
  visibility = FrameVisibility.Visible
  static root = new ProfileFrame(0, { name: '(root)' }); // TODO Use NaN or anotehr invalid marker

  /**
   * Used as a marker to avoid weight increment for recursive frames.
   * Equals to Profile.sampleCount.
   */
  importVersion: number = 0;

  frameInfo: InputFormat.FrameInfo;

  comparisonStatus?: FrameComparisonStatus
  matchingFrame?: ProfileFrame

  readonly groupedNodes: CallTreeNode[] = []

  public constructor(
    readonly key: number,
    info: InputFormat.FrameInfo,
    readonly ignoreSelfWeight = false,
    private readonly frameType?: string,
  ) {
    super();
    this.frameInfo = info;
  }

  get name(): string {
    return this.frameInfo.name
  }

  getDisplayName(formatting: MetadataFormatting): string {
    const {methodMetadata, name, file} = this.frameInfo
    if (methodMetadata != null) return formatMethodMetadata(methodMetadata, formatting)
    if (!file) return name
    if (formatting === MetadataFormatting.MINIMAL) {
      return this.isNative && unknownName.test(name) && !unknownName.test(file) ? file : name
    }
    if (this.frameType !== 'native') return name

    const moduleName = formatting === MetadataFormatting.FULL
      ? file
      : file.replace(/\.so(?:\.\d+)*$/, formatting === MetadataFormatting.SHORT ? '' : '.so')
    return file === name ? moduleName : `${moduleName}!${name}`
  }

  get file(): string {
    return this.frameInfo.file ?? '';
  }

  get line(): number | undefined {
    return this.frameInfo.line;
  }

  get col(): number | undefined {
    return this.frameInfo.col;
  }

  get hidden(): boolean {
    return this.groupedNodes.length > 0
      ? this.groupedNodes.every(node => node.hidden)
      : this.visibility === FrameVisibility.Zero
  }

  get moduleKind(): 'managed' | 'native' | 'kernel' | undefined {
    const {file, name, methodMetadata} = this.frameInfo
    if (this.isKernel) return 'kernel'
    if (this.frameType === 'managed' || methodMetadata) return 'managed'
    if (this.isNative || (!this.frameType && file && file === name)) {
      return 'native'
    }
  }

  get isKernel(): boolean {
    return this.frameType === 'kernel' || this.file === '[kernel]' || this.name === 'kernel'
  }

  get isNative(): boolean {
    return this.frameType === 'native' || this.isKernel || this.name === 'unknown_native'
  }
}

export class CallTreeNode extends HasWeights {
  hidden = false;

  *visibleChildren(reveal?: CallTreeNode): IterableIterator<CallTreeNode> {
    for (const child of this.children) {
      if (child.hidden && child !== reveal) yield* child.visibleChildren(reveal)
      else yield child
    }
  }

  readonly children: CallTreeNode[] = [];
  private frozen = false;

  get isRoot() {
    return this.frame === ProfileFrame.root;
  }

  // If a node is "frozen", it means it should no longer be mutated.
  get isFrozen() {
    return this.frozen;
  }

  freeze() {
    this.frozen = true;
  }

  constructor(readonly frame: ProfileFrame, readonly parent: CallTreeNode | null) {
    super();
  }
}
