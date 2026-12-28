// Which cards Today shows and in what order: one list, each with its switch and a handle to drag it by (or the arrow keys
// on the handle). It saves as it changes; the phone app and the web share it.

import { useLayoutEffect, useRef, useState, type PointerEvent as Finger } from 'react'
import { t } from '../i18n.ts'
import { goBack } from '../router.ts'
import { Icon } from '../components/icons.tsx'
import { lit, Screen } from '../components/ui.tsx'
import { CARD_ICONS, cardHere } from '../components/TodayCards.tsx'
import { CARD_COLORS, CARD_NAMES } from '../lib/cardText.ts'
import { useLatest } from '../lib/latest.ts'
import { useTodayCards } from '../lib/todayCards.ts'
import { stillness } from '../lib/useZoom.ts'
import { cardsOf, moveCard, type CardId, type TodayCard } from '../../../core/today.ts'

/** Near the top or the bottom of the window, dragging takes the page along. */
const EDGE = 90

export function TodayEdit() {
  const [cards, save] = useTodayCards()
  const all = useLatest()
  const [drag, setDrag] = useState<{ id: CardId; from: number; to: number; dy: number } | null>(null)
  const [said, say] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const asTheyCome = JSON.stringify(cards) === JSON.stringify(cardsOf(null))
  const seen = cards.filter(c => cardHere(c.id))
  const tall = () => (list.current?.children[0] as HTMLElement | undefined)?.offsetHeight ?? 60

  const place = (id: CardId, to: number) => {
    save(moveCard(cards, seen.map(c => c.id), id, to))
    say(t('{card}: {n} of {total}', { card: t(CARD_NAMES[id]), n: to + 1, total: seen.length }))
  }
  const turn = (c: TodayCard, on: boolean) => save(cards.map(x => (x.id === c.id ? { ...x, on } : x)))

  const grab = (e: Finger<HTMLButtonElement>, id: CardId, from: number) => {
    if (e.button !== 0) return
    e.preventDefault()
    const grip = e.currentTarget
    grip.focus({ preventScroll: true })
    grip.setPointerCapture(e.pointerId)
    const h = tall(), begin = e.clientY + window.scrollY
    let y = e.clientY, to = from, frame = 0
    const follow = () => {
      const dy = Math.max(-from * h, Math.min((seen.length - 1 - from) * h, y + window.scrollY - begin))
      to = Math.max(0, Math.min(seen.length - 1, from + Math.round(dy / h)))
      setDrag({ id, from, to, dy })
    }
    const along = () => {
      const push = y < EDGE ? y - EDGE : y > window.innerHeight - EDGE ? y - window.innerHeight + EDGE : 0
      if (push) { window.scrollBy(0, push / 8); follow() }
      frame = requestAnimationFrame(along)
    }
    const move = (ev: PointerEvent) => { y = ev.clientY; follow() }
    const end = (ev: PointerEvent) => {
      cancelAnimationFrame(frame)
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', end); grip.removeEventListener('pointercancel', end)
      setDrag(null)
      if (ev.type === 'pointerup' && to !== from) place(id, to)
    }
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end)
    frame = requestAnimationFrame(along)
    setDrag({ id, from, to: from, dy: 0 })
  }

  /** How far each one is from its place while another goes past it. */
  const shift = (i: number, id: CardId) => {
    if (!drag) return 0
    if (drag.id === id) return drag.dy
    const h = tall()
    return i > drag.from && i <= drag.to ? -h : i < drag.from && i >= drag.to ? h : 0
  }

  // With the arrows, the focus goes with the card
  const keyed = useRef<CardId | null>(null)
  useLayoutEffect(() => {
    if (!keyed.current) return
    list.current?.querySelector<HTMLElement>(`[data-card="${keyed.current}"] .grip`)?.focus()
    keyed.current = null
  })

  return (
    <Screen title={t('Cards on Today')} subtitle={t('Choose which ones show, and drag them into your order.')} back={() => goBack('/')}>
      <ul className={'group cards-edit' + (drag ? ' dragging' : '')} ref={list}>
        {seen.map((c, i) => {
          const I = CARD_ICONS[c.id]
          const name = t(CARD_NAMES[c.id]), last = all.of[c.id]
          const held = drag?.id === c.id
          return (
            <li key={c.id} data-card={c.id} className={(c.on ? '' : 'off') + (held ? ' held' : '')}
              style={{ transform: drag ? `translateY(${shift(i, c.id)}px)` : undefined, transition: !drag || held || stillness() ? 'none' : undefined }}>
              <button className="grip" aria-label={t('Move {card}', { card: name })} aria-describedby="how-to-move" onPointerDown={e => grab(e, c.id, i)}
                onKeyDown={e => {
                  const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? seen.length - 1 : null
                  if (to === null) return
                  e.preventDefault()
                  if (to >= 0 && to < seen.length && to !== i) { keyed.current = c.id; place(c.id, to) }
                }}><Icon.grip /></button>
              <label>
                <span className="icon-sq" style={lit(CARD_COLORS[c.id])}><I /></span>
                <span className="main">
                  <span className="title">{name}</span>
                  <span className="sub num">{c.id === 'measure' ? t('Buttons to measure') : last ? `${last.value}${last.unit ? ` ${last.unit}` : ''} · ${last.when}` : all.ready ? t('Nothing yet') : ' '}</span>
                </span>
                <span className="switch"><input type="checkbox" role="switch" checked={c.on} aria-label={name} onChange={e => turn(c, e.target.checked)} /><span /></span>
              </label>
            </li>
          )
        })}
      </ul>
      <span id="how-to-move" hidden>{t('Drag it, or use the up and down arrows')}</span>
      <span className="heard" role="status">{said}</span>
      {!asTheyCome && <button className="linklike" onClick={() => { save(null); say(t('As they come')) }}><Icon.repeat />{t('Back to how they come')}</button>}
    </Screen>
  )
}
