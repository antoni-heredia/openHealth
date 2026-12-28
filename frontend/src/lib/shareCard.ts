// A measure as an image to share, drawn by hand on a canvas (no screenshot): five templates, three sizes, and each thing on it
// switched on or off. In three steps, so that what goes where is tested without a canvas:
//   ShareModel  what the image can say (each screen writes its own)
//   layout()    where it goes, for a template, a size and what is switched on, and what did not fit
//   draw()      paints it, with the photo if there is one
// The templates, the switches, the sizes with their free edges and how the texts are fitted come from openGym's share card
// (frontend/src/lib/share-card.js), AGPL-3.0. The colours are in lib/shareColors.ts and the photo in lib/sharePhoto.ts.

import { lang, t } from '../i18n.ts'
import type { Series } from '../components/TrendChart.tsx'
import { scaleOf, tickText } from './scale.ts'
import { alpha, BRAND, inkFor, type Palette } from './shareColors.ts'
import { photoRect, type Pan, type Photo } from './sharePhoto.ts'

/**
 * classic: the figure, the chart, the numbers. photo: low, over a photo of yours, or over nothing to put it on one later. list: the
 * readings one by one. sticker: see-through and cut to its size. full: every reading, as long as it takes.
 */
export type Template = 'classic' | 'photo' | 'list' | 'sticker' | 'full'
export const TEMPLATES: Template[] = ['classic', 'photo', 'list', 'sticker', 'full']
export type Format = 'story' | 'portrait' | 'square'
/** A story leaves its edges to Instagram's own: the profile above, the reply below. */
export const FORMATS: Record<Format, { w: number; h: number; top: number; bottom: number; /** a photo's text may go lower */ low: number }> = {
  story: { w: 1080, h: 1920, top: 250, bottom: 340, low: 250 },
  portrait: { w: 1080, h: 1350, top: 100, bottom: 100, low: 80 },
  square: { w: 1080, h: 1080, top: 84, bottom: 84, low: 70 },
}
/** What can be switched off, in the order it is offered. */
export const PARTS = ['title', 'date', 'value', 'note', 'chart', 'scale', 'refs', 'figures', 'rows', 'logo'] as const
export type Part = typeof PARTS[number]
/** Those that say a number: off at first while the charts hide theirs (lib/chartNumbers.ts). */
export const NUMBERS: Part[] = ['value', 'note', 'scale', 'refs', 'figures', 'rows']

export interface ShareChart {
  /** As TrendChart takes them; bars with [stack] go one on top of another. */
  series: (Series & { stack?: boolean })[]
  refs?: { y: number; label: string; color?: string }[]
  from: number
  to: number
  unit?: string
  /** A day by its hours. */
  hours?: { tz: string; gap: number }
  /** A night instead of series: lanes from the top, and the stretches in them. */
  lanes?: { names: { name: string; color: string }[]; spans: { from: number; to: number; lane: number }[]; tz: string }
}

/** What goes on the image, already written. */
export interface ShareModel {
  title: string
  /** The measure's, as in styles.css: var(--d-weight). */
  color: string
  date: string
  value: string
  unit?: string
  /** The line under the value: the change, the average of the week… */
  note?: string
  figures: { label: string; value: string }[]
  chart: ShareChart | null
  /** The readings, the newest first. */
  rows: { label: string; value: string }[]
}

/** The parts this one has something for, in a template. */
export const partsOf = (m: ShareModel, template: Template): Part[] => PARTS.filter(p => {
  if (p === 'value' || p === 'note') return !!m[p]
  if (p === 'chart') return !!m.chart
  if (p === 'scale') return !!m.chart && !m.chart.lanes
  if (p === 'refs') return !!m.chart?.refs?.length
  if (p === 'figures') return m.figures.length > 0
  if (p === 'rows') return m.rows.length > 0 && (template === 'list' || template === 'full')
  return true
})

// ---------- Texts that fit ----------

