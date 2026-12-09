import { isZeroPercent, lastOf, matchesPrefix } from '../utils'
import { ValueFormatter, RawValueFormatter } from '../value-formatters'
import { InputFormat } from '../input-format-spec'
import { ProfileFrame, CallTreeNode, ProfileKind, FrameVisibility, NativeFrameMode } from './types'
import { enableSampledTimeline } from '../features'
import { preserveFrameColorAssignments } from '../frame-colors'
import {indexMethodFrames, MethodFrame} from './frame-matching'

export class Profile {
  baseProfile?: Profile
  frameMatches?: Map<string, MethodFrame[]>
  matchingDirection: 1 | -1 = 1
  kind = ProfileKind.Normal

  name: string = ''
  valueFormatter: ValueFormatter = new RawValueFormatter()

  // TODO This should be a projection from grouped tree
  totalWeight: number

  // Profiles store two call-trees.
  //
  // The "append order" call tree is the one in which nodes are ordered in
  // whatever order they were appended to their parent.
  //
  // The "grouped" call tree is one in which each node has at most one child per
  // frame. Nodes are ordered in decreasing order of weight
  readonly appendOrderCalltreeRoot = new CallTreeNode(ProfileFrame.root, null)
  readonly groupedCalltreeRoot = new CallTreeNode(ProfileFrame.root, null)

  // List of references to CallTreeNodes at the top of the
  // stack at the time of the sample.
  readonly samples: CallTreeNode[] = []
  readonly weights: number[] = []

  private framesMap = new Map<number, ProfileFrame>()
  private methodFrames?: Map<string, MethodFrame[]>
  private sampleCount: number = 0;

  constructor(
    readonly tid: string,
    readonly metadata: InputFormat.Metadata,
    totalWeight: number = 0,
    private readonly ignoredNamespacePrefixes?: readonly string[],
  ) {
    this.totalWeight = totalWeight
  }

  get displayName(): string {
    return this.tid === '' ? this.name : `${this.name} (TID: ${this.tid})`
  }

  getOrCreateProfileFrame(frameIdx: number) {
    const map = this.framesMap
    const existing = map.get(frameIdx)
    if (existing) return existing
    const info = this.metadata.frames[frameIdx]
    const namespace = info.methodMetadata?.declaringType.namespace
    const ignoreSelfWeight = this.ignoredNamespacePrefixes?.some(prefix => {
      const lowerPrefix = prefix.toLowerCase()
      if (lowerPrefix.endsWith('.so') || lowerPrefix.endsWith('.dll')) {
        return info.file?.toLowerCase() === lowerPrefix
      }
      return !!namespace && matchesPrefix(namespace, prefix)
    }) ?? false
    const frameType = info.type == null ? undefined : this.metadata.frameTypes?.[info.type]
    const newFrame = new ProfileFrame(frameIdx, info, ignoreSelfWeight, frameType)
    map.set(frameIdx, newFrame)
    this.methodFrames = undefined
    return newFrame
  }

  shallowClone(): Profile {
    const profile = new Profile(this.tid, this.metadata, this.totalWeight)
    Object.assign(profile, this)
    return profile
  }

  formatValue(v: number) {
    return this.valueFormatter.format(v)
  }

  setValueFormatter(f: ValueFormatter) {
    this.valueFormatter = f
  }

  getWeightUnit(): InputFormat.ValueUnit {
    return this.valueFormatter.unit
  }

  getTotalWeight() {
    return this.totalWeight
  }

  private totalNonIdleWeight: number | null = null
  // Empty samples also end at the root. Only attributed native weight is active.
  private nonIdleRootSelfWeight = 0
  private baseTotalNonIdleWeight?: number

  setBaseTotalNonIdleWeight(weight: number): void {
    this.baseTotalNonIdleWeight = weight
  }

  getTotalNonIdleWeight() {
    if (this.totalNonIdleWeight === null) {
      this.totalNonIdleWeight = this.groupedCalltreeRoot.children.reduce((n, c) => n + c.totalWeight, this.nonIdleRootSelfWeight)
    }
    return this.totalNonIdleWeight
  }

