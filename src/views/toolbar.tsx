import { ApplicationProps } from './application'
import { h, JSX, Fragment } from 'preact'
import { useCallback, useState, useEffect, useMemo, useRef } from 'preact/hooks'
import { StyleSheet, css } from 'aphrodite'
import { Sizes, FontFamily, FontSize, Duration, ZIndex } from './style'
import { ProfileSelect } from './profile-select'
import { FrameLabel } from './profile-table-view'
import { ProfileValueCell } from './profile-weight-table'
import { popupFade, useHoverPopup } from './use-hover-popup'
import { colorSchemeToSvg, useTheme, withTheme } from './themes/theme'
import { darkTheme } from './themes/dark-theme'
import { ViewMode } from '../lib/view-mode'
import { viewModeAtom, diffViewAtom, nativeFrameModeAtom, profileGroupAtom, showTimeAtom } from '../app-state'
import { getProfileGroupToView } from '../app-state/profile-group'
import { colorSchemeAtom } from '../app-state/color-scheme'
import { useAtom } from '../lib/atom'
import { enableTimelineView } from '../lib/features'
import { MetadataFormatting } from '../lib/metadata-formatting'
import { NativeFrameMode, Profile } from '../lib/profile'
import { MethodScope } from '../lib/profile/method-scope'
import { createGetCSSColorForFrame, getFrameToColorBucket } from '../app-state/getters'

interface ToolbarProps extends ApplicationProps {
  browseForFile(): void
  toggleDiff(): void
}

const methodNameShortcut = {
  keys: 'm',
  action: <Fragment>Cycle <b style={{fontWeight: 'bold'}}>m</b>ethod name formatting</Fragment>,
} as const
const nativeFrameShortcut = {
  keys: 'n',
  action: <Fragment>Cycle <b style={{fontWeight: 'bold'}}>n</b>ative frame display</Fragment>,
} as const

const keyboardShortcuts = [
  { keys: '+', action: 'Zoom in' },
  { keys: '-', action: 'Zoom out' },
  { keys: '0', action: 'Zoom out to see the entire profile' },
  { keys: 'arrow keys', action: 'Pan around the profile' },
  ...(enableTimelineView ? [{ keys: 'l', action: <Fragment>Switch to the Time<b style={{fontWeight: 'bold'}}>l</b>ine view</Fragment> }] : []),
  { keys: 'g', action: <Fragment>Switch to the Flame<b style={{fontWeight: 'bold'}}>g</b>raph view</Fragment> },
  { keys: 's', action: <Fragment>Switch to the <b style={{fontWeight: 'bold'}}>S</b>andwich view</Fragment> },
  { keys: 'c', action: <Fragment>Switch to the <b style={{fontWeight: 'bold'}}>C</b>all tree view</Fragment> },
  { keys: 'h', action: <Fragment>Toggle <b style={{fontWeight: 'bold'}}>h</b>iding zero and trivial roots</Fragment> },
  { keys: 't', action: <Fragment>Toggle <b style={{fontWeight: 'bold'}}>t</b>ime details</Fragment> },
  { keys: 'r', action: <Fragment>Toggle <b style={{fontWeight: 'bold'}}>r</b>ecursion collapse</Fragment> },
  methodNameShortcut,
  nativeFrameShortcut,
  { keys: 'z', action: 'Scope to the selected managed method' },
  { keys: 'shift+z', action: 'Pop one scope level' },
  { keys: '. or >', action: 'Go to next profile/thread if one is available' },
  { keys: ', or <', action: 'Go to previous profile/thread if one is available' },
  { keys: 'p', action: <Fragment>Open the <b style={{fontWeight: 'bold'}}>p</b>rofile/thread selector if available</Fragment> },
  { keys: 'o', action: <Fragment><b style={{fontWeight: 'bold'}}>O</b>pen a new profile</Fragment> },
  { keys: 'd', action: <Fragment>Open a base profile for <b style={{fontWeight: 'bold'}}>d</b>iff</Fragment> },
  { keys: 'shift+d', action: 'Invert comparison' },
  { keys: 'f', action: <Fragment><b style={{fontWeight: 'bold'}}>F</b>ind a symbol</Fragment> },
]
const shortcutKeyWidth = Math.max(...keyboardShortcuts.map(({keys}) => keys.length))
const notificationHoldMs = 500
const notificationFadeMs = 1500