export type Measure = (text: string, weight: number, size: number) => number

/** In lines of [width], broken between words; what does not fit in [max] of them ends in "…". */
export function wrap(text: string, width: number, measure: (s: string) => number, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean), lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (!line || measure(next) <= width) { line = next; continue }
    lines.push(line)
    line = w
  }
  if (line) lines.push(line)
  const cut = lines.length > max
  return lines.slice(0, max).map((l, i) => {
    if (measure(l) <= width && !(cut && i === max - 1)) return l
    let s = l
    while (s && measure(s + '…') > width) s = s.slice(0, -1)
    return s.trimEnd() + '…'
  })
}
const fit = (text: string, width: number, measure: Measure, weight: number, size: number, least: number) => {
  while (size > least && measure(text, weight, size) > width) size -= 2
  return size
}

// ---------- Where everything goes ----------

export type Item =
  | { kind: 'photo' | 'glow' }
  | { kind: 'shade'; y: number }
  | { kind: 'bar' | 'tile'; x: number; y: number; w: number; h: number }
  | { kind: 'sep'; x: number; y: number; w: number }
  | { kind: 'chart'; x: number; y: number; w: number; h: number; panel: boolean }
  | { kind: 'text'; text: string; x: number; y: number; size: number; weight: number; color: 'label' | 'label2' | 'value'; end?: boolean; track?: number }
  | { kind: 'brand'; x: number; y: number; size: number; badge: boolean }
export interface Layout { w: number; h: number; items: Item[]; /** switched on, and without room */ left: Part[] }

const PAD = 88
const INNER = 1080 - 2 * PAD
const lineOf = (size: number) => Math.round(size * 1.26)
/** The longest a full one gets: past it, a phone does not open it and a chat refuses it. */
export const FULL_MAX = 6000

