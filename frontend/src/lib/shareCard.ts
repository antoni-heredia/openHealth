// A chart as an image to share, drawn by hand on a canvas (no screenshot), as openRunning draws its activities: the
// measure and its trend, the chart of the range with its reference lines, a few figures. Story (9:16) or square; dark,
// light, see-through, or over a photo of yours moved and zoomed into place (as openGym's share card does it: its
// decodePhoto, panBy and zoomTo, lib/share-card.js, AGPL-3.0). The photo never leaves the phone on its own, and the
// image made is a new picture (no EXIF, no location). The phone hands it to the share sheet or saves it in the gallery
// (the Share plugin); a browser shares or downloads it.

import { lang, num } from '../i18n.ts'
import { isNative, Share } from './native.ts'

export type CardFormat = 'story' | 'square'
/** Dark, light, see-through (a sticker: no background, white text with a shadow), or over a photo of yours. */
export type CardStyle = 'dark' | 'light' | 'clear' | 'photo'

// ---------- The photo behind ----------

export interface Photo { image: CanvasImageSource; width: number; height: number; /** how much the lower part needs darkening, 0–1 */ shade: number }
/** Where the photo sits: x and y from −1 to 1 across what is left over, zoom from 1 (it just covers) to ZOOM_MAX. */
export interface Pan { x: number; y: number; zoom: number }
export const ZOOM_MAX = 4
const MAX_EDGE = 2400
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** A file as something a canvas can paint, its long edge cut to 2400 px, turned upright by its EXIF on the way in. */
export async function decodePhoto(blob: Blob): Promise<Photo> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  const s = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
  let image: CanvasImageSource = bmp
  const width = Math.round(bmp.width * s), height = Math.round(bmp.height * s)
  if (s < 1) {
    const c = document.createElement('canvas')
    c.width = width; c.height = height
    c.getContext('2d')!.drawImage(bmp, 0, 0, width, height)
    image = c
    bmp.close()
  }
  // How bright the lower half is decides how dark the shade under the text goes
  let shade = 0.6
  try {
    const probe = document.createElement('canvas')
    probe.width = probe.height = 24
    const pg = probe.getContext('2d')!
    pg.drawImage(image, 0, height * 0.5, width, height * 0.5, 0, 0, 24, 24)
    const px = pg.getImageData(0, 0, 24, 24).data
    let sum = 0
    for (let i = 0; i < px.length; i += 4) sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255
    shade = clamp(0.35 + (sum / (px.length / 4)) * 0.65, 0.35, 1)
  } catch { /* keep the default */ }
  return { image, width, height, shade }
}

/** The photo covering a W×H card at the pan. */
export function photoRect(iw: number, ih: number, W: number, H: number, pan: Pan) {
  const s = Math.max(W / iw, H / ih) * clamp(pan.zoom || 1, 1, ZOOM_MAX)
  const w = iw * s, h = ih * s
  return { x: (W - w) / 2 - (clamp(pan.x, -1, 1) * (w - W)) / 2, y: (H - h) / 2 - (clamp(pan.y, -1, 1) * (h - H)) / 2, w, h }
}

/** The pan after a drag of dx, dy card pixels: the photo follows the finger. */
export function panBy(pan: Pan, dx: number, dy: number, iw: number, ih: number, W: number, H: number): Pan {
  const r = photoRect(iw, ih, W, H, { ...pan, x: 0, y: 0 })
  const ox = r.w - W, oy = r.h - H
  return {
    zoom: clamp(pan.zoom || 1, 1, ZOOM_MAX),
    x: ox > 0.5 ? clamp((pan.x || 0) - (2 * dx) / ox, -1, 1) : 0,
    y: oy > 0.5 ? clamp((pan.y || 0) - (2 * dy) / oy, -1, 1) : 0,
  }
}

export const zoomTo = (pan: Pan, zoom: number): Pan => ({ x: clamp(pan.x, -1, 1), y: clamp(pan.y, -1, 1), zoom: clamp(zoom, 1, ZOOM_MAX) })

export const cardSize = (f: CardFormat) => SIZE[f]
const SIZE: Record<CardFormat, [number, number]> = { story: [1080, 1920], square: [1080, 1080] }

