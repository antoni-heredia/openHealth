// The colours of a shared image: the look (dark, light, or painted in the measure's own colour) and, on top, those picked
// for the background, the text and the highlights. Whatever is picked, the text stays readable. A canvas knows no CSS
// variables, so the measures' colours are here too, the same as in styles.css (shareCard.test.ts checks it).
// After openGym's share card (frontend/src/lib/share-card.js: sharePalette, customPalette), AGPL-3.0.

export type Look = 'dark' | 'light' | 'accent'
export const LOOKS: Look[] = ['dark', 'light', 'accent']

/** Each colour of styles.css a chart uses: on dark, on light. */
export const TINTS: Record<string, [dark: string, light: string]> = {
  '--d-weight': ['#2fd9bd', '#0c9484'], '--d-sys': ['#4f8dff', '#2467ea'], '--d-dia': ['#5fd6c8', '#0c9484'], '--d-hr': ['#ff5650', '#e5342b'],
  '--d-spo2': ['#64d2ff', '#0a8bd0'], '--d-hrv': ['#30d158', '#1c9a42'], '--d-stress': ['#ffb93c', '#b98200'], '--d-temp': ['#ff8636', '#e06410'],
  '--d-cuffless': ['#f564c6', '#cb2591'], '--d-sleep': ['#a78bfa', '#7c4fe0'], '--d-activity': ['#c0e63c', '#7c9400'],
  '--d-fat': ['#ffb340', '#c77700'], '--d-muscle': ['#30d158', '#248a3d'], '--d-water': ['#64d2ff', '#0a84c6'], '--d-bone': ['#aeb6c4', '#7f8797'],
  '--d-visceral': ['#ff9f0a', '#c96a00'], '--lv-healthy': ['#30d158', '#248a3d'], '--lv-high': ['#ff9f0a', '#c96a00'], '--green': ['#30d158', '#1f9d48'],
  '--sl-deep': ['#6a5be0', '#4a3aa7'], '--sl-light': ['#4a9bff', '#2a78d6'], '--sl-rem': ['#1fa3a0', '#12997a'], '--sl-awake': ['#d97f16', '#d8651f'],
}

export const BRAND = { pink: '#fb7185', ink: '#0b0d12', light: '#f4f6fb', mark: '#1a0b0e' }

// ---------- Sums ----------