export function layout(m: ShareModel, o: { template: Template; format: Format; show: ReadonlySet<Part>; measure: Measure; /** a photo is there already */ photo?: boolean }): Layout {
  const { measure } = o
  const F = FORMATS[o.format], small = o.format === 'square'
  const has = new Set(partsOf(m, o.template).filter(p => o.show.has(p)))
  const figures = has.has('figures') ? m.figures : []
  const items: Item[] = [], left: Part[] = []
  let y = 0

  const line = (text: string, size: number, weight: number, color: 'label' | 'label2' = 'label', extra: { end?: boolean; track?: number } = {}) => {
    items.push({ kind: 'text', text, x: extra.end ? PAD + INNER : PAD, y: y + size, size, weight, color, ...extra })
  }
  const cut = (text: string, size: number, weight: number, width = INNER) => wrap(text, width, s => measure(s, weight, size), 1)[0]
  /** Title, date, the big value and its line: each its height, drawn only with [put]. */
  const heading = (s: { title: number; date: number; value: number; note: number }, put: boolean) => {
    const from = y
    if (has.has('title')) { if (put) line(cut(m.title, s.title, 700), s.title, 700, 'label', { track: -0.02 }); y += lineOf(s.title) }
    if (has.has('date')) { if (put) line(cut(m.date, s.date, 500), s.date, 500, 'label2'); y += lineOf(s.date) + 4 }
    if (has.has('value')) {
      const unit = m.unit ?? '', us = Math.round(s.value * 0.34)
      const room = INNER - (unit ? measure(unit, 500, us) + 20 : 0)
      const size = fit(m.value, room, measure, 700, s.value, 40)
      y += Math.round(s.value * 0.06)
      if (put) {
        const value = cut(m.value, size, 700, room)
        items.push({ kind: 'text', text: value, x: PAD, y: y + size, size, weight: 700, color: 'value', track: -0.03 })
        if (unit) items.push({ kind: 'text', text: unit, x: PAD + measure(value, 700, size) - value.length * size * 0.03 + size * 0.14, y: y + size, size: us, weight: 500, color: 'label2' })
      }
      y += Math.round(size * 1.2)
    }
    if (has.has('note')) { if (put) line(cut(m.note!, s.note, 500), s.note, 500, 'label2'); y += lineOf(s.note) + 6 }
    const tall = y - from
    if (!put) y = from
    return tall
  }
  // Up to three in a row; four go two and two, or in one row where height is short
  const per = figures.length === 4 ? (small ? 4 : 2) : 3
  const figureRows = Array.from({ length: Math.ceil(figures.length / per) }, (_, i) => figures.slice(i * per, (i + 1) * per))
  const tileH = small ? 122 : 150, GAP = 18
  const tilesH = figureRows.length ? figureRows.length * (tileH + GAP) - GAP : 0
  const tiles = () => figureRows.forEach((row, r) => {
    const w = (INNER - GAP * (row.length - 1)) / row.length, ty = y + r * (tileH + GAP)
    // One size for all the values, the one the tightest fits at
    const most = Math.min(...figures.map(f => fit(f.value, (INNER - GAP * (figureRows[0].length - 1)) / figureRows[0].length - 48, measure, 700, small ? 44 : 54, 22)))
    row.forEach((f, i) => {
      const x = PAD + i * (w + GAP), label = small ? 24 : 27
      items.push({ kind: 'tile', x, y: ty, w, h: tileH })
      items.push({ kind: 'text', text: cut(f.label, label, 500, w - 48), x: x + 24, y: ty + 20 + label, size: label, weight: 500, color: 'label2' })
      items.push({ kind: 'text', text: cut(f.value, most, 700, w - 48), x: x + 24, y: ty + tileH - 26, size: most, weight: 700, color: 'label', track: -0.01 })
    })
  })
  /** The figures without boxes, the value over its name. */
  const statsH = (size: number) => (figures.length ? Math.ceil(figures.length / 4) * (lineOf(size) + 40) : 0)
  const stats = (size: number) => {
    const n = Math.min(4, figures.length), w = (INNER - 24 * (n - 1)) / n
    const s = Math.min(...figures.map(f => fit(f.value, w, measure, 700, size, 22)))
    figures.forEach((f, i) => {
      const x = PAD + (i % 4) * (w + 24), ty = y + Math.floor(i / 4) * (lineOf(size) + 40)
      items.push({ kind: 'text', text: cut(f.value, s, 700, w), x, y: ty + size, size: s, weight: 700, color: 'label', track: -0.01 })
      items.push({ kind: 'text', text: cut(f.label, 26, 500, w), x, y: ty + size + 34, size: 26, weight: 500, color: 'label2' })
    })
    y += statsH(size)
  }
  const chart = (h: number, panel: boolean) => { items.push({ kind: 'chart', x: PAD, y, w: INNER, h, panel }); y += h }
  const foot = (bottom: number) => {
    items.push({ kind: 'sep', x: PAD, y: bottom - 74, w: INNER })
    items.push({ kind: 'brand', x: PAD, y: bottom - 6, size: small ? 36 : 40, badge: false })
  }
  const FOOT = has.has('logo') ? 108 : 0
  const rowSize = small ? 32 : 36, rowH = lineOf(rowSize) + (small ? 18 : 24)
  const row = (r: { label: string; value: string }, first: boolean) => {
    if (!first) items.push({ kind: 'sep', x: PAD, y: y - 1, w: INNER })
    y += (rowH - lineOf(rowSize)) / 2
    const value = cut(r.value, rowSize, 700, INNER * 0.62)
    line(value, rowSize, 700, 'label', { end: true })
    line(cut(r.label, rowSize, 500, INNER - measure(value, 700, rowSize) - 32), rowSize, 500, 'label2')
    y += rowH - (rowH - lineOf(rowSize)) / 2
  }
  const more = (n: number) => { y += 10; line(t('and {n} more', { n }), 30, 500, 'label2'); y += lineOf(30) }
  const MORE = lineOf(30) + 10
  const top = (at: number) => { items.push({ kind: 'glow' }); y = at; items.push({ kind: 'bar', x: PAD, y, w: 84, h: 10 }); y += 10 + (small ? 26 : 40) }

  if (o.template === 'photo') {
    if (o.photo) items.push({ kind: 'photo' })
    // From the bottom up: the foot, the figures in one line, the chart, the heading. The top is left to the photo
    const bottom = F.h - F.low, gap = small ? 20 : 26
    const sizes = small ? { title: 38, date: 0, value: 96, note: 30 } : { title: 42, date: 0, value: 120, note: 34 }
    const footH = has.has('logo') || has.has('date') ? 74 : 0
    // The date goes at the foot, beside the logo
    const dated = has.delete('date')
    const said = figures.map(f => `${f.label} ${f.value}`)
    while (said.length > 1 && measure(said.join('   ·   '), 600, 32) > INNER) said.pop()
    const head = heading(sizes, false), figs = said.length ? 32 + gap : 0
    const room = bottom - F.top - footH - figs - head - 2 * gap
    // No higher than half a story, where a face goes
    const want = Math.min(small ? 260 : 330, o.format === 'story' ? Math.max(210, bottom - F.h * 0.5 - footH - figs - head - 2 * gap) : 330)
    const chartH = has.has('chart') ? Math.min(want, room) : 0
    if (has.has('chart') && chartH < 160) left.push('chart')
    const tall = chartH >= 160 ? chartH + gap : 0
    y = bottom - footH - figs - tall - head
    items.push({ kind: 'shade', y: Math.max(0, y - (small ? 200 : 420)) })
    heading(sizes, true)
    if (tall) { y += gap / 2; chart(chartH, true); y += gap / 2 }
    if (said.length) { y += gap / 2; line(cut(said.join('   ·   '), 32, 600), 32, 600); y += figs - gap / 2 }
    y = bottom
    if (has.has('logo')) items.push({ kind: 'brand', x: PAD, y: bottom - 14, size: 34, badge: true })
    if (dated) items.push({ kind: 'text', text: cut(m.date, 30, 500, INNER - (has.has('logo') ? 300 : 0)), x: has.has('logo') ? PAD + INNER : PAD, y: bottom - 16, size: 30, weight: 500, color: 'label2', end: has.has('logo') })
    return { w: F.w, h: F.h, items, left }
  }

  if (o.template === 'sticker') {
    y = 56
    if (has.has('logo')) { items.push({ kind: 'brand', x: PAD, y: y + 38, size: 34, badge: true }); y += 92 }
    heading({ title: 52, date: 32, value: 140, note: 34 }, true)
    if (has.has('chart')) { y += 18; chart(320, false); y += 26 }
    if (figures.length) { y += 8; stats(48) }
    return { w: 1080, h: Math.max(240, Math.round(y + 48)), items, left }
  }

  if (o.template === 'full') {
    top(110)
    heading({ title: 60, date: 34, value: 150, note: 36 }, true)
    if (figures.length) { y += 26; tiles(); y += tilesH }
    if (has.has('chart')) { y += 30; chart(460, true) }
    if (has.has('rows')) {
      y += 34
      const room = Math.floor((FULL_MAX - 100 - FOOT - MORE - y) / rowH), n = Math.min(m.rows.length, room)
      m.rows.slice(0, n).forEach((r, i) => row(r, i === 0))
      if (n < m.rows.length) more(m.rows.length - n)
    }
    const h = Math.max(1080, Math.floor(y + FOOT + 100))
    if (FOOT) foot(h - 90)
    return { w: 1080, h, items, left }
  }

  // Classic and list: from the top of what is free down, with the logo at its foot
  const list = o.template === 'list'
  top(F.top)
  heading(small ? { title: 50, date: 30, value: list ? 84 : 112, note: 30 } : { title: 60, date: 34, value: list ? 112 : 160, note: 36 }, true)
  const bottom = F.h - F.bottom, gap = small ? 20 : 32
  const least = small ? 190 : 260
  if (!list) {
    const room = bottom - FOOT - y - (tilesH ? tilesH + gap : 0) - gap
    if (has.has('chart')) {
      if (room >= least) { y += gap; chart(Math.min(room, 860), true) } else left.push('chart')
    }
    if (tilesH) { y += gap; tiles(); y += tilesH }
  } else {
    if (figures.length) { y += gap * 0.6; stats(small ? 38 : 46) }
    const room = bottom - FOOT - y - gap * 0.5
    const rows = has.has('rows') ? m.rows : [], some = Math.min(rows.length, small ? 3 : 4)
    const need = (n: number) => n * rowH + (rows.length > n ? MORE : 0)
    // The list first; the chart takes what it leaves, down to a few rows
    let chartH = 0
    if (has.has('chart')) {
      chartH = Math.min(small ? 260 : 380, room - need(some) - gap)
      if (chartH < (small ? 170 : 220)) { chartH = 0; left.push('chart') }
    }
    if (chartH) { y += gap * 0.5; chart(chartH, true); y += gap * 0.5 }
    let n = rows.length
    while (n > 0 && need(n) > room - (chartH ? chartH + gap : 0)) n--
    if (rows.length && !n) left.push('rows')
    rows.slice(0, n).forEach((r, i) => row(r, i === 0))
    if (n && n < rows.length) more(rows.length - n)
  }
  if (FOOT) foot(bottom)
  return { w: F.w, h: F.h, items, left }
}

