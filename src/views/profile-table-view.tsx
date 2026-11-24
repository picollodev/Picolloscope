import {h, JSX, ComponentChild, ComponentChildren, Fragment} from 'preact'
import {StyleSheet, css} from 'aphrodite'
import {Profile, ProfileFrame, FrameComparisonStatus} from '../lib/profile'
import {formatPercent} from '../lib/utils'
import {FontSize, Sizes, commonStyle} from './style'
import {ColorChit} from './color-chit'
import {ListItem, ScrollableListView} from './scrollable-list-view'
import {createGetCSSColorForFrame, getFrameToColorBucket} from '../app-state/getters'
import {memo} from 'preact/compat'
import {useCallback, useMemo, useContext, useRef, useState} from 'preact/hooks'
import {SandwichViewContext} from './sandwich-view'
import {Color} from '../lib/color'
import {useTheme, withTheme} from './themes/theme'
import {
  SortDirection,
  SortMethod,
  SortField,
  profileGroupAtom,
  tableSortMethodAtom,
  searchIsActiveAtom,
  searchQueryAtom,
  metadataFormattingAtom,
  showTimeAtom,
} from '../app-state'
import {useAtom} from '../lib/atom'
import {ActiveProfileState} from '../app-state/active-profile-state'
import {Hovertip} from './hovertip'
import {Vec2} from '../lib/math'
import {ProfileTableRow, useProfileTableData} from './profile-table-data'

export function ProfileTableHeader({children}: {children: ComponentChildren}) {
  const style = getStyle(useTheme())
  return (
    <table className={css(style.tableView)}>
      <thead className={css(style.tableHeader)}>
        <tr style={{height: Sizes.FRAME_HEIGHT}}>{children}</tr>
      </thead>
    </table>
  )
}

interface HBarProps {
  perc: number
}

export function ProfileValueCell({profile, weight, total, barShare}: {profile: Profile; weight: number | null; total: number; barShare: number}) {
  const style = getStyle(useTheme())
  const showTime = useAtom(showTimeAtom)
  return <Fragment>
    {showTime && <Fragment>{weight === null ? '—' : profile.formatValue(weight)}{' '}</Fragment>}
    <span className={css(style.percentText)}>{weight === null ? '—' : formatPercent(total === 0 ? 0 : 100 * weight / total)}</span>
    {weight !== null && <HBarDisplay perc={barShare} />}
  </Fragment>
}

export function ProfileTotal({profile, weight, total, barShare, inlineCell = false}: {profile: Profile; weight: number | null; total: number; barShare: number; inlineCell?: boolean}) {
  const style = getStyle(useTheme())
  const showTime = useAtom(showTimeAtom)
  return <span className={inlineCell ? css(style.numericCell, !showTime && style.shareCell, style.inlineNumericCell) : undefined}>
    <ProfileValueCell profile={profile} weight={weight} total={total} barShare={barShare} />
  </span>
}

function HBarDisplay(props: HBarProps) {
  const style = getStyle(useTheme())

  return (
    <div className={css(style.hBarDisplay)}>
      <div className={css(style.hBarDisplayFilled)} style={{width: `${props.perc}%`}} />
    </div>
  )
}

interface SortIconProps {
  activeDirection: SortDirection | null
}

function SortIcon(props: SortIconProps) {
  const theme = useTheme()
  const style = getStyle(theme)

  const {activeDirection} = props
  const upFill = activeDirection === SortDirection.ASCENDING ? theme.fgPrimaryColor : theme.fgSecondaryColor
  const downFill = activeDirection === SortDirection.DESCENDING ? theme.fgPrimaryColor : theme.fgSecondaryColor

  return (
    <svg width="8" height="10" viewBox="0 0 8 10" fill="none" xmlns="http://www.w3.org/2000/svg" className={css(style.sortIcon)}>
      <path d="M0 4L4 0L8 4H0Z" fill={upFill} />
      <path d="M0 4L4 0L8 4H0Z" transform="translate(0 10) scale(1 -1)" fill={downFill} />
    </svg>
  )
}

interface ProfileTableRowViewProps {
  totalWeight: number
  row: ProfileTableRow
  showDiff: boolean
  matchedRanges: [number, number][] | null
  index: number
  profile: Profile
  selectedFrame: ProfileFrame | null
  setSelectedFrame: (f: ProfileFrame) => void
  onMiddleClick?: (frame: ProfileFrame) => void
  getCSSColorForFrame: (frame: ProfileFrame) => string
  getDisplayName: (frame: ProfileFrame) => string
  setHoveredFrame: (frame: ProfileFrame, event: MouseEvent) => void
  clearHoveredFrame: () => void
}