const licenseLinks = [
  { href: 'https://github.com/picollodev/Picolloscope', label: 'GitHub' },
  { href: 'https://github.com/picollodev/Picolloscope/blob/picollo/LICENSE', label: 'License' },
]

function useSetViewMode(setViewMode: (viewMode: ViewMode) => void, viewMode: ViewMode) {
  return useCallback(() => setViewMode(viewMode), [setViewMode, viewMode])
}

function ToolbarLeftContent(props: ToolbarProps) {
  const style = getStyle(useTheme())
  const setChronoFlameChart = useSetViewMode(viewModeAtom.set, ViewMode.CHRONO_FLAME_CHART)
  const setLeftHeavyFlameGraph = useSetViewMode(viewModeAtom.set, ViewMode.LEFT_HEAVY_FLAME_GRAPH)
  const setSandwichView = useSetViewMode(viewModeAtom.set, ViewMode.SANDWICH_VIEW)
  const setCallTree = useSetViewMode(viewModeAtom.set, ViewMode.CALL_TREE)

  if (!props.activeProfileState) return null

  return (
    <Fragment>
      {enableTimelineView && (
        <div
          className={css(style.toolbarTab, props.viewMode === ViewMode.CHRONO_FLAME_CHART && style.toolbarTabActive)}
          onClick={setChronoFlameChart}
          title='Timeline view'
        >
          <span className={css(style.toolbarIcon)}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-audio-lines-icon lucide-audio-lines"><path d="M2 10v3" /><path d="M6 6v11" /><path d="M10 3v18" /><path d="M14 8v7" /><path d="M18 5v13" /><path d="M22 10v3" /></svg>
          </span>
        </div>
      )}
      <div
        className={css(style.toolbarTab, props.viewMode === ViewMode.LEFT_HEAVY_FLAME_GRAPH && style.toolbarTabActive)}
        onClick={setLeftHeavyFlameGraph}
        title='Flamegraph view'
      >
        <span className={css(style.toolbarIcon)} >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-flame-icon lucide-flame"><path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4" /></svg>
        </span>
      </div>
      <div className={css(style.toolbarTab, props.viewMode === ViewMode.SANDWICH_VIEW && style.toolbarTabActive)}
        onClick={setSandwichView}
        title='Sandwich view'>
        <span className={css(style.toolbarIcon)}>
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-sandwich-icon lucide-sandwich"><path d="m2.37 11.223 8.372-6.777a2 2 0 0 1 2.516 0l8.371 6.777" /><path d="M21 15a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-5.25" /><path d="M3 15a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h9" /><path d="m6.67 15 6.13 4.6a2 2 0 0 0 2.8-.4l3.15-4.2" /><rect width="20" height="4" x="2" y="11" rx="1" /></svg>
        </span>
      </div>
      <div className={css(style.toolbarTab, props.viewMode === ViewMode.CALL_TREE && style.toolbarTabActive)}
        onClick={setCallTree} title='Call tree' aria-label='Call tree'>
        <span className={css(style.toolbarIcon)}>
          <svg xmlns='http://www.w3.org/2000/svg' width='18' height='18' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round' class='lucide lucide-list-tree'><path d='M8 5h13'/><path d='M13 12h8'/><path d='M13 19h8'/><path d='M3 10a2 2 0 0 0 2 2h3'/><path d='M3 5v12a2 2 0 0 0 2 2h3'/></svg>
        </span>
      </div>
    </Fragment>
  )
}