  getNonIdleRootSelfWeight() {
    return this.nonIdleRootSelfWeight
  }

  getWeightShareBasisPointDelta(weight: number, baseWeight: number): number {
    if (this.baseTotalNonIdleWeight === undefined) return 0

    const totalNonIdleWeight = this.getTotalNonIdleWeight()
    return (
      Math.round(
        10000 *
          ((totalNonIdleWeight === 0 ? 0 : weight / totalNonIdleWeight) -
            (this.baseTotalNonIdleWeight === 0 ? 0 : baseWeight / this.baseTotalNonIdleWeight)),
      ) || 0
    )
  }

  sortGroupedCallTree() {
    function visit(node: CallTreeNode) {
      node.children.sort((a, b) => -(a.totalWeight - b.totalWeight))
      node.children.forEach(visit)
    }
    visit(this.groupedCalltreeRoot)
    this.classifyFrameVisibility(this.getTotalNonIdleWeight())
  }

  forEachCallGrouped(openFrame: (node: CallTreeNode, value: number) => boolean | void, closeFrame: (node: CallTreeNode, value: number) => void, reveal?: CallTreeNode) {
    function visit(node: CallTreeNode, start: number) {
      const visible = !node.isRoot && (!node.hidden || node === reveal)
      let descend = true
      if (visible) {
        descend = openFrame(node, start) !== false
      }

      let childTime = 0

      if (descend) node.children.forEach(function (child) {
        visit(child, start + childTime)
        childTime += child.totalWeight
      })

      if (visible) {
        closeFrame(node, start + node.totalWeight)
      }
    }
    visit(this.groupedCalltreeRoot, 0)
  }

  forEachCall(openFrame: (node: CallTreeNode, value: number) => void, closeFrame: (node: CallTreeNode, value: number) => void) {
    let prevStack: CallTreeNode[] = []
    let value = 0

    let sampleIndex = 0
    for (let stackTop of this.samples) {
      // Find lowest common ancestor of the current stack and the previous one
      let lca: CallTreeNode | null = null

      // This is O(n^2), but n should be relatively small here (stack height),
      // so hopefully this isn't much of a problem
      for (lca = stackTop; lca && lca.frame != ProfileFrame.root && prevStack.indexOf(lca) === -1; lca = lca.parent) { }

      // Close frames that are no longer open
      while (prevStack.length > 0 && lastOf(prevStack) != lca) {
        const node = prevStack.pop()!
        if (!node.hidden) closeFrame(node, value)
      }

      // Open frames that are now becoming open
      const toOpen: CallTreeNode[] = []
      for (let node: CallTreeNode | null = stackTop; node && node.frame != ProfileFrame.root && node != lca; node = node.parent) {
        toOpen.push(node)
      }
      toOpen.reverse()

      for (let node of toOpen) {
        if (!node.hidden) openFrame(node, value)
      }

      prevStack = prevStack.concat(toOpen)
      value += this.weights[sampleIndex++]
    }

    // Close frames that are open at the end of the trace
    for (let i = prevStack.length - 1; i >= 0; i--) {
      if (!prevStack[i].hidden) closeFrame(prevStack[i], value)
    }
  }

  forEachFrame(fn: (frame: ProfileFrame) => void) {
    this.framesMap.forEach(fn)
  }

  appendInputChunk(
    chunk: InputFormat.Profile,
    trimUnknownLeafs = false,
    trimUnknownRoots = false,
    ignoredSubtreeFrames: Uint8Array | null = null,
  ) {
    this.methodFrames = undefined

    if (this.tid != chunk.tid)
      throw new Error(`Chunk TID ${chunk.tid} does not match profile TID ${this.tid}`)

    if (this.valueFormatter.unit != (chunk.unit ?? 'none'))
      throw new Error('Chunk unit does not match profile unit')

    if (chunk.startValue > chunk.endValue || chunk.startValue < 0)
      throw new Error('Chunk startValue/endValue are incorrect') // TODO better check

    switch (chunk.type) {
      case InputFormat.ProfileType.SAMPLED:
        this.appendSampledProfile(chunk, trimUnknownLeafs, trimUnknownRoots, ignoredSubtreeFrames)
        break;
      case InputFormat.ProfileType.EVENTED:
        this.appendEventedProfile(chunk)
        break;
      default:
        throw new Error('Unknown Profile type');
    }

    this.totalNonIdleWeight = null;
    this.sortGroupedCallTree();
  }