function formatWeightChange(weight: number, baseWeight: number): string {
  const delta = baseWeight === 0 ? (weight === 0 ? 0 : Infinity) : 100 * (weight - baseWeight) / baseWeight
  const magnitude = Math.abs(delta)
  let value = magnitude >= 10000 ? '>10k' : magnitude >= 1000 ? `${(magnitude / 1000).toFixed(1)}k`
    : magnitude >= 100 ? magnitude.toFixed(0) : magnitude >= 10 ? magnitude.toFixed(1) : magnitude.toFixed(2)
  if (value.length > 4) {
    value = value.endsWith('k') ? `${Number(value.slice(0, -1))}k` : Number(value).toFixed(magnitude >= 10 ? 0 : 1)
  }
  return `${delta > 0 ? '+' : delta < 0 ? '-' : ' '}${value.padStart(4)}%`
}

function formatBasisPointChange(delta: number): string {
  const value = delta > 1000 ? '+>1k' : delta < -1000 ? '->1k' : `${delta > 0 ? '+' : ''}${delta}`
  return `${value}bp`
}

export function ProfileDeltaCell({profile, frame, weight, baseWeight, comparisonStatus = frame.comparisonStatus, inlineCell = false}: {
  profile: Profile; frame: ProfileFrame; weight: number; baseWeight: number; comparisonStatus?: FrameComparisonStatus; inlineCell?: boolean
}) {
  const style = getStyle(useTheme())
  const showTime = useAtom(showTimeAtom)
  const marker = comparisonStatus === FrameComparisonStatus.New ? 'new'
    : comparisonStatus === FrameComparisonStatus.Out ? 'out' : null
  return <span className={inlineCell ? css(style.numericCell, style.deltaCell, !showTime && style.shareDeltaCell, style.inlineNumericCell) : undefined}>
    {showTime && <Fragment>
      <span className={css(style.deltaValue)}>{profile.formatValue(weight - baseWeight)}</span>{'|'}
      <span className={css(style.relativeDelta)}>{marker ? marker.padStart(6) : formatWeightChange(weight, baseWeight)}</span>{' '}
    </Fragment>}
    <span className={css(style.basisPointDelta)}>{formatBasisPointChange(profile.getWeightShareBasisPointDelta(weight, baseWeight))}</span>
  </span>
}

export function HighlightedText({text, ranges, selected = false}: {text: string; ranges: [number, number][]; selected?: boolean}): JSX.Element {
  const style = getStyle(useTheme())
  const highlightedClassName = css(style.matched, selected && style.matchedSelected)
  const spans: ComponentChild[] = []
  let last = 0
  for (let range of ranges) {
    spans.push(text.slice(last, range[0]))
    spans.push(<span className={highlightedClassName}>{text.slice(range[0], range[1])}</span>)
    last = range[1]
  }
  spans.push(text.slice(last))

  return <span>{spans}</span>
}

