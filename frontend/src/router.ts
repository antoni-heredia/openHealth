// A small router on the History API: paths relative to <base> (so BASE_PATH works), a hook that
// re-renders on navigation, and a click handler for links.

import { useSyncExternalStore } from 'react'

const baseUrl = () => new URL(document.baseURI)
export const basePath = () => baseUrl().pathname.replace(/\/$/, '')

const listeners = new Set<() => void>()
const emit = () => listeners.forEach(l => l())
window.addEventListener('popstate', emit)

export function navigate(path: string, { replace = false } = {}) {
  const url = basePath() + path
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
  window.scrollTo(0, 0)
  emit()
}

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
