// Language: the browser's, or one chosen here (kept in this browser).

import { chooseLang, chosenLang, LANG_NAMES, t } from '../i18n.ts'
import { Segmented } from './ui.tsx'

export function LangPicker() {
  const value = chosenLang() ?? 'auto'
  return (
    <Segmented value={value} onChange={v => chooseLang(v === 'auto' ? null : v)}
      options={[{ value: 'auto', label: t('Automatic') }, ...Object.entries(LANG_NAMES).map(([v, label]) => ({ value: v, label }))]} />
  )
}