function ToolbarCenterContent(props: ToolbarProps): JSX.Element {
  const style = getStyle(useTheme())

  const { activeProfileState } = props
  const diffView = useAtom(diffViewAtom)
  const showTime = useAtom(showTimeAtom)
  const profileGroup = getProfileGroupToView(props.profileGroup, diffView)
  const source = props.profileGroup?.source
  const showComparison = diffView && !!source?.baseProfileGroup
  const inverted = !!props.profileGroup?.comparisonInverted
  const threads = profileGroup?.source.profiles
  const profiles = useMemo(() => showComparison ? threads?.filter(thread => thread.baseProfile) : threads, [threads, showComparison])
  if (profileGroup && profiles?.length) {
    const profile = activeProfileState?.profile
    const selection = profileGroup.threadSelection
    const count = selection.ids.size
    const scope = profileGroup.scope
    const label = scope ? `${scope.name} (${count} ${count === 1 ? 'thread' : 'threads'})`
      : count === 1 ? profile?.displayName : count === profiles.length ? 'All Threads' : `${count} threads`
    const title = props.urlParams.title || profileGroup.name
    const base = source?.baseProfileGroup
    const explicitTitles = showComparison && !!props.urlParams.title && !!props.urlParams.baseTitle && props.urlParams.title !== props.urlParams.baseTitle
    const useSubtitles = source?.subtitle && base?.subtitle && source.subtitle !== base.subtitle
    const currentFileName = source?.fileName?.replace(/\.pcl$/i, '')
    const baseFileName = base?.fileName?.replace(/\.pcl$/i, '')
    const useFileNames = currentFileName && baseFileName && currentFileName !== baseFileName
    const currentSubtitle = explicitTitles ? props.urlParams.title : useSubtitles ? source.subtitle : useFileNames ? currentFileName : 'current'
    const baseSubtitle = explicitTitles ? props.urlParams.baseTitle : useSubtitles ? base.subtitle : useFileNames ? baseFileName : 'base'
    const showThreadSelector = (source?.profiles.length ?? 0) > 1 || profiles.length > 1 || count === 0
    const profileSummary = (
      <Fragment>
        {!explicitTitles && title !== profile?.name && <Fragment>{title} | </Fragment>}
        {label}
        {showTime && profile && <span className={css(style.toolbarProfileWeight)}> {profile.formatValue(profile.getTotalNonIdleWeight())}</span>}
        {count > 1 && !profile && <span className={css(style.toolbarProfileWeight)}> (different weight units)</span>}
      </Fragment>
    )
    const renderSummary = (open?: (event: MouseEvent) => void) => {
      const content = open ? (
        <span onMouseEnter={open} onClick={open}>
          {profileSummary}
          {!scope && count === 1 && <span className={css(style.toolbarProfileIndex)}>
            {' '}({profiles.findIndex(thread => selection.ids.has(thread.tid)) + 1}/{profiles.length})
          </span>}
        </span>
      ) : profileSummary

      return (
        <div className={css(style.toolbarCenterText)}>
          {!explicitTitles && content}
          {showComparison && <span>
            {!explicitTitles && ' ['}{inverted ? baseSubtitle : currentSubtitle}
            <button type='button'
              className={css(style.toolbarTab, style.comparisonToggle, inverted && style.toolbarTabActive)}
              onClick={profileGroupAtom.toggleComparisonInverted}
              aria-label='Invert comparison' aria-pressed={inverted}
              title={(inverted ? 'Comparison is inverted' : 'Invert comparison') + (props.urlParams.embedded ? '' : ' (Shift+d)')}>
              <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/></svg>
            </button>
            {inverted ? currentSubtitle : baseSubtitle}{!explicitTitles && ']'}
          </span>}
          {explicitTitles && <Fragment>{' '}{content}</Fragment>}
        </div>
      )
    }

    return showThreadSelector ? (
      <ProfileSelect className={css(style.toolbarCenterHoverArea)}
        setSelectedThreadIds={profileGroupAtom.setSelectedThreadIds} selectedThreadIds={selection.ids} profiles={profiles}>
        {renderSummary}
      </ProfileSelect>
    ) : renderSummary()
  }
  return (
    <div className={css(style.toolbarCenterText)}>Picolloscope</div>
  )
}

