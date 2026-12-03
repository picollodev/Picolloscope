import {Vec2} from '../lib/math'
import {CallTreeNode, ProfileFrame} from '../lib/profile'
import {Sizes, FontSize, FontFamily, ZIndex, animateCopyFeedback} from './style'
import {css, StyleSheet} from 'aphrodite'
import {Fragment, h} from 'preact'
import {useTheme, withTheme} from './themes/theme'
import {useCallback, useEffect, useId, useRef, useState} from 'preact/hooks'
import {formatParameterMetadata, formatTypeMetadata, MetadataFormatting} from '../lib/metadata-formatting'
import {urlParamsAtom} from '../app-state'
import {useAtom} from '../lib/atom'
import {getSourceCodeLink} from '../lib/source-code-links'
import {SelectionWeightTable, WeightFormatter} from './profile-weight-table'

const SINGLE_LINE_NAME_MAX_LENGTH = 80
const HOVER_OPEN_DELAY_MS = 800

interface HovertipProps {
  containerSize: Vec2
  offset: Vec2 | null
  anchorRow?: HTMLElement
  frame: ProfileFrame | null
  node?: CallTreeNode
  getAllInstancesFrame?: (frame: ProfileFrame) => ProfileFrame
  formatter: WeightFormatter
  totalWeight: number
  showWeights?: boolean
}

export function Hovertip(props: HovertipProps) {
  const style = getStyle(useTheme())
  const urlParams = useAtom(urlParamsAtom)
  const anchorName = `--hovertip-${useId()}`
  const closeTimeout = useRef<number | null>(null)
  const pointerInside = useRef(false)
  const content = useRef<{frame: ProfileFrame; node?: CallTreeNode; offset: Vec2; anchorRow?: HTMLElement} | null>(null)
  const [visible, setVisible] = useState(false)
  const latestOffset = useRef(props.offset)
  latestOffset.current = props.offset
  const hasTarget = props.frame != null && props.offset != null

  const cancelClose = useCallback(() => {
    if (closeTimeout.current != null) {
      window.clearTimeout(closeTimeout.current)
      closeTimeout.current = null
    }
  }, [])

  useEffect(() => {
    if (hasTarget) {
      cancelClose()
      setVisible(false)
      const frame = props.frame!
      const node = props.node
      const anchorRow = props.anchorRow
      const timeout = window.setTimeout(() => {
        const offset = latestOffset.current
        if (offset == null) return
        content.current = {frame, node, offset, anchorRow}
        setVisible(true)
      }, HOVER_OPEN_DELAY_MS)
      return () => window.clearTimeout(timeout)
    }

    if (pointerInside.current) return

    closeTimeout.current = window.setTimeout(() => {
      closeTimeout.current = null
      setVisible(false)
    }, 100)

    return cancelClose
  }, [props.frame, props.node, props.anchorRow, hasTarget, cancelClose])

  const hoverContent = content.current
  const offset = hoverContent?.offset ?? Vec2.zero
  const anchorRow = hoverContent?.anchorRow
  const {x: containerWidth, y: containerHeight} = props.containerSize

  const OFFSET_FROM_MOUSE = 7

  const updateLocation = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) {
        anchorRow?.style.removeProperty('anchor-name')
        return
      }

      const clientRect = el.getBoundingClientRect()

      // Place the hovertip to the right of the cursor.
      let leftEdgeX = offset.x + OFFSET_FROM_MOUSE

      // If this would cause it to overflow the container, align the right
      // edge of the hovertip with the right edge of the container.
      if (leftEdgeX + clientRect.width > containerWidth - 1) {
        leftEdgeX = containerWidth - clientRect.width - 1

        // If aligning the right edge overflows the container, align the left edge
        // of the hovertip with the left edge of the container.
        if (leftEdgeX < 1) {
          leftEdgeX = 1
        }
      }
      el.style.left = `${leftEdgeX}px`

      if (anchorRow) {
        anchorRow.style.setProperty('anchor-name', anchorName)
        el.style.setProperty('position-anchor', anchorName)
        el.style.setProperty('position-try-fallbacks', 'flip-block')
        el.style.top = 'anchor(top)'
        return
      }

      let topEdgeY = offset.y
      if (topEdgeY + clientRect.height > containerHeight - 1) {
        topEdgeY = offset.y - clientRect.height + 1
      }
      el.style.top = `${Math.max(1, topEdgeY)}px`
    },
    [containerWidth, containerHeight, offset.x, offset.y, anchorRow, anchorName],
  )

  if (!visible || hoverContent == null) return null

  const {frame, node} = hoverContent
  const moduleKind = frame.moduleKind
  const allInstancesFrame = props.getAllInstancesFrame?.(frame) ?? frame
  const sourceCodeLink = getSourceCodeLink(frame, urlParams.sourceLinks)

  return (
    <div
      className={css(style.hoverTip)}
      ref={updateLocation}
      onMouseEnter={() => {
        pointerInside.current = true
        cancelClose()
      }}
      onMouseLeave={() => {
        pointerInside.current = false
        setVisible(false)
      }}>
      <div className={css(style.hoverTipRow)}>
        <FrameName frame={frame} />
        {sourceCodeLink != null && (
          <div className={css(style.frameDetail)}>
            <a href={sourceCodeLink} target='_blank' rel='noreferrer'>Source</a>
          </div>
        )}
        {frame.file ? (
          <div className={css(style.frameDetail, style.moduleName)}>
            {frame.file}
            {frame.line != null ? `:${frame.line}` : null}
            {moduleKind ? ` (${moduleKind[0].toUpperCase()})` : null}
          </div>
        ) : undefined}
        {props.showWeights !== false && (
          <div className={css(style.statistics)}>
            <SelectionWeightTable
              thisInstance={node ?? frame}
              allInstances={allInstancesFrame}
              total={props.totalWeight}
              formatter={props.formatter}
            />
          </div>
        )}
      </div>
    </div>
  )
}

