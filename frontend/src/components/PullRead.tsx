// Pulling the screen down, on the phone: the band is looked for and what it has kept is read, and with it all that comes
// from elsewhere (what waited on the phone, Health Connect). It comes down with the finger, and stays until it is over.

import { useEffect, useRef, useState } from 'react'
import { replica } from '../api.ts'
import { t } from '../i18n.ts'
import { BAND_PROBLEMS } from '../lib/bandText.ts'
import { readPulled, useBand } from '../lib/bands.ts'
import { flushQueue, healthSync } from '../lib/devices.ts'
import { phoneSettings } from '../lib/native.ts'
import { Icon } from './icons.tsx'
import { reloadAll } from './ui.tsx'

/** The screens that show what is read. Not the ECG's: the band would take its place in the phone's Bluetooth. */
const SCREENS = /^\/(|health|activity|sleep|weight|pressure|vitals\/\w+|readings\/\w+|you\/band)$/
/** How far down, in px, for it to be read on letting go. */
const FAR = 76
/** The finger goes further than what it pulls. */
const pulled = (dy: number) => 130 * (1 - Math.exp(-dy / 170))
const R = 17, ROUND = 2 * Math.PI * R

type Phase = { is: 'away' } | { is: 'pulling'; far: number } | { is: 'reading' } | { is: 'done' } | { is: 'wrong'; text: string }

export function PullRead({ path }: { path: string }) {
  const [phase, setPhase] = useState<Phase>({ is: 'away' })
  const band = useBand()
  const live = useRef({ phase, path })
  live.current = { phase, path }

  const go = async () => {
    setPhase({ is: 'reading' })
    const [problem] = await Promise.all([
      readPulled().catch(() => null),
      flushQueue().catch(() => {}).then(() => replica.sync()).then(() => healthSync().catch(() => {})).then(reloadAll),
    ])
    reloadAll()
    setPhase(problem ? { is: 'wrong', text: t(BAND_PROBLEMS[problem] ?? 'Something went wrong. Try again.') } : { is: 'done' })
  }

  useEffect(() => {
    let from: { x: number; y: number } | null = null, far = 0
    const start = (e: TouchEvent) => {
      const { phase, path } = live.current
      far = 0
      from = e.touches.length === 1 && window.scrollY <= 0 && SCREENS.test(path) && phase.is !== 'reading' && !document.querySelector('.sheet-back')
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
    }
    const move = (e: TouchEvent) => {
      if (!from) return
      const dx = e.touches[0].clientX - from.x, dy = e.touches[0].clientY - from.y
      // Another finger, sideways or up: it is something else
      if (e.touches.length > 1 || (!far && (dy < 0 || Math.abs(dx) > dy))) { if (e.touches.length > 1 || Math.hypot(dx, dy) > 8) drop(); return }
      if (e.cancelable) e.preventDefault()
      far = pulled(Math.max(0, dy))
      setPhase({ is: 'pulling', far })
    }
    const drop = () => { from = null; if (far) setPhase({ is: 'away' }); far = 0 }
    const end = () => { const enough = !!from && far >= FAR; if (enough) { from = null; far = 0; go() } else drop() }
    window.addEventListener('touchstart', start, { passive: true })
    window.addEventListener('touchmove', move, { passive: false })
    window.addEventListener('touchend', end)
    window.addEventListener('touchcancel', drop)
    // Android's own stretching of the page would go under it
    document.documentElement.style.overscrollBehaviorY = 'none'
    return () => {
      window.removeEventListener('touchstart', start); window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', end); window.removeEventListener('touchcancel', drop)
    }
  }, [])

  // It says how it went and leaves
  useEffect(() => {
    if (phase.is !== 'done' && phase.is !== 'wrong') return
    const id = setTimeout(() => setPhase({ is: 'away' }), phase.is === 'done' ? 1500 : 7000)
    return () => clearTimeout(id)
  }, [phase])

  const has = !!phoneSettings().band
  const far = phase.is === 'pulling' ? phase.far : 0
  const enough = far >= FAR
  const text = phase.is === 'reading' ? (!has || !band.pulled ? t('Updating…') : band.phase === 'reading' ? t('Reading the band…') : t('Looking for the band…'))
    : phase.is === 'done' ? t('Up to date') : phase.is === 'wrong' ? phase.text : ''
  // Leaving, it still says what it said
  const kept = useRef<{ is: Phase['is']; text: string }>({ is: 'away', text: '' })
  if (phase.is !== 'away') kept.current = { is: phase.is, text }
  const look = kept.current
  return (
    <div className={`pull ${look.is}${enough ? ' enough' : ''}${phase.is === 'away' ? ' away' : ''}`} role="status" onClick={phase.is === 'wrong' ? () => setPhase({ is: 'away' }) : undefined}
      style={phase.is === 'pulling' ? { transform: `translate(-50%, ${far - 48}px)`, opacity: Math.min(1, far / 40) } : undefined}>
      <span className="pull-ring">
        <svg viewBox="0 0 40 40" aria-hidden="true">
          <circle className="pull-track" cx="20" cy="20" r={R} />
          <circle className="pull-turn" cx="20" cy="20" r={R} strokeDasharray={ROUND}
            strokeDashoffset={look.is === 'pulling' ? ROUND * (1 - Math.min(1, far / FAR)) : look.is === 'reading' ? ROUND * 0.72 : 0} />
        </svg>
        <i key={look.is === 'pulling' ? 'reading' : look.is}>{look.is === 'done' ? <Icon.check /> : look.is === 'wrong' ? <Icon.x /> : has ? <Icon.band /> : <Icon.repeat />}</i>
      </span>
      {look.text && <span className="pull-text">{look.text}</span>}
    </div>
  )
}