  private insertOrderedSample(stack: InputFormat.SampledStack, start: number, endExclusive: number, weight: number) {
    let node = this.appendOrderCalltreeRoot;

    for (let i = start; i < endExclusive; i++) {
      const frameIdx = stack[i]
      const frame = this.getOrCreateProfileFrame(frameIdx);
      const last = lastOf(node.children);
      if (last && !last.isFrozen && last.frame == frame) {
        node = last;
      } else {
        const parent = node;
        node = new CallTreeNode(frame, node);
        parent.children.push(node);
      }
      node.addToTotalWeight(weight);
    }
    node.addToSelfWeight(weight);

    for (let child of node.children) {
      child.freeze();
    }

    if (node === lastOf(this.samples)) {
      this.weights[this.weights.length - 1] += weight;
    } else {
      this.samples.push(node);
      this.weights.push(weight);
    }
  }

  private insertGroupedSample(stack: InputFormat.SampledStack, start: number, endExclusive: number, weight: number) {
    if (
      this.ignoredNamespacePrefixes?.length &&
      start < endExclusive &&
      this.getOrCreateProfileFrame(stack[endExclusive - 1]).ignoreSelfWeight
    ) {
      weight = 0
    }

    let node = this.groupedCalltreeRoot;
    const sampleCount = ++this.sampleCount

    for (let i = start; i < endExclusive; i++) {
      const frameIdx = stack[i]
      const frame = this.getOrCreateProfileFrame(frameIdx);
      const existing = node.children.find(c => c.frame === frame);
      if (existing) {
        node = existing;
      } else {
        const parent = node;
        node = new CallTreeNode(frame, node);
        parent.children.push(node);
        frame.groupedNodes.push(node);
      }
      node.addToTotalWeight(weight);

      // Recursive stacks can contain the same frame more than once. Frame-level
      // totals count one sample once, while node totals keep call-path context.
      // Using generation markers (sampleCount vs importVersion) is 25-30% faster
      // than using a Set, as was done originally.
      if (frame.importVersion !== sampleCount) {
        frame.importVersion = sampleCount
        frame.addToTotalWeight(weight)
      }
    }

    node.frame.addToSelfWeight(weight);

    node.addToSelfWeight(weight);
  }

