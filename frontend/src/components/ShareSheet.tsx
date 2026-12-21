// Sharing a chart as an image: the format and the style, with the preview above (lib/shareCard.ts).

import { useEffect, useMemo, useState } from 'react'
import { t } from '../i18n.ts'
import { Icon } from './icons.tsx'
import { Segmented } from './ui.tsx'
import { isNative } from '../lib/native.ts'
import { drawChartCard, saveCard, shareCard, type CardFormat, type ChartCard } from '../lib/shareCard.ts'

const KEPT = 'oh.share'

export function ShareSheet({ card, name, onClose, say }: { card: ChartCard; name: string; onClose: () => void; say: (s: string) => void }) {
  // The format and style chosen last time
  const first = useMemo(() => { try { return JSON.parse(localStorage.getItem(KEPT) || '{}') } catch { return {} } }, [])
  const [format, setFormat] = useState<CardFormat>(first.format ?? 'story')
  const [dark, setDark] = useState<boolean>(first.dark ?? true)
  useEffect(() => { try { localStorage.setItem(KEPT, JSON.stringify({ format, dark })) } catch { /* private mode */ } }, [format, dark])
  const image = useMemo(() => {
    try { const canvas = drawChartCard(card, { format, dark }); return { canvas, url: canvas.toDataURL('image/png') } } catch { return null }
  }, [card, format, dark])

  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet appear share-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('Share')}>
        <h3 style={{ margin: 0 }}>{t('Share')}</h3>
        <div className="share-frame">{image && <img className="share-preview" src={image.url} alt={t('The image to share')} />}</div>
        <Segmented value={format} onChange={setFormat} options={[{ value: 'story', label: t('Story') }, { value: 'square', label: t('Square') }]} />
        <Segmented value={dark ? 'dark' : 'light'} onChange={v => setDark(v === 'dark')} options={[{ value: 'dark', label: t('Dark') }, { value: 'light', label: t('Light') }]} />
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn secondary" disabled={!image}
            onClick={() => image && saveCard(image.canvas, name).then(() => { if (isNative) say(t('Saved in Pictures/openHealth')) }, () => say(t('Could not save. Try again.')))}>
            <Icon.download />{t('Save')}
          </button>
          <button className="btn" disabled={!image}
            onClick={() => image && shareCard(image.canvas, name, card.kicker).catch(() => say(t('Could not share. Try again.')))}>
            <Icon.share />{t('Share')}
          </button>
        </div>
      </div>
    </div>
  )
}