// ---------- Painting it ----------

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", Roboto, "Segoe UI", system-ui, sans-serif'
type G = CanvasRenderingContext2D
export const measureOn = (g: G): Measure => (text, weight, size) => { g.font = `${weight} ${size}px ${FONT}`; return g.measureText(text).width }

function write(g: G, text: string, x: number, y: number, size: number, weight: number, color: string, o: { align?: CanvasTextAlign; track?: number } = {}) {
  g.font = `${weight} ${size}px ${FONT}`
  g.fillStyle = color
  g.textAlign = o.align ?? 'left'
  if ('letterSpacing' in g) g.letterSpacing = `${((o.track ?? 0) * size).toFixed(1)}px`
  g.fillText(text, x, y)
  if ('letterSpacing' in g) g.letterSpacing = '0px'
  g.textAlign = 'left'
}
const box = (g: G, x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); g.fill() }

/** openHealth's mark and name; on its own dark badge where the paper is not ours. */
function brand(g: G, x: number, y: number, size: number, badge: boolean, p: Palette) {
  const mark = size * 1.15, gap = size * 0.32
  g.font = `700 ${size}px ${FONT}`
  const open = g.measureText('open').width, whole = g.measureText('openHealth').width
  if (badge) {
    g.fillStyle = BRAND.ink
    box(g, x, y - size * 1.28, mark + gap + whole + size * 1.1, size * 1.85, size)
    x += size * 0.5
  }
  const s = mark / 64, my = y - size * 0.36 - mark / 2
  g.fillStyle = BRAND.pink
  box(g, x, my, mark, mark, 14 * s)
  g.save()
  g.translate(x, my); g.scale(s, s)
  g.strokeStyle = BRAND.mark; g.lineWidth = 4.5; g.lineCap = 'round'; g.lineJoin = 'round'
  g.stroke(new Path2D('M10 34h11l4-9 6 18 6-24 5 15h12'))
  g.restore()
  x += mark + gap
  const word = badge ? BRAND.light : p.label
  write(g, 'open', x, y, size, 700, word)
  // The pink of the name, where it reads
  write(g, 'Health', x + open, y, size, 700, badge || !p.coloured ? (p.light && !badge ? '#e11d48' : BRAND.pink) : word)
}

