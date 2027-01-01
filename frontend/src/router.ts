// A small router on the History API: paths relative to <base> (so BASE_PATH works), a hook that
// re-renders on navigation, and a click handler for links.

import { useSyncExternalStore } from 'react'

const baseUrl = () => new URL(document.baseURI)
export const basePath = () => baseUrl().pathname.replace(/\/$/, '')

const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
window.addEventListener('popstate', emit)

/** What each entry of the history knows: how many of the app's own are behind it, and how many sheets are open on it. */
interface Entry { n?: number; sheets?: number }
const entry = () => (history.state ?? {}) as Entry

export function navigate(path: string, { replace = false } = {}) {
  const url = basePath() + path
  const { n = 0, sheets } = entry()
  // Tapping where one already is only goes up; and from a sheet, the new screen takes the sheet's place
  if (!replace && !sheets && path === current()) { window.scrollTo({ top: 0, behavior: 'smooth' }); return }
  if (replace || sheets) history.replaceState({ n }, '', url)
  else history.pushState({ n: n + 1 }, '', url)
  window.scrollTo(0, 0)
  emit()
}

/** Back to where the person came from; a screen opened by its address goes to [up], the one it belongs to. */
export function goBack(up: string) {
  if (entry().n) history.back()
  else navigate(up, { replace: true })
}

// ---------- Sheets ----------
// An open sheet is one more step of the history, so the phone's back button closes it instead of leaving the screen.

const sheets: (() => void)[] = []
window.addEventListener('popstate', () => sheets.slice(entry().sheets ?? 0).reverse().forEach(close => close()))
window.addEventListener('keydown', e => { if (e.key === 'Escape' && sheets.length) { e.preventDefault(); sheets[sheets.length - 1]() } })

/** A sheet is open, and [close] closes it. Answers what to call when it is gone. */
export function sheetOpen(close: () => void): () => void {
  sheets.push(close)
  const { n = 0, sheets: there = 0 } = entry()
  if (there < sheets.length) history.pushState({ n: n + 1, sheets: sheets.length }, '')
  return () => {
    sheets.splice(sheets.indexOf(close), 1)
    // A moment later: another sheet may be opening in its place
    setTimeout(() => { const more = (entry().sheets ?? 0) - sheets.length; if (more > 0) history.go(-more) })
  }
}

/** The screen that is open now. */
export const currentPath = () => current().split('?')[0]
const current = () => {
  const p = location.pathname.slice(basePath().length) || '/'
  return p + location.search
}

export function useRoute(): { path: string; query: URLSearchParams } {
  const full = useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb) }, current)
  const [path, search = ''] = full.split('?')
  return { path, query: new URLSearchParams(search) }
}

/** /train/workouts/:id against /train/workouts/abc → { id: 'abc' }, or null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean)
  const b = path.split('/').filter(Boolean)
  if (a.length !== b.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return params
}

/** onClick for <a href>: in-app navigation without a page load. */
export function linkTo(path: string) {
  return {
    href: basePath() + path,
    onClick: (e: { preventDefault(): void; metaKey: boolean; ctrlKey: boolean; button: number }) => {
      if (e.metaKey || e.ctrlKey || e.button !== 0) return
      e.preventDefault()
      navigate(path)
    },
  }
}
