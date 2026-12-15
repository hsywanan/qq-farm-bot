export const themePalettes = {
  green: { name: '田园绿', fill: '#287a50', hover: '#32875b', pressed: '#206340', text: '#83d2a1', soft: '#eaf4ed', darkSoft: '#203b2b' },
  blue: { name: '晴空蓝', fill: '#0066cc', hover: '#1479df', pressed: '#0054a8', text: '#75baff', soft: '#e8f1fc', darkSoft: '#20364c' },
  teal: { name: '湖水青', fill: '#087e82', hover: '#168d91', pressed: '#08676a', text: '#72d0ce', soft: '#e7f4f3', darkSoft: '#1b393b' },
  violet: { name: '鸢尾紫', fill: '#7653b4', hover: '#8563c1', pressed: '#624395', text: '#c2a4f0', soft: '#f1ecf8', darkSoft: '#342840' },
  amber: { name: '麦穗金', fill: '#946300', hover: '#a57314', pressed: '#7c5200', text: '#e9c478', soft: '#faf2df', darkSoft: '#3d3220' },
  rose: { name: '蔷薇红', fill: '#b34265', hover: '#c15376', pressed: '#983654', text: '#f0a2b9', soft: '#faedf1', darkSoft: '#402630' },
} as const
export type ThemeAccent = keyof typeof themePalettes
export function resolveThemeAccent(value: unknown): ThemeAccent {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(themePalettes, value) ? value as ThemeAccent : 'green'
}
export function paletteVariables(accent: ThemeAccent, dark: boolean): Record<string, string> {
  const palette = themePalettes[accent]
  const color = dark ? palette.text : palette.fill
  const rgb = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16)).join(', ')
  return { '--ui-primary': color, '--ui-primary-fill': palette.fill, '--ui-primary-soft': dark ? palette.darkSoft : palette.soft, '--theme-primary-rgb': rgb }
}