const DAY = 86400_000, HOUR = 3600_000

function drawChart(g: G, c: ShareChart, at: { x: number; y: number; w: number; h: number; panel: boolean }, p: Palette, color: string, show: ReadonlySet<Part>, shade: (on: boolean) => void) {
  if (at.panel) { shade(false); g.fillStyle = p.tile; box(g, at.x, at.y, at.w, at.h, 36) }
  shade(true)
  const small = at.h < 380, axis = small ? 24 : 27, measure = measureOn(g)
  const edge = at.panel ? 34 : 0
  // The readings and their trend both in the text's colour: the readings go paler
  const twins = p.acc === p.label && c.series.some(s => s.color.includes('--d-trend'))
  const ink = (of: string, i = 0) => (twins && of === color ? alpha(p.label, 0.5) : inkFor(p, of, color, [0.95, 0.72, 0.5, 0.3][i] ?? 0.5))
  let top = at.y + (at.panel ? 34 : 14)
  const bottom = at.y + at.h - (at.panel ? 26 : 0) - axis - 14
  const time = (ms: number, tz: string) => new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit', timeZone: tz })

  if (c.lanes) {
    const { names, spans, tz } = c.lanes
    const l = at.x + edge + Math.max(...names.map(n => measure(n.name, 500, axis))) + 24, w = at.x + at.w - edge - l
    const gap = small ? 6 : 10, h = (bottom - top - gap * (names.length - 1)) / names.length
    const sx = (ms: number) => l + ((ms - c.from) / (c.to - c.from)) * w
    names.forEach((n, i) => {
      const y = top + i * (h + gap)
      shade(false)
      g.fillStyle = p.sep; g.globalAlpha = 0.45; box(g, l, y, w, h, 8); g.globalAlpha = 1
      shade(true)
      write(g, n.name, at.x + edge, y + h / 2 + axis * 0.36, axis, 500, p.label2)
    })
    shade(false)
    for (const s of spans) {
      const i = Math.max(0, s.lane), y = top + (s.lane < 0 ? 1 : i) * (h + gap)
      // Asleep, without saying how: over all the lanes of sleep
      g.fillStyle = ink(names[s.lane < 0 ? names.length - 2 : i].color, names.length - 1 - i)
      box(g, sx(s.from), y, Math.max(3, sx(s.to) - sx(s.from) - 2), s.lane < 0 ? (h + gap) * (names.length - 1) - gap : h, 6)
    }
    shade(true)
    write(g, time(c.from, tz), l, bottom + axis + 12, axis, 500, p.label2)
    write(g, time(c.to, tz), l + w, bottom + axis + 12, axis, 500, p.label2, { align: 'right' })
    return
  }

  const all = c.series.flatMap(s => s.points)
  if (!all.length) return
  // With two or more, which is which
  if (c.series.length > 1) {
    let x = at.x + edge
    c.series.forEach((s, i) => {
      shade(false); g.fillStyle = ink(s.color, i); box(g, x, top + axis * 0.18, axis * 0.7, axis * 0.7, 6); shade(true)
      write(g, s.name, x + axis, top + axis * 0.86, axis, 500, p.label2)
      x += axis + measure(s.name, 500, axis) + 30
    })
    top += axis + (small ? 18 : 28)
  }
  const bars = c.series.some(s => s.bars), daily = bars && !c.hours
  const stacked = c.series.some(s => s.stack)
  const sums = new Map<number, number>()
  if (stacked) for (const q of all) sums.set(q.x, (sums.get(q.x) ?? 0) + q.y)
  const refs = show.has('refs') ? c.refs ?? [] : []
  const { lo, hi, step } = scaleOf([...(stacked ? sums.values() : all.map(q => q.y)), ...refs.map(r => r.y), ...(bars ? [0] : [])])
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step)
  const tick = (v: number) => tickText(v, step)
  const scale = show.has('scale')
  const l = at.x + edge + (scale ? Math.max(...ticks.map(v => measure(tick(v), 500, axis))) + 18 : 0), w = at.x + at.w - edge - l
  const xs = all.map(q => q.x)
  const x0 = daily ? Math.min(...xs) - 0.6 * DAY : c.from, x1 = Math.max(daily ? Math.max(...xs) + 0.6 * DAY : c.to, x0 + (c.hours ? HOUR : DAY))
  const sx = (v: number) => l + ((v - x0) / (x1 - x0)) * w, sy = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top)
  g.lineWidth = 2
  for (const v of ticks) {
    g.strokeStyle = p.sep
    g.beginPath(); g.moveTo(l, sy(v)); g.lineTo(l + w, sy(v)); g.stroke()
    if (scale) write(g, tick(v), l - 18, sy(v) + axis * 0.36, axis, 500, p.label2, { align: 'right' })
  }
  const date = (ms: number) => (c.hours ? time(ms, c.hours.tz) : new Date(ms).toLocaleDateString(lang, x1 - x0 > 300 * DAY ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }))
  const marks = c.hours ? 5 : 3, inside = daily ? 0.6 * DAY : 0
  for (let i = 0; i < marks; i++) {
    const v = x0 + inside + ((x1 - x0 - 2 * inside) * i) / (marks - 1)
    write(g, date(v), i === 0 ? l : i === marks - 1 ? l + w : sx(v), bottom + axis + 12, axis, 500, p.label2, { align: i === 0 ? 'left' : i === marks - 1 ? 'right' : 'center' })
  }
  for (const r of refs) {
    const col = r.color ? ink(r.color) : p.label2
    g.strokeStyle = col; g.setLineDash([14, 12]); g.lineWidth = 3
    g.beginPath(); g.moveTo(l, sy(r.y)); g.lineTo(l + w, sy(r.y)); g.stroke()
    g.setLineDash([])
    // Beside its line, wherever it covers the least: the dots, the lines of the scale, the names on top
    const wide = measure(r.label, 600, axis) + 20, at = sy(r.y)
    const covers = (x: number, y: number) => (y - axis < top - 4 || y > bottom ? 100 : 0) + ticks.filter(v => sy(v) > y - axis && sy(v) < y + 4).length
      + 2 * all.filter(q => sx(q.x) > x - 14 && sx(q.x) < x + wide && sy(q.y) > y - axis - 4 && sy(q.y) < y + 10).length
    const places = [0, 0.2, 0.4, 0.6, 0.8, 1].flatMap(k => [at - 10, at + axis + 4].map(y => ({ x: l + 10 + k * (w - wide - 10), y })))
    const best = places.reduce((a, b) => (covers(b.x, b.y) < covers(a.x, a.y) ? b : a))
    // Nowhere free: on a little of the paper
    if (p.bg && covers(best.x, best.y)) { g.fillStyle = alpha(p.paper, 0.8); box(g, best.x - 8, best.y - axis, wide - 4, axis * 1.3, 8) }
    write(g, r.label, best.x, best.y, axis, 600, col)
  }
  const under = new Map<number, number>()
  c.series.forEach((s, i) => {
    const col = ink(s.color, i)
    g.fillStyle = g.strokeStyle = col
    if (s.bars) {
      const slot = (w * (c.hours ? HOUR : DAY)) / (x1 - x0), wide = Math.max(3, Math.min(56, slot - Math.min(8, slot * 0.28)))
      shade(false)
      for (const q of s.points) {
        if (!(q.y > 0)) continue
        const from = under.get(q.x) ?? 0, y = sy(from + q.y), r = Math.min(10, wide / 2)
        // Rounded where it ends; in a stack, only the last one on top
        const last = !stacked || from + q.y >= (sums.get(q.x) ?? 0) - 1e-6
        g.beginPath(); g.roundRect(sx(q.x) - wide / 2, y, wide, Math.max(1, sy(from) - y - (stacked && from > 0 ? 2 : 0)), last ? [r, r, 0, 0] : 0); g.fill()
        if (stacked) under.set(q.x, from + q.y)
      }
      shade(true)
      return
    }
    if (s.line) {
      g.lineWidth = small ? 6 : 7; g.lineJoin = g.lineCap = 'round'
      g.beginPath()
      s.points.forEach((q, k) => (k && q.x - s.points[k - 1].x <= (c.hours?.gap ?? Infinity) ? g.lineTo(sx(q.x), sy(q.y)) : g.moveTo(sx(q.x), sy(q.y))))
      g.stroke()
    }
    if (s.dots ?? !s.line) {
      g.globalAlpha = s.line ? 0.55 : 0.92
      const r = (s.points.length > 150 ? 5 : 8) * (small ? 0.85 : 1)
      for (const q of s.points) { g.beginPath(); g.arc(sx(q.x), sy(q.y), r, 0, Math.PI * 2); g.fill() }
      g.globalAlpha = 1
    }
  })
}

