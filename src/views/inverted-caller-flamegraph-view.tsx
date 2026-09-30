import {memoizeByShallowEquality, noop} from '../lib/utils'
import {Profile, ProfileFrame} from '../lib/profile'
import {Flamechart} from '../lib/flamechart'
import {createMemoizedFlamechartRenderer, FlamechartViewContainerProps, useFlamechartSetters} from './flamechart-view-container'
import {getCanvasContext, createGetColorBucketForFrame, createGetCSSColorForFrame, getFrameToColorBucket} from '../app-state/getters'
import {FlamechartWrapper} from './flamechart-wrapper'
import {h} from 'preact'
import {memo} from 'preact/compat'
import {useTheme} from './themes/theme'
import {FlamechartID} from '../app-state/profile-group'
import {flattenRecursionAtom, glCanvasAtom, metadataFormattingAtom, profileGroupAtom, hideNoiseAtom, diffViewAtom} from '../app-state'
import {useAtom} from '../lib/atom'

const getInvertedCallerProfile = memoizeByShallowEquality(
  ({profile, frame, flattenRecursion}: {profile: Profile; frame: ProfileFrame; flattenRecursion: boolean}): Profile => {
    let p = profile.getInvertedProfileForCallersOf(frame)
    return flattenRecursion ? p.getProfileWithRecursionFlattened() : p
  },
)

const getInvertedCallerFlamegraph = memoizeByShallowEquality(
  ({
    invertedCallerProfile,
    hideNoise,
    showDiff,
    totalWeightForVisibility,
    getColorBucketForFrame,
  }: {
    invertedCallerProfile: Profile
    hideNoise: boolean
    showDiff: boolean
    totalWeightForVisibility: number
    getColorBucketForFrame: (frame: ProfileFrame) => number
  }): Flamechart => {
    invertedCallerProfile.updateDisplayVisibility(hideNoise, totalWeightForVisibility, showDiff)
    return new Flamechart({
      getTotalWeight: invertedCallerProfile.getTotalNonIdleWeight.bind(invertedCallerProfile),
      totalWeightForPercent: totalWeightForVisibility,
      forEachCall: (open, close) => invertedCallerProfile.forEachCallGrouped(open, close),
      formatValue: invertedCallerProfile.formatValue.bind(invertedCallerProfile),
      getColorBucketForFrame,
    })
  },
)

const getInvertedCallerFlamegraphRenderer = createMemoizedFlamechartRenderer({inverted: true})

export const InvertedCallerFlamegraphView = memo((ownProps: FlamechartViewContainerProps) => {
  const {activeProfileState} = ownProps
  let {profile, sandwichViewState} = activeProfileState
  const flattenRecursion = useAtom(flattenRecursionAtom)
  const glCanvas = useAtom(glCanvasAtom)
  const theme = useTheme()
  const metadataFormatting = useAtom(metadataFormattingAtom)
  const hideNoise = useAtom(hideNoiseAtom)
  const showDiff = useAtom(diffViewAtom)

  if (!profile) throw new Error('profile missing')
  if (!glCanvas) throw new Error('glCanvas missing')
  const {callerCallee} = sandwichViewState
  if (!callerCallee) throw new Error('callerCallee missing')
  const {selectedFrame} = callerCallee

  const frameToColorBucket = getFrameToColorBucket(profile)
  const getColorBucketForFrame = createGetColorBucketForFrame(frameToColorBucket)
  const getCSSColorForFrame = createGetCSSColorForFrame({theme, frameToColorBucket})
  const canvasContext = getCanvasContext({theme, canvas: glCanvas})

  const flamechart = getInvertedCallerFlamegraph({
    hideNoise,
    showDiff,
    totalWeightForVisibility: profile.getTotalNonIdleWeight(),
    invertedCallerProfile: getInvertedCallerProfile({
      profile,
      frame: selectedFrame,
      flattenRecursion,
    }),
    getColorBucketForFrame,
  })
  const flamechartRenderer = getInvertedCallerFlamegraphRenderer({canvasContext, flamechart})

  return (
    <FlamechartWrapper
      theme={theme}
      renderInverted={true}
      highlightHoveredFrame={true}
      flamechart={flamechart}
      flamechartRenderer={flamechartRenderer}
      canvasContext={canvasContext}
      getCSSColorForFrame={getCSSColorForFrame}
      metadataFormatting={metadataFormatting}
      onMiddleClick={node => profileGroupAtom.setSelectedFrame(profile.getOrCreateProfileFrame(node.frame.key))}
      {...useFlamechartSetters(FlamechartID.SANDWICH_INVERTED_CALLERS)}
      {...callerCallee.invertedCallerFlamegraph}
      // This overrides the setSelectedNode specified in useFlamechartSettesr
      setSelectedNode={noop}
    />
  )
})
