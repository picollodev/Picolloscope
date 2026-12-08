import {h} from 'preact'
import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'preact/hooks'
import {css, StyleSheet} from 'aphrodite'
import {CallTreeNode, Profile, ProfileFrame} from '../lib/profile'
import {metadataFormattingAtom, profileGroupAtom, tableSortMethodAtom, searchIsActiveAtom, searchQueryAtom, hideNoiseAtom, diffViewAtom} from '../app-state'
import {exactMatchStrings, ProfileSearchResults} from '../lib/profile-search'
import {CallTreeViewState, getInitialCallTreeViewState, getProfileGroupToView, restoreCallTreeSelection} from '../app-state/profile-group'
import {useAtom} from '../lib/atom'
import {Vec2} from '../lib/math'
import {HighlightedText, ProfileTableView, ProfileTableHeader, useCopySelectedFrame, useFocusOnMount} from './profile-table-view'
import {ProfileValueCell} from './profile-weight-table'
import {useProfileTableData} from './profile-table-data'
import {ColorChit} from './color-chit'
import {createGetCSSColorForFrame, getFrameToColorBucket} from '../app-state/getters'
import {ScrollableListView} from './scrollable-list-view'
import {Hovertip} from './hovertip'
import {SearchView} from './search-view'
import {FontSize, Sizes, getTableScrollbarStyle} from './style'
import {useTheme, withTheme} from './themes/theme'

interface TreeRow {
  node: CallTreeNode
  profile: Profile
  depth: number
}

function isExpanded(node: CallTreeNode, expanded: Set<CallTreeNode>): boolean {
  return expanded.has(node) !== node.isRoot
}