/** The colours a card can use, by name (a canvas has no CSS variables; each style has its own). */
export type Ink = 'weight' | 'trend' | 'fat' | 'muscle' | 'water' | 'visceral' | 'bone' | 'sys' | 'dia' | 'good' | 'high'

export interface CardSeries { ink: Ink; points: { x: number; y: number }[]; dots?: boolean; line?: boolean }

/** What goes on the image, already written. */
export interface ChartCard {
  kicker: string
  ink: Ink
  /** The big number, and what it is ("trend"). */
  value: string
  unit: string
  /** The line under it: the change over the range, the week's average… */
  sub: string
  /** The range, written ("22 Sep – 21 Dec 2026"). */
  range: string
  series: CardSeries[]
  refs: { y: number; label: string; ink: Ink }[]
  from: number
  to: number
  digits: number
  /** label, value */
  figures: [string, string][]
}

interface Palette { bg: string; surface: string; text: string; text2: string; grid: string; ink: Record<Ink, string>; shadow?: boolean }
const DARK: Palette = {
  bg: '#0b0d12', surface: '#171a21', text: '#f4f6fb', text2: 'rgba(226,232,245,.66)', grid: 'rgba(148,160,190,.22)',
  ink: { weight: '#2fd9bd', trend: '#f4f6fb', fat: '#ffb340', muscle: '#30d158', water: '#64d2ff', visceral: '#ff9f0a', bone: '#aeb6c4', sys: '#4f8dff', dia: '#5fd6c8', good: '#30d158', high: '#ff9f0a' },
}
const LIGHT: Palette = {
  bg: '#f3f4f8', surface: '#ffffff', text: '#12151c', text2: 'rgba(38,46,66,.74)', grid: 'rgba(38,46,66,.18)',
  ink: { weight: '#0c9484', trend: '#12151c', fat: '#c77700', muscle: '#248a3d', water: '#0a84c6', visceral: '#c96a00', bone: '#7f8797', sys: '#2467ea', dia: '#0c9484', good: '#248a3d', high: '#c96a00' },
}
const CLEAR: Palette = {
  ...DARK, bg: 'transparent', surface: 'rgba(0,0,0,.28)', text: '#ffffff', text2: 'rgba(255,255,255,.85)', grid: 'rgba(255,255,255,.3)', shadow: true,
}
const BRAND = '#fb7185'
const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, "Segoe UI", system-ui, sans-serif'

function niceStep(span: number, ticks: number) {
  const raw = span / ticks
  const p = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? raw
}

export function drawChartCard(d: ChartCard, o: { format: CardFormat; style: CardStyle; photo?: Photo | null; pan?: Pan }): HTMLCanvasElement {
  const c = document.createElement('canvas')
  drawChartCardInto(c, d, o)
  return c
}