  private appendSampledProfile(
    sampledInputProfile: InputFormat.SampledProfile,
    trimUnknownLeafs: boolean,
    trimUnknownRoots: boolean,
    ignoredSubtreeFrames: Uint8Array | null,
  ) {
    let { samples, flatSamples, weights, startValue, endValue } = sampledInputProfile

    const trimUnknownFrames = trimUnknownLeafs || trimUnknownRoots
    const unknownFrameType = trimUnknownFrames ? this.metadata.frameTypes?.indexOf('unknown') ?? -1 : -1
    const managedFrameType = trimUnknownFrames ? this.metadata.frameTypes?.indexOf('managed') ?? -1 : -1

    const trimmedStart = (stack: InputFormat.SampledStack, start: number, endExclusive: number): number => {
      if (!trimUnknownRoots || unknownFrameType < 0 || managedFrameType < 0 || endExclusive <= start) return start
      if (this.metadata.frames[stack[start]].type !== unknownFrameType) return start

      for (let i = start + 1; i < endExclusive; i++) {
        if (this.metadata.frames[stack[i]].type === managedFrameType) return i
      }
      return start
    }

    const trimmedEnd = (stack: InputFormat.SampledStack, start: number, endExclusive: number): number => {
      if (!trimUnknownLeafs || unknownFrameType < 0 || managedFrameType < 0 || endExclusive <= start) return endExclusive
      if (this.metadata.frames[stack[endExclusive - 1]].type !== unknownFrameType) return endExclusive

      for (let i = endExclusive - 2; i >= start; i--) {
        if (this.metadata.frames[stack[i]].type === managedFrameType) return i + 1
      }
      return endExclusive
    }

    if ((samples == null) === (flatSamples == null))
      throw new Error('Expected exactly one of samples and flatSamples')

    const sampleLength = samples?.length ?? flatSamples!.ends.length

    let sharedWeight: number | null = null;

    if (weights == null || weights.length <= 1) {
      sharedWeight = weights?.length === 1 ? weights[0] : 1;
      weights = [];
    }

    if (sharedWeight == null && sampleLength !== weights.length)
      throw new Error(`Expected weights.length (${weights.length}) to equal samples.length (${sampleLength})`)

    if (samples != null) {
      for (let i = 0; i < samples.length; i++) {
        const stack = samples[i]
        const weight = sharedWeight ?? weights[i]

        if (!(weight > 0)) // Inludes NaN check
          continue; // Samples with invalid weight have no effect, ignore them

        const start = trimmedStart(stack, 0, stack.length)
        const endExclusive = trimmedEnd(stack, 0, stack.length)

        if (ignoredSubtreeFrames && this.hasIgnoredSubtreeFrame(stack, start, endExclusive, ignoredSubtreeFrames)) continue

        if (enableSampledTimeline)
          this.insertOrderedSample(stack, start, endExclusive, weight);

        this.insertGroupedSample(stack, start, endExclusive, weight);
      }
    } else {
      const { stacks, ends } = flatSamples!
      let start = 0
      let sampleIndex = 0

      for (const endExclusive of ends) {
        const weight = sharedWeight ?? weights[sampleIndex++]

        if (!(weight > 0)) { // Inludes NaN check
          start = endExclusive
          continue; // Samples with invalid weight have no effect, ignore them
        }

        const trimmedStartIndex = trimmedStart(stacks, start, endExclusive)
        const trimmedEndExclusive = trimmedEnd(stacks, start, endExclusive)
        start = endExclusive

        if (ignoredSubtreeFrames && this.hasIgnoredSubtreeFrame(stacks, trimmedStartIndex, trimmedEndExclusive, ignoredSubtreeFrames)) continue

        if (enableSampledTimeline)
          this.insertOrderedSample(stacks, trimmedStartIndex, trimmedEndExclusive, weight);

        this.insertGroupedSample(stacks, trimmedStartIndex, trimmedEndExclusive, weight);
      }
    }

    const groupedTotalWeight = this.groupedCalltreeRoot.children.reduce((total, child) => total + child.totalWeight, 0)
    this.totalWeight = Math.max(this.totalWeight + endValue - startValue, groupedTotalWeight);
  }

