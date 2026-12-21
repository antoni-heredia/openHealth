// Sharing a chart as an image: the format and the style, with the preview above (lib/shareCard.ts). With a photo of
// yours behind it (as openGym's share card): drag it to move it, pinch or use the wheel or the slider to zoom.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { t } from '../i18n.ts'
import { Icon } from './icons.tsx'
import { Segmented } from './ui.tsx'
import { isNative } from '../lib/native.ts'
import {
  cardSize, decodePhoto, drawChartCard, drawChartCardInto, panBy, saveCard, shareCard, zoomTo, ZOOM_MAX,
  type CardFormat, type CardStyle, type ChartCard, type Pan, type Photo,
} from '../lib/shareCard.ts'

const KEPT = 'oh.share'
const CENTRE: Pan = { x: 0, y: 0, zoom: 1 }

export function ShareSheet({ card, name, onClose, say }: { card: ChartCard; name: string; onClose: () => void; say: (s: string) => void }) {
  // The format and style chosen last time (the photo is never kept: it is picked each time)
  const first = useMemo(() => { try { return JSON.parse(localStorage.getItem(KEPT) || '{}') } catch { return {} } }, [])
  const [format, setFormat] = useState<CardFormat>(first.format ?? 'story')
  const [style, setStyle] = useState<CardStyle>(first.style && first.style !== 'photo' ? first.style : 'dark')
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [pan, setPan] = useState<Pan>(CENTRE)
  const [opening, setOpening] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => { try { localStorage.setItem(KEPT, JSON.stringify({ format, style: style === 'photo' ? 'clear' : style })) } catch { /* private mode */ } }, [format, style])

  // The preview is drawn straight on its canvas, once a frame however many moves arrive
  const frame = useRef(0)
  useLayoutEffect(() => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      if (canvas.current) drawChartCardInto(canvas.current, card, { format, style, photo, pan })
    })
  }, [card, format, style, photo, pan])

  const choose = (s: CardStyle) => {
    setStyle(s)
    if (s === 'photo' && !photo) pick.current?.click()
  }
  const open = async (f: File | undefined) => {
    if (!f) { if (!photo && style === 'photo') setStyle('clear'); return }
    setOpening(true)
    try { setPhoto(await decodePhoto(f)); setPan(CENTRE); setStyle('photo') } catch { say(t('That photo could not be opened')) } finally { setOpening(false) }
  }

  // Drag to move, pinch (or the wheel) to zoom; a move on the preview is scaled up to the card's own pixels
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ d: number; zoom: number } | null>(null)
  const movable = style === 'photo' && !!photo
  const [W, H] = cardSize(format)
  const onDown = (e: React.PointerEvent) => {
    if (!movable) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: pan.zoom }
    }
  }
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId)
    if (!movable || !prev || !photo) return
    const next = { x: e.clientX, y: e.clientY }
    pointers.current.set(e.pointerId, next)
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      const z = pinch.current.zoom * (d / pinch.current.d)
      setPan(p => zoomTo(p, z))
      return
    }
    const k = W / (e.currentTarget as HTMLElement).getBoundingClientRect().width
    setPan(p => panBy(p, (next.x - prev.x) * k, (next.y - prev.y) * k, photo.width, photo.height, W, H))
  }
  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
  }
  const onWheel = (e: React.WheelEvent) => {
    if (!movable) return
    setPan(p => zoomTo(p, p.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)))
  }

  // Saving and sharing make the picture at full size, from the same drawing
  const image = () => drawChartCard(card, { format, style, photo, pan })

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear share-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('Share')}>
        <h3 style={{ margin: 0 }}>{t('Share')}</h3>
        <div className={'share-frame' + (style === 'clear' ? ' see-through' : '')}>
          <canvas ref={canvas} className={'share-preview' + (movable ? ' movable' : '')} aria-label={t('The image to share')}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} />
        </div>
        {movable && <div className="small muted" style={{ textAlign: 'center', marginTop: -4 }}>{t('Drag the photo to move it, pinch to zoom.')}</div>}
        <Segmented value={format} onChange={setFormat} options={[{ value: 'story', label: t('Story') }, { value: 'square', label: t('Square') }]} />
        <Segmented value={style} onChange={choose}
          options={[{ value: 'dark', label: t('Dark') }, { value: 'light', label: t('Light') }, { value: 'clear', label: t('Transparent') }, { value: 'photo', label: t('Photo') }]} />
        {style === 'photo' && (
          <div className="photo-tools">
            <button className="btn small secondary" disabled={opening} onClick={() => pick.current?.click()}><Icon.image />{opening ? t('Opening…') : photo ? t('Change the photo') : t('Choose a photo')}</button>
            {photo && (
              <>
                <input type="range" min={1} max={ZOOM_MAX} step={0.01} value={pan.zoom} aria-label={t('Zoom')} onChange={e => setPan(p => zoomTo(p, Number(e.target.value)))} />
                <button className="icon-btn small" aria-label={t('Centre it')} onClick={() => setPan(CENTRE)}><Icon.repeat /></button>
              </>
            )}
          </div>
        )}
        <input ref={pick} type="file" accept="image/*" hidden onChange={e => { open(e.target.files?.[0]); e.target.value = '' }} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn secondary" disabled={style === 'photo' && !photo}
            onClick={() => saveCard(image(), name).then(() => { if (isNative) say(t('Saved in Pictures/openHealth')) }, () => say(t('Could not save. Try again.')))}>
            <Icon.download />{t('Save')}
          </button>
          <button className="btn" disabled={style === 'photo' && !photo}
            onClick={() => shareCard(image(), name, card.kicker).catch(() => say(t('Could not share. Try again.')))}>
            <Icon.share />{t('Share')}
          </button>
        </div>
      </div>
    </div>
  )
}
