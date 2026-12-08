import {Profile} from '../lib/profile'
import {h, JSX, ComponentChild, Ref} from 'preact'
import {useCallback, useState, useMemo, useEffect, useLayoutEffect, useRef} from 'preact/hooks'
import {StyleSheet, css} from 'aphrodite'
import {ZIndex, Sizes, FontSize} from './style'
import {fuzzyMatchStrings} from '../lib/fuzzy-find'
import {sortBy} from '../lib/utils'
import {useTheme, withTheme} from './themes/theme'
import {showTimeAtom} from '../app-state'
import {useAtom} from '../lib/atom'

enum SortField {
  NAME = 'name',
  WEIGHT = 'weight',
  INDEX = 'index',
}

enum SortDirection {
  ASCENDING = 'ascending',
  DESCENDING = 'descending',
}

interface SortMethod {
  field: SortField
  direction: SortDirection
}

interface ProfileSelectRowProps {
  selectThread: (tid: string, ctrlKey: boolean) => void
  showCheckboxes: boolean
  setHoveredProfileIndex: (profileIndex: number) => void
  profile: Profile
  matchedRanges: [number, number][]
  hovered: boolean
  selected: boolean
  indexInProfileGroup: number
  indexInFilteredListView: number
  nodeRef?: Ref<HTMLTableRowElement>
}

function highlightRanges(text: string, ranges: [number, number][], highlightedClassName: string): JSX.Element {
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

function SortIcon({activeDirection}: {activeDirection: SortDirection | null}) {
  const theme = useTheme()
  const style = getStyle(theme)

  const upFill = activeDirection === SortDirection.ASCENDING ? theme.fgPrimaryColor : theme.fgSecondaryColor
  const downFill = activeDirection === SortDirection.DESCENDING ? theme.fgPrimaryColor : theme.fgSecondaryColor

  return (
    <svg width="8" height="10" viewBox="0 0 8 10" fill="none" xmlns="http://www.w3.org/2000/svg" className={css(style.sortIcon)}>
      <path d="M0 4L4 0L8 4H0Z" fill={upFill} />
      <path d="M0 4L4 0L8 4H0Z" transform="translate(0 10) scale(1 -1)" fill={downFill} />
    </svg>
  )
}

function ProfileSelectRow({
  selectThread,
  showCheckboxes,
  setHoveredProfileIndex,
  profile,
  selected,
  hovered,
  nodeRef,
  indexInProfileGroup,
  matchedRanges,
  indexInFilteredListView,
}: ProfileSelectRowProps) {
  const style = getStyle(useTheme())
  const showTime = useAtom(showTimeAtom)

  const onMouseEnter = useCallback(
    () => {
      setHoveredProfileIndex(indexInProfileGroup)
    },
    [setHoveredProfileIndex, indexInProfileGroup],
  )

  const name = profile.displayName
  const weight = profile.getTotalNonIdleWeight()

  const highlightedClassName = css(style.highlighted)
  const highlighted = useMemo(() => {
    const result = highlightRanges(name, matchedRanges, highlightedClassName)
    return result
  }, [name, matchedRanges, highlightedClassName])

  return (
    <tr
      ref={nodeRef}
      onClick={event => selectThread(profile.tid, event.ctrlKey)}
      onMouseEnter={onMouseEnter}
      title={name}
      className={css(
        style.profileRow,
        indexInFilteredListView % 2 === 0 && style.profileRowEven,
        hovered && style.profileRowHovered,
      )}
    >
      <td className={css(style.indexCell)}>
        <input type={showCheckboxes ? 'checkbox' : 'radio'} className={css(style.threadIndicator)}
          aria-hidden='true' tabIndex={-1} checked={selected} readOnly />
        {indexInProfileGroup + 1}
      </td>
      <td className={css(style.nameCell)}>{highlighted}</td>
      {showTime && <td className={css(style.weightCell)}>{profile.formatValue(weight)}</td>}
    </tr>
  )
}

interface ProfileSelectProps {
  className: string
  setSelectedThreadIds: (ids: ReadonlySet<string>) => void
  selectedThreadIds: ReadonlySet<string>
  profiles: Profile[]
  children: (open: (event: MouseEvent | KeyboardEvent) => void) => ComponentChild
}

const closeDelayMs = 500
const fadeDurationMs = 1000

function stopPropagation(ev: Event) {
  ev.stopPropagation()
}

interface FilteredProfile {
  indexInProfileGroup: number
  profile: Profile
  matchedRanges: [number, number][]
  score: number
}

function getSortedFilteredProfiles(profiles: Profile[], filterText: string, sortMethod: SortMethod): FilteredProfile[] {
  const filtered: FilteredProfile[] = []
  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i]
    const match = fuzzyMatchStrings(profile.displayName, filterText)
    if (!match) continue
    filtered.push({
      indexInProfileGroup: i,
      profile,
      ...match,
    })
  }

  // Apply sorting
  if (sortMethod.field === SortField.NAME) {
    filtered.sort((a, b) => {
      const nameA = a.profile.displayName.toLowerCase()
      const nameB = b.profile.displayName.toLowerCase()
      if (sortMethod.direction === SortDirection.ASCENDING) {
        return nameA.localeCompare(nameB)
      } else {
        return nameB.localeCompare(nameA)
      }
    })
  } else if (sortMethod.field === SortField.WEIGHT) {
    sortBy(filtered, p =>
      sortMethod.direction === SortDirection.ASCENDING ? p.profile.getTotalNonIdleWeight() : -p.profile.getTotalNonIdleWeight(),
    )
  } else if (sortMethod.field === SortField.INDEX) {
    sortBy(filtered, p => (sortMethod.direction === SortDirection.ASCENDING ? p.indexInProfileGroup : -p.indexInProfileGroup))
  } else {
    // Default to fuzzy search score
    sortBy(filtered, p => -p.score)
  }

  return filtered
}

