import {css, StyleSheet} from 'aphrodite'
import {h} from 'preact'
import {showTimeAtom} from '../app-state'
import {useAtom} from '../lib/atom'
import {Color} from '../lib/color'
import type {HasWeights} from '../lib/profile'
import {formatPercent} from '../lib/utils'
import {Sizes} from './style'
import {useTheme, withTheme} from './themes/theme'

export interface WeightFormatter {
  formatValue(weight: number): string
}

export function ProfileValueCell({formatter, weight, total, barShare, inlineCell = false}: {
  formatter: WeightFormatter
  weight: number | null
  total: number
  barShare?: number
  inlineCell?: boolean
}) {
  const style = getProfileWeightStyle(useTheme())
  const showTime = useAtom(showTimeAtom)
  const Cell = inlineCell ? 'span' : 'td'
  return (
    <Cell className={css(style.numericCell, !showTime && style.shareCell, inlineCell && style.inlineNumericCell)}>
      {showTime && (weight === null ? '— ' : formatter.formatValue(weight) + ' ')}
      <span className={css(style.percentText)}>{weight === null ? '—' : formatPercent(total === 0 ? 0 : 100 * weight / total)}</span>
      {weight !== null && barShare !== undefined && (
        <span className={css(style.hBarDisplay)}>
          <span className={css(style.hBarDisplayFilled)} style={{width: `${barShare}%`}} />
        </span>
      )}
    </Cell>
  )
}

export function SelectionWeightTable({formatter, total, thisInstance, allInstances}: {
  formatter: WeightFormatter
  total: number
  thisInstance: HasWeights
  allInstances: HasWeights
}) {
  const style = getProfileWeightStyle(useTheme())
  const showTime = useAtom(showTimeAtom)
  const numericHeader = css(style.numericCell, !showTime && style.shareCell)
  const renderRow = ({totalWeight, selfWeight}: HasWeights, label: string) => (
    <tr style={{height: Sizes.FRAME_HEIGHT}}>
      <th scope='row' className={css(style.rowLabel)}>{label}</th>
      <ProfileValueCell formatter={formatter} weight={totalWeight} total={total}
        barShare={total === 0 ? 0 : 100 * totalWeight / total} />
      <ProfileValueCell formatter={formatter} weight={selfWeight} total={total}
        barShare={totalWeight === 0 ? 0 : 100 * selfWeight / totalWeight} />
    </tr>
  )
  return (
    <table style={{width: 'max-content'}}>
      <thead className={css(style.tableHeader)}>
        <tr style={{height: Sizes.FRAME_HEIGHT}}>
          <td />
          <th scope='col' className={numericHeader}>Total</th>
          <th scope='col' className={numericHeader}>Own</th>
        </tr>
      </thead>
      <tbody>
        {renderRow(thisInstance, 'This Instance')}
        {renderRow(allInstances, 'All Instances')}
      </tbody>
    </table>
  )
}

export const getProfileWeightStyle = withTheme(theme =>
  StyleSheet.create({
    tableHeader: {
      borderBottom: `2px solid ${theme.bgSecondaryColor}`,
      textAlign: 'center',
      color: theme.fgPrimaryColor,
      userSelect: 'none',
    },
    tableRow: {
      background: theme.bgPrimaryColor,
      height: Sizes.FRAME_HEIGHT,
    },
    tableRowEven: {
      background: theme.bgSecondaryColor,
    },
    rowLabel: {
      textAlign: 'left',
      paddingLeft: Sizes.FRAME_HEIGHT / 4,
      paddingRight: Sizes.FRAME_HEIGHT / 2,
    },
    numericCell: {
      textOverflow: 'ellipsis',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      position: 'relative',
      textAlign: 'right',
      paddingLeft: Sizes.FRAME_HEIGHT / 4,
      paddingRight: Sizes.FRAME_HEIGHT / 2,
      width: 5 * Sizes.FRAME_HEIGHT,
      minWidth: 5 * Sizes.FRAME_HEIGHT,
    },
    inlineNumericCell: {
      display: 'inline-block',
      verticalAlign: 'top',
    },
    shareCell: {
      width: '8ch',
      minWidth: '8ch',
    },
    percentText: {
      display: 'inline-block',
      minWidth: '6ch',
      textAlign: 'right',
    },
    hBarDisplay: {
      position: 'absolute',
      background: Color.fromCSSHex(theme.weightColor).withAlpha(0.2).toCSS(),
      bottom: 2,
      height: 2,
      width: `calc(100% - ${Sizes.FRAME_HEIGHT}px)`,
      right: Sizes.FRAME_HEIGHT / 2,
    },
    hBarDisplayFilled: {
      height: '100%',
      position: 'absolute',
      background: theme.weightColor,
      right: 0,
    },
  }),
)