// The roots carry their profile's formatting and label; descendants use existing nodes.
function CallTree({display, state}: {display: {roots: Profile[]; total: number}; state: CallTreeViewState}) {
  const {roots, total} = display
  const searchIsActive = useAtom(searchIsActiveAtom)
  const searchQuery = useAtom(searchQueryAtom)
  const filter = searchIsActive ? searchQuery : state.filter
  const theme = useTheme()
  const style = getStyle(theme)
  const colors = useMemo(() => new Map(roots.map(profile => [profile,
    createGetCSSColorForFrame({theme, frameToColorBucket: getFrameToColorBucket(profile)}),
  ])), [roots, theme])
  const formatting = useAtom(metadataFormattingAtom)
  const getMatch = useMemo(() => {
    if (!filter) return null
    if (searchIsActive) {
      const results = new Map(roots.map(profile => [profile, new ProfileSearchResults(profile, filter, formatting)]))
      return (profile: Profile, frame: ProfileFrame) => results.get(profile)!.getMatchForFrame(frame)
    }
    return (_profile: Profile, frame: ProfileFrame) => exactMatchStrings(frame.name, filter).length
      ? exactMatchStrings(frame.getDisplayName(formatting), filter) : null
  }, [roots, filter, formatting, searchIsActive])
  const container = useRef<HTMLDivElement>(null)
  useFocusOnMount(container, state.selected != null)
  useCopySelectedFrame(container, state.selected && !state.selected.isRoot ? state.selected.frame : null)
  const [hover, setHover] = useState<{row: TreeRow; offset: Vec2; element: HTMLDivElement} | null>(null)
  const hoverProfile = useRef(roots[0])
  if (hover) hoverProfile.current = hover.row.profile
  const {rows, retained} = useMemo(() => {
    const result: TreeRow[] = []
    const retained = new Set<CallTreeNode>()
    for (const profile of display.roots) {
      if (getMatch) {
        profile.forEachCallGrouped(node => {
          if (!getMatch(profile, node.frame)) return
          for (let parent: CallTreeNode | null = node; parent && !retained.has(parent); parent = parent.parent) {
            retained.add(parent)
          }
        }, () => {})
      }
      const node = profile.groupedCalltreeRoot
      if (filter && !retained.has(node)) continue
      result.push({node, profile, depth: 0})
      if (!filter && !isExpanded(node, state.expanded)) continue
      let depth = 1
      const included: boolean[] = []
      profile.forEachCallGrouped(node => {
        const include = !filter || retained.has(node)
        included.push(include)
        if (!include) return false
        result.push({node, profile, depth: depth++})
        return !!filter || isExpanded(node, state.expanded)
      }, () => { if (included.pop()) depth-- })
    }
    return {rows: result, retained}
  }, [display, state.expanded, filter, getMatch])
  const hasVisibleChildren = (node: CallTreeNode) => {
    for (const child of node.visibleChildren()) {
      if (!filter || retained.has(child)) return true
    }
    return false
  }
  const items = useMemo(() => rows.map(() => ({size: Sizes.FRAME_HEIGHT})), [rows])
  const selectedIndex = rows.findIndex(row => row.node === state.selected)
  const select = (node: CallTreeNode) => profileGroupAtom.setCallTreeViewState({...state, selected: node})
  const matches = useMemo(() => getMatch
    ? rows.filter(({profile, node}) => !node.isRoot && getMatch(profile, node.frame))
    : [], [rows, getMatch])
  const matchIndex = matches.findIndex(row => row.node === state.selected)
  const previousSearch = useRef<{filter: typeof filter; searchIsActive?: boolean}>({filter})
  useEffect(() => {
    const previous = previousSearch.current
    if (filter === previous.filter && searchIsActive === previous.searchIsActive) return

    if (previous.filter && !filter && state.selected) {
      const expanded = new Set(state.expanded)
      for (let node = state.selected.parent; node; node = node.parent) {
        if (node.isRoot) expanded.delete(node)
        else expanded.add(node)
      }
      profileGroupAtom.setCallTreeViewState({...state, filter: undefined, expanded})
    } else if (searchIsActive) {
      const selected = filter && (filter !== previous.filter || selectedIndex < 0)
        ? matches[0]?.node ?? null : state.selected
      if (selected !== state.selected || state.filter) {
        profileGroupAtom.setCallTreeViewState({...state, filter: undefined, selected})
      }
    }
    previousSearch.current = {filter, searchIsActive}
  }, [filter, searchIsActive, matches, selectedIndex, state])
  const selectMatch = (direction: number) => {
    if (!matches.length) return
    const index = matchIndex < 0 ? (direction > 0 ? 0 : matches.length - 1)
      : (matchIndex + direction + matches.length) % matches.length
    select(matches[index].node)
  }
  const toggle = (node: CallTreeNode) => {
    if (filter) return
    const expanded = new Set(state.expanded)
    if (expanded.has(node)) expanded.delete(node)
    else expanded.add(node)
    profileGroupAtom.setCallTreeViewState({...state, expanded, selected: node})
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const index = selectedIndex < 0 ? 0 : selectedIndex
    const row = rows[index]
    if (!row) return
    switch (event.key) {
      case 'ArrowDown': select(rows[Math.min(index + 1, rows.length - 1)].node); break
      case 'ArrowUp': select(rows[Math.max(index - 1, 0)].node); break
      case 'Home': select(rows[0].node); break
      case 'End': select(rows[rows.length - 1].node); break
      case 'ArrowRight':
        if (hasVisibleChildren(row.node)) {
          if (!filter && !isExpanded(row.node, state.expanded)) toggle(row.node)
          else select(rows[index + 1].node)
        }
        break
      case 'ArrowLeft':
        if (!filter && isExpanded(row.node, state.expanded)) toggle(row.node)
        else {
          let parent = row.node.parent
          while (parent && !rows.some(row => row.node === parent)) parent = parent.parent
          if (parent) select(parent)
        }
        break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  return (
    <div className={css(style.tree)} ref={container} role='tree' aria-label='Call tree' tabIndex={0}
      aria-activedescendant={selectedIndex < 0 ? undefined : `call-tree-row-${selectedIndex}`} onKeyDown={onKeyDown}>
      <ScrollableListView axis='y' items={items} className={css(style.scroll, getTableScrollbarStyle(theme))}
        indexInView={selectedIndex < 0 ? null : selectedIndex}
        renderItems={(first, last) => (
          <div style={{width: 'max-content', minWidth: '100%'}}>
            {rows.slice(first, last + 1).map((row, offset) => {
              const {node, profile, depth} = row
              const expanded = !!filter || isExpanded(node, state.expanded)
              const hasChildren = hasVisibleChildren(node)
              const name = depth === 0 ? profile.displayName : node.frame.getDisplayName(formatting)
              const ranges = depth > 0 ? getMatch?.(profile, node.frame) : null
              const weight = depth === 0 ? profile.getTotalNonIdleWeight() : node.totalWeight
              const selfWeight = depth === 0 ? profile.getNonIdleRootSelfWeight() : node.selfWeight
              return (
                <div id={`call-tree-row-${first + offset}`} key={first + offset} role='treeitem'
                  aria-level={depth + 1} aria-selected={state.selected === node}
                  aria-expanded={hasChildren ? expanded : undefined}
                  className={css(style.row, (first + offset) % 2 === 0 && style.rowEven, state.selected === node && style.selected)}
                  style={{paddingLeft: depth * Sizes.FRAME_HEIGHT}}
                  onClick={() => {select(node); container.current?.focus({preventScroll: true})}}
                  onMouseMove={event => {
                    const bounds = container.current!.getBoundingClientRect()
                    setHover({
                      row,
                      offset: new Vec2(event.clientX - bounds.left, event.clientY - bounds.top),
                      element: event.currentTarget,
                    })
                  }} onMouseLeave={() => setHover(null)}>
                  <button className={css(style.disclosure)} tabIndex={-1} disabled={!hasChildren || !!filter}
                    aria-label={expanded ? 'Collapse' : 'Expand'}
                    onClick={event => {event.stopPropagation(); toggle(node); container.current?.focus({preventScroll: true})}}>
                    {hasChildren ? expanded ? '▾' : '▸' : ''}
                  </button>
                  <ProfileValueCell inlineCell formatter={profile} weight={weight} total={total}
                    barShare={weight ? 100 * selfWeight / weight : 0} />
                  {depth > 0 && <ColorChit color={colors.get(profile)!(node.frame)} />}
                  <span>
                    {ranges ? <HighlightedText text={name} ranges={ranges.length ? ranges : [[0, name.length]]}
                      selected={state.selected === node} /> : name}
                  </span>
                </div>
              )
            })}
          </div>
        )} />
      <SearchView numResults={matches.length} resultIndex={matchIndex < 0 ? null : matchIndex}
        selectNext={() => selectMatch(1)} selectPrev={() => selectMatch(-1)} />
      {container.current && <Hovertip
        containerSize={new Vec2(container.current.clientWidth, container.current.clientHeight)}
        offset={hover?.offset ?? null} frame={hover && hover.row.depth > 0 ? hover.row.node.frame : null}
        anchorRow={hover?.element}
        node={hover?.row.node} totalWeight={total}
        formatter={hoverProfile.current} />}
    </div>
  )
}

function SubtreeTable({profile, source, total, onMiddleClick}: {profile: Profile; source: Profile; total: number; onMiddleClick: (frame: ProfileFrame) => void}) {
  const theme = useTheme()
  const formatting = useAtom(metadataFormattingAtom)
  const sortMethod = useAtom(tableSortMethodAtom)
  const searchQuery = useAtom(searchQueryAtom)
  const searchIsActive = useAtom(searchIsActiveAtom)
  const searchResults = useMemo(() => searchIsActive && searchQuery
    ? new ProfileSearchResults(profile, searchQuery, formatting) : null,
    [profile, searchQuery, searchIsActive, formatting])
  const tableData = useProfileTableData(profile, sortMethod, formatting, searchResults, false, total)
  const [selection, setSelection] = useState<{profile: Profile; frame: ProfileFrame | null} | null>(null)
  return <ProfileTableView profile={profile} tableData={tableData} totalWeight={total}
    selectedFrame={selection?.profile === profile ? selection.frame : null}
    setSelectedFrame={frame => setSelection({profile, frame})}
    onMiddleClick={onMiddleClick}
    getAllInstancesFrame={frame => source.getOrCreateProfileFrame(frame.key)}
    getCSSColorForFrame={createGetCSSColorForFrame({theme, frameToColorBucket: getFrameToColorBucket(source)})}
    sortMethod={sortMethod} setSortMethod={tableSortMethodAtom.set}
    searchQuery={searchQuery} searchIsActive={searchIsActive} />
}

export function CallTreeView() {
  const showDiff = useAtom(diffViewAtom)
  const hideNoise = useAtom(hideNoiseAtom)
  const stateGroup = useAtom(profileGroupAtom)!
  const group = getProfileGroupToView(stateGroup, showDiff)!
  const displayProfile = group.activeProfile!.profile
  const {threads} = group.threadSelection
  const groupByThreads = threads.length > 1 && stateGroup.groupCallTreeByThreads
  const roots = useMemo(() => groupByThreads ? threads.map(group.projectProfile) : [displayProfile],
    [groupByThreads, threads, group.projectProfile, displayProfile])
  const display = useMemo(() => {
    const total = roots.reduce((sum, profile) => sum + profile.getTotalNonIdleWeight(), 0)
    for (const profile of roots) profile.updateDisplayVisibility(hideNoise, total)
    return {roots, total}
  }, [roots, hideNoise])
  const initialState = useMemo(() => getInitialCallTreeViewState(roots[0]), [roots])
  const storedState = group.callTreeViewState ?? initialState
  const originalFrameCount = group.source.metadata.frames.length
  const restoredState = useMemo(() => restoreCallTreeSelection(storedState, display.roots, originalFrameCount),
    [storedState, display, originalFrameCount])
  const selection = useMemo(() => {
    const node = restoredState.selected
    if (!node) return null
    let root = node
    while (root.parent) root = root.parent
    const source = roots.find(profile => profile.groupedCalltreeRoot === root)
    return source ? {node, root, source} : {node: initialState.selected!, root: roots[0].groupedCalltreeRoot, source: roots[0]}
  }, [restoredState.selected, roots, initialState])
  const state = useMemo(() => restoredState.selected !== (selection?.node ?? null)
    ? {...initialState, filter: restoredState.filter} : restoredState, [restoredState, selection, initialState])
  useLayoutEffect(() => {
    if (state !== storedState) profileGroupAtom.setCallTreeViewState(state)
  }, [state, storedState])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (searchIsActiveAtom.get() || state.filter) {
          searchIsActiveAtom.set(false)
          profileGroupAtom.setCallTreeViewState({...state, filter: undefined})
        } else {
          profileGroupAtom.setCallTreeViewState({...state, selected: null})
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state])
  const subtree = useMemo(() => {
    if (!selection) return null
    const {node, root, source} = selection
    return {source, profile: source.getProfileForSubtrees(node === root ? node.children : [node])}
  }, [selection])
  const filterByFrame = (frame: ProfileFrame) => {
    searchIsActiveAtom.set(false)
    searchQueryAtom.set(frame.name)
    let selected: CallTreeNode | null = null
    for (const root of roots) {
      root.forEachCallGrouped(node => {
        if (!selected && exactMatchStrings(node.frame.name, frame.name).length) selected = node
      }, () => {})
      if (selected) break
    }
    profileGroupAtom.setCallTreeViewState({...state, filter: frame.name, selected})
  }
  const style = getStyle(useTheme())
  return (
    <div className={css(style.view)}>
      <div className={css(style.panes)}>
        <div className={css(style.treePane)}>
          <ProfileTableHeader>
            <th>
              {threads.length > 1 && <label className={css(style.controls)}>
                <input className={css(style.checkbox)} type='checkbox' checked={groupByThreads}
                  onChange={event => profileGroupAtom.setGroupCallTreeByThreads(event.currentTarget.checked)} />
                <span>Group by threads</span>
              </label>}
            </th>
          </ProfileTableHeader>
          <CallTree display={display} state={state} />
        </div>
        {subtree && <div className={css(style.tablePane)}>
          <SubtreeTable profile={subtree.profile} source={subtree.source} total={display.total} onMiddleClick={filterByFrame} />
        </div>}
      </div>
    </div>
  )
}

const getStyle = withTheme(theme => StyleSheet.create({
  view: {height: '100%', display: 'flex', flexDirection: 'column', color: theme.fgPrimaryColor, background: theme.bgPrimaryColor, fontSize: FontSize.LABEL},
  controls: {display: 'inline-flex', alignItems: 'center', verticalAlign: 'middle', gap: 6, whiteSpace: 'nowrap'},
  checkbox: {margin: 0},
  panes: {display: 'flex', flex: 1, minHeight: 0, minWidth: 0},
  treePane: {display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0},
  tablePane: {flex: 1, minWidth: 0, borderLeft: `1px solid ${theme.fgSecondaryColor}`},
  tree: {position: 'relative', flex: 1, minHeight: 0, minWidth: 0, outline: 'none'},
  scroll: {height: '100%', overflow: 'auto'},
  row: {height: Sizes.FRAME_HEIGHT, lineHeight: `${Sizes.FRAME_HEIGHT}px`, whiteSpace: 'nowrap', boxSizing: 'border-box', paddingRight: 12},
  rowEven: {background: theme.bgSecondaryColor},
  selected: {background: theme.selectionPrimaryColor, color: theme.altFgPrimaryColor},
  disclosure: {display: 'inline-block', verticalAlign: 'top', lineHeight: `${Sizes.FRAME_HEIGHT}px`, width: Sizes.FRAME_HEIGHT, height: Sizes.FRAME_HEIGHT, padding: 0, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer'},
}))
