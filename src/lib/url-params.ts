import {ViewMode} from '../lib/view-mode'
import {COLOR_FAMILIES, ColorFamily} from './frame-palette'

export type URLTheme = 'system' | 'dark' | 'light'

export interface SourceLinkRule {
  namespacePrefix: string
  urlTemplate: string
}

export interface ColorFamilyRule {
  namespacePrefix: string
  family: ColorFamily
}

export interface URLParams {
  profileURL?: string
  baseProfileURL?: string
  title?: string
  baseTitle?: string
  localProfilePath?: string
  viewMode?: ViewMode
  embedded?: boolean
  trimUnknownLeafs?: boolean
  trimUnknownRoots?: boolean
  ignoredNamespacePrefixes?: string[]
  ignoredSubtreeMethods?: string[]
  theme?: URLTheme
  sourceLinks?: SourceLinkRule[]
  colorFamilies?: ColorFamilyRule[]
}

function getViewMode(value: string): ViewMode | null {
  switch (value) {
    case 'time-ordered':
      return ViewMode.CHRONO_FLAME_CHART
    case 'left-heavy':
      return ViewMode.LEFT_HEAVY_FLAME_GRAPH
    case 'sandwich':
      return ViewMode.SANDWICH_VIEW
    case 'call-tree':
      return ViewMode.CALL_TREE
    default:
      return null
  }
}

function getTheme(value: string): URLTheme | null {
  switch (value) {
    case 'system':
    case 'dark':
    case 'light':
      return value
    default:
      return null
  }
}

function getParamsFromSearchParams(searchParams: URLSearchParams): URLParams {
  try {
    const result: URLParams = {}

    const profileURL = searchParams.get('profileURL')
    if (profileURL !== null) {
      result.profileURL = profileURL
    }

    const baseProfileURL = searchParams.get('baseProfileURL')
    if (baseProfileURL !== null) {
      result.baseProfileURL = baseProfileURL
    }

    const title = searchParams.get('title')
    if (title !== null) {
      result.title = title
    }

    const baseTitle = searchParams.get('baseTitle')
    if (baseTitle !== null) {
      result.baseTitle = baseTitle
    }

    const localProfilePath = searchParams.get('localProfilePath')
    if (localProfilePath !== null) {
      result.localProfilePath = localProfilePath
    }

    const view = searchParams.get('view')
    if (view !== null) {
      const mode = getViewMode(view)
      if (mode !== null) {
        result.viewMode = mode
      } else {
        console.error(`Ignoring invalid view specifier: ${view}`)
      }
    }

    if (searchParams.has('embedded')) {
      result.embedded = true
    }

    if (searchParams.has('trimUnknownLeafs')) {
      result.trimUnknownLeafs = true
    }

    if (searchParams.has('trimUnknownRoots')) {
      result.trimUnknownRoots = true
    }

    const ignoredNamespacePrefixes = searchParams.getAll('ignoreNamespace').map(value => value.trim()).filter(Boolean)
    if (ignoredNamespacePrefixes.length) result.ignoredNamespacePrefixes = ignoredNamespacePrefixes

    const ignoredSubtreeMethods = searchParams.getAll('ignoreSubtree')
    if (ignoredSubtreeMethods.length) {
      result.ignoredSubtreeMethods = ignoredSubtreeMethods.map(value => value.trim()).filter(Boolean)
    }

    const theme = searchParams.get('theme')
    if (theme !== null) {
      const urlTheme = getTheme(theme)
      if (urlTheme !== null) {
        result.theme = urlTheme
      }
    }

    const sourceLinks: SourceLinkRule[] = []
    for (const sourceLink of searchParams.getAll('sourceLink')) {
      const separatorIndex = sourceLink.indexOf('=')
      const namespacePrefix = sourceLink.slice(0, separatorIndex).replace(/\.+$/, '')
      const urlTemplate = sourceLink.slice(separatorIndex + 1)
      if (!namespacePrefix || !urlTemplate.includes('%s')) {
        console.error(`Ignoring invalid source link rule: ${sourceLink}`)
        continue
      }
      sourceLinks.push({namespacePrefix, urlTemplate})
    }
    if (sourceLinks.length > 0) {
      result.sourceLinks = sourceLinks
    }

    const colorFamilies: ColorFamilyRule[] = []
    for (const rule of searchParams.getAll('colorFamily')) {
      const separatorIndex = rule.indexOf('=')
      const namespacePrefix = rule.slice(0, separatorIndex).replace(/\.+$/, '')
      const family = rule.slice(separatorIndex + 1) as ColorFamily
      if (separatorIndex < 0 || !namespacePrefix || !COLOR_FAMILIES.includes(family)) {
        console.error(`Ignoring invalid color family rule: ${rule}`)
        continue
      }
      colorFamilies.push({namespacePrefix, family})
    }
    if (colorFamilies.length) result.colorFamilies = colorFamilies

    return result
  } catch (e) {
    console.error(`Error when loading URL parameters.`)
    console.error(e)
    return {}
  }
}

export function getURLParams(searchContents = window.location.search): URLParams {
  return getParamsFromSearchParams(new URLSearchParams(searchContents))
}
