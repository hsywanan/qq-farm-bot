import type { GlobalThemeOverrides } from 'naive-ui'
import type { ThemeAccent } from './theme-palette'
import { themePalettes } from './theme-palette'

/** 深色模式下的通用色，与 style.css 中 .dark 的 --ui-* 变量保持一致。 */
const DARK_COMMON = {
  // 深色下字重统一减 40，避免浅色字在深底上发胖。
  fontWeight: '360',
  fontWeightStrong: '560',
  primaryColor: '#0066cc',
  primaryColorHover: '#1479df',
  primaryColorPressed: '#0054a8',
  primaryColorSuppl: '#75baff',
  infoColor: '#82b6d6',
  successColor: '#0066cc',
  warningColor: '#e2ab5f',
  errorColor: '#ee858b',
  bodyColor: '#161617',
  cardColor: '#242426',
  modalColor: '#242426',
  popoverColor: '#2c2c2e',
  inputColor: '#242426',
  tableColor: 'transparent',
  tableHeaderColor: '#2c2c2e',
  textColorBase: '#f5f5f7',
  textColor1: '#f5f5f7',
  textColor2: '#b0b0b5',
  textColor3: '#a1a1a6',
  placeholderColor: '#a1a1a6',
  borderColor: 'rgba(255, 255, 255, 0.09)',
  dividerColor: 'rgba(255, 255, 255, 0.07)',
  hoverColor: 'rgba(255, 255, 255, 0.06)',
  boxShadow1: '0 1px 3px rgba(0, 0, 0, 0.32)',
  boxShadow2: '0 8px 24px rgba(0, 0, 0, 0.36)',
  boxShadow3: '0 20px 56px rgba(0, 0, 0, 0.48)',
}

export function createNaiveThemeOverrides(dark = false, accent: ThemeAccent = 'green'): GlobalThemeOverrides {
  const light = createLightOverrides()
  const palette = themePalettes[accent]
  const primary = { primaryColor: palette.fill, primaryColorHover: palette.hover, primaryColorPressed: palette.pressed, primaryColorSuppl: dark ? palette.text : palette.fill }
  light.common = { ...light.common, ...primary, successColor: '#287a50' }
  light.Switch = { ...light.Switch, railColorActive: palette.fill }
  if (!dark)
    return light
  return {
    ...light,
    common: { ...light.common, ...DARK_COMMON, ...primary, successColor: '#65c477' },
    Tabs: { ...light.Tabs, tabColorSegment: 'var(--ui-segment-selected)' },
    DataTable: {
      borderColor: 'rgba(255, 255, 255, 0.07)',
      thColor: '#2c2c2e',
      thColorHover: '#262c34',
      tdColorHover: 'rgba(255, 255, 255, 0.03)',
    },
    // Naive 深色主题的实心按钮默认用深色字；填充色已调深，统一用白字，与浅色模式一致。
    Button: {
      ...light.Button,
      fontWeight: '560',
      colorWarning: '#b9813a',
      colorHoverWarning: '#c58d45',
      colorPressedWarning: '#a67331',
      colorFocusWarning: '#c58d45',
      borderWarning: '1px solid #b9813a',
      borderHoverWarning: '1px solid #c58d45',
      borderPressedWarning: '1px solid #a67331',
      borderFocusWarning: '1px solid #c58d45',
      colorError: '#c4545c',
      colorHoverError: '#cf626a',
      colorPressedError: '#b04850',
      colorFocusError: '#cf626a',
      borderError: '1px solid #c4545c',
      borderHoverError: '1px solid #cf626a',
      borderPressedError: '1px solid #b04850',
      borderFocusError: '1px solid #cf626a',
      textColorPrimary: '#ffffff',
      textColorHoverPrimary: '#ffffff',
      textColorPressedPrimary: '#ffffff',
      textColorFocusPrimary: '#ffffff',
      textColorSuccess: '#ffffff',
      textColorHoverSuccess: '#ffffff',
      textColorPressedSuccess: '#ffffff',
      textColorFocusSuccess: '#ffffff',
      textColorWarning: '#ffffff',
      textColorHoverWarning: '#ffffff',
      textColorPressedWarning: '#ffffff',
      textColorFocusWarning: '#ffffff',
      textColorError: '#ffffff',
      textColorHoverError: '#ffffff',
      textColorPressedError: '#ffffff',
      textColorFocusError: '#ffffff',
      textColorInfo: '#ffffff',
      textColorHoverInfo: '#ffffff',
      textColorPressedInfo: '#ffffff',
      textColorFocusInfo: '#ffffff',
    },
    Switch: { ...light.Switch, railColorActive: palette.fill },
    Modal: { boxShadow: '0 24px 64px rgba(0, 0, 0, 0.45)' },
  }
}

function createLightOverrides(): GlobalThemeOverrides {
  return {
    common: {
      primaryColor: '#0066cc',
      primaryColorHover: '#1479df',
      primaryColorPressed: '#0054a8',
      primaryColorSuppl: '#0066cc',
      infoColor: '#0066cc',
      successColor: '#0066cc',
      warningColor: '#c58b3f',
      errorColor: '#c95f66',
      bodyColor: '#f5f5f7',
      cardColor: '#ffffff',
      modalColor: '#ffffff',
      popoverColor: '#ffffff',
      inputColor: '#ffffff',
      tableColor: 'transparent',
      tableHeaderColor: '#f5f5f7',
      textColorBase: '#1d1d1f',
      textColor1: '#1d1d1f',
      textColor2: '#636366',
      textColor3: '#737378',
      borderColor: '#d2d2d7',
      dividerColor: '#e5e5ea',
      borderRadius: '8px',
      borderRadiusSmall: '6px',
      heightSmall: '36px',
      heightMedium: '40px',
      heightLarge: '44px',
      fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
      fontFamilyMono: '"Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      fontWeight: '400',
      fontWeightStrong: '600',
      boxShadow1: '0 2px 10px rgba(55, 75, 61, 0.06)',
      boxShadow2: '0 12px 32px rgba(55, 75, 61, 0.1)',
      boxShadow3: '0 24px 64px rgba(55, 75, 61, 0.14)',
    },
    Button: {
      heightSmall: '36px',
      heightMedium: '40px',
      heightLarge: '44px',
      borderRadiusSmall: '9px',
      borderRadiusMedium: '10px',
      borderRadiusLarge: '11px',
      fontSizeSmall: '13px',
      fontSizeMedium: '14px',
      fontSizeLarge: '15px',
      fontWeight: '600',
    },
    Input: {
      heightSmall: '36px',
      heightMedium: '40px',
      heightLarge: '44px',
      borderRadius: '10px',
    },
    Select: {
      peers: {
        InternalSelection: {
          borderRadius: '10px',
        },
      },
    },
    Card: {
      borderRadius: '8px',
      titleFontWeight: '600',
      boxShadow: '0 10px 30px rgba(55, 75, 61, 0.08)',
    },
    Tabs: {
      tabColorSegment: 'var(--ui-segment-selected)',
      tabBorderRadius: '10px',
      tabFontWeightActive: '600',
    },
    DataTable: {
      borderColor: 'rgba(58, 86, 68, 0.1)',
      thColor: '#f5f5f7',
      thColorHover: '#ededf0',
      tdColorHover: '#f5f5f7',
    },
    Dialog: {
      borderRadius: '12px',
    },
    Modal: {
      boxShadow: '0 24px 64px rgba(55, 75, 61, 0.16)',
    },
    Switch: {
      railColorActive: '#0066cc',
      boxShadowFocus: '0 0 0 3px rgba(67, 141, 99, 0.16)',
    },
  }
}