export function ProfileSelect({className, profiles, selectedThreadIds, setSelectedThreadIds, children}: ProfileSelectProps) {
  const style = getStyle(useTheme())
  const [visible, setVisible] = useState(false)
  const [ctrlHeld, setCtrlHeld] = useState(false)
  const [fading, setFading] = useState(false)
  const closeTimer = useRef<number | undefined>(undefined)
  const showCheckboxes = ctrlHeld || selectedThreadIds.size > 1
  const allSelected = selectedThreadIds.size === profiles.length

  const clearCloseTimer = useCallback(() => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = undefined
  }, [])
  useEffect(() => clearCloseTimer, [clearCloseTimer])

  const cancelClose = useCallback(() => {
    clearCloseTimer()
    setFading(false)
  }, [clearCloseTimer])

  const close = useCallback(() => {
    cancelClose()
    setVisible(false)
  }, [cancelClose])

  const open = useCallback((event: MouseEvent | KeyboardEvent) => {
    cancelClose()
    setCtrlHeld(event.ctrlKey)
    setVisible(true)
  }, [cancelClose])

  const scheduleClose = () => {
    if (!visible || closeTimer.current !== undefined) return
    setFading(true)
    closeTimer.current = window.setTimeout(close, closeDelayMs + fadeDurationMs)
  }

  useEffect(() => {
    const onKeyPress = (event: KeyboardEvent) => {
      if (event.key === 'p') {
        event.preventDefault()
        open(event)
      }
    }
    window.addEventListener('keypress', onKeyPress)
    return () => window.removeEventListener('keypress', onKeyPress)
  }, [open])

  useLayoutEffect(() => {
    if (!visible) return
    // Capture keys before the filter input stops propagation.
    const updateCtrl = (event: KeyboardEvent) => setCtrlHeld(event.ctrlKey)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        return
      }
      updateCtrl(event)
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', updateCtrl, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', updateCtrl, true)
    }
  }, [close, visible])

  const [filterText, setFilterText] = useState('')
  const [sortMethod, setSortMethod] = useState<SortMethod>({
    field: SortField.INDEX,
    direction: SortDirection.ASCENDING,
  })

  const onFilterTextChange = useCallback(
    (ev: Event) => {
      const value = (ev.target as HTMLInputElement).value
      setFilterText(value)
    },
    [setFilterText],
  )

  const focusFilterInput = useCallback(
    (node: HTMLInputElement | null) => {
      if (node) {
        if (visible) {
          node.select()
        } else {
          node.blur()
        }
      }
    },
    [visible],
  )

  const onSortClick = useCallback(
    (field: SortField, ev: MouseEvent) => {
      ev.preventDefault()
      ev.stopPropagation()

      if (sortMethod.field === field) {
        // Toggle direction
        setSortMethod({
          field,
          direction: sortMethod.direction === SortDirection.ASCENDING ? SortDirection.DESCENDING : SortDirection.ASCENDING,
        })
      } else {
        // Set new field with default direction
        const direction = field === SortField.NAME || field === SortField.INDEX ? SortDirection.ASCENDING : SortDirection.DESCENDING
        setSortMethod({field, direction})
      }
    },
    [sortMethod, setSortMethod],
  )

  const filteredProfiles = useMemo(() => {
    return getSortedFilteredProfiles(profiles, filterText, sortMethod)
  }, [profiles, filterText, sortMethod])
  const firstSelectedThread = filteredProfiles.find(({profile}) => selectedThreadIds.has(profile.tid))

  const selectThread = useCallback((tid: string, ctrlKey: boolean) => {
    if (!ctrlKey && selectedThreadIds.size <= 1) {
      setSelectedThreadIds(new Set([tid]))
      return
    }
    const ids = new Set(selectedThreadIds)
    if (!ids.delete(tid)) ids.add(tid)
    setSelectedThreadIds(ids)
  }, [selectedThreadIds, setSelectedThreadIds])

  const [hoveredProfileIndex, setHoveredProfileIndex] = useState<number | null>(0)

  const selectedNodeRef = useRef<HTMLTableRowElement | null>(null)
  useEffect(() => {
    if (visible) {
      // Whenever the profile select becomes visible...

      // Clear any hovered element
      setHoveredProfileIndex(null)

      // And scroll the selected profile into view, if possible
      if (selectedNodeRef.current !== null) {
        selectedNodeRef.current.scrollIntoView({
          behavior: 'auto',
          block: 'nearest',
          inline: 'nearest',
        })
      }
    }
  }, [visible])

  // TODO(jlfwong): Hi-jacking the behavior of enter and the arrow keys won't
  // work well for some composition methods (e.g. a Chinese character
  // composition keyboard input method).
  const onFilterKeyUp = useCallback(
    (ev: KeyboardEvent) => {
      // Prevent the key-press from propagating to other keyboard shortcut
      // handlers in other components.
      ev.stopPropagation()

      let newHoveredIndexInFilteredList: number | null = null

      switch (ev.key) {
        case 'Enter': {
          const row = filteredProfiles.find(p => p.indexInProfileGroup === hoveredProfileIndex)
          if (row) selectThread(row.profile.tid, ev.ctrlKey)
          break
        }
        case 'ArrowDown': {
          ev.preventDefault()
          newHoveredIndexInFilteredList = 0
          if (hoveredProfileIndex != null) {
            const indexInFilteredList = filteredProfiles.findIndex(p => p.indexInProfileGroup === hoveredProfileIndex)
            if (indexInFilteredList !== -1) {
              newHoveredIndexInFilteredList = indexInFilteredList + 1
            }
          }
          break
        }
        case 'ArrowUp': {
          ev.preventDefault()
          newHoveredIndexInFilteredList = filteredProfiles.length - 1
          if (hoveredProfileIndex != null) {
            const indexInFilteredList = filteredProfiles.findIndex(p => p.indexInProfileGroup === hoveredProfileIndex)
            if (indexInFilteredList !== -1) {
              newHoveredIndexInFilteredList = indexInFilteredList - 1
            }
          }
          break
        }
      }

      if (
        newHoveredIndexInFilteredList != null &&
        newHoveredIndexInFilteredList >= 0 &&
        newHoveredIndexInFilteredList < filteredProfiles.length
      ) {
        const indexInProfileGroup = filteredProfiles[newHoveredIndexInFilteredList].indexInProfileGroup
        setHoveredProfileIndex(indexInProfileGroup)
        setPendingForcedScroll(true)
      }
    },
    [hoveredProfileIndex, filteredProfiles, selectThread],
  )

  const [pendingForcedScroll, setPendingForcedScroll] = useState(false)
  useEffect(() => {
    // Whenever the list of filtered profiles changes, set the first element hovered.
    setHoveredProfileIndex(filteredProfiles[0]?.indexInProfileGroup ?? null)
    setPendingForcedScroll(filteredProfiles.length > 0)
  }, [setHoveredProfileIndex, filteredProfiles])

  const hoveredNodeRef = useCallback(
    (hoveredNode: HTMLTableRowElement | null) => {
      if (pendingForcedScroll && hoveredNode) {
        hoveredNode.scrollIntoView({
          behavior: 'auto',
          block: 'nearest',
          inline: 'nearest',
        })
        setPendingForcedScroll(false)
      }
    },
    [pendingForcedScroll, setPendingForcedScroll],
  )

  const selectedHoveredRef = useCallback(
    (node: HTMLTableRowElement | null) => {
      selectedNodeRef.current = node
      hoveredNodeRef(node)
    },
    [selectedNodeRef, hoveredNodeRef],
  )

  const onNameClick = useCallback((ev: MouseEvent) => onSortClick(SortField.NAME, ev), [onSortClick])

  const onWeightClick = useCallback((ev: MouseEvent) => onSortClick(SortField.WEIGHT, ev), [onSortClick])

  const onIndexClick = useCallback((ev: MouseEvent) => onSortClick(SortField.INDEX, ev), [onSortClick])

  // We allow ProfileSelect to be aware of its own visibility in order to retain
  // its scroll offset state between times when it's hidden & shown, and also to
  // scroll the selected node into view once it becomes shown again after the
  // selected profile has changed.
  const dropdown = (
    <div className={css(style.profileSelectOuter, fading && style.fading)} style={{display: visible ? 'flex' : 'none'}}>
      <div className={css(style.caret)} />
      <div className={css(style.profileSelectBox)}>
        {/* We stop event propagation for key events on the input to prevent
            this from triggering keyboard shortcuts. */}
        <div className={css(style.filterInputContainer)}>
          <input
            type="text"
            className={css(style.filterInput)}
            ref={focusFilterInput}
            placeholder={'Filter...'}
            value={filterText}
            onInput={onFilterTextChange}
            onKeyDown={onFilterKeyUp}
            onKeyUp={stopPropagation}
            onKeyPress={stopPropagation}
          />
          <button type='button' className={css(style.selectThreads)}
            onClick={() => setSelectedThreadIds(new Set(allSelected ? [] : profiles.map(profile => profile.tid)))}>
            <span className={css(style.selectThreadsLabel, allSelected && style.hiddenLabel)}>Select all</span>
            <span className={css(style.selectThreadsLabel, !allSelected && style.hiddenLabel)}>Select none</span>
          </button>
        </div>
        <div className={css(style.profileSelectScrolling)}>
          <table className={css(style.tableView)}>
            <thead className={css(style.tableHeader)}>
              <tr>
                <th className={css(style.indexHeaderCell)} onClick={onIndexClick}>
                  <SortIcon activeDirection={sortMethod.field === SortField.INDEX ? sortMethod.direction : null} />#
                </th>
                <th className={css(style.nameHeaderCell)} onClick={onNameClick}>
                  <SortIcon activeDirection={sortMethod.field === SortField.NAME ? sortMethod.direction : null} />
                  Name
                </th>
                <th className={css(style.weightHeaderCell)} onClick={onWeightClick}>
                  <SortIcon activeDirection={sortMethod.field === SortField.WEIGHT ? sortMethod.direction : null} />
                  Total Weight
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredProfiles.map(({profile, matchedRanges, indexInProfileGroup}, indexInList) => {
                let ref: Ref<HTMLTableRowElement> | undefined = undefined
                const selected = firstSelectedThread?.indexInProfileGroup === indexInProfileGroup
                const hovered = indexInProfileGroup === hoveredProfileIndex
                if (selected && hovered) {
                  ref = selectedHoveredRef
                } else if (selected) {
                  ref = selectedNodeRef
                } else if (hovered) {
                  ref = hoveredNodeRef
                }
                return (
                  <ProfileSelectRow
                    key={profile.tid}
                    setHoveredProfileIndex={setHoveredProfileIndex}
                    indexInProfileGroup={indexInProfileGroup}
                    indexInFilteredListView={indexInList}
                    hovered={indexInProfileGroup == hoveredProfileIndex}
                    selected={selectedThreadIds.has(profile.tid)}
                    profile={profile}
                    nodeRef={ref}
                    matchedRanges={matchedRanges}
                    selectThread={selectThread}
                    showCheckboxes={showCheckboxes}
                  />
                )
              })}
              {filteredProfiles.length === 0 ? (
                <tr>
                  <td colSpan={3} className={css(style.noResultsRow)}>
                    No results match filter "{filterText}"
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )

  return (
    <div className={className} onMouseEnter={cancelClose} onMouseLeave={scheduleClose}>
      {children(open)}
      {dropdown}
    </div>
  )
}

