// A chart as an image to share, drawn by hand on a canvas (no screenshot), as openRunning draws its activities: the
// measure and its trend, the chart of the range with its reference lines, a few figures. Story (9:16) or square, dark or
// light. The phone hands it to the share sheet or saves it in the gallery (the Share plugin); a browser shares or
// downloads it.

import { lang, num } from '../i18n.ts'
import { isNative, Share } from './native.ts'

export type CardFormat = 'story' | 'square'
/** Dark, light, or see-through (a sticker for a story or a photo: no background, white text with a shadow). */
export type CardStyle = 'dark' | 'light' | 'clear'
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
  bg: '#000000', surface: '#1c1c1e', text: '#ffffff', text2: 'rgba(235,235,245,.6)', grid: 'rgba(84,84,88,.6)',
  ink: { weight: '#40c8e0', trend: '#ffffff', fat: '#ffb340', muscle: '#30d158', water: '#64d2ff', visceral: '#ff9f0a', bone: '#aeaeb2', sys: '#ff6b6b', dia: '#5e9cff', good: '#30d158', high: '#ff9f0a' },
}
const LIGHT: Palette = {
  bg: '#f2f2f7', surface: '#ffffff', text: '#000000', text2: 'rgba(60,60,67,.75)', grid: 'rgba(60,60,67,.22)',
  ink: { weight: '#0e8fa8', trend: '#000000', fat: '#c77700', muscle: '#248a3d', water: '#0a84c6', visceral: '#c96a00', bone: '#8e8e93', sys: '#d92d2d', dia: '#1f6fe0', good: '#248a3d', high: '#c96a00' },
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

export function drawChartCard(d: ChartCard, o: { format: CardFormat; style: CardStyle }): HTMLCanvasElement {
  const [W, H] = SIZE[o.format]
  const story = o.format === 'story'
  const P = o.style === 'clear' ? CLEAR : o.style === 'light' ? LIGHT : DARK
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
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
  return c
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