function rgb(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
export const alpha = (c: string, a: number) => { const [r, g, b] = rgb(c); return `rgba(${r}, ${g}, ${b}, ${a})` }
function luminance(c: string) {
  const [r, g, b] = rgb(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** How far apart two colours are, from 1 to 21 (WCAG). */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}
/** The text for a paper of that colour: white where it reads well, or else black. */
const inkOn = (paper: string) => (contrast('#ffffff', paper) >= 4.5 ? '#ffffff' : '#000000')

// ---------- The palette ----------

/** What is picked: one of the names, a colour of one's own (#rrggbb), or 'auto', what the look has. */
export type Pick = string
export const BACKGROUNDS = ['auto', 'brand', 'black', 'white', 'accent', 'clear'] as const
export const INKS = ['auto', 'white', 'black', 'brand'] as const
export const HIGHLIGHTS = ['auto', 'brand', 'white', 'black'] as const
export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

export interface Palette {
  /** null: see-through. */
  bg: string | null
  /** What the text is over, or is taken to be when there is no background. */
  paper: string
  /** The boxes of the figures and of the chart. */
  tile: string
  label: string
  label2: string
  /** The big one. */
  value: string
  sep: string
  /** The bar, the measure's own line. */
  acc: string
  /** The highlight is the measure's own colour: nobody picked another and the paper lets it be seen. */
  own: boolean
  glow: string | null
  light: boolean
  /** Over what nobody has seen yet: the text carries a soft shadow. */
  shadow: boolean
  /** The paper is coloured: the other lines of a chart go in shades of the text. */
  coloured: boolean
}

const NAMED: Record<string, string> = { black: '#000000', white: '#ffffff' }
/** A pick as a colour; null for 'auto' and 'clear'. [brand]: the one of ours that goes there. */
export const picked = (v: Pick, brand: string, tint: string): string | null => (v === 'brand' ? brand : v === 'accent' ? tint : NAMED[v] ?? (isHex(v) ? v : null))

/** The measure's colour for a look. */
export const tintOf = (color: string, light: boolean) => TINTS[/--[\w-]+/.exec(color)?.[0] ?? '']?.[light ? 1 : 0] ?? null

export function palette(color: string, o: { look: Look; bg: Pick; ink: Pick; hi: Pick; /** a background of its own, not a photo nor nothing */ page: boolean; photo?: boolean }): Palette {
  const light = o.look === 'light' && !o.photo
  const vivid = tintOf(color, false) ?? BRAND.pink, tint = tintOf(color, light) ?? BRAND.pink
  const base = (paper: string, label: string): Palette => ({
    bg: paper, paper, tile: alpha(label, 0.12), label, label2: alpha(label, 0.74), value: label, sep: alpha(label, 0.2), acc: tint, own: true, glow: null, light: label === '#000000', shadow: false, coloured: false,
  })
  let p: Palette
  const bg = o.page ? picked(o.bg, BRAND.ink, vivid) : null
  if (!o.page || o.bg === 'clear') {
    p = { ...base(light ? '#ffffff' : BRAND.ink, light ? '#000000' : '#ffffff'), bg: null, shadow: !light, tile: light ? 'rgba(255, 255, 255, 0.55)' : 'rgba(0, 0, 0, 0.28)' }
    p.label2 = alpha(p.label, 0.85)
    // Without a background the look's colour goes to the big value; smaller, it would not read over just anything
    if (o.look === 'accent' && !o.photo) p.value = vivid
  } else if (bg) {
    p = { ...base(bg, inkOn(bg)), coloured: !['black', 'white', 'brand'].includes(o.bg) }
    p.acc = tintOf(color, p.light) ?? p.label
  } else if (o.look === 'accent') {
    p = { ...base(vivid, inkOn(vivid)), coloured: true }
  } else {
    p = light
      ? { ...base('#f3f4f8', '#12151c'), tile: '#ffffff', label2: 'rgba(38, 46, 66, 0.74)', sep: 'rgba(38, 46, 66, 0.16)', light: true, glow: alpha(tint, 0.14) }
      : { ...base(BRAND.ink, BRAND.light), tile: '#171a21', label2: 'rgba(226, 232, 245, 0.66)', sep: 'rgba(148, 160, 190, 0.22)', glow: alpha(tint, 0.2) }
  }
  const ink = picked(o.ink, BRAND.pink, vivid)
  if (ink) {
    Object.assign(p, { label: ink, value: ink, label2: alpha(ink, 0.8), sep: alpha(ink, 0.22) })
    if (p.bg) p.tile = alpha(ink, 0.12)
  }
  const hi = picked(o.hi, BRAND.pink, vivid)
  if (hi) { p.acc = hi; p.own = false }
  // A highlight that would vanish into the paper goes in the text's colour
  if (contrast(p.acc, p.paper) < (hi ? 1.6 : 2.4)) { p.acc = p.label; p.own = false }
  return p
}

/**
 * The colour of something in the chart: the measure's own is the highlight; the trend and what is quiet, the text's; the rest keep
 * theirs, or go in a shade of the text on a coloured paper, where they would clash or be lost.
 */
export function inkFor(p: Palette, color: string, measure: string, shade = 0.55): string {
  if (color === measure) return p.acc
  if (color.includes('--label-2')) return p.label2
  const own = tintOf(color, p.light)
  if (!own || color.includes('--d-trend')) return p.label
  return p.coloured || contrast(own, p.paper) < 1.6 ? alpha(p.label, shade) : own
}
