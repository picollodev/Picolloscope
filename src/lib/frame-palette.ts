import {Color} from './color'

// Family names are CSS color names; purple and gold use the requested reference hues.
export const COLOR_FAMILIES = ['gray', 'black', 'purple', 'gold', 'blue', 'teal', 'green', 'orange', 'red', 'pink', 'brown', 'cyan'] as const
export type ColorFamily = typeof COLOR_FAMILIES[number]
export const SHADES_PER_FAMILY = 16

const BASE_COLORS = ['#808080', '#000000', '#7656D8', '#D8BD00', '#4682B4', '#008080', '#228B22', '#FF8C00', '#CD5C5C', '#DB7093', '#A0522D', '#00BFCF']
// Muted dark-theme fills for nighttime use with white labels.
const DARK_SCALES = [
  ['#454545', '#555555'], ['#292929', '#393939'], ['#493C68', '#5B4B80'],
  ['#4D462A', '#615735'], ['#304253', '#3C5368'], ['#294848', '#335C5C'],
  ['#344934', '#415C41'], ['#59432D', '#6C5337'], ['#583737', '#6D4545'],
  ['#533B47', '#684B59'], ['#4D3B31', '#624C3F'], ['#294A4F', '#355D64'],
]

function mix(a: Color, b: Color, t: number): Color {
  return new Color(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t)
}

export function createFramePalette(dark: boolean) {
  const white = Color.fromCSSHex('#FFFFFF')
  const endpoints = BASE_COLORS.map((hex, index) => {
    if (dark) return DARK_SCALES[index].map(Color.fromCSSHex)
    const base = Color.fromCSSHex(hex)
    if (COLOR_FAMILIES[index] === 'black') {
      return [Color.fromCSSHex('#888888'), Color.fromCSSHex('#AAAAAA')]
    }
    if (COLOR_FAMILIES[index] === 'gray') {
      return [Color.fromCSSHex('#BBBBBB'), Color.fromCSSHex('#DDDDDD')]
    }
    return [mix(base, white, 0.35), mix(base, white, 0.65)]
  })
  const colors = endpoints.flatMap(([a, b]) =>
    Array.from({length: SHADES_PER_FAMILY}, (_, shade) => mix(a, b, shade / (SHADES_PER_FAMILY - 1))))
  const vector = (c: Color) => `vec3(${c.r.toFixed(6)}, ${c.g.toFixed(6)}, ${c.b.toFixed(6)})`
  return {
    colorForBucket: (t: number) => colors[Math.round(t * 255)] ?? colors[0],
    // Generate GPU colors from the same endpoints used by DOM markers and label contrast.
    colorForBucketGLSL: `vec3 colorForBucket(float t) {
      float bucket = floor(t * 255.0 + 0.5);
      float family = floor(bucket / ${SHADES_PER_FAMILY}.0);
      float shade = mod(bucket, ${SHADES_PER_FAMILY}.0) / ${SHADES_PER_FAMILY - 1}.0;
      ${endpoints.map(([a, b], i) => `if (family < ${i + 0.5}) return mix(${vector(a)}, ${vector(b)}, shade);`).join('\n')}
      return ${vector(colors[0])};
    }`,
  }
}
