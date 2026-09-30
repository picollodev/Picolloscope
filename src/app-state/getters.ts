import {ProfileFrame, Profile} from '../lib/profile'
import {memoizeByReference, memoizeByShallowEquality} from '../lib/utils'
import {RowAtlas} from '../gl/row-atlas'
import {CanvasContext} from '../gl/canvas-context'
import {FlamechartRowAtlasKey} from '../gl/flamechart-renderer'
import {Theme} from '../views/themes/theme'
import {InputFormat} from '../lib/input-format-spec'
import {ColorFamilyRule} from '../lib/url-params'
import {getFrameColorBuckets} from '../lib/frame-colors'
import {urlParamsAtom} from '.'

export const createGetColorBucketForFrame = memoizeByReference((frameToColorBucket: Map<number | string, number>) => {
  return (frame: ProfileFrame): number => {
    return frameToColorBucket.get(frame.key) || 0
  }
})

export const createGetCSSColorForFrame = memoizeByShallowEquality(
  ({theme, frameToColorBucket}: {theme: Theme; frameToColorBucket: Map<number | string, number>}) => {
    const getColorBucketForFrame = createGetColorBucketForFrame(frameToColorBucket)
    return (frame: ProfileFrame): string => {
      const t = getColorBucketForFrame(frame) / 255
      return theme.colorForBucket(t).toCSS()
    }
  },
)

export const getCanvasContext = memoizeByShallowEquality(({theme, canvas}: {theme: Theme; canvas: HTMLCanvasElement}) => {
  return new CanvasContext(canvas, theme)
})

export const getRowAtlas = memoizeByReference((canvasContext: CanvasContext) => {
  return new RowAtlas<FlamechartRowAtlasKey>(canvasContext.gl, canvasContext.rectangleBatchRenderer, canvasContext.textureRenderer)
})

export const getProfileToView = memoizeByShallowEquality(
  ({profile, flattenRecursion}: {profile: Profile; flattenRecursion: boolean}): Profile => {
    return flattenRecursion ? profile.getProfileWithRecursionFlattened() : profile
  },
)
const getSharedFrameColors = memoizeByShallowEquality(
  ({metadata, rules}: {metadata: InputFormat.Metadata; rules: ColorFamilyRule[] | undefined; frameCount: number}) =>
    getFrameColorBuckets(metadata, rules ?? []),
)

export function getFrameToColorBucket(profile: Profile): Map<number | string, number> {
  return getSharedFrameColors({metadata: profile.metadata, frameCount: profile.metadata.frames.length, rules: urlParamsAtom.get().colorFamilies})
}
