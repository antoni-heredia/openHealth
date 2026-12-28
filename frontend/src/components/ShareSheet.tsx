// Sharing a measure as an image: the preview, always in sight, and under it what can be chosen, in three parts: the design (the
// template, the size, the look, and the photo behind), the colours, and what goes on it. The options are openGym's
// (frontend/src/components/ShareWorkout.jsx). lib/shareCard.ts draws it.

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n.ts'
import { useChartNumbers } from '../lib/chartNumbers.ts'
import { isNative } from '../lib/native.ts'
import { draw, FORMATS, layout, measureOn, NUMBERS, PARTS, partsOf, TEMPLATES, type Format, type Part, type ShareModel, type Template } from '../lib/shareCard.ts'
import { BACKGROUNDS, BRAND, HIGHLIGHTS, INKS, isHex, LOOKS, palette, picked, tintOf, type Look, type Pick } from '../lib/shareColors.ts'
import { saveCard, shareCard } from '../lib/shareOut.ts'
import { decodePhoto, panBy, zoomTo, ZOOM_MAX, type Pan, type Photo } from '../lib/sharePhoto.ts'
import { Icon } from './icons.tsx'
import { Chips, Segmented, Sheet, useToast } from './ui.tsx'

const KEPT = 'oh.share'
const CENTRE: Pan = { x: 0, y: 0, zoom: 1 }
interface Choice { template: Template; format: Format; look: Look; bg: Pick; ink: Pick; hi: Pick; hide: Part[] }

/** What was chosen last time, on this device. The photo is never kept: it is picked each time. */
function kept(): Choice {
  let v: Record<string, unknown> = {}
  try { v = JSON.parse(localStorage.getItem(KEPT) || '{}') } catch { /* nothing kept */ }
  const one = <T extends string>(all: readonly T[], x: unknown, or: T): T => (all.includes(x as T) ? x as T : or)
  const colour = (all: readonly string[], x: unknown): Pick => (isHex(x) ? x : one(all, x, 'auto'))
  return {
    // Before there were templates, "transparent" was the one that goes low, without a photo
    template: one(TEMPLATES, v.template, v.style === 'clear' ? 'photo' : 'classic'),
    format: one(Object.keys(FORMATS) as Format[], v.format, 'story'), look: one(LOOKS, v.look ?? v.style, 'dark'),
    bg: colour(BACKGROUNDS, v.bg), ink: colour(INKS, v.ink), hi: colour(HIGHLIGHTS, v.hi),
    hide: Array.isArray(v.hide) ? PARTS.filter(p => (v.hide as unknown[]).includes(p)) : [],
  }
}

/** A row of colours, each with its name, and one of one's own at the end. */
function Colours({ title, value, options, brand, tint, onPick }: { title: string; value: Pick; options: [string, string][]; brand: string; tint: string; onPick: (v: Pick) => void }) {
  return (
    <div role="group" aria-label={title}>
      <div className="small muted share-h">{title}</div>
      <div className="chips">
        {options.map(([id, name]) => (
          <button key={id} className={'chip swatch' + (value === id ? ' on' : '')} aria-pressed={value === id} onClick={() => onPick(id)}>
            <i className={id === 'auto' || id === 'clear' ? id : ''} style={{ background: picked(id, brand, tint) ?? undefined }} />{name}
          </button>
        ))}
        <label className={'chip swatch' + (isHex(value) ? ' on' : '')}>
          <i className="any" style={{ background: isHex(value) ? value : undefined }} />{t('Another')}
          <input type="color" value={isHex(value) ? value : tint} aria-label={`${title}: ${t('Another')}`} onChange={e => onPick(e.target.value)} />
        </label>
      </div>
    </div>
  )
}