  private appendEventedProfile(chunk: InputFormat.EventedProfile) {

    const appendOrderStack: CallTreeNode[] = [this.appendOrderCalltreeRoot];
    const groupedOrderStack: CallTreeNode[] = [this.groupedCalltreeRoot];
    const framesInStack = new Map<ProfileFrame, number>();
    const stack: ProfileFrame[] = [];
    let lastValue: number = 0;

    const addWeightsToFrames = (value: number) => {
      const delta = value - lastValue;
      for (let frame of framesInStack.keys()) {
        frame.addToTotalWeight(delta);
      }
      const stackTop = lastOf(stack);
      if (stackTop) {
        stackTop.addToSelfWeight(delta);
      }
    }

    const addWeightsToNodes = (value: number, stack: CallTreeNode[]) => {
      const delta = value - lastValue;
      for (let node of stack) {
        node.addToTotalWeight(delta);
      }
      const stackTop = lastOf(stack);
      if (stackTop) {
        stackTop.addToSelfWeight(delta);
      }
    }

    const enterFrame = (frameIdx: number, value: number) => {
      const pushOrderedFrame = (frame: ProfileFrame, value: number) => {
        addWeightsToNodes(value, appendOrderStack);

        const prevTop = lastOf(appendOrderStack);
        if (prevTop) {
          const delta = value - lastValue;
          if (delta > 0) {
            this.samples.push(prevTop);
            this.weights.push(value - lastValue);
          } else if (delta < 0) {
            throw new Error(
              `Samples must be provided in increasing order of cumulative value. Last sample was ${lastValue}, this sample was ${value}`
            );
          }

          const last = lastOf(prevTop.children);
          let node: CallTreeNode;
          if (last && !last.isFrozen && last.frame == frame) {
            node = last;
          } else {
            node = new CallTreeNode(frame, prevTop);
            prevTop.children.push(node);
          }
          appendOrderStack.push(node);
        }
      }

      const pushGroupedFrame = (frame: ProfileFrame, value: number) => {
        addWeightsToNodes(value, groupedOrderStack);

        const prevTop = lastOf(groupedOrderStack);
        if (prevTop) {
          const existing = prevTop.children.find(c => c.frame === frame);
          let node: CallTreeNode;
          if (existing) {
            node = existing;
          } else {
            node = new CallTreeNode(frame, prevTop);
            prevTop.children.push(node);
            frame.groupedNodes.push(node);
          }
          groupedOrderStack.push(node);
        }
      }

      const frame = this.getOrCreateProfileFrame(frameIdx);
      addWeightsToFrames(value);
      pushOrderedFrame(frame, value);
      pushGroupedFrame(frame, value);

      stack.push(frame);
      const frameCount = framesInStack.get(frame) || 0;
      framesInStack.set(frame, frameCount + 1);
      lastValue = value;
      this.totalWeight = Math.max(this.totalWeight, lastValue);
    }

    const leaveFrame = (frameIdx: number, value: number) => {
      const popOrderedFrame = (frame: ProfileFrame, value: number) => {
        addWeightsToNodes(value, appendOrderStack);

        const leavingStackTop = appendOrderStack.pop();
        if (leavingStackTop == null) {
          throw new Error(`Trying to leave ${frame.key} when stack is empty`);
        }
        if (lastValue == null)
          throw new Error(`Trying to leave a ${frame.key} before any have been entered`);

        leavingStackTop.freeze();

        if (leavingStackTop.frame.key !== frame.key) {
          throw new Error(`Tried to leave frame "${frame.name}" while frame "${leavingStackTop.frame.name}" was at the top at ${value}`);
        }

        const delta = value - lastValue;
        if (delta > 0) {
          this.samples.push(leavingStackTop);
          this.weights.push(value - lastValue);
        } else if (delta < 0) {
          throw new Error(
            `Samples must be provided in increasing order of cumulative value. Last sample was ${lastValue!}, this sample was ${value}`
          );
        }
      }

      const popGroupedFrame = (value: number) => {
        addWeightsToNodes(value, groupedOrderStack);
        groupedOrderStack.pop();
      }

      const frame = this.getOrCreateProfileFrame(frameIdx);
      addWeightsToFrames(value);

      popOrderedFrame(frame, value);
      popGroupedFrame(value);

      stack.pop();
      const frameCount = framesInStack.get(frame);
      if (frameCount == null) return;
      if (frameCount === 1) {
        framesInStack.delete(frame);
      } else {
        framesInStack.set(frame, frameCount - 1);
      }
      lastValue = value;

      this.totalWeight = Math.max(this.totalWeight, lastValue);
    }

    const { startValue, events } = chunk
    for (let ev of events) {
      switch (ev.type) {
        case InputFormat.EventType.OPEN_FRAME: {
          enterFrame(ev.frame, ev.at - startValue)
          break
        }
        case InputFormat.EventType.CLOSE_FRAME: {
          leaveFrame(ev.frame, ev.at - startValue)
          break
        }
      }
    }

    if (appendOrderStack.length > 1 || groupedOrderStack.length > 1) {
      throw new Error('Tried to complete profile construction with a non-empty stack');
    }
  }


