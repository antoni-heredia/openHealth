import { StrictMode, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App.tsx'
import { lang, onLangChange, setLang } from './i18n.ts'

setLang(lang)

/** Every screen is drawn again in the new language when it changes (keyed by it). */
function Root() {
  const l = useSyncExternalStore(onLangChange, () => lang)
  return <App key={l} />
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