function FrameName({frame}: {frame: ProfileFrame}) {
  const style = getStyle(useTheme())
  const method = frame.frameInfo.methodMetadata
  const fullName = frame.getDisplayName(MetadataFormatting.FULL)
  const displayName = method == null ? frame.name : fullName

  return (
    <div
      className={css(style.frameName)}
      tabIndex={-1}
      onCopy={event => {
        if (!event.clipboardData) return
        event.clipboardData.setData('text/plain', fullName)
        event.preventDefault()
        animateCopyFeedback(event.currentTarget)
      }}
    >
      {method == null || method.parameters.length === 0 || fullName.length <= SINGLE_LINE_NAME_MAX_LENGTH ? displayName : (
        <Fragment>
          <div>
            {formatTypeMetadata(method.declaringType, MetadataFormatting.FULL)}.{method.name}({'\u00a0'}
          </div>
          <div className={css(style.parameters)}>
            {method.parameters.map((parameter, index) => (
              <div key={index}>
                {formatParameterMetadata(parameter, MetadataFormatting.FULL)}
                {index + 1 < method.parameters.length ? ',' : ''}
              </div>
            ))}
          </div>
          <div>
            ){method.returnType == null ? null : ` : ${formatTypeMetadata(method.returnType, MetadataFormatting.FULL)}`}
          </div>
        </Fragment>
      )}
    </div>
  )
}

const HOVERTIP_PADDING = 2

const getStyle = withTheme(theme =>
  StyleSheet.create({
    hoverTip: {
      position: 'absolute',
      background: theme.bgPrimaryColor,
      border: '1px solid black',
      maxWidth: `min(${Sizes.TOOLTIP_WIDTH_MAX}px, 50vw)`,
      paddingTop: HOVERTIP_PADDING,
      paddingBottom: HOVERTIP_PADDING,
      userSelect: 'text',
      fontSize: FontSize.LABEL,
      fontFamily: FontFamily.MONOSPACE,
      zIndex: ZIndex.HOVERTIP,
    },
    hoverTipRow: {
      paddingLeft: HOVERTIP_PADDING,
      paddingRight: HOVERTIP_PADDING,
      overflowWrap: 'anywhere',
    },
    frameName: {
      whiteSpace: 'pre-wrap',
      lineHeight: 1,
    },
    parameters: {
      paddingLeft: '2ch',
    },
    frameDetail: {
      marginTop: HOVERTIP_PADDING,
      paddingBottom: HOVERTIP_PADDING,
    },
    moduleName: {
      fontStyle: 'italic',
    },
    statistics: {
      marginTop: HOVERTIP_PADDING,
      borderTop: `1px solid ${theme.fgSecondaryColor}`,
      fontVariantNumeric: 'tabular-nums',
    },
  }),
)