  getProfileWithRecursionFlattened(): Profile {
    // TODO Decide what to do with runtime recursion switch. Disable temporarily
    return this.shallowClone();

    // const profile = new Profile(this.tid, this.metadata)
    // profile.name = this.name;
    // profile.valueFormatter = this.valueFormatter;

    // const stack: (CallTreeNode | null)[] = []
    // const framesInStack = new Set<ProfileFrame>()

    // function openFrame(node: CallTreeNode, value: number) {
    //   if (framesInStack.has(node.frame)) {
    //     stack.push(null)
    //   } else {
    //     framesInStack.add(node.frame)
    //     stack.push(node)
    //     profile.enterFrame(node.frame, value)
    //   }
    // }
    // function closeFrame(node: CallTreeNode, value: number) {
    //   const stackTop = stack.pop()
    //   if (stackTop) {
    //     framesInStack.delete(stackTop.frame)
    //     builder.leaveFrame(stackTop.frame, value)
    //   }
    // }

    // profile.forEachCall(openFrame, closeFrame)

    // // When constructing a profile with recursion flattened,
    // // counter-intuitive things can happen to "self time" measurements
    // // for functions.
    // // For example, given the following list of stacks w/ weights:
    // //
    // // a 1
    // // a;b;a 1
    // // a;b;a;b;a 1
    // // a;b;a 1
    // //
    // // The resulting profile with recursion flattened out will look like this:
    // //
    // // a 1
    // // a;b 3
    // //
    // // Which is useful to view, but it's counter-intuitive to move self-time
    // // for frames around, since analyzing the self-time of functions is an important
    // // thing to be able to do accurately, and we don't want this to change when recursion
    // // is flattened. To work around that, we'll just copy the weights directly from the
    // // un-flattened profile.
    // this.forEachFrame(f => {
    //   profile.getOrAdd(f.frameInfo).overwriteWeightWith(f)
    // })

    // return profile
  }

  getInvertedProfileForCallersOf(focalFrame: ProfileFrame): Profile {

    const profile = new Profile(this.tid, this.metadata)
    profile.kind = ProfileKind.InvertedSubprofile
    profile.name = this.name;
    profile.valueFormatter = this.valueFormatter;

    for (let node of focalFrame.groupedNodes) {
      const stack: InputFormat.SampledStack = []
      for (let n: CallTreeNode | null = node; n != null && n.frame !== ProfileFrame.root; n = n.parent) {
        stack.push(n.frame.key)
      }
      profile.insertGroupedSample(stack, 0, stack.length, node.totalWeight)
    }

    profile.forEachFrame(frame => {
      frame.visibility = this.framesMap.get(frame.key)!.visibility
    })
    profile.sortGroupedCallTree();

    return profile
  }

  getProfileForCalleesOf(focalFrame: ProfileFrame): Profile {
    return this.getProfileForSubtrees(focalFrame.groupedNodes)
  }

