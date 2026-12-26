// Where the three electrodes go (lead I, docs/ECG_HARDWARE.md): a torso seen from the front, so the person's right is
// on the drawing's left. Colours as most AD8232 cables have them; the letters for cables without.

import { t } from '../i18n.ts'

const RED = '#d63a3a', YELLOW = '#e2b21b', GREEN = '#2f9e55'

export function ElectrodeGuide() {
  return (
    <div className="electrode-guide">
      <svg viewBox="0 0 200 250" role="img" aria-label={t('Where the three electrodes go on the chest')}>
        {/* head, neck and torso */}
        <circle cx="100" cy="30" r="21" fill="var(--surface-3)" stroke="var(--label-3)" strokeWidth="1.5" />
        <path d="M88 49 L88 60 L112 60 L112 49" fill="var(--surface-3)" stroke="var(--label-3)" strokeWidth="1.5" />
        <path d="M88 60 C66 62 44 66 34 80 C28 90 30 120 34 150 C38 185 50 215 58 228 L142 228 C150 215 162 185 166 150
          C170 120 172 90 166 80 C156 66 134 62 112 60 Z" fill="var(--surface-3)" stroke="var(--label-3)" strokeWidth="1.5" />
        {/* collarbones */}
        <path d="M96 70 C84 72 66 72 50 78" fill="none" stroke="var(--label-3)" strokeWidth="2" strokeLinecap="round" />
        <path d="M104 70 C116 72 134 72 150 78" fill="none" stroke="var(--label-3)" strokeWidth="2" strokeLinecap="round" />
        {/* the electrodes: the person's right (R) on the drawing's left */}
        <Dot x={64} y={92} color={RED} label="R" />
        <Dot x={136} y={92} color={YELLOW} label="L" />
        <Dot x={62} y={186} color={GREEN} label="RL" />
        <text x="58" y="246" className="electrode-side" textAnchor="middle">{t('Your right')}</text>
        <text x="142" y="246" className="electrode-side" textAnchor="middle">{t('Your left')}</text>
      </svg>
      <ul className="electrode-legend">
        <li><span style={{ background: RED }} />{t('Red (R): under the right collarbone')}</li>
        <li><span style={{ background: YELLOW }} />{t('Yellow (L): under the left collarbone')}</li>
        <li><span style={{ background: GREEN }} />{t('Green (RL): right side of the belly')}</li>
      </ul>
    </div>
  )
}

function Dot({ x, y, color, label }: { x: number; y: number; color: string; label: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r="11" fill="#fff" stroke={color} strokeWidth="4" />
      <circle cx={x} cy={y} r="3.5" fill={color} />
      <text x={x} y={y + 26} textAnchor="middle" className="electrode-letter" fill={color}>{label}</text>
    </g>
  )
}