/** The card drawn on [c] (the preview draws on its own canvas as the photo moves). */
export function drawChartCardInto(c: HTMLCanvasElement, d: ChartCard, o: { format: CardFormat; style: CardStyle; photo?: Photo | null; pan?: Pan }) {
  const [W, H] = SIZE[o.format]
  const story = o.format === 'story'
  const onPhoto = o.style === 'photo' && !!o.photo
  const P = o.style === 'clear' || onPhoto ? CLEAR : o.style === 'light' ? LIGHT : DARK
  if (c.width !== W) c.width = W
  if (c.height !== H) c.height = H
  const g = c.getContext('2d')!
  g.clearRect(0, 0, W, H)
  if (onPhoto) {
    const ph = o.photo!
    const r = photoRect(ph.width, ph.height, W, H, o.pan ?? { x: 0, y: 0, zoom: 1 })
    g.drawImage(ph.image, r.x, r.y, r.w, r.h)
    // Darker towards the bottom, where the text is: more on a bright photo
    const grad = g.createLinearGradient(0, H * (story ? 0.45 : 0.25), 0, H)
    grad.addColorStop(0, 'rgba(0,0,0,0)')
    grad.addColorStop(1, `rgba(0,0,0,${(0.75 * ph.shade).toFixed(2)})`)
    g.fillStyle = grad
    g.fillRect(0, 0, W, H)
  }
  const text = (size: number, color: string, weight = 400) => { g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color }
  if (P.bg !== 'transparent') {
    g.fillStyle = P.bg
    g.fillRect(0, 0, W, H)
  }
  // On a photo, letters and lines carry a soft shadow so they read on any colour
  const shade = (on: boolean) => {
    g.shadowColor = on && P.shadow ? 'rgba(0,0,0,.55)' : 'transparent'
    g.shadowBlur = on && P.shadow ? 12 : 0
  }
  shade(true)

  const M = 72
  // A see-through story goes over a photo, usually of someone: everything in the lower part, the chart wide and low,
  // clear of the top half (the face) and of Instagram's bars (the profile above, the reply box below)
  const low = story && !!P.shadow
  const L = low
    ? { kicker: 34, value: 112, unit: 42, sub: 34, chart: 320, tile: 0, tileLabel: 0, tileValue: 0, footGap: 220 }
    : story
      ? { kicker: 40, value: 150, unit: 52, sub: 40, chart: 1000, tile: 170, tileLabel: 30, tileValue: 58, footGap: 110 }
      : { kicker: 34, value: 118, unit: 42, sub: 34, chart: 470, tile: 140, tileLabel: 26, tileValue: 48, footGap: 56 }
  // Low: laid out from the bottom up (the foot, the figures in one line, the chart, the heading), so the top half
  // stays empty for the face and whatever the hand holds
  const figuresLine = low && d.figures.length ? 58 : 0
  const headHeight = L.value + L.sub + 30
  let y = low
    ? H - L.footGap - 52 - figuresLine - L.chart - 36 - headHeight
    : story ? 170 : 96
  // The heading: the measure, the big number, the change
  // On a photo the measure's colour may vanish into it: white there
  text(L.kicker, P.shadow ? P.text : P.ink[d.ink], 700)
  g.fillText(d.kicker.toUpperCase(), M, y)
  y += L.value
  text(L.value, P.text, 700)
  g.fillText(d.value, M, y)
  const vw = g.measureText(d.value).width
  text(L.unit, P.text2, 500)
  g.fillText(d.unit, M + vw + 18, y)
  y += L.sub + 30
  text(L.sub, P.text2, 500)
  g.fillText(d.sub, M, y)

  // The chart, in a card
  const box = { x: M - 24, y: y + (low ? 36 : story ? 60 : 40), w: W - 2 * (M - 24), h: L.chart }
  shade(false)
  g.fillStyle = P.surface
  g.beginPath(); g.roundRect(box.x, box.y, box.w, box.h, 36); g.fill()
  shade(true)
  const all = d.series.flatMap(s => s.points)
  const ys = [...all.map(p => p.y), ...d.refs.map(r => r.y)]
  let lo = Math.min(...ys), hi = Math.max(...ys)
  if (hi - lo < 1) { lo -= 1; hi += 1 }
  const step = niceStep(hi - lo, 4)
  lo = Math.floor(lo / step) * step
  hi = Math.ceil(hi / step) * step
  const pad = { l: 110, r: 40, t: 50, b: 80 }
  const cw = box.w - pad.l - pad.r, ch = box.h - pad.t - pad.b
  const x0 = d.from, x1 = Math.max(d.to, d.from + 86400_000)
  const sx = (v: number) => box.x + pad.l + ((v - x0) / (x1 - x0)) * cw
  const sy = (v: number) => box.y + pad.t + (1 - (v - lo) / (hi - lo)) * ch
  g.lineWidth = 2
  text(28, P.text2, 500)
  g.textAlign = 'right'
  for (let v = lo; v <= hi + step / 2; v += step) {
    g.strokeStyle = P.grid
    g.beginPath(); g.moveTo(box.x + pad.l, sy(v)); g.lineTo(box.x + pad.l + cw, sy(v)); g.stroke()
    g.fillText(num(v, step < 1 ? 1 : 0), box.x + pad.l - 18, sy(v) + 10)
  }
  g.textAlign = 'left'
  const span = x1 - x0
  const dateText = (ms: number) => new Date(ms).toLocaleDateString(lang, span > 300 * 86400_000 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })
  for (let i = 0; i < 3; i++) {
    const v = x0 + (span * i) / 2
    g.textAlign = i === 0 ? 'left' : i === 2 ? 'right' : 'center'
    g.fillText(dateText(v), sx(v), box.y + box.h - 30)
  }
  g.textAlign = 'left'
  for (const r of d.refs) {
    g.strokeStyle = P.ink[r.ink]
    g.setLineDash([14, 12]); g.lineWidth = 3
    g.beginPath(); g.moveTo(box.x + pad.l, sy(r.y)); g.lineTo(box.x + pad.l + cw, sy(r.y)); g.stroke()
    g.setLineDash([])
    text(26, P.ink[r.ink], 600)
    g.fillText(r.label, box.x + pad.l + 12, sy(r.y) - 12)
  }
  for (const s of d.series) {
    const col = P.ink[s.ink]
    if (s.line && s.points.length > 1) {
      g.strokeStyle = col; g.lineWidth = 7; g.lineJoin = 'round'; g.lineCap = 'round'
      g.beginPath()
      s.points.forEach((p, i) => (i ? g.lineTo(sx(p.x), sy(p.y)) : g.moveTo(sx(p.x), sy(p.y))))
      g.stroke()
    }
    if (s.dots ?? !s.line) {
      g.fillStyle = col
      g.globalAlpha = s.line ? 0.5 : 0.9
      const r = s.points.length > 150 ? 5 : 8
      for (const p of s.points) { g.beginPath(); g.arc(sx(p.x), sy(p.y), r, 0, Math.PI * 2); g.fill() }
      g.globalAlpha = 1
    }
  }

  // The figures: in one line under the chart on a photo (the change is already in the heading), else two to four tiles
  if (low && d.figures.length) {
    const line = d.figures.filter(([, v]) => !/^[−+]/.test(v)).map(([l, v]) => `${l} ${v}`)
    text(32, P.text, 600)
    g.fillText(line.slice(0, 3).join('   ·   '), M, box.y + box.h + 58, W - 2 * M)
  } else if (d.figures.length) {
    const ty = box.y + box.h + (low ? 28 : story ? 48 : 32)
    const n = Math.min(4, d.figures.length)
    const gap = 20
    const tw = (W - 2 * (M - 24) - gap * (n - 1)) / n
    const th = L.tile
    d.figures.slice(0, n).forEach(([label, value], i) => {
      const tx = M - 24 + i * (tw + gap)
      shade(false)
      g.fillStyle = P.surface
      g.beginPath(); g.roundRect(tx, ty, tw, th, 28); g.fill()
      shade(true)
      text(L.tileLabel, P.text2, 500)
      g.fillText(label, tx + 28, ty + L.tileLabel + 22, tw - 40)
      text(L.tileValue, P.text, 700)
      g.fillText(value, tx + 28, ty + th - 28, tw - 40)
    })
  }

  // The foot: the range and the app
  const foot = H - L.footGap
  text(32, P.text2, 500)
  g.fillText(d.range, M, foot)
  text(34, BRAND, 700)
  g.textAlign = 'right'
  g.fillText('openHealth', W - M, foot)
  g.textAlign = 'left'
  g.shadowColor = 'transparent'
}

// ---------- Out of the app ----------

const base64 = (c: HTMLCanvasElement) => { const u = c.toDataURL('image/png'); return u.slice(u.indexOf(',') + 1) }

function download(c: HTMLCanvasElement, name: string) {
  const a = document.createElement('a')
  a.href = c.toDataURL('image/png')
  a.download = `${name}.png`
  a.click()
}

/** To the share sheet on the phone (WhatsApp, Telegram, Instagram…); a browser shares the file where it can. */
export async function shareCard(c: HTMLCanvasElement, name: string, text: string) {
  if (isNative) return Share.image({ png: base64(c), name, text })
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'))
  const file = blob && new File([blob], `${name}.png`, { type: 'image/png' })
  if (file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  download(c, name)
}

/** Into the gallery on the phone (Pictures/openHealth); a browser downloads it. */
export async function saveCard(c: HTMLCanvasElement, name: string) {
  if (isNative) return Share.save({ png: base64(c), name })
  download(c, name)
}
