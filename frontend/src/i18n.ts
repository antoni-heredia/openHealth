// Translation as in openGym: the key is the English text; each language is a pack of key → text.
// English has no pack. {name} placeholders are filled from vars.

import { es } from '../../core/locales/es.ts'

const PACKS: Record<string, Record<string, string>> = { es }

export const LANG_NAMES: Record<string, string> = { es: 'Español', en: 'English' }
const KEY = 'openhealth.lang'

/** The language chosen in You → Language, or null to follow the browser. */
export function chosenLang(): string | null {
  try { return typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null } catch { return null }
}

const pick = () => {
  const chosen = chosenLang()
  if (chosen && (chosen === 'en' || chosen in PACKS)) return chosen
  const want = (typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []).map(l => l.slice(0, 2).toLowerCase())
  return want.find(l => l === 'en' || l in PACKS) ?? 'en'
}

export let lang = pick()
let pack: Record<string, string> = PACKS[lang] ?? {}
const listeners = new Set<() => void>()

export function setLang(l: string) {
  lang = l in PACKS ? l : 'en'
  pack = PACKS[lang] ?? {}
  if (typeof document !== 'undefined') document.documentElement.lang = lang
  listeners.forEach(f => f())
}

/** Choose a language (null: the browser's) and redraw every screen in it. */
export function chooseLang(l: string | null) {
  try { if (l) localStorage.setItem(KEY, l); else localStorage.removeItem(KEY) } catch { /* private mode */ }
  setLang(pick())
}

export const onLangChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

export function t(key: string, vars?: Record<string, string | number>): string {
  let s = pack[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v))
  return s
}

/** One form for 1, another for the rest: tn(n, '{n} week', '{n} weeks'). */
export const tn = (n: number, one: string, other: string) => t(n === 1 ? one : other, { n })

export const num = (v: number, digits = 0) =>
  new Intl.NumberFormat(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v)