function ShortcutRow({shortcut, value, inHeader = false}: {
  shortcut: (typeof keyboardShortcuts)[number]
  value?: string
  inHeader?: boolean
}) {
  const style = getStyle(useTheme())
  return (
    <Fragment>
      <div className={css(style.shortcutsKeys)}>{shortcut.keys}</div>
      <div className={css(!inHeader && style.shortcutsAction)}>
        {shortcut.action}{value && <Fragment>: <b style={{fontWeight: 'bold'}}>{value}</b></Fragment>}
      </div>
    </Fragment>
  )
}

function ShortcutsPopup({close, embedded, currentValues}: {
  close(): void
  embedded: boolean
  currentValues: Partial<Record<string, string>>
}) {
  const style = getStyle(useTheme())

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [close])

  return (
    <div className={css(style.shortcutsOverlay)} onClick={close}>
      <div className={css(style.shortcutsPopup)} onClick={ev => ev.stopPropagation()}>
        <div className={css(style.shortcutsHeader, style.shortcutsHeaderColors)}>
          <div className={css(style.shortcutsTitle)}>Info</div>
          <button className={css(style.shortcutsClose)} onClick={close}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-x-icon lucide-x"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
          </button>
        </div>
        <div className={css(style.shortcutsList)}>
          {keyboardShortcuts.filter(({keys}) => !embedded || (keys !== 'd' && keys !== 'shift+d')).map(shortcut => (
            <ShortcutRow key={shortcut.keys} shortcut={shortcut} value={currentValues[shortcut.keys]} />
          ))}
        </div>
        <div className={css(style.shortcutsFooter)}>
          {licenseLinks.map(({ href, label }) => (
            <a className={css(style.shortcutsLink)} href={href} target="_blank" rel="noopener noreferrer" key={href}>
              {label}
            </a>
          ))}
        </div>
      </div>
    </div>
  )
}

function ScopeDropdown({scope, profile, formatting}: {
  scope: MethodScope
  profile: Profile
  formatting: MetadataFormatting
}) {
  const theme = useTheme()
  const style = getStyle(theme)
  const {visible, fading, open, close, scheduleClose} = useHoverPopup()
  const total = profile.getTotalNonIdleWeight()
  const rows = []
  for (let level: MethodScope | undefined = visible ? scope : undefined; level; level = level.parent) {
    const target = level
    const fromBase = profile.matchingDirection === -1
    const id = fromBase ? level.baseFrameId : level.frameId
    const owner = id == null ? profile.baseProfile : profile
    const frameId = id ?? (fromBase ? level.frameId : level.baseFrameId)
    const frame = frameId == null ? undefined : owner?.getFrame(frameId)
    const weight = level.applyTo(profile).getTotalNonIdleWeight()
    rows.push(<button type='button' key={rows.length} className={css(style.scopeRow)}
      title={frame?.getDisplayName(MetadataFormatting.FULL) ?? level.name}
      onClick={() => {close(); profileGroupAtom.popScope(target)}}>
      <ProfileValueCell inlineCell formatter={profile} weight={weight} total={total} />
      {frame && owner ? <FrameLabel frame={frame} formatting={formatting}
        color={createGetCSSColorForFrame({theme, frameToColorBucket: getFrameToColorBucket(owner)})(frame)} /> : level.name}
    </button>)
  }
  return <div className={css(style.scopeAnchor)} onMouseEnter={open} onMouseLeave={scheduleClose}
    onFocusIn={open} onFocusOut={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) scheduleClose()
    }}>
    <button type='button' className={css(style.toolbarTab, style.clearScopes, style.toolbarTabActive)}
      onClick={profileGroupAtom.clearScopes} title='Clear all scopes' aria-label='Clear all scopes'>
      <span className={css(style.toolbarIcon)}>
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12.531 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14v6a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341l.427-.473"/>
          <path d="m16.5 3.5 5 5"/><path d="m21.5 3.5-5 5"/>
        </svg>
      </span>
    </button>
    {visible && <div className={css(style.scopeDropdown, fading && style.fading)}>{rows}</div>}
  </div>
}

