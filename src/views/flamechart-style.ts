import {StyleSheet} from 'aphrodite'
import {FontSize, Sizes} from './style'
import {withTheme} from './themes/theme'

export const getFlamechartStyle = withTheme(theme =>
  StyleSheet.create({
    hoverCount: {
      color: theme.weightColor,
    },
    fill: {
      width: '100%',
      height: '100%',
      position: 'absolute',
      left: 0,
      top: 0,
    },
    minimap: {
      height: Sizes.MINIMAP_HEIGHT,
      borderBottom: `${Sizes.SEPARATOR_HEIGHT}px solid ${theme.fgSecondaryColor}`,
    },
    panZoomView: {
      flex: 1,
    },

    detailView: {
      display: 'grid',
      height: Sizes.DETAIL_VIEW_HEIGHT,
      overflow: 'hidden',
      gridTemplateColumns: 'max-content minmax(0, 1fr)',
      alignItems: 'flex-start',
      borderTop: `1px solid ${theme.fgSecondaryColor}`,
      fontSize: FontSize.LABEL,
      position: 'absolute',
      background: theme.bgPrimaryColor,
      width: '100vw',
      bottom: 0,
    },
    stackTraceViewPadding: {
      padding: 5,
    },
    stackTraceView: {
      height: Sizes.DETAIL_VIEW_HEIGHT,
      lineHeight: `${FontSize.LABEL + 2}px`,
      overflow: 'auto',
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
    stackLine: {
      whiteSpace: 'nowrap',
    },
    stackFileLine: {
      color: theme.fgSecondaryColor,
    },
  }),
)
