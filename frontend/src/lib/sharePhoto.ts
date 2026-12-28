// The photo behind a shared image: opened, turned upright, and moved and zoomed into place, as openGym's share card does it
// (decodePhoto, panBy and zoomTo of its lib/share-card.js, AGPL-3.0). It never leaves the phone on its own, and the image made
// is a new picture (no EXIF, no location).

export interface Photo { image: CanvasImageSource; width: number; height: number; /** how much the lower part needs darkening, 0–1 */ shade: number }
/** Where the photo sits: x and y from −1 to 1 across what is left over, zoom from 1 (it just covers) to ZOOM_MAX. */
export interface Pan { x: number; y: number; zoom: number }
export const ZOOM_MAX = 4
const MAX_EDGE = 2400
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** A file as something a canvas can paint, its long edge cut to 2400 px, turned upright by its EXIF on the way in. */
export async function decodePhoto(blob: Blob): Promise<Photo> {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  const s = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
  let image: CanvasImageSource = bmp
  const width = Math.round(bmp.width * s), height = Math.round(bmp.height * s)
  if (s < 1) {
    const c = document.createElement('canvas')
    c.width = width; c.height = height
    c.getContext('2d')!.drawImage(bmp, 0, 0, width, height)
    image = c
    bmp.close()
  }
  // How bright the lower half is decides how dark the shade under the text goes
  let shade = 0.6
  try {
    const probe = document.createElement('canvas')
    probe.width = probe.height = 24
    const pg = probe.getContext('2d')!
    pg.drawImage(image, 0, height * 0.5, width, height * 0.5, 0, 0, 24, 24)
    const px = pg.getImageData(0, 0, 24, 24).data
    let sum = 0
    for (let i = 0; i < px.length; i += 4) sum += (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255
    shade = clamp(0.35 + (sum / (px.length / 4)) * 0.65, 0.35, 1)
  } catch { /* keep the default */ }
  return { image, width, height, shade }
}

/** The photo covering a W×H card at the pan. */
export function photoRect(iw: number, ih: number, W: number, H: number, pan: Pan) {
  const s = Math.max(W / iw, H / ih) * clamp(pan.zoom || 1, 1, ZOOM_MAX)
  const w = iw * s, h = ih * s
  return { x: (W - w) / 2 - (clamp(pan.x, -1, 1) * (w - W)) / 2, y: (H - h) / 2 - (clamp(pan.y, -1, 1) * (h - H)) / 2, w, h }
}

/** The pan after a drag of dx, dy card pixels: the photo follows the finger. */
export function panBy(pan: Pan, dx: number, dy: number, iw: number, ih: number, W: number, H: number): Pan {
  const r = photoRect(iw, ih, W, H, { ...pan, x: 0, y: 0 })
  const ox = r.w - W, oy = r.h - H
  return {
    zoom: clamp(pan.zoom || 1, 1, ZOOM_MAX),
    x: ox > 0.5 ? clamp((pan.x || 0) - (2 * dx) / ox, -1, 1) : 0,
    y: oy > 0.5 ? clamp((pan.y || 0) - (2 * dy) / oy, -1, 1) : 0,
  }
}

export const zoomTo = (pan: Pan, zoom: number): Pan => ({ x: clamp(pan.x, -1, 1), y: clamp(pan.y, -1, 1), zoom: clamp(zoom, 1, ZOOM_MAX) })