  getScopeRoots(frameId: number | null): CallTreeNode[] {
    const frame = frameId === null ? undefined : this.framesMap.get(frameId)
    return frame?.groupedNodes.filter(node => {
      // The outer occurrence already includes every recursive call beneath it.
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.frame === frame) return false
      }
      return true
    }) ?? []
  }

  getProfileForScope(frameId: number | null): Profile {
    const scoped = this.getProfileForSubtrees(this.getScopeRoots(frameId))
    scoped.totalWeight = scoped.getTotalNonIdleWeight()
    return scoped
  }

  getFrame(frameId: number): ProfileFrame | undefined {
    return this.framesMap.get(frameId)
  }

  getProfileForSubtrees(roots: readonly CallTreeNode[]): Profile {

    const profile = new Profile(this.tid, this.metadata)
    profile.kind = ProfileKind.Subprofile
    profile.name = this.name;
    profile.valueFormatter = this.valueFormatter;

    profile.insertGroupedSubtrees(roots)
    profile.forEachFrame(frame => {
      frame.visibility = this.framesMap.get(frame.key)!.visibility
    })
    profile.sortGroupedCallTree();

    return profile;
  }

  private insertGroupedSubtrees(roots: readonly CallTreeNode[]) {
    const stack: InputFormat.SampledStack = []
    const visit = (node: CallTreeNode) => {
      stack.push(node.frame.key)
      // Descendant insertions create the path through a zero-own-weight ancestor.
      // A zero-weight leaf needs its own insertion to preserve its path.
      if (node.selfWeight !== 0 || node.children.length === 0) {
        this.insertGroupedSample(stack, 0, stack.length, node.selfWeight)
      }
      for (const child of node.children) visit(child)
      stack.pop()
    }
    for (const root of roots) visit(root)
  }

  static mergeThreads(threads: readonly Profile[]): Profile {
    const first = threads[0]
    const profile = new Profile('', first.metadata, threads.reduce((total, thread) => total + thread.totalWeight, 0))
    profile.name = `${threads.length} threads`
    profile.valueFormatter = first.valueFormatter
    for (const thread of threads) {
      profile.insertGroupedSubtrees(thread.groupedCalltreeRoot.children)
      profile.nonIdleRootSelfWeight += thread.nonIdleRootSelfWeight
    }
    profile.sortGroupedCallTree()
    return profile
  }

  private classifyDisplayNodes(hideNoise: boolean, total: number): void {
    if (this.kind === ProfileKind.Subprofile) {
      const visit = (node: CallTreeNode) => {
        node.hidden = hideNoise && !node.isRoot &&
          !node.parent?.isRoot && isZeroPercent(node.totalWeight, total)
        for (const child of node.children) visit(child)
      }
      visit(this.groupedCalltreeRoot)
      visit(this.appendOrderCalltreeRoot)
      return
    }

    // Reset the previous projection before walking the original child lists.
    this.forEachFrame(frame => {
      for (const node of frame.groupedNodes) node.hidden = hideNoise && isZeroPercent(node.totalWeight, total)
    })
    if (!hideNoise) return
    this.forEachFrame(frame => {
      for (const leaf of frame.groupedNodes) {
        if (leaf.hidden || leaf.children.some(child => !isZeroPercent(child.totalWeight, total))) continue
        for (let node: CallTreeNode | null = leaf; node && !node.isRoot; node = node.parent) {
          if (node.frame.visibility !== FrameVisibility.TrivialRoot) break
          if (node.hidden) break
          node.hidden = true
        }
      }
    })
  }

  updateDisplayVisibility(hideNoise: boolean, total = this.getTotalNonIdleWeight()): void {
    if (this.kind === ProfileKind.Normal) this.classifyFrameVisibility(total, hideNoise)
    else this.classifyDisplayNodes(hideNoise, total)
  }

  forEachVisibleFrame(fn: (frame: ProfileFrame) => void): void {
    this.forEachFrame(frame => { if (!frame.hidden) fn(frame) })
  }

  getMethodFrames(): Map<string, MethodFrame[]> {
    return this.methodFrames ??= indexMethodFrames(this)
  }

  getFrameOwner(frame: ProfileFrame): Profile {
    return this.baseProfile?.framesMap.get(frame.key) === frame ? this.baseProfile : this
  }

  private classifyFrameVisibility(total: number, hideNoise?: boolean): void {
    if (this.kind !== ProfileKind.Normal) return
    this.forEachFrame(frame => {
      frame.visibility = frame.groupedNodes.some(node => !isZeroPercent(node.totalWeight, total))
        ? FrameVisibility.Visible : FrameVisibility.Zero
    })
    const threshold = this.getTotalNonIdleWeight() * 0.9
    const noiseThreshold = total * 0.001
    const markNoise = (node: CallTreeNode) => {
      let allChildrenHidden = node.children.length > 0
      for (const child of node.children) {
        markNoise(child)
        allChildrenHidden &&= child.hidden
      }

      const {type, file} = node.frame.frameInfo
      const frameType = type == null ? undefined : this.metadata.frameTypes?.[type]
      node.hidden = !node.isRoot && (
        isZeroPercent(node.totalWeight, total) ||
        (node.totalWeight < noiseThreshold &&
          (frameType === 'kernel' || frameType === 'unknown' || file === '[kernel]' || file === '[unknown]')) ||
        (node.selfWeight === 0 && allChildrenHidden)
      )
    }
    if (hideNoise) {
      // Mark noise from the leaves up before hiding any trivial roots.
      markNoise(this.groupedCalltreeRoot)
      markNoise(this.appendOrderCalltreeRoot)
    }

    const visit = (node: CallTreeNode, top: boolean, classifyFrame: boolean) => {
      const noise = hideNoise ? node.hidden : isZeroPercent(node.totalWeight, total)
      let trivial = false
      if (!node.isRoot && top) {
        let onlyChild: CallTreeNode | undefined
        for (const child of node.children) {
          if (hideNoise ? child.hidden : isZeroPercent(child.totalWeight, total)) continue
          if (onlyChild) {
            onlyChild = undefined
            break
          }
          onlyChild = child
        }
        trivial = !!onlyChild && onlyChild.totalWeight >= threshold
      }
      if (hideNoise !== undefined) node.hidden = hideNoise && !node.isRoot && (noise || trivial)
      // Record actual global trivial roots; other occurrences must not erase the marker.
      if (classifyFrame && !node.isRoot && trivial) {
        node.frame.visibility = FrameVisibility.TrivialRoot
      }
      for (const child of node.children) visit(child, top && (node.isRoot || noise || trivial), classifyFrame)
    }
    visit(this.groupedCalltreeRoot, true, true)
    if (hideNoise !== undefined) visit(this.appendOrderCalltreeRoot, true, false)
  }

  static createNativeFrameTransform(
    sourceMetadata: InputFormat.Metadata,
    mode: Exclude<NativeFrameMode, NativeFrameMode.Method>,
  ): (source: Profile) => Profile {
    const metadata = {...sourceMetadata, frames: sourceMetadata.frames.slice()}
    preserveFrameColorAssignments(metadata)
    const nativeKeys = new Map<string | undefined, number>()
    const getNativeKey = (module?: string) => {
      let key = nativeKeys.get(module)
      if (key === undefined) {
        key = metadata.frames.length
        metadata.frames.push({name: module ?? '[native]', file: module})
        nativeKeys.set(module, key)
      }
      return key
    }

    return source => {
      const profile = new Profile(source.tid, metadata, source.totalWeight)
      profile.kind = source.kind
      profile.name = source.name
      profile.valueFormatter = source.valueFormatter
      profile.nonIdleRootSelfWeight = source.nonIdleRootSelfWeight

      const stack: InputFormat.SampledStack = []
      const visit = (node: CallTreeNode, managedDepth: number) => {
        const {type, file, methodMetadata} = node.frame.frameInfo
        const frameType = type == null ? undefined : sourceMetadata.frameTypes?.[type]
        const native = node.frame.isNative

        if (native && mode === NativeFrameMode.Hidden) {
          if (node.selfWeight !== 0) {
            if (managedDepth === 0) profile.nonIdleRootSelfWeight += node.selfWeight
            else profile.insertGroupedSample(stack, 0, managedDepth, node.selfWeight)
          }
          for (const child of node.children) visit(child, managedDepth)
          return
        }

        const key = native
          ? getNativeKey(mode === NativeFrameMode.Module ? file || (node.frame.isKernel ? '[kernel]' : '[unknown]') : undefined)
          : node.frame.key
        const push = !native || lastOf(stack) !== key
        if (push) stack.push(key)
        if (frameType === 'managed' || methodMetadata) managedDepth = stack.length
        if (node.selfWeight !== 0 || mode === NativeFrameMode.Hidden || node.children.length === 0) {
          profile.insertGroupedSample(stack, 0, stack.length, node.selfWeight)
        }
        for (const child of node.children) visit(child, managedDepth)
        if (push) stack.pop()
      }

      // The grouped tree already contains the effective weights after import filtering.
      for (const child of source.groupedCalltreeRoot.children) visit(child, 0)
      profile.sortGroupedCallTree()
      return profile
    }
  }

  private hasIgnoredSubtreeFrame(
    stack: InputFormat.SampledStack,
    start: number,
    endExclusive: number,
    ignoredSubtreeFrames: Uint8Array,
  ): boolean {
    for (let i = start; i < endExclusive; i++) {
      if (ignoredSubtreeFrames[stack[i]]) return true
    }
    return false
  }
}