/** A layout on [canvas], which takes its size. */
export function draw(canvas: HTMLCanvasElement, L: Layout, m: ShareModel, p: Palette, show: ReadonlySet<Part>, photo?: { photo: Photo; pan: Pan } | null) {
  if (canvas.width !== L.w) canvas.width = L.w
  if (canvas.height !== L.h) canvas.height = L.h
  const g = canvas.getContext('2d')!
  g.clearRect(0, 0, L.w, L.h)
  if (p.bg) { g.fillStyle = p.bg; g.fillRect(0, 0, L.w, L.h) }
  const shade = (on: boolean) => { g.shadowColor = on && p.shadow ? 'rgba(0, 0, 0, 0.5)' : 'transparent'; g.shadowBlur = on && p.shadow ? 16 : 0; g.shadowOffsetY = on && p.shadow ? 2 : 0 }
  for (const i of L.items) {
    shade(false)
    if (i.kind === 'glow') {
      if (!p.glow || !p.bg) continue
      const r = g.createRadialGradient(L.w * 0.92, 90, 0, L.w * 0.92, 90, L.w * 0.95)
      r.addColorStop(0, p.glow); r.addColorStop(1, 'rgba(0, 0, 0, 0)')
      g.fillStyle = r; g.fillRect(0, 0, L.w, L.h)
    } else if (i.kind === 'photo') {
      if (!photo) continue
      const r = photoRect(photo.photo.width, photo.photo.height, L.w, L.h, photo.pan)
      g.drawImage(photo.photo.image, r.x, r.y, r.w, r.h)
    } else if (i.kind === 'shade') {
      // Darker towards the text: more on a bright photo
      if (!photo) continue
      const k = photo.photo.shade, r = g.createLinearGradient(0, i.y, 0, L.h)
      r.addColorStop(0, 'rgba(0, 0, 0, 0)'); r.addColorStop(0.4, `rgba(0, 0, 0, ${(0.4 * k).toFixed(2)})`); r.addColorStop(1, `rgba(0, 0, 0, ${(0.45 + 0.35 * k).toFixed(2)})`)
      g.fillStyle = r; g.fillRect(0, i.y, L.w, L.h - i.y)
    } else if (i.kind === 'bar') { g.fillStyle = p.acc; box(g, i.x, i.y, i.w, i.h, i.h / 2) }
    else if (i.kind === 'tile') { g.fillStyle = p.tile; box(g, i.x, i.y, i.w, i.h, 30) }
    else if (i.kind === 'sep') { g.fillStyle = p.sep; g.fillRect(i.x, i.y, i.w, 2) }
    else if (i.kind === 'chart') drawChart(g, m.chart!, i, p, m.color, show, shade)
    else if (i.kind === 'brand') brand(g, i.x, i.y, i.size, i.badge || !p.bg, p)
    else if (i.kind === 'text') { shade(true); write(g, i.text, i.x, i.y, i.size, i.weight, p[i.color], { align: i.end ? 'right' : 'left', track: i.track }) }
  }
  shade(false)
}