function ToolbarRightContent(props: ToolbarProps & { openShortcuts(): void }) {
  const style = getStyle(useTheme())
  const colorScheme = useAtom(colorSchemeAtom)
  const embedded = props.urlParams.embedded === true
  const diffView = useAtom(diffViewAtom)
  const hasBase = !!props.profileGroup?.source.baseProfileGroup
  const view = getProfileGroupToView(props.profileGroup, diffView)

  const importFile = (
    <div className={css(style.toolbarTab)} onClick={props.browseForFile} title='Open file'>
      <span className={css(style.toolbarIcon)}>
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-folder-open-icon lucide-folder-open"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" /></svg>
      </span>
    </div>
  )

  const colorSchemeToggle = (
    <div className={css(style.toolbarTab)} onClick={colorSchemeAtom.cycleToNextColorScheme} title='Change color theme'>
      <span className={css(style.toolbarIcon)} dangerouslySetInnerHTML={{ __html: colorSchemeToSvg(colorScheme) }} />
    </div>
  )

  const help = (
    <div className={css(style.toolbarTab)} onClick={props.openShortcuts} title='Show info'>
      <span className={css(style.toolbarIcon)}>
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-info-icon lucide-info"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4" /><path d="M12 8h.01" /></svg>
      </span>
    </div>
  )

  return (
    <Fragment>
      {view?.scope && view.threadSelection.profile &&
        <ScopeDropdown scope={view.scope} profile={view.threadSelection.profile} formatting={props.metadataFormatting} />}
      {!embedded && props.profileGroup && <div
        className={css(style.toolbarTab, hasBase && diffView && style.toolbarTabActive)}
        onClick={props.toggleDiff} title={hasBase ? 'Toggle diff view (d)' : 'Open a base profile for diff (d)'}>
        <span className={css(style.toolbarIcon)}>
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M9 10h6"/><path d="M12 13V7"/><path d="M9 17h6"/></svg>
        </span>
      </div>}
      {!embedded && importFile}
      {!embedded && colorSchemeToggle}
      {help}
      {embedded && <span className={css(style.toolbarExternalButtonSpacer)} />}
    </Fragment>
  )
}

export function Toolbar(props: ToolbarProps) {
  const style = getStyle(useTheme())
  const [shortcutsShown, setShortcutsShown] = useState(false)
  const openShortcuts = useCallback(() => setShortcutsShown(true), [setShortcutsShown])
  const closeShortcuts = useCallback(() => setShortcutsShown(false), [setShortcutsShown])
  const formatting = props.metadataFormatting
  const nativeMode = props.profileGroup?.nativeFrameMode ?? nativeFrameModeAtom.get()
  const currentValues = {
    m: MetadataFormatting[formatting].toLowerCase(),
    n: NativeFrameMode[nativeMode].toLowerCase(),
  }
  const previousModes = useRef({formatting, nativeMode})
  const [notification, setNotification] = useState<typeof methodNameShortcut | typeof nativeFrameShortcut | null>(null)
  useEffect(() => {
    const previous = previousModes.current
    previousModes.current = {formatting, nativeMode}
    const shortcut = previous.nativeMode !== nativeMode ? nativeFrameShortcut
      : previous.formatting !== formatting ? methodNameShortcut : null
    if (!shortcut) return

    setNotification(shortcut)
    const timeout = window.setTimeout(() => setNotification(null), notificationHoldMs + notificationFadeMs)
    return () => window.clearTimeout(timeout)
  }, [formatting, nativeMode])

  return (
    <div className={css(style.toolbar)}>
      <div className={css(style.toolbarLeft)}>
        <ToolbarLeftContent {...props} />
      </div>
      <div className={css(style.toolbarCenter)}>
        <ToolbarCenterContent {...props} />
      </div>
      <div className={css(style.toolbarRight)}>
        <ToolbarRightContent {...props} openShortcuts={openShortcuts} />
      </div>
      {shortcutsShown
        ? <ShortcutsPopup close={closeShortcuts} embedded={props.urlParams.embedded === true} currentValues={currentValues} />
        : notification && (
          <div
            key={`${formatting}:${nativeMode}`}
            className={css(style.shortcutsPopup, style.shortcutsHeaderColors, style.shortcutNotification)}
            role='status'
          >
            <div className={css(style.shortcutsList, style.shortcutNotificationRow)}>
              <ShortcutRow shortcut={notification} value={currentValues[notification.keys]} inHeader />
            </div>
          </div>
        )}
    </div>
  )
}

