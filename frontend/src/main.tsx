import { StrictMode, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App.tsx'
import { lang, onLangChange, setLang } from './i18n.ts'
import { isNative } from './lib/native.ts'
import { basePath } from './router.ts'

setLang(lang)

/** Every screen is drawn again in the new language when it changes (keyed by it). */
function Root() {
  const l = useSyncExternalStore(onLangChange, () => lang)
  return <App key={l} />
}

// The web app opens without its server (sw.js; browsers allow it over https only). The phone app has its files already
if (import.meta.env.PROD && !isNative && 'serviceWorker' in navigator) navigator.serviceWorker.register(basePath() + '/sw.js').catch(() => {})

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
