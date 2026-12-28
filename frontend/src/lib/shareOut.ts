// How a shared image leaves the app: to the phone's share sheet or its gallery (the Share plugin); a browser shares or
// downloads it. Nothing is uploaded.

import { isNative, Share } from './native.ts'

const base64 = (c: HTMLCanvasElement) => { const u = c.toDataURL('image/png'); return u.slice(u.indexOf(',') + 1) }

function download(c: HTMLCanvasElement, name: string) {
  const a = document.createElement('a')
  a.href = c.toDataURL('image/png')
  a.download = `${name}.png`
  a.click()
}

/** To the share sheet on the phone (WhatsApp, Telegram, Instagram…); a browser shares the file where it can. */
export async function shareCard(c: HTMLCanvasElement, name: string, text: string) {
  if (isNative) return Share.image({ png: base64(c), name, text })
  const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'))
  const file = blob && new File([blob], `${name}.png`, { type: 'image/png' })
  if (file && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return } catch (e) { if ((e as Error).name === 'AbortError') return }
  }
  download(c, name)
}

/** Into the gallery on the phone (Pictures/openHealth); a browser downloads it. */
export async function saveCard(c: HTMLCanvasElement, name: string) {
  if (isNative) return Share.save({ png: base64(c), name })
  download(c, name)
}