const getStyle = withTheme(theme => {
  const shortcutsBorder = `1px solid ${theme === darkTheme ? theme.altFgPrimaryColor : theme.altBgSecondaryColor}`
  return StyleSheet.create({
    toolbar: {
      display: 'grid',
      gridTemplateColumns: 'auto minmax(0, 1fr) auto',
      columnGap: '8px',
      height: Sizes.TOOLBAR_HEIGHT,
      flexShrink: 0,
      background: theme.altBgPrimaryColor,
      color: theme.altFgPrimaryColor,
      textAlign: 'center',
      fontFamily: FontFamily.MONOSPACE,
      fontSize: FontSize.TITLE,
      lineHeight: `${Sizes.TOOLBAR_TAB_HEIGHT}px`,
      userSelect: 'none',
    },
    toolbarLeft: {
      height: Sizes.TOOLBAR_HEIGHT,
      overflow: 'hidden',
      textAlign: 'left',
    },
    toolbarCenter: {
      height: Sizes.TOOLBAR_HEIGHT,
      overflow: 'visible',
      pointerEvents: 'none',
    },
    toolbarCenterText: {
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      pointerEvents: 'auto',
      lineHeight: `${Sizes.TOOLBAR_HEIGHT}px`,
      userSelect: 'text',
    },
    toolbarCenterHoverArea: {
      height: Sizes.TOOLBAR_HEIGHT,
      overflow: 'visible',
      pointerEvents: 'auto',
    },
    toolbarRight: {
      height: Sizes.TOOLBAR_HEIGHT,
      textAlign: 'right',
    },
    scopeAnchor: {
      position: 'relative',
      display: 'inline-flex',
      verticalAlign: 'top',
    },
    scopeDropdown: {
      position: 'absolute',
      top: '100%',
      right: 0,
      width: 'max-content',
      maxWidth: 'min(60vw, 600px)',
      maxHeight: `calc(100vh - ${Sizes.TOOLBAR_HEIGHT}px)`,
      overflowY: 'auto',
      zIndex: ZIndex.PROFILE_SELECT,
      background: theme.altBgPrimaryColor,
      boxShadow: '0 2px 6px rgba(0, 0, 0, 0.35)',
    },
    scopeRow: {
      display: 'block',
      width: '100%',
      padding: '4px 10px',
      border: 0,
      color: theme.altFgPrimaryColor,
      background: theme.altBgPrimaryColor,
      fontFamily: 'inherit',
      fontSize: FontSize.LABEL,
      textAlign: 'left',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      cursor: 'pointer',
      ':nth-child(even)': {background: theme.altBgSecondaryColor},
      ':hover': {background: theme.selectionPrimaryColor},
    },
    fading: popupFade,
    toolbarProfileIndex: {
      color: theme.altFgSecondaryColor,
    },
    toolbarProfileWeight: {
      color: theme.altFgSecondaryColor,
      fontFamily: 'monospace',
    },
    toolbarTab: {
      background: 'transparent',
      marginTop: 0,
      height: Sizes.TOOLBAR_HEIGHT,
      lineHeight: `${Sizes.TOOLBAR_HEIGHT}px`,
      paddingLeft: 5,
      paddingRight: 5,
      display: 'inline-flex',
      alignItems: 'center',
      marginLeft: 0,
      transition: `all ${Duration.HOVER_CHANGE} ease-in`,
      ':hover': {
        background: '#555555',
      },
    },
    toolbarTabActive: {
      background: theme.selectionPrimaryColor,
      ':hover': {
        background: theme.selectionPrimaryColor,
      },
    },
    comparisonToggle: {
      marginLeft: 4,
      marginRight: 4,
      padding: 0,
      width: 16,
      height: 16,
      lineHeight: '16px',
      justifyContent: 'center',
      border: 0,
      color: 'inherit',
      cursor: 'pointer',
      verticalAlign: 'middle',
    },
    clearScopes: {
      border: 0,
      color: 'inherit',
      font: 'inherit',
      cursor: 'pointer',
    },
    toolbarIcon: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 20,
      height: 20,
      border: 0,
      padding: 1,
      verticalAlign: 'middle',
      transition: `all ${Duration.HOVER_CHANGE} ease-in`,
    },
    toolbarExternalButtonSpacer: {
      display: 'inline-block',
      width: 20,
      height: Sizes.TOOLBAR_HEIGHT,
      verticalAlign: 'top',
    },
    shortcutsPopup: {
      position: 'fixed',
      top: Sizes.TOOLBAR_HEIGHT + 5,
      right: 5,
      boxSizing: 'border-box',
      width: 520,
      maxWidth: 'calc(100vw - 12px)',
      maxHeight: 'calc(100vh - 32px)',
      overflow: 'auto',
      padding: 0,
      background: theme.bgPrimaryColor,
      color: theme.fgPrimaryColor,
      border: shortcutsBorder,
      boxShadow: '0 4px 18px rgba(0, 0, 0, 0.35)',
      textAlign: 'left',
      lineHeight: '18px',
      userSelect: 'text',
    },
    shortcutsOverlay: {
      position: 'fixed',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: ZIndex.SHORTCUTS,
    },
    shortcutsHeader: {
      position: 'relative',
      height: Sizes.TOOLBAR_HEIGHT,
      fontSize: FontSize.TITLE,
      lineHeight: `${Sizes.TOOLBAR_HEIGHT}px`,
    },
    shortcutsHeaderColors: {
      background: theme === darkTheme ? theme.altFgPrimaryColor : theme.altBgPrimaryColor,
      color: theme === darkTheme ? theme.altBgPrimaryColor : theme.altFgPrimaryColor,
    },
    shortcutsTitle: {
      position: 'absolute',
      top: 0,
      left: 20,
      right: 20,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      textAlign: 'center',
    },
    shortcutsClose: {
      position: 'absolute',
      top: 0,
      right: 0,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 20,
      height: 20,
      border: 0,
      padding: 1,
      margin: 0,
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      cursor: 'pointer',
      ':hover': {
        background: theme === darkTheme ? theme.altFgSecondaryColor : '#555555',
      },
    },
    shortcutsList: {
      display: 'grid',
      gridTemplateColumns: `${shortcutKeyWidth}ch 1fr`,
      columnGap: '16px',
      rowGap: '4px',
      padding: 12,
    },
    shortcutNotification: {
      pointerEvents: 'none',
      zIndex: ZIndex.SHORTCUTS,
      animationName: [{from: {opacity: 1}, to: {opacity: 0}}],
      animationDelay: `${notificationHoldMs}ms`,
      animationDuration: `${notificationFadeMs}ms`,
      animationTimingFunction: 'linear',
      animationFillMode: 'forwards',
    },
    shortcutNotificationRow: {
      boxSizing: 'border-box',
      minHeight: Sizes.TOOLBAR_HEIGHT,
      paddingBlock: 0,
      alignItems: 'center',
    },
    shortcutsKeys: {
      whiteSpace: 'nowrap',
    },
    shortcutsAction: {
      color: theme.fgSecondaryColor,
    },
    shortcutsFooter: {
      display: 'flex',
      gap: '12px',
      marginTop: 10,
      padding: '8px 12px 12px',
      borderTop: shortcutsBorder,
      fontSize: FontSize.LABEL,
      lineHeight: '14px',
    },
    shortcutsLink: {
      color: theme.selectionPrimaryColor,
      textDecoration: 'none',
      ':hover': {
        color: theme.selectionSecondaryColor,
      },
    },
  })
})
