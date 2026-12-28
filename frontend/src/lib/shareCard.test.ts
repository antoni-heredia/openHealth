import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { FORMATS, FULL_MAX, layout, PARTS, partsOf, TEMPLATES, wrap, type Format, type Item, type Measure, type Part, type ShareModel, type Template } from './shareCard.ts'
import { BACKGROUNDS, contrast, HIGHLIGHTS, inkFor, INKS, LOOKS, palette, TINTS } from './shareColors.ts'

// Wider than any real font, so what fits here fits on a phone
const measure: Measure = (text, _weight, size) => text.length * size * 0.6
const DAY = 86400_000
const model = (over: Partial<ShareModel> = {}): ShareModel => ({
  title: 'Weight', color: 'var(--d-weight)', date: '28 Sep – 28 Dec 2026', value: '71.4', unit: 'kg', note: 'Trend 71.6 kg',
  figures: [{ label: 'Change', value: '−1.2 kg' }, { label: 'Body fat', value: '18.4 %' }, { label: 'Muscle', value: '55.1 kg' }],
  chart: { series: [{ name: 'Weight', color: 'var(--d-weight)', dots: true, points: Array.from({ length: 30 }, (_, i) => ({ x: i * DAY, y: 71 + i / 30 })) }], from: 0, to: 30 * DAY, refs: [{ y: 70, label: 'Goal' }] },
  rows: Array.from({ length: 30 }, (_, i) => ({ label: `Mon ${i + 1} Dec`, value: `${71 + i / 10} kg` })),
  ...over,
})
const long = model({
  title: 'Estimated blood pressure, as the band works it out through the whole day', value: '123,456.7', unit: 'millimetres', note: 'Average of the last seven days at home, mornings and evenings, two readings each',
  figures: Array.from({ length: 4 }, (_, i) => ({ label: `A long name for a figure ${i}`, value: '10 h 48 min and more' })),
  rows: Array.from({ length: 1000 }, (_, i) => ({ label: `A reading with a long label, number ${i}`, value: '123/45 mmHg and more' })),
})
const formats = Object.keys(FORMATS) as Format[]
const all = new Set<Part>(PARTS)
const boxOf = (i: Item) => {
  if (i.kind === 'text') { const w = measure(i.text, i.weight, i.size) + i.text.length * i.size * (i.track ?? 0); return { l: i.end ? i.x - w : i.x, r: i.end ? i.x : i.x + w, t: i.y - i.size * 0.8, b: i.y + i.size * 0.1 } }
  if (i.kind === 'brand') return { l: i.x, r: i.x + i.size * 8, t: i.y - i.size, b: i.y + i.size * 0.6 }
  return 'h' in i ? { l: i.x, r: i.x + i.w, t: i.y, b: i.y + i.h } : null
}
const each = (f: (m: ShareModel, template: Template, format: Format, show: Set<Part>, name: string) => void) => {
  for (const [which, m] of [['usual', model()], ['long', long], ['bare', model({ figures: [], rows: [], chart: null, note: undefined, unit: undefined })]] as const) for (const template of TEMPLATES) for (const format of formats) {
    f(m, template, format, all, `${which} ${template} ${format}`)
    for (const p of PARTS) f(m, template, format, new Set(PARTS.filter(x => x !== p)), `${which} ${template} ${format} without ${p}`)
    for (const p of PARTS) f(m, template, format, new Set([p]), `${which} ${template} ${format} only ${p}`)
  }
}