const ProfileTableRowView = ({
  row,
  showDiff,
  matchedRanges,
  profile,
  totalWeight: denominator,
  index,
  selectedFrame,
  setSelectedFrame,
  onMiddleClick,
  getCSSColorForFrame,
  getDisplayName,
  setHoveredFrame,
  clearHoveredFrame,
}: ProfileTableRowViewProps) => {
  const style = getStyle(useTheme())
  const showTime = useAtom(showTimeAtom)

  const frame = row.current ?? row.base!
  const totalWeight = row.current?.totalWeight ?? 0
  const selfWeight = row.current?.selfWeight ?? 0
  const totalNonIdleWeight = denominator
  const out = showDiff && !row.current
  const comparisonStatus: FrameComparisonStatus | undefined = showDiff
    ? out ? FrameComparisonStatus.Out : row.base ? FrameComparisonStatus.Matched : FrameComparisonStatus.New : undefined

  const selected = row.current === selectedFrame || row.base === selectedFrame

  // We intentionally use index rather than frame.key here as the tr key
  // in order to re-use rows when sorting rather than creating all new elements.
  return (
    <tr
      key={`${index}`}
      onClick={setSelectedFrame.bind(null, frame)}
      onMouseDown={onMiddleClick ? event => { if (event.button === 1) event.preventDefault() } : undefined}
      onAuxClick={onMiddleClick ? event => {
        if (event.button === 1) {
          event.preventDefault()
          onMiddleClick(frame)
        }
      } : undefined}
      onMouseMove={event => setHoveredFrame(frame, event)}
      onMouseLeave={clearHoveredFrame}
      className={css(style.tableRow, index % 2 == 0 && style.tableRowEven, selected && style.tableRowSelected)}
    >
      <td className={css(style.numericCell, !showTime && style.shareCell)}>
        <ProfileValueCell profile={profile} weight={out ? null : totalWeight} total={totalNonIdleWeight} barShare={totalNonIdleWeight === 0 ? 0 : 100 * totalWeight / totalNonIdleWeight} />
      </td>
      {showDiff && (
        <td className={css(style.numericCell, style.deltaCell, !showTime && style.shareDeltaCell)}>
          <ProfileDeltaCell profile={profile} frame={frame} weight={totalWeight} baseWeight={row.base?.totalWeight ?? 0} comparisonStatus={comparisonStatus} />
        </td>
      )}
      <td className={css(style.numericCell, !showTime && style.shareCell)}>
        <ProfileValueCell profile={profile} weight={out ? null : selfWeight} total={totalNonIdleWeight} barShare={totalWeight === 0 ? 0 : 100 * selfWeight / totalWeight} />
      </td>
      {showDiff && (
        <td className={css(style.numericCell, style.deltaCell, !showTime && style.shareDeltaCell)}>
          <ProfileDeltaCell profile={profile} frame={frame} weight={selfWeight} baseWeight={row.base?.selfWeight ?? 0} comparisonStatus={comparisonStatus} />
        </td>
      )}
      <td className={css(style.textCell, comparisonStatus === FrameComparisonStatus.New && commonStyle.comparisonNew, out && commonStyle.comparisonOut)}>
        <ColorChit color={getCSSColorForFrame(frame)} />
        {matchedRanges
          ? <HighlightedText text={getDisplayName(frame)} ranges={matchedRanges} selected={selected} />
          : getDisplayName(frame)}
      </td>
    </tr>
  )
}

interface ProfileTableViewProps {
  tableData: ReturnType<typeof useProfileTableData>
  totalWeight?: number
  profile: Profile
  selectedFrame: ProfileFrame | null
  getCSSColorForFrame: (frame: ProfileFrame) => string
  sortMethod: SortMethod
  setSelectedFrame: (frame: ProfileFrame | null) => void
  onMiddleClick?: (frame: ProfileFrame) => void
  setSortMethod: (sortMethod: SortMethod) => void
  searchQuery: string
  searchIsActive: boolean
}