const paddingHeight = 10

const getStyle = withTheme(theme =>
  StyleSheet.create({
    filterInputContainer: {
      display: 'flex',
      gap: 5,
      padding: 5,
      alignItems: 'stretch',
    },
    filterInput: {
      flex: 1,
      color: theme.altFgPrimaryColor,
      background: theme.altBgSecondaryColor,
      borderRadius: 5,
      padding: 5,
      border: 'none',
      ':focus': {
        outline: 'none',
      },
      '::selection': {
        color: theme.altFgPrimaryColor,
        background: theme.selectionPrimaryColor,
      },
    },
    selectThreads: {
      display: 'grid',
      color: theme.altFgPrimaryColor,
      background: theme.altBgSecondaryColor,
      borderRadius: 5,
      border: 'none',
      padding: '4px 8px',
      cursor: 'pointer',
    },
    selectThreadsLabel: {
      gridArea: '1 / 1',
      whiteSpace: 'nowrap',
    },
    hiddenLabel: {
      visibility: 'hidden',
    },
    caret: {
      width: 0,
      height: 0,
      borderLeft: '5px solid transparent',
      borderRight: '5px solid transparent',
      borderBottom: '5px solid black',
    },
    highlighted: {
      background: theme.selectionSecondaryColor,
    },
    padding: {
      height: paddingHeight,
      background: theme.altBgPrimaryColor,
    },
    tableView: {
      width: '100%',
      fontSize: FontSize.LABEL,
      background: theme.altBgPrimaryColor,
      borderCollapse: 'collapse',
    },
    tableHeader: {
      borderBottom: `2px solid ${theme.altBgSecondaryColor}`,
      textAlign: 'left',
      color: theme.altFgPrimaryColor,
      userSelect: 'none',
    },
    indexHeaderCell: {
      cursor: 'pointer',
      padding: '8px 10px',
      textAlign: 'right',
      fontWeight: 'bold',
      width: '20px',
    },
    nameHeaderCell: {
      cursor: 'pointer',
      padding: '8px 10px',
      textAlign: 'left',
      fontWeight: 'bold',
    },
    weightHeaderCell: {
      cursor: 'pointer',
      padding: '8px 10px',
      textAlign: 'right',
      fontWeight: 'bold',
      width: '150px',
    },
    sortIcon: {
      position: 'relative',
      top: 1,
      marginRight: 4,
    },
    profileRow: {
      height: Sizes.FRAME_HEIGHT - 2,
      background: theme.altBgPrimaryColor,
      cursor: 'pointer',
    },
    profileRowHovered: {
      background: theme.selectionPrimaryColor,
    },
    profileRowEven: {
      background: theme.altBgSecondaryColor,
    },
    indexCell: {
      padding: '4px 10px',
      textAlign: 'right',
      whiteSpace: 'nowrap',
      width: '20px',
      fontFamily: 'monospace',
      color: theme.altFgSecondaryColor,
    },
    threadIndicator: {
      width: 13,
      height: 13,
      boxSizing: 'border-box',
      margin: '0 6px 0 0',
      verticalAlign: 'middle',
      pointerEvents: 'none',
    },
    nameCell: {
      padding: '4px 10px',
      textAlign: 'left',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      maxWidth: '300px',
    },
    weightCell: {
      padding: '4px 10px',
      textAlign: 'right',
      whiteSpace: 'nowrap',
      width: '150px',
      fontFamily: 'monospace',
    },
    noResultsRow: {
      padding: '20px',
      textAlign: 'center',
      color: theme.altFgSecondaryColor,
      fontStyle: 'italic',
    },
    profileSelectScrolling: {
      maxHeight: `min(calc(100vh - ${Sizes.TOOLBAR_HEIGHT - 2 * paddingHeight}px), ${20 * Sizes.FRAME_HEIGHT}px)`,
      overflow: 'auto',
      '::-webkit-scrollbar': {
        background: theme.altBgPrimaryColor,
      },
      '::-webkit-scrollbar-thumb': {
        background: theme.altFgSecondaryColor,
        borderRadius: 20,
        border: `3px solid ${theme.altBgPrimaryColor}`,
        ':hover': {
          background: theme.altBgPrimaryColor,
        },
      },
    },
    profileSelectBox: {
      width: '100%',
      paddingBottom: 10,
      background: theme.altBgPrimaryColor,
      color: theme.altFgPrimaryColor,
    },
    profileSelectOuter: {
      width: '100%',
      maxWidth: 600,
      margin: '0 auto',
      position: 'relative',
      zIndex: ZIndex.PROFILE_SELECT,
      alignItems: 'center',
      flexDirection: 'column',
    },
    fading: {
      opacity: 0,
      transition: `opacity ${fadeDurationMs}ms linear ${closeDelayMs}ms`,
    },
    profileIndex: {
      textAlign: 'right',
      display: 'inline-block',
      color: theme.altFgSecondaryColor,
    },
    profileIndexSelected: {
      color: theme.altFgPrimaryColor,
    },
  }),
)