describe('what goes on a shared image', () => {
  it('stays inside, clear of what Instagram covers', () => {
    each((m, template, format, show, name) => {
      const L = layout(m, { template, format, show, measure }), F = FORMATS[format]
      const own = template === 'sticker' || template === 'full'
      for (const i of L.items) {
        const b = boxOf(i)
        if (!b) continue
        expect(b.l, `${name}: ${JSON.stringify(i)}`).toBeGreaterThanOrEqual(48)
        expect(b.r, `${name}: ${JSON.stringify(i)}`).toBeLessThanOrEqual(1080 - 48)
        expect(b.t, `${name}: ${JSON.stringify(i)}`).toBeGreaterThanOrEqual(own ? 20 : template === 'photo' ? F.top - 40 : F.top)
        expect(b.b, `${name}: ${JSON.stringify(i)}`).toBeLessThanOrEqual(own ? L.h - 20 : F.h - (template === 'photo' ? F.low - 10 : F.bottom - 30))
      }
    })
  })

  it('has no text over another, nor over the chart', () => {
    each((m, template, format, show, name) => {
      const L = layout(m, { template, format, show, measure })
      const texts = L.items.filter(i => i.kind === 'text' || i.kind === 'brand' || i.kind === 'chart').map(i => ({ i, b: boxOf(i)! }))
      for (const [n, a] of texts.entries()) for (const c of texts.slice(n + 1)) {
        const over = Math.min(a.b.r, c.b.r) - Math.max(a.b.l, c.b.l) > 1 && Math.min(a.b.b, c.b.b) - Math.max(a.b.t, c.b.t) > 1
        expect(over, `${name}: ${JSON.stringify(a.i)} over ${JSON.stringify(c.i)}`).toBe(false)
      }
    })
  })

  it('leaves out what is switched off, and says what is on without room', () => {
    const texts = (template: Template, format: Format, show: Set<Part>, m = model()) => layout(m, { template, format, show, measure }).items.flatMap(i => (i.kind === 'text' ? [i.text] : []))
    for (const template of TEMPLATES) {
      expect(texts(template, 'story', all)).toContain('Weight')
      expect(texts(template, 'story', new Set(PARTS.filter(p => p !== 'title')))).not.toContain('Weight')
      expect(texts(template, 'story', new Set(PARTS.filter(p => p !== 'value')))).not.toContain('71.4')
    }
    // A square list with everything: the chart gives way to the readings, and it is said
    const L = layout(model(), { template: 'list', format: 'square', show: all, measure })
    expect(L.left).toEqual(['chart'])
    expect(L.items.some(i => i.kind === 'chart')).toBe(false)
    expect(layout(model(), { template: 'list', format: 'square', show: new Set(PARTS.filter(p => p !== 'chart')), measure }).left).toEqual([])
    expect(texts('list', 'square', all).some(s => /^and \d+ more$/.test(s))).toBe(true)
    // What it has nothing for is not offered
    expect(partsOf(model({ chart: null, rows: [] }), 'list')).toEqual(['title', 'date', 'value', 'note', 'figures', 'logo'])
    expect(partsOf(model(), 'classic')).not.toContain('rows')
  })

  it('is as long as its readings when complete, up to what a phone opens', () => {
    const few = layout(model(), { template: 'full', format: 'story', show: all, measure })
    expect(few.items.filter(i => i.kind === 'text' && / kg$/.test(i.text) && i.end)).toHaveLength(30)
    const many = layout(long, { template: 'full', format: 'story', show: all, measure })
    expect(many.h).toBeGreaterThan(FULL_MAX - 300)
    expect(many.h).toBeLessThanOrEqual(FULL_MAX)
  })

  it('cuts a text to its width', () => {
    expect(wrap('one two three', 7, s => s.length, 3)).toEqual(['one two', 'three'])
    expect(wrap('one two three', 7, s => s.length, 1)).toEqual(['one tw…'])
    expect(wrap('extraordinary', 6, s => s.length, 1)).toEqual(['extra…'])
  })
})

describe('its colours', () => {
  it('are those of the screens', () => {
    const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
    for (const [name, [dark, light]] of Object.entries(TINTS)) {
      const found = [...css.matchAll(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'g'))].map(m => m[1])
      expect(found.slice(0, 2), name).toEqual([dark, light])
    }
  })

  it('leave every text readable, whatever the measure and the look', () => {
    for (const color of Object.keys(TINTS)) for (const look of LOOKS) for (const bg of BACKGROUNDS) for (const page of [true, false]) {
      const p = palette(`var(${color})`, { look, bg, ink: 'auto', hi: 'auto', page })
      // Without a background there is no telling what will be behind
      if (p.bg) expect(contrast(p.label, p.bg), `${color} ${look} ${bg}`).toBeGreaterThanOrEqual(4.5)
      if (p.bg) expect(contrast(p.acc, p.bg), `${color} ${look} ${bg} highlight`).toBeGreaterThanOrEqual(2.4)
    }
  })

  it('take what is picked, and never a highlight that cannot be seen', () => {
    const p = (o: Partial<Parameters<typeof palette>[1]>) => palette('var(--d-weight)', { look: 'dark', bg: 'auto', ink: 'auto', hi: 'auto', page: true, ...o })
    expect(p({ bg: '#123456', ink: '#fedcba', hi: '#ff00ff' })).toMatchObject({ bg: '#123456', label: '#fedcba', acc: '#ff00ff' })
    expect(p({ bg: 'clear' }).bg).toBe(null)
    expect(p({ bg: 'white', hi: 'white' }).acc).toBe('#000000')
    for (const ink of INKS) for (const hi of HIGHLIGHTS) for (const bg of BACKGROUNDS) { const q = p({ ink, hi, bg }); if (q.bg) expect(contrast(q.acc, q.bg) >= 1.6 || q.acc === q.label).toBe(true) }
    // On the measure's own colour the other lines go in shades of the text
    const own = p({ look: 'accent' })
    expect(inkFor(own, 'var(--d-fat)', 'var(--d-weight)')).toMatch(/^rgba/)
    expect(inkFor(p({}), 'var(--d-fat)', 'var(--d-weight)')).toBe(TINTS['--d-fat'][0])
  })
})