export const ProfileTableView = memo(
  ({
    profile,
    tableData,
    totalWeight = profile.getTotalNonIdleWeight(),
    sortMethod,
    setSortMethod,
    selectedFrame,
    setSelectedFrame,
    onMiddleClick,
    getCSSColorForFrame,
    searchQuery,
    searchIsActive,
  }: ProfileTableViewProps) => {
    const style = getStyle(useTheme())
    const metadataFormatting = useAtom(metadataFormattingAtom)
    const showDiff = tableData.showDiff
    const showTime = useAtom(showTimeAtom)
    const sortField = !showDiff && sortMethod.field === SortField.TOTAL_DELTA ? SortField.TOTAL
      : !showDiff && sortMethod.field === SortField.SELF_DELTA ? SortField.SELF : sortMethod.field
    const getDisplayName = useCallback(
      (frame: ProfileFrame) => frame.getDisplayName(metadataFormatting),
      [metadataFormatting],
    )
    const container = useRef<HTMLDivElement | null>(null)
    const [hoveredFrame, setHoveredFrameState] = useState<{frame: ProfileFrame; event: MouseEvent} | null>(null)
    const hoveredProfile = hoveredFrame ? profile.getFrameOwner(hoveredFrame.frame) : profile

    const setHoveredFrame = useCallback((frame: ProfileFrame, event: MouseEvent) => {
      setHoveredFrameState({frame, event})
    }, [])
    const clearHoveredFrame = useCallback(() => setHoveredFrameState(null), [])

    const onSortClick = useCallback(
      (field: SortField, ev: MouseEvent) => {
        ev.preventDefault()

        if (sortField == field) {
          // Toggle
          setSortMethod({
            field,
            direction: sortMethod.direction === SortDirection.ASCENDING ? SortDirection.DESCENDING : SortDirection.ASCENDING,
          })
        } else {
          // Set a sane default
          switch (field) {
            case SortField.SYMBOL_NAME: {
              setSortMethod({field, direction: SortDirection.ASCENDING})
              break
            }
            case SortField.SELF: {
              setSortMethod({field, direction: SortDirection.DESCENDING})
              break
            }
            case SortField.TOTAL: {
              setSortMethod({field, direction: SortDirection.DESCENDING})
              break
            }
            case SortField.SELF_DELTA:
            case SortField.TOTAL_DELTA: {
              setSortMethod({field, direction: SortDirection.DESCENDING})
              break
            }
          }
        }
      },
      [sortMethod, sortField, setSortMethod],
    )


    const renderItems = useCallback(
      (firstIndex: number, lastIndex: number) => {

        const rows: JSX.Element[] = []

        for (let i = firstIndex; i <= lastIndex; i++) {
          const row = tableData.rowList[i]
          const frame = row.current ?? row.base!
          const match = tableData.getSearchMatchForFrame(frame)
          rows.push(
            <ProfileTableRowView key={i}
              row={row}
              showDiff={showDiff}
              matchedRanges={match == null ? null : match}
              index={i}
              profile={profile}
              totalWeight={totalWeight}
              selectedFrame={selectedFrame}
              setSelectedFrame={setSelectedFrame}
              onMiddleClick={onMiddleClick}
              getCSSColorForFrame={getCSSColorForFrame}
              getDisplayName={getDisplayName}
              setHoveredFrame={setHoveredFrame}
              clearHoveredFrame={clearHoveredFrame} />,
          )
        }

        if (rows.length === 0) {
          if (searchIsActive) {
            rows.push(
              <tr>
                <td className={css(style.emptyState)}>No symbol names match query "{searchQuery}".</td>
              </tr>,
            )
          } else {
            rows.push(
              <tr>
                <td className={css(style.emptyState)}>No symbols found.</td>
              </tr>,
            )
          }
        }

        return <table className={css(style.tableView)}>{rows}</table>
      },
      [
        tableData,
        showDiff,
        totalWeight,
        profile,
        selectedFrame,
        setSelectedFrame,
        onMiddleClick,
        getCSSColorForFrame,
        getDisplayName,
        setHoveredFrame,
        clearHoveredFrame,
        searchIsActive,
        searchQuery,
        style.emptyState,
        style.tableView,
      ],
    )

    const listItems: ListItem[] = useMemo(
      () => tableData.rowList.map(f => ({size: Sizes.FRAME_HEIGHT})),
      [tableData],
    )

    const onTotalClick = useCallback((ev: MouseEvent) => onSortClick(SortField.TOTAL, ev), [onSortClick])
    const onTotalDeltaClick = useCallback((ev: MouseEvent) => onSortClick(SortField.TOTAL_DELTA, ev), [onSortClick])
    const onSelfClick = useCallback((ev: MouseEvent) => onSortClick(SortField.SELF, ev), [onSortClick])
    const onSelfDeltaClick = useCallback((ev: MouseEvent) => onSortClick(SortField.SELF_DELTA, ev), [onSortClick])

    return (
      <div className={css(commonStyle.vbox, style.profileTableView)} ref={container}>
        <ProfileTableHeader>
              <th className={css(style.numericHeader, !showTime && style.shareCell)} onClick={onTotalClick}>
                <SortIcon activeDirection={sortField === SortField.TOTAL ? sortMethod.direction : null} />
                Total
              </th>
              {showDiff && (
                <th className={css(style.numericHeader, style.deltaCell, !showTime && style.shareDeltaCell)} onClick={onTotalDeltaClick}>
                  <SortIcon activeDirection={sortMethod.field === SortField.TOTAL_DELTA ? sortMethod.direction : null} />
                  Δ Total
                </th>
              )}
              <th className={css(style.numericHeader, !showTime && style.shareCell)} onClick={onSelfClick}>
                <SortIcon activeDirection={sortField === SortField.SELF ? sortMethod.direction : null} />
                Self
              </th>
              {showDiff && (
                <th className={css(style.numericHeader, style.deltaCell, !showTime && style.shareDeltaCell)} onClick={onSelfDeltaClick}>
                  <SortIcon activeDirection={sortMethod.field === SortField.SELF_DELTA ? sortMethod.direction : null} />
                  Δ Self
                </th>
              )}
              <th className={css(style.textCell)}>
                Symbol Name
              </th>
        </ProfileTableHeader>
        <ScrollableListView
          axis={'y'}
          items={listItems}
          className={css(style.scrollView)}
          renderItems={renderItems}
          indexInView={selectedFrame == null ? null : tableData.getIndexForFrame(selectedFrame)}
        />
        {container.current != null && (
          <Hovertip
            containerSize={new Vec2(container.current.clientWidth, container.current.clientHeight)}
            offset={
              hoveredFrame == null
                ? null
                : new Vec2(
                    hoveredFrame.event.clientX - container.current.getBoundingClientRect().left,
                    hoveredFrame.event.clientY - container.current.getBoundingClientRect().top,
                  )
            }
            frame={hoveredFrame?.frame ?? null}
            formatValue={hoveredProfile.formatValue.bind(hoveredProfile)}
            totalWeight={hoveredProfile === profile ? totalWeight : hoveredProfile.getTotalNonIdleWeight()}
          />
        )}
      </div>
    )
  },
)

