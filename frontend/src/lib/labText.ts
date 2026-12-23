// The lab tests' texts kept as maps, so frontend/src/locales.test.ts can check they are translated.

import type { LabFlag } from '../../../core/labs.ts'

export const FLAG_NAMES: Record<Exclude<LabFlag, null>, string> = { high: 'High', low: 'Low', out: 'Out of range', text: 'Marked' }

export const READ_ERRORS: Record<string, string> = {
  'not-pdf': 'That file is not a PDF.',
  'no-results': 'No results were found in that PDF (a scanned image has no text to read). Type them in instead.',
  unreadable: 'That PDF could not be read.',
  'needs-server': 'Reading a PDF needs a server: on this phone alone, type the results in.',
  'too-large': 'That PDF is too big (up to 10 MB).',
}
