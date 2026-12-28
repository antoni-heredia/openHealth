// Looking closer at a chart with the fingers: two to open it, one to drag it (or, held still, to read it), and two quick
// taps to come closer or to see it whole again. With a mouse, Ctrl and the wheel, dragging, and a double click. The
// chart says where its plot is and draws the part this gives (lib/zoom.ts). One finger up or down still moves the page.

import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { closer, drag, isWhole, part, pinch, WHOLE, type Fingers, type Part } from './zoom.ts'

/** Held this long without moving, one finger reads instead of dragging. */
const HOLD = 280
const TWICE = 320
/** Less than this is not moving, in px. */
const STILL = 8
const TIMES = 4

export const stillness = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Zoom {
  part: Part
  zoomed: boolean
  /** The fingers are on it: what follows more slowly (the axis) waits. */
  moving: boolean
  whole: () => void
  on: { onPointerDown: (e: PointerEvent) => void; onPointerMove: (e: PointerEvent) => void; onPointerUp: (e: PointerEvent) => void; onPointerCancel: (e: PointerEvent) => void; onPointerLeave: () => void }
}

export function useZoom(ref: RefObject<HTMLElement | null>, { left, width, least, id, read, tap }: {
  /** Where the plot is in the element, in px. */
  left: number
  width: number
  /** The smallest part it opens to, as a share of the whole; 1 or more, it does not open. */
  least: number
  /** What it is a chart of: with another one it is whole again. */
  id: string
  /** A finger or the pointer over it, as a share of the plot's width; null, no longer. */
  read?: (at: number | null) => void
  /** One tap. */
  tap?: (at: number) => void
}): Zoom {
  const [now, setNow] = useState<{ id: string; part: Part }>({ id, part: WHOLE })
  const [moving, setMoving] = useState(false)
  const shown = now.id === id ? now.part : WHOLE
  const opens = least < 0.8
  const zoomed = opens && !isWhole(shown)

  // What the listeners need, as it is now
  const live = useRef({ part: shown, left, width, least, opens, zoomed })
  live.current = { part: shown, left, width, least, opens, zoomed }
  const set = (p: Part) => { live.current.part = p; live.current.zoomed = !isWhole(p); setNow({ id, part: p }) }

  const hand = useRef({
    fingers: new Map<number, { x: number; y: number }>(), mode: null as null | 'press' | 'read' | 'drag' | 'pinch',
    from: WHOLE as Part, x: 0, was: { mid: 0, apart: 1 } as Fingers, moved: false, hold: 0, frame: 0, last: { at: 0, x: 0 },
  }).current

  const share = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect()
    return box ? Math.min(1, Math.max(0, (clientX - box.left - live.current.left) / live.current.width)) : 0
  }
  const two = (): Fingers => {
    const [a, b] = [...hand.fingers.values()]
    return { mid: share((a.x + b.x) / 2), apart: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)) }
  }
  const glide = (to: Part) => {
    cancelAnimationFrame(hand.frame)
    const from = live.current.part
    if (stillness()) { set(to); return }
    const start = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - start) / 260)), e = 1 - (1 - k) ** 3
      set([from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e])
      if (k < 1) hand.frame = requestAnimationFrame(step)
    }
    hand.frame = requestAnimationFrame(step)
  }
  const whole = () => glide(WHOLE)

  const on: Zoom['on'] = {
    onPointerDown(e) {
      if (e.pointerType === 'mouse' && e.button) return
      cancelAnimationFrame(hand.frame)
      clearTimeout(hand.hold)
      hand.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (hand.fingers.size === 1) {
        hand.mode = 'press'; hand.moved = false; hand.x = e.clientX; hand.from = live.current.part
        read?.(share(e.clientX))
        if (live.current.zoomed) hand.hold = window.setTimeout(() => { if (hand.mode === 'press') hand.mode = 'read' }, HOLD)
      } else if (hand.fingers.size === 2 && live.current.opens) {
        hand.mode = 'pinch'; hand.moved = true; hand.from = live.current.part; hand.was = two()
        read?.(null)
        setMoving(true)
      }
    },
    onPointerMove(e) {
      const finger = hand.fingers.get(e.pointerId)
      if (!finger) { if (e.pointerType === 'mouse') read?.(share(e.clientX)); return }
      finger.x = e.clientX; finger.y = e.clientY
      if (hand.mode === 'pinch') { if (hand.fingers.size >= 2) set(pinch(hand.from, hand.was, two(), live.current.least)); return }
      if (Math.abs(e.clientX - hand.x) > STILL) hand.moved = true
      if (live.current.zoomed && hand.mode === 'press' && hand.moved) {
        clearTimeout(hand.hold)
        hand.mode = 'drag'; hand.x = e.clientX; hand.from = live.current.part
        ref.current?.setPointerCapture(e.pointerId)
        read?.(null)
        setMoving(true)
      }
      if (hand.mode === 'drag') set(drag(hand.from, (e.clientX - hand.x) / live.current.width))
      else read?.(share(e.clientX))
    },
    onPointerUp(e) {
      const pressed = hand.mode === 'press' && !hand.moved
      lift(e)
      if (!pressed) return
      const at = share(e.clientX)
      const again = e.timeStamp - hand.last.at < TWICE && Math.abs(e.clientX - hand.last.x) < 30
      hand.last = again ? { at: 0, x: 0 } : { at: e.timeStamp, x: e.clientX }
      if (again && live.current.opens) { read?.(null); glide(live.current.zoomed ? WHOLE : closer(live.current.part, at, TIMES, live.current.least)) }
      else tap?.(at)
    },
    onPointerCancel(e) { lift(e) },
    onPointerLeave() { if (!hand.fingers.size) read?.(null) },
  }
  function lift(e: PointerEvent) {
    clearTimeout(hand.hold)
    hand.fingers.delete(e.pointerId)
    const [left] = [...hand.fingers.values()]
    // One finger of the two stays: it goes on dragging
    if (left && live.current.zoomed) { hand.mode = 'drag'; hand.x = left.x; hand.from = live.current.part; return }
    if (hand.fingers.size) return
    hand.mode = null
    if (e.pointerType !== 'mouse') read?.(null)
    setMoving(false)
  }

  // React's own are passive: they could not keep the page still meanwhile
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const touch = (e: TouchEvent) => { if (e.cancelable && (e.touches.length > 1 || hand.mode === 'drag' || hand.mode === 'read')) e.preventDefault() }
    const wheel = (e: WheelEvent) => {
      const s = live.current
      if (!s.opens) return
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        set(closer(s.part, share(e.clientX), Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.01), s.least))
      } else if (s.zoomed && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault()
        set(part(s.part[0] + (e.deltaX / s.width) * (s.part[1] - s.part[0]), s.part[1] - s.part[0], s.least))
      }
    }
    el.addEventListener('touchmove', touch, { passive: false })
    el.addEventListener('wheel', wheel, { passive: false })
    return () => { el.removeEventListener('touchmove', touch); el.removeEventListener('wheel', wheel); cancelAnimationFrame(hand.frame); clearTimeout(hand.hold) }
  }, [id])

  return { part: zoomed ? shown : WHOLE, zoomed, moving, whole, on }
}