function ShareSheet({ model, name, onClose, say }: { model: ShareModel; name: string; onClose: () => void; say: (s: string) => void }) {
  const [c, setChoice] = useState(kept)
  const [numbers] = useChartNumbers()
  // While the charts hide their numbers the image begins without them too; that is not kept
  const [quiet, setQuiet] = useState<Part[]>(numbers ? [] : NUMBERS)
  const [tab, setTab] = useState<'design' | 'colours' | 'content'>('design')
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [pan, setPan] = useState<Pan>(CENTRE)
  const [opening, setOpening] = useState(false)
  const [left, setLeft] = useState<Part[]>([])
  const pick = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const set = (patch: Partial<Choice>) => setChoice(was => {
    const next = { ...was, ...patch }
    try { localStorage.setItem(KEPT, JSON.stringify(next)) } catch { /* private mode */ }
    return next
  })

  // Without readings to list, those two have nothing to say
  const template = !model.rows.length && (c.template === 'list' || c.template === 'full') ? 'classic' : c.template
  const page = template === 'classic' || template === 'list' || template === 'full'
  const behind = template === 'photo' ? photo : null
  const parts = partsOf(model, template)
  const show = useMemo(() => new Set(PARTS.filter(p => !c.hide.includes(p) && !quiet.includes(p))), [c.hide, quiet])
  const tint = tintOf(model.color, false) ?? BRAND.pink

  // The preview is the image itself, drawn once a frame however many moves arrive
  const frame = useRef(0)
  useLayoutEffect(() => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const g = canvas.current?.getContext('2d')
      if (!g) return
      const L = layout(model, { template, format: c.format, show, measure: measureOn(g), photo: !!behind })
      draw(canvas.current!, L, model, palette(model.color, { ...c, page, photo: !!behind }), show, behind && { photo: behind, pan })
      setLeft(was => (was.join() === L.left.join() ? was : L.left))
    })
    return () => cancelAnimationFrame(frame.current)
  }, [model, c, template, show, behind, pan])

  const open = async (f: File | undefined) => {
    if (!f) return
    setOpening(true)
    try { setPhoto(await decodePhoto(f)); setPan(CENTRE) } catch { say(t('That photo could not be opened')) } finally { setOpening(false) }
  }

  // Drag to move, pinch (or the wheel) to zoom; a move on the preview is scaled up to the image's own pixels
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ d: number; zoom: number } | null>(null)
  const { w: W, h: H } = FORMATS[c.format]
  const apart = () => { const [a, b] = [...pointers.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1 }
  const onDown = (e: React.PointerEvent) => {
    if (!behind) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) pinch.current = { d: apart(), zoom: pan.zoom }
  }
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!behind || !prev) return
    const next = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, next)
    if (pointers.current.size >= 2 && pinch.current) {
      const z = pinch.current.zoom * (apart() / pinch.current.d)
      setPan(p => zoomTo(p, z))
      return
    }
    const k = W / e.currentTarget.getBoundingClientRect().width
    setPan(p => panBy(p, (next.x - prev.x) * k, (next.y - prev.y) * k, behind.width, behind.height, W, H))
  }
  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }
  const onWheel = (e: React.WheelEvent) => { if (behind) setPan(p => zoomTo(p, p.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))) }

  const toggle = (p: Part) => {
    const on = show.has(p)
    if (quiet.includes(p)) setQuiet(quiet.filter(x => x !== p))
    set({ hide: on ? [...c.hide, p] : c.hide.filter(x => x !== p) })
  }
  const TEMPLATE_NAMES: Record<Template, string> = { classic: t('Classic'), photo: t('Photo'), list: t('List'), sticker: t('Sticker'), full: t('Complete') }
  const PART_NAMES: Record<Part, string> = {
    title: t('Title'), date: t('Date'), value: t('Value'), note: t('Detail'), chart: t('Chart'), scale: t('Axis'), refs: t('Limits'), figures: t('Figures'), rows: t('Readings'), logo: t('Logo'),
  }
  const file = `${name}${template === 'classic' ? '' : '-' + template}`
  const clear = !behind && (!page || c.bg === 'clear')

  return (
    <Sheet label={t('Share')} onClose={onClose} className="share-sheet">
      <div className={`share-frame ${template}${clear ? ' see-through' : ''}`}>
        <canvas ref={canvas} className={'share-preview' + (behind ? ' movable' : '')} role="img" aria-label={t('The image to share')}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} />
      </div>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'design', label: t('Design') }, { value: 'colours', label: t('Colours') }, { value: 'content', label: t('Content') }]} />
      <div className="share-options">
        {tab === 'design' && (
          <>
            <Chips value={template} onChange={template => set({ template })} options={TEMPLATES.filter(x => model.rows.length || (x !== 'list' && x !== 'full')).map(value => ({ value, label: TEMPLATE_NAMES[value] }))} />
            {template === 'photo' && (
              <div className="photo-tools">
                <button className="btn small secondary" disabled={opening} onClick={() => pick.current?.click()}><Icon.image />{opening ? t('Opening…') : photo ? t('Change the photo') : t('Choose a photo')}</button>
                {!photo && matchMedia('(pointer: coarse)').matches && <button className="btn small secondary" disabled={opening} onClick={() => camera.current?.click()}><Icon.camera />{t('Take one')}</button>}
                {photo && (
                  <>
                    <input type="range" min={1} max={ZOOM_MAX} step={0.01} value={pan.zoom} aria-label={t('Zoom')} onChange={e => setPan(p => zoomTo(p, Number(e.target.value)))} />
                    <button className="icon-btn small" aria-label={t('Centre it')} onClick={() => setPan(CENTRE)}><Icon.repeat /></button>
                    <button className="icon-btn small" aria-label={t('Remove the photo')} onClick={() => setPhoto(null)}><Icon.trash /></button>
                  </>
                )}
              </div>
            )}
            {(template === 'sticker' || template === 'photo') && (
              <div className="small muted share-hint">{template === 'sticker' ? t('Without a background, to put it on a photo in Instagram.') : photo ? t('Drag the photo to move it, pinch to zoom.') : t('Without a photo it comes out see-through.')}</div>
            )}
            {(page && template !== 'full') || template === 'photo'
              ? <Segmented value={c.format} onChange={format => set({ format })} options={[{ value: 'story', label: t('Story') }, { value: 'portrait', label: '4:5' }, { value: 'square', label: t('Square') }]} /> : null}
            {!behind && <Segmented value={c.look} onChange={look => set({ look })} options={[{ value: 'dark', label: t('Dark') }, { value: 'light', label: t('Light') }, { value: 'accent', label: t('In colour') }]} />}
          </>
        )}
        {tab === 'colours' && (
          <>
            {page && (
              <Colours title={t('Background')} value={c.bg} brand={BRAND.ink} tint={tint} onPick={bg => set({ bg })}
                options={[['auto', t('Auto')], ['clear', t('Transparent')], ['accent', model.title], ['black', t('Black')], ['white', t('White')], ['brand', 'openHealth']]} />
            )}
            <Colours title={t('Text')} value={c.ink} brand={BRAND.pink} tint={tint} onPick={ink => set({ ink })}
              options={[['auto', t('Auto')], ['white', t('White')], ['black', t('Black')], ['brand', 'openHealth']]} />
            <Colours title={t('Highlights')} value={c.hi} brand={BRAND.pink} tint={tint} onPick={hi => set({ hi })}
              options={[['auto', t('Auto')], ['white', t('White')], ['black', t('Black')], ['brand', 'openHealth']]} />
          </>
        )}
        {tab === 'content' && (
          <>
            <div className="share-parts">
              {parts.map(p => {
                const out = left.includes(p)
                return <button key={p} className={'chip' + (show.has(p) ? out ? ' out' : ' on' : '')} aria-pressed={show.has(p)} onClick={() => toggle(p)}>{PART_NAMES[p]}</button>
              })}
            </div>
            {left.length > 0 && <div className="small share-hint out" role="status">{t('It does not fit at this size: {what}.', { what: left.map(p => PART_NAMES[p]).join(', ') })}</div>}
          </>
        )}
      </div>
      <input ref={pick} type="file" accept="image/*" hidden onChange={e => { open(e.target.files?.[0]); e.target.value = '' }} />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e => { open(e.target.files?.[0]); e.target.value = '' }} />
      <div className="share-do">
        <button className="btn secondary" onClick={() => saveCard(canvas.current!, file).then(() => { if (isNative) say(t('Saved in Pictures/openHealth')) }, () => say(t('Could not save. Try again.')))}>
          <Icon.download />{t('Save')}
        </button>
        <button className="btn" onClick={() => shareCard(canvas.current!, file, model.title).catch(() => say(t('Could not share. Try again.')))}>
          <Icon.share />{t('Share')}
        </button>
      </div>
    </Sheet>
  )
}

/** The button of a card that can be shared: what it says is written when it is pressed. [name]: of the file. */
export function ShareButton({ model, name }: { model: () => ShareModel; name: string }) {
  const [open, setOpen] = useState<ShareModel | null>(null)
  const [toast, say]: [ReactNode, (s: string) => void] = useToast()
  return (
    <>
      <button className="icon-btn small chart-share" aria-label={t('Share')} onClick={() => setOpen(model())}><Icon.share /></button>
      {open && <ShareSheet model={open} name={`openhealth-${name}-${new Intl.DateTimeFormat('en-CA').format(new Date())}`} onClose={() => setOpen(null)} say={say} />}
      {toast && createPortal(toast, document.body)}
    </>
  )
}
