// A QR code as SVG, drawn here (qrcode-generator): black on white with the quiet zone readers need, in dark mode too.

import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

export function QrCode({ text, size = 200, label }: { text: string; size?: number; label: string }) {
  const { n, path } = useMemo(() => {
    const q = qrcode(0, 'M')
    q.addData(text)
    q.make()
    const n = q.getModuleCount()
    let path = ''
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`
    return { n, path }
  }, [text])
  return (
    <svg width={size} height={size} viewBox={`0 0 ${n + 8} ${n + 8}`} role="img" aria-label={label} shapeRendering="crispEdges" style={{ background: '#fff', borderRadius: 12 }}>
      <path d={path} fill="#000" />
    </svg>
  )
}
