export type ChannelFormat = 'rgb' | 'hsl' | 'oklch'
export const colorChannels: Record<ChannelFormat, { label: string; max: number; step: number; digits: number }[]> = {
  rgb: ['R', 'G', 'B'].map(label => ({ label, max: 255, step: 1, digits: 0 })),
  hsl: [
    { label: 'H', max: 360, step: 1, digits: 1 },
    { label: 'S', max: 100, step: 1, digits: 1 },
    { label: 'L', max: 100, step: 1, digits: 1 },
  ],
  oklch: [
    { label: 'L', max: 100, step: 1, digits: 1 },
    { label: 'C', max: 0.4, step: 0.01, digits: 3 },
    { label: 'H', max: 360, step: 1, digits: 1 },
  ],
}

// OKLCH with chroma as a percentage of the most sRGB can show there, so every slider position is a real color.
export interface PickerColor {
  hue: number
  chroma: number
  lightness: number
  alpha: number
}
export const BLACK: PickerColor = { hue: 0, chroma: 0, lightness: 0, alpha: 100 }
export type Triple = [number, number, number]

const MAX_SRGB_CHROMA = 0.4
const ACHROMATIC_CHROMA = 1e-4
const HEX_REGEX = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const FUNCTION_REGEX = /^(rgb|hsl|oklch)a?\(([^()]+?)[,/]?\s*\)$/i
const wrapHue = (value: number) => ((value % 360) + 360) % 360
export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

function oklchToLinear(l: number, c: number, h: number): Triple {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ]
}

function rgbToOklch(rgb: Triple): Triple {
  const [r, g, b] = rgb.map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const labA = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short
  const labB = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    Math.hypot(labA, labB),
    ((Math.atan2(labB, labA) * 180) / Math.PI + 360) % 360,
  ]
}

function maxChroma(l: number, h: number): number {
  // The slack below would leave white some chroma.
  if (l > 1 - 1e-7) return 0
  // sRGB is slightly concave toward blue; without slack pure blue sits past 100% and the slider shifts it.
  const floor = -0.008 * l ** 3
  let low = 0
  let high = MAX_SRGB_CHROMA
  for (let i = 0; i < 16; i++) {
    const middle = (low + high) / 2
    const inGamut = oklchToLinear(l, middle, h).every(value => value >= floor && value <= 1.0001)
    if (inGamut) low = middle
    else high = middle
  }
  return low
}

function toOklch({ hue, chroma, lightness }: PickerColor): Triple {
  const l = lightness / 100
  return [l, (chroma / 100) * maxChroma(l, hue), hue]
}

function toRgb(color: PickerColor): Triple {
  return oklchToLinear(...toOklch(color)).map(value =>
    clamp(value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055, 0, 1),
  ) as Triple
}

function hslToRgb(h: number, s: number, l: number): Triple {
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    return l - s * Math.min(l, 1 - l) * clamp(Math.min(k - 3, 9 - k), -1, 1)
  }
  return [channel(0), channel(8), channel(4)]
}

function rgbToHsl([r, g, b]: Triple): Triple {
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  const l = max - delta / 2
  if (delta < 1e-4) return [0, 0, l]
  const h = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return [(h * 60 + 360) % 360, delta / (1 - Math.abs(2 * l - 1)), l]
}

// Greys have no hue, and black and white no chroma; `previous` fills those in so the sliders don't jump.
function fromOklch(l: number, c: number, hue: number, previous: PickerColor): PickerColor {
  const limit = maxChroma(l, hue)
  const chroma = limit < ACHROMATIC_CHROMA ? previous.chroma : Math.min(c / limit, 1) * 100
  return { hue, chroma, lightness: l * 100, alpha: previous.alpha }
}

function fromRgb(rgb: Triple, previous: PickerColor): PickerColor {
  const [l, c, h] = rgbToOklch(rgb)
  return fromOklch(l, c, c < ACHROMATIC_CHROMA ? previous.hue : h, previous)
}

export function toChannels(color: PickerColor, format: ChannelFormat): Triple {
  if (format === 'oklch') {
    const [l, c, h] = toOklch(color)
    return [l * 100, c, h]
  }
  const rgb = toRgb(color)
  if (format === 'rgb') return rgb.map(value => value * 255) as Triple
  const [h, s, l] = rgbToHsl(rgb)
  return [h, s * 100, l * 100]
}

export function fromChannels(format: ChannelFormat, values: Triple, previous: PickerColor): PickerColor {
  const [x, y, z] = values.map((value, index) => clamp(value, 0, colorChannels[format][index].max))
  if (format === 'rgb') return fromRgb([x / 255, y / 255, z / 255], previous)
  if (format === 'hsl') return fromRgb(hslToRgb(x, y / 100, z / 100), previous)
  return fromOklch(x / 100, y, z, previous)
}

// Text without an alpha keeps the previous one.
export function parseColor(text: string, previous = BLACK): PickerColor | undefined {
  const trimmed = text.trim().replace(/;$/, '')
  const hex = HEX_REGEX.exec(trimmed)?.[1]
  if (hex) {
    const full = hex.length <= 4 ? hex.replace(/./g, '$&$&') : hex
    const [r, g, b, alpha = previous.alpha / 100] = full.match(/../g)!.map(byte => parseInt(byte, 16) / 255)
    return { ...fromRgb([r, g, b], previous), alpha: alpha * 100 }
  }
  const [, name, body] = FUNCTION_REGEX.exec(trimmed) ?? []
  if (!name) return undefined
  const format = name.toLowerCase() as ChannelFormat
  const parts = body.trim().split(/\s*[,/]\s*|\s+/)
  const numbers = parts.map(part => Number(part.replace(/(%|deg)$/i, '') || NaN))
  if (numbers.length < 3 || numbers.length > 4 || !numbers.every(Number.isFinite)) return undefined
  const [x, y, z, alpha] = numbers
  const isPercent = parts.map(part => part.endsWith('%'))
  const values: Triple =
    format === 'rgb'
      ? ([x, y, z].map((value, index) => (isPercent[index] ? value * 2.55 : value)) as Triple)
      : format === 'hsl'
        ? [wrapHue(x), y, z]
        : [isPercent[0] ? x : x * 100, isPercent[1] ? (y / 100) * MAX_SRGB_CHROMA : y, wrapHue(z)]
  const color = fromChannels(format, values, previous)
  return alpha === undefined ? color : { ...color, alpha: clamp(isPercent[3] ? alpha : alpha * 100, 0, 100) }
}

export function formatHex(color: PickerColor): string {
  // Opaque colors stay 6 digits: upstream appends its own alpha to some of them.
  const alpha = Math.round((color.alpha / 100) * 255)
  const bytes = [...toRgb(color).map(value => Math.round(value * 255)), ...(alpha === 255 ? [] : [alpha])]
  return `#${bytes.map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}