const getStyle = withTheme(theme =>
  StyleSheet.create({
    profileTableView: {
      background: theme.bgPrimaryColor,
      height: '100%',
      position: 'relative',
    },
    scrollView: {
      overflowY: 'auto',
      overflowX: 'hidden',
      flexGrow: 1,
      '::-webkit-scrollbar': {
        background: theme.bgPrimaryColor,
      },
      '::-webkit-scrollbar-thumb': {
        background: theme.fgSecondaryColor,
        borderRadius: 20,
        border: `3px solid ${theme.bgPrimaryColor}`,
        ':hover': {
          background: theme.fgPrimaryColor,
        },
      },
    },
    tableView: {
      width: '100%',
      fontSize: FontSize.LABEL,
      background: theme.bgPrimaryColor,
    },
    tableHeader: {
      borderBottom: `2px solid ${theme.bgSecondaryColor}`,
      textAlign: 'center',
      color: theme.fgPrimaryColor,
      userSelect: 'none',
    },
    sortIcon: {
      position: 'relative',
      top: 1,
      marginRight: Sizes.FRAME_HEIGHT / 4,
    },
    tableRow: {
      background: theme.bgPrimaryColor,
      height: Sizes.FRAME_HEIGHT,
    },
    tableRowEven: {
      background: theme.bgSecondaryColor,
    },
    tableRowSelected: {
      background: theme.selectionPrimaryColor,
      color: theme.altFgPrimaryColor,
    },
    numericHeader: {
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
    deltaCell: {
      width: '24ch',
      minWidth: '24ch',
    },
    shareDeltaCell: {
      width: '8ch',
      minWidth: '8ch',
    },
    deltaValue: {
      display: 'inline-block',
      width: '8ch',
      textAlign: 'right',
    },
    relativeDelta: {
      display: 'inline-block',
      width: '6ch',
      textAlign: 'left',
      whiteSpace: 'pre',
    },
    basisPointDelta: {
      display: 'inline-block',
      width: '8ch',
      textAlign: 'right',
      whiteSpace: 'pre',
    },
    percentText: {
      display: 'inline-block',
      minWidth: '6ch',
      textAlign: 'right',
    },
    textCell: {
      textOverflow: 'ellipsis',
      overflow: 'hidden',
      whiteSpace: 'nowrap',
      width: '100%',
      maxWidth: 0,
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
    matched: {
      borderBottom: `2px solid ${theme.fgPrimaryColor}`,
    },
    matchedSelected: {
      borderColor: theme.altFgPrimaryColor,
    },
    emptyState: {
      textAlign: 'center',
      fontWeight: 'bold',
    },
  }),
)

interface ProfileTableViewContainerProps {
  activeProfileState: ActiveProfileState
}

export const ProfileTableViewContainer = memo((ownProps: ProfileTableViewContainerProps) => {
  const tableData = useContext(SandwichViewContext)!
  const {activeProfileState} = ownProps
  const {profile} = activeProfileState
  if (!profile) throw new Error('profile missing')
  const tableSortMethod = useAtom(tableSortMethodAtom)
  const theme = useTheme()
  const selectedFrame = tableData.selectedFrame
  const frameToColorBucket = getFrameToColorBucket(profile)
  const currentColor = createGetCSSColorForFrame({theme, frameToColorBucket})
  const baseColor = profile.baseProfile && createGetCSSColorForFrame({theme, frameToColorBucket: getFrameToColorBucket(profile.baseProfile)})
  const getCSSColorForFrame = (frame: ProfileFrame) =>
    profile.getFrameOwner(frame) === profile ? currentColor(frame) : baseColor!(frame)

  const setSelectedFrame = useCallback((selectedFrame: ProfileFrame | null) => {
    profileGroupAtom.setSelectedFrame(selectedFrame)
  }, [])
  const searchIsActive = useAtom(searchIsActiveAtom)
  const searchQuery = useAtom(searchQueryAtom)

  return (
    <ProfileTableView
      tableData={tableData}
      profile={profile}
      selectedFrame={selectedFrame}
      getCSSColorForFrame={getCSSColorForFrame}
      sortMethod={tableSortMethod}
      setSelectedFrame={setSelectedFrame}
      setSortMethod={tableSortMethodAtom.set}
      searchIsActive={searchIsActive}
      searchQuery={searchQuery}
    />
  )
})
