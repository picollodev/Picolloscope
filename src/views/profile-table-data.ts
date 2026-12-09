import {useMemo} from 'preact/hooks'
import {Profile, ProfileFrame, ProfileKind, FrameComparisonStatus} from '../lib/profile'
import {ProfileSearchResults} from '../lib/profile-search'
import {MetadataFormatting} from '../lib/metadata-formatting'
import {SortMethod, SortField, SortDirection, hideNoiseAtom, diffViewAtom} from '../app-state'
import {useAtom} from '../lib/atom'
import {sortBy} from '../lib/utils'

export interface ProfileTableRow {
  current?: ProfileFrame
  base?: ProfileFrame
}

export function useProfileTableData(profile: Profile, tableSortMethod: SortMethod, metadataFormatting: MetadataFormatting, profileSearchResults: ProfileSearchResults | null, includeRootRow = true, totalWeight = profile.getTotalNonIdleWeight(), selectedFrame?: ProfileFrame, allowDiff = true) {
  const hideNoise = useAtom(hideNoiseAtom)
  const diffView = useAtom(diffViewAtom)
  const showDiff = allowDiff && diffView && !!profile.frameMatches
  const baseProfile = showDiff ? profile.baseProfile : undefined
  const baseSearchResults = useMemo(() => baseProfile && profileSearchResults
    ? new ProfileSearchResults(baseProfile, profileSearchResults.searchQuery, metadataFormatting) : null,
    [baseProfile, profileSearchResults, metadataFormatting])
  const getSearchMatchForFrame = useMemo(() => (frame: ProfileFrame) =>
    profileSearchResults?.getMatchForFrame(frame) ?? baseSearchResults?.getMatchForFrame(frame) ?? null,
    [profileSearchResults, baseSearchResults])

  useMemo(() => {
    profile.updateDisplayVisibility(hideNoise, totalWeight)
    baseProfile?.updateDisplayVisibility(hideNoise, baseProfile.getTotalNonIdleWeight())
  }, [profile, baseProfile, hideNoise, totalWeight])
  const reveal = selectedFrame?.hidden ? selectedFrame : null

  const rowList = useMemo(() => {
    const rows: ProfileTableRow[] = []
    const addRow = (row: ProfileTableRow) => {
      if ((!row.current || row.current.hidden) && (!row.base || row.base.hidden) && row.current !== reveal && row.base !== reveal) return
      const frame = row.current ?? row.base!
      if (profileSearchResults && !getSearchMatchForFrame(frame)) return
      rows.push(row)
    }
    if (showDiff) {
      for (const entries of profile.frameMatches!.values()) {
        for (const {frame} of entries) {
          const status = frame.comparisonStatus! * profile.matchingDirection
          if (status === FrameComparisonStatus.Matched) {
            addRow(profile.matchingDirection === 1
              ? {current: frame, base: frame.matchingFrame}
              : {current: frame.matchingFrame, base: frame})
          } else {
            addRow(status === FrameComparisonStatus.New ? {current: frame} : {base: frame})
          }
        }
      }
    } else {
      profile.forEachFrame(frame => addRow({current: frame}))
    }

    if (includeRootRow) {
      const makeRoot = (source: Profile, epsilon = 0) => {
        if (source.kind === ProfileKind.Subprofile && !source.groupedCalltreeRoot.children.length) return undefined
        let selfWeight = 0
        source.forEachFrame(frame => { selfWeight += frame.selfWeight })
        const root = new ProfileFrame(-1, {name: '(root)'})
        const total = source.getTotalNonIdleWeight()
        root.addToTotalWeight(total)
        root.addToSelfWeight(total - selfWeight - epsilon)
        return root
      }
      const current = makeRoot(profile, 0.000000001)
      const base = baseProfile && makeRoot(baseProfile)
      if (current || base) rows.push({current, base})
    }

    switch (tableSortMethod.field) {
      case SortField.SYMBOL_NAME:
        sortBy(rows, row => (row.current ?? row.base!).getDisplayName(metadataFormatting).toLowerCase())
        break
      case SortField.SELF:
        sortBy(rows, row => row.current?.selfWeight ?? 0)
        break
      case SortField.TOTAL:
        sortBy(rows, row => row.current?.totalWeight ?? 0)
        break
      case SortField.SELF_DELTA:
        sortBy(rows, row => showDiff
          ? Math.abs(profile.getWeightShareBasisPointDelta(row.current?.selfWeight ?? 0, row.base?.selfWeight ?? 0))
          : row.current?.selfWeight ?? 0)
        break
      case SortField.TOTAL_DELTA:
        sortBy(rows, row => showDiff
          ? Math.abs(profile.getWeightShareBasisPointDelta(row.current?.totalWeight ?? 0, row.base?.totalWeight ?? 0))
          : row.current?.totalWeight ?? 0)
        break
    }
    if (tableSortMethod.direction === SortDirection.DESCENDING) rows.reverse()
    return rows
  }, [profile, baseProfile, profileSearchResults, getSearchMatchForFrame, tableSortMethod, metadataFormatting, includeRootRow, hideNoise, totalWeight, showDiff, reveal])

  const getIndexForFrame = useMemo(() => {
    const indices = new Map<ProfileFrame, number>()
    rowList.forEach((row, index) => {
      if (row.current) indices.set(row.current, index)
      if (row.base) indices.set(row.base, index)
    })
    return (frame: ProfileFrame) => indices.get(frame) ?? null
  }, [rowList])

  return {rowList, getIndexForFrame, getSearchMatchForFrame, showDiff}
}
