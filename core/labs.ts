// Lab tests (analíticas): a report of a day with its results, each a marker (glucose, HDL…) with its value, unit and
// the lab's reference range. Read from the text of a lab's PDF (parseLabText, the layout pdftotext gives) and checked by
// the person before it is saved; typed in by hand too. The same marker is told apart across labs and reports by its key
// (markerOf), so it has a trend. Shared by the server and the phone's standalone mode. docs/HEALTH.md#lab-tests.
//
// Nothing about the person is read from the PDF but the date and the results: not the name, the ID number, the
// employer (a work health check prints them all).

export interface LabResult {
  /** A key of MARKERS, or one made from the printed name for a marker not in the list. */
  marker: string
  /** As the lab printed it ("ÁCIDO ÚRICO"). */
  name: string
  section: string
  /** The number, or null for a text result ("Negativo", "Normal"). */
  value: number | null
  text: string | null
  unit: string
  refLow: number | null
  refHigh: number | null
  /** The lab's own notes on the range ("(Inf. 150) Tras ayuno de 8 - 10 horas"). */
  refNote: string
  /** The lab marked it out of range (an asterisk). */
  marked: boolean
}

export interface LabReport {
  id: string
  /** YYYY-MM-DD, the day of the sample. */
  date: string
  title: string
  note: string
  source: 'pdf' | 'manual'
  results: LabResult[]
  createdAt: number
  updatedAt: number
}

// ---------- The markers ----------

interface Marker { en: string; es: string; group: 'blood' | 'chemistry' | 'lipids' | 'liver' | 'kidney' | 'hormones' | 'vitamins' | 'urine' | 'other'; aliases: string[] }

/** Common markers, by key, with the names labs print them by (accents, dots and spaces don't matter). */
export const MARKERS: Record<string, Marker> = {
  rbc: { en: 'Red blood cells', es: 'Hematíes', group: 'blood', aliases: ['hematies', 'eritrocitos', 'globulos rojos', 'recuento de hematies', 'rbc', 'recuento de eritrocitos'] },
  hemoglobin: { en: 'Hemoglobin', es: 'Hemoglobina', group: 'blood', aliases: ['hemoglobina', 'hb', 'hgb'] },
  hematocrit: { en: 'Hematocrit', es: 'Hematocrito', group: 'blood', aliases: ['hematocrito', 'hto', 'hct'] },
  mcv: { en: 'Mean corpuscular volume', es: 'Volumen corpuscular medio', group: 'blood', aliases: ['volumen corpuscular medio', 'vcm', 'mcv'] },
  mch: { en: 'Mean corpuscular hemoglobin', es: 'Hemoglobina corpuscular media', group: 'blood', aliases: ['hcm', 'hemoglobina corpuscular media', 'mch'] },
  mchc: { en: 'Mean corpuscular hemoglobin concentration', es: 'Concentración de hemoglobina corpuscular media', group: 'blood', aliases: ['conc hemoglobina corp media', 'chcm', 'concentracion de hemoglobina corpuscular media', 'concentracion hemoglobina corpuscular media', 'mchc'] },
  rdw: { en: 'Red cell distribution width', es: 'Ancho de distribución eritrocitaria', group: 'blood', aliases: ['ancho distribucion eritrocitaria', 'ade', 'rdw', 'amplitud distribucion eritrocitaria', 'dispersion de hematies volumen', 'dispersion de hematies'] },
  platelets: { en: 'Platelets', es: 'Plaquetas', group: 'blood', aliases: ['plaquetas', 'recuento de plaquetas', 'plt', 'trombocitos'] },
  mpv: { en: 'Mean platelet volume', es: 'Volumen plaquetar medio', group: 'blood', aliases: ['volumen plaquetar medio', 'vpm', 'mpv', 'volumen plaquetario medio'] },
  wbc: { en: 'White blood cells', es: 'Leucocitos', group: 'blood', aliases: ['leucocitos', 'globulos blancos', 'wbc', 'recuento de leucocitos'] },
  lymphocytes_pct: { en: 'Lymphocytes %', es: 'Linfocitos %', group: 'blood', aliases: ['linfocitos', 'linfocitos %'] },
  monocytes_pct: { en: 'Monocytes %', es: 'Monocitos %', group: 'blood', aliases: ['monocitos', 'monocitos %'] },
  neutrophils_pct: { en: 'Neutrophils %', es: 'Neutrófilos %', group: 'blood', aliases: ['neutrofilos', 'neutrofilos %', 'segmentados'] },
  eosinophils_pct: { en: 'Eosinophils %', es: 'Eosinófilos %', group: 'blood', aliases: ['eosinofilos', 'eosinofilos %'] },
  basophils_pct: { en: 'Basophils %', es: 'Basófilos %', group: 'blood', aliases: ['basofilos', 'basofilos %'] },
  lymphocytes: { en: 'Lymphocytes', es: 'Linfocitos (absolutos)', group: 'blood', aliases: ['linfocitos absoluto', 'linfocitos absolutos', 'linfocitos abs'] },
  monocytes: { en: 'Monocytes', es: 'Monocitos (absolutos)', group: 'blood', aliases: ['monocitos absolutos', 'monocitos absoluto', 'monocitos abs'] },
  neutrophils: { en: 'Neutrophils', es: 'Neutrófilos (absolutos)', group: 'blood', aliases: ['neutrofilos absolutos', 'neutrofilos absoluto', 'neutrofilos abs'] },
  eosinophils: { en: 'Eosinophils', es: 'Eosinófilos (absolutos)', group: 'blood', aliases: ['eosinofilos absolutos', 'eosinofilos absoluto', 'eosinofilos abs'] },
  basophils: { en: 'Basophils', es: 'Basófilos (absolutos)', group: 'blood', aliases: ['basofilos absolutos', 'basofilos absoluto', 'basofilos abs'] },
  glucose: { en: 'Glucose', es: 'Glucosa', group: 'chemistry', aliases: ['glucosa', 'glucosa basal', 'glucemia', 'glucose'] },
  hba1c: { en: 'HbA1c', es: 'Hemoglobina glicada', group: 'chemistry', aliases: ['hemoglobina glicada', 'hemoglobina glicosilada', 'hba1c', 'hb a1c', 'hemoglobina glicosilada a1c', 'hemoglobina glicada a1c', 'hemoglobina a1c'] },
  hba1c_ifcc: { en: 'HbA1c (IFCC)', es: 'Hemoglobina glicada (IFCC)', group: 'chemistry', aliases: ['hemoglobina glicosilada a1c unidades si', 'hemoglobina glicada ifcc', 'hba1c ifcc'] },
  uric_acid: { en: 'Uric acid', es: 'Ácido úrico', group: 'chemistry', aliases: ['acido urico', 'urato', 'uric acid'] },
  creatinine: { en: 'Creatinine', es: 'Creatinina', group: 'kidney', aliases: ['creatinina', 'creatinine'] },
  egfr: { en: 'eGFR', es: 'Filtrado glomerular', group: 'kidney', aliases: ['filtrado glomerular', 'fge', 'egfr', 'filtrado glomerular estimado', 'ckd epi'] },
  urea: { en: 'Urea', es: 'Urea', group: 'kidney', aliases: ['urea'] },
  bilirubin: { en: 'Bilirubin', es: 'Bilirrubina total', group: 'liver', aliases: ['bilirrubina total', 'bilirrubina'] },
  bilirubin_direct: { en: 'Direct bilirubin', es: 'Bilirrubina directa', group: 'liver', aliases: ['bilirrubina directa', 'bilirrubina conjugada'] },
  ast: { en: 'AST (GOT)', es: 'GOT (AST)', group: 'liver', aliases: ['got', 'ast', 'got ast', 'ast got', 'aspartato aminotransferasa', 'aspartato transaminasa', 'transaminasa got'] },
  alt: { en: 'ALT (GPT)', es: 'GPT (ALT)', group: 'liver', aliases: ['gpt', 'alt', 'gpt alt', 'alt gpt', 'alanina aminotransferasa', 'alanina transaminasa', 'transaminasa gpt'] },
  ggt: { en: 'GGT', es: 'GGT', group: 'liver', aliases: ['ggt', 'gamma gt', 'gamma glutamil transferasa', 'gamma glutamiltransferasa', 'gamma glutamil transpeptidasa'] },
  alp: { en: 'Alkaline phosphatase', es: 'Fosfatasa alcalina', group: 'liver', aliases: ['fosfatasa alcalina', 'alp', 'fa'] },
  cholesterol: { en: 'Total cholesterol', es: 'Colesterol total', group: 'lipids', aliases: ['colesterol', 'colesterol total'] },
  triglycerides: { en: 'Triglycerides', es: 'Triglicéridos', group: 'lipids', aliases: ['trigliceridos', 'triglicerides'] },
  hdl: { en: 'HDL cholesterol', es: 'Colesterol HDL', group: 'lipids', aliases: ['hdl', 'colesterol hdl', 'hdl colesterol', 'colesterol de hdl', 'hdl c'] },
  ldl: { en: 'LDL cholesterol', es: 'Colesterol LDL', group: 'lipids', aliases: ['ldl', 'colesterol ldl', 'ldl colesterol', 'colesterol de ldl', 'ldl c'] },
  vldl: { en: 'VLDL cholesterol', es: 'Colesterol VLDL', group: 'lipids', aliases: ['colesterol vldl', 'vldl'] },
  non_hdl: { en: 'Non-HDL cholesterol', es: 'Colesterol no HDL', group: 'lipids', aliases: ['colesterol no hdl', 'no hdl'] },
  protein: { en: 'Total protein', es: 'Proteínas totales', group: 'chemistry', aliases: ['proteinas totales', 'proteina total'] },
  albumin: { en: 'Albumin', es: 'Albúmina', group: 'chemistry', aliases: ['albumina'] },
  crp: { en: 'C-reactive protein', es: 'Proteína C reactiva', group: 'chemistry', aliases: ['proteina c reactiva', 'pcr', 'crp'] },
  sodium: { en: 'Sodium', es: 'Sodio', group: 'chemistry', aliases: ['sodio', 'na'] },
  potassium: { en: 'Potassium', es: 'Potasio', group: 'chemistry', aliases: ['potasio', 'k'] },
  calcium: { en: 'Calcium', es: 'Calcio', group: 'chemistry', aliases: ['calcio'] },
  iron: { en: 'Iron', es: 'Hierro', group: 'chemistry', aliases: ['hierro', 'sideremia'] },
  ferritin: { en: 'Ferritin', es: 'Ferritina', group: 'chemistry', aliases: ['ferritina'] },
  transferrin: { en: 'Transferrin', es: 'Transferrina', group: 'chemistry', aliases: ['transferrina'] },
  tsat: { en: 'Transferrin saturation', es: 'Saturación de transferrina', group: 'chemistry', aliases: ['transferrina indice de saturacion porcentaje', 'indice de saturacion de transferrina', 'saturacion de transferrina', 'ist'] },
  iga: { en: 'Immunoglobulin A', es: 'Inmunoglobulina A', group: 'other', aliases: ['inmunoglobulina a', 'iga'] },
  ttg_iga: { en: 'Anti-tTG IgA', es: 'Anticuerpos antitransglutaminasa IgA', group: 'other', aliases: ['ac iga anti transglutaminasa', 'anti transglutaminasa iga', 'iga anti transglutaminasa', 'anticuerpos antitransglutaminasa iga', 'ac antitransglutaminasa iga'] },
  h_pylori_stool: { en: 'H. pylori antigen (stool)', es: 'Antígeno de H. pylori (heces)', group: 'other', aliases: ['helicobacter pylori ag heces', 'helicobacter pylori ag', 'antigeno helicobacter pylori en heces', 'antigeno de helicobacter pylori'] },
  tsh: { en: 'TSH', es: 'TSH', group: 'hormones', aliases: ['tsh', 'tirotropina'] },
  t4: { en: 'Free T4', es: 'T4 libre', group: 'hormones', aliases: ['t4 libre', 'tiroxina libre', 'ft4'] },
  testosterone: { en: 'Testosterone', es: 'Testosterona', group: 'hormones', aliases: ['testosterona', 'testosterona total'] },
  insulin: { en: 'Insulin', es: 'Insulina', group: 'hormones', aliases: ['insulina', 'insulina basal'] },
  psa: { en: 'PSA', es: 'PSA', group: 'other', aliases: ['psa', 'psa total', 'antigeno prostatico especifico'] },
  vitamin_d: { en: 'Vitamin D', es: 'Vitamina D', group: 'vitamins', aliases: ['vitamina d', '25 oh vitamina d', '25 hidroxivitamina d', 'vitamina d3'] },
  b12: { en: 'Vitamin B12', es: 'Vitamina B12', group: 'vitamins', aliases: ['vitamina b12', 'cobalamina'] },
  folate: { en: 'Folate', es: 'Ácido fólico', group: 'vitamins', aliases: ['acido folico', 'folato'] },
  // Urine: the same names as blood (glucose, protein…) are other markers there
  urine_density: { en: 'Urine density', es: 'Densidad (orina)', group: 'urine', aliases: ['densidad', 'densidad urinaria'] },
  urine_albumin: { en: 'Urine albumin', es: 'Albúmina (orina)', group: 'urine', aliases: ['albumina', 'microalbuminuria'] },
  urine_creatinine: { en: 'Urine creatinine', es: 'Creatinina (orina)', group: 'urine', aliases: ['creatinina'] },
  urine_acr: { en: 'Albumin/creatinine ratio', es: 'Cociente albúmina/creatinina', group: 'urine', aliases: ['albumina creatinina', 'cociente albumina creatinina'] },
  urine_ph: { en: 'Urine pH', es: 'pH (orina)', group: 'urine', aliases: ['ph'] },
  urine_protein: { en: 'Urine protein', es: 'Proteínas (orina)', group: 'urine', aliases: ['proteinas'] },
  urine_glucose: { en: 'Urine glucose', es: 'Glucosa (orina)', group: 'urine', aliases: ['glucosa'] },
  urine_ketones: { en: 'Urine ketones', es: 'Cuerpos cetónicos (orina)', group: 'urine', aliases: ['cuerpos cetonicos', 'cetonas'] },
  urine_bilirubin: { en: 'Urine bilirubin', es: 'Bilirrubina (orina)', group: 'urine', aliases: ['bilirrubina'] },
  urine_blood: { en: 'Urine red cells', es: 'Eritrocitos (orina)', group: 'urine', aliases: ['eritrocitos', 'hematies', 'sangre'] },
  urine_nitrites: { en: 'Urine nitrites', es: 'Nitritos (orina)', group: 'urine', aliases: ['nitritos'] },
  urine_urobilinogen: { en: 'Urobilinogen', es: 'Urobilinógeno (orina)', group: 'urine', aliases: ['urobilinogeno'] },
  urine_leukocytes: { en: 'Urine white cells', es: 'Leucocitos (orina)', group: 'urine', aliases: ['leucocitos'] },
  urine_sediment: { en: 'Urine sediment', es: 'Sedimento (orina)', group: 'urine', aliases: ['sedimento en orina', 'sedimento'] },
}

/** "ÁCIDO ÚRICO ." → "acido urico". */
export function plain(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim()
}

const isUrine = (section: string) => /orina|urine|urinalisis/.test(plain(section))

/** What labs add to a name in brackets or after it, that does not change which marker it is. */
const QUALIFIERS = /\b(recuento|absolutos?|abs|porcentaje|orina|tira color|tira|sangre|suero|plasma|calculado|cuantificacion|volumen|basal)\b/g

/**
 * The marker's key for a printed name in its section: one of MARKERS, or a key made from the name. The name as it is
 * first, then without what labs add ("(recuento)", "(orina; tira color)", "(calculado)"); a white cell count says which
 * of its two it is, the percentage or the count.
 */
export function markerOf(name: string, section = ''): string {
  const n = plain(name)
  const urine = isUrine(section) || /\borina\b/.test(n)
  const pct = /\bporcentaje\b/.test(n)
  const abs = /\b(recuento|absolutos?|abs)\b/.test(n)
  const bare = n.replace(QUALIFIERS, ' ').replace(/\s+/g, ' ').trim()
  for (const want of [n, bare]) {
    for (const [key, m] of Object.entries(MARKERS)) {
      if ((m.group === 'urine') !== urine) continue
      if (!m.aliases.some(a => plain(a) === want)) continue
      if (abs && key.endsWith('_pct') && MARKERS[key.slice(0, -4)]) return key.slice(0, -4)
      if (pct && MARKERS[key + '_pct']) return key + '_pct'
      return key
    }
  }
  return (urine ? 'urine_' : '') + (bare || n).replace(/ /g, '_').slice(0, 60)
}

export const markerName = (key: string, lang: string, printed?: string) =>
  MARKERS[key] ? (lang.startsWith('es') ? MARKERS[key].es : MARKERS[key].en) : printed ?? key.replace(/_/g, ' ')

// ---------- Out of range ----------

/** text: a urine strip result that is not negative or normal ("Positivo", "Indicios", "++"). */
export type LabFlag = 'low' | 'high' | 'text' | null

/**
 * Markers whose limit is a floor: labs print HDL's as "< 40" (below it is the risk) as often as "> 40"; either way, below
 * the number is low. The same for the kidneys' filtration and vitamin D.
 */
export const FLOOR_MARKERS = new Set(['hdl', 'egfr', 'vitamin_d'])

/** What a urine strip gives when something is there. */
const PRESENT = /^(positivo|positive|anormal|indicios|trazas|presente|detectado|\+{1,4})$/i

/**
 * Low or high against the lab's range; a urine strip result that found something is 'text'; anything else, null. The
 * lab's own mark (an asterisk, an arrow) flags nothing by itself: labs also mark a positive serology or a value against a
 * range only in their notes, neither of which is out of range. It is kept (marked) all the same.
 */
export function flagOf(r: Pick<LabResult, 'marker' | 'value' | 'refLow' | 'refHigh' | 'text'>): LabFlag {
  if (r.value !== null) {
    if (r.refLow !== null && r.value < r.refLow) return 'low'
    if (r.refHigh !== null && r.value > r.refHigh) return 'high'
    return null
  }
  const text = (r.text ?? '').replace(/[*↑↓]/g, '').trim()
  return r.marker.startsWith('urine_') && PRESENT.test(text) ? 'text' : null
}

// ---------- Reading a lab's PDF (its text) ----------

// A value: a number, maybe marked by the lab before or after it ("* 10,53", "7,9 *", "↑ 232")
const VALUE = /^(?:[*↑↓]\s*)?[<>]?\s*-?\d+(?:[.,]\d+)?(?:\s*[*↑↓])?$/
const MARK = /[*↑↓]/
const num = (s: string) => Number(s.replace(/[<>\s*↑↓]/g, '').replace(',', '.'))
const TEXT_RESULT = /^(?:\*\s*)?(negativo|positivo|normal|anormal|indicios|trazas|negative|positive|ausente|presente|no detectado|detectado|\+{1,4})(?:\s*\*)?$/i
const SECTION = /^(hematolog[ií]a|bioqu[ií]mica|an[aá]lisis de orina|orina|sistem[aá]tico de orina|hormonas|serolog[ií]a|lipidos|perfil lip[ií]dico|perfil hep[aá]tico|vitaminas|coagulaci[oó]n|inmunolog[ií]a|hemograma|marcadores tumorales)$/i
const SKIP = /^(par[aá]metro|resultados? anal[ií]ticos|p[aá]g\.?\s*\d+|- resultados|p[aá]gina \d+)/i
/** The results table's heading row: where the results start (what is above it is about the person). */
const HEADER = /^(par[aá]metro|prueba|determinaci[oó]n|an[aá]lisis|magnitud|test)\b.*\bresultados?\b/i
/** Where they end: the signature, the doctor's comment. */
const END = /^(validado por|validaci[oó]n|valoraci[oó]n|observaciones|comentarios?\b|firmado|facultativo|analista|responsable|interpretaci[oó]n)/i
/** A heading in capitals on its own line ("HEMATOLOGÍA GENERAL", "BIOQUÍMICA GENERAL (SANGRE)"). */
const CAPS = /^[A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ0-9 ()/,.;-]{3,60}$/

/** A range as printed: "4.60 - 6.20", "< 50.00", "> 40", "(Inf. 150)". */
export function parseRange(s: string): { low: number | null; high: number | null } | null {
  const t = s.trim()
  let m
  if ((m = /^(-?\d+(?:[.,]\d+)?)\s*[-–]\s*(-?\d+(?:[.,]\d+)?)$/.exec(t))) return { low: num(m[1]), high: num(m[2]) }
  if ((m = /^(?:<|≤|<=|hasta|inf\.?)\s*(-?\d+(?:[.,]\d+)?)$/i.exec(t))) return { low: null, high: num(m[1]) }
  if ((m = /^(?:>|≥|>=|sup\.?)\s*(-?\d+(?:[.,]\d+)?)$/i.exec(t))) return { low: num(m[1]), high: null }
  if ((m = /^\((?:inf\.?|<)\s*(-?\d+(?:[.,]\d+)?)\)/i.exec(t))) return { low: null, high: num(m[1]) }
  return null
}

/**
 * The results in the text of a lab report (pdftotext -layout): a row is a name, a result, maybe a unit and a range, in
 * columns of two spaces or more; a name too long for its column carries on alone on the very next line; the lab's notes
 * on a range follow its row in brackets; headings in capitals start a section. Only the results table is read — from its
 * heading row ("Prueba … Resultado") to the signature — so nothing about the person above it (name, ID numbers, date of
 * birth, doctor, reason for the test) is taken. Also the date of the sample.
 */
export function parseLabText(text: string): { date: string | null; results: LabResult[] } {
  const lines = text.split(/\r?\n/).map(l => l.replace(/\f/g, ''))
  const hasHeader = lines.some(l => HEADER.test(l.trim()))
  let date: string | null = null
  for (let i = 0; i < lines.length && !date; i++) {
    const line = lines[i].trim()
    // The line with "Fecha de analítica / extracción / toma de muestra", or the one under it
    if (/fecha\s+(de\s+)?(anal[ií]tica|extracci[oó]n|toma|muestra|recepci[oó]n)/i.test(line)) {
      const here = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(line) ?? /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(lines[i + 1] ?? '')
      if (here) date = `${here[3]}-${here[2].padStart(2, '0')}-${here[1].padStart(2, '0')}`
    }
  }
  const results: LabResult[] = []
  let section = ''
  let last: LabResult | null = null
  let lastWasRow = false
  // Without a heading row we can't tell the table from the rest: rows only, no headings in capitals
  let inTable = !hasHeader
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) { lastWasRow = false; continue }
    if (hasHeader) {
      if (HEADER.test(line)) { inTable = true; lastWasRow = false; continue }
      if (!inTable) continue
      if (END.test(line)) { inTable = false; lastWasRow = false; continue }
    }
    if (SKIP.test(line) || /fecha\s+(de\s+)?(anal[ií]tica|extracci[oó]n|toma|muestra)/i.test(line)) { lastWasRow = false; continue }
    if (SECTION.test(line)) { section = line; lastWasRow = false; continue }
    // The lab's note on the last range: "(Inf. 150) Tras ayuno de 8 - 10 horas"
    if (line.startsWith('(') && last) {
      last.refNote = (last.refNote ? last.refNote + ' · ' : '') + line
      if (last.refLow === null && last.refHigh === null) {
        const r = parseRange(line)
        if (r) { last.refLow = r.low; last.refHigh = r.high }
      }
      continue
    }
    const cells = line.split(/\s{2,}/).map(c => c.trim()).filter(Boolean)
    let marked = /\*\s*$/.test(line)
    if (marked) cells[cells.length - 1] = cells[cells.length - 1].replace(/\s*\*\s*$/, '')
    if (cells.at(-1) === '') cells.pop()
    // A row: a name with letters, then a result (a number, or a known text result)
    const at = cells.findIndex((c, k) => k > 0 && (VALUE.test(c) || TEXT_RESULT.test(c)))
    if (at > 0 && /[a-záéíóúñ]/i.test(cells[0])) {
      const name = cells.slice(0, at).join(' ').replace(/\s*\.\s*$/, '').trim()
      const res = cells[at]
      if (MARK.test(res)) marked = true
      const rest = cells.slice(at + 1)
      // The range is the last cell that reads as one; what is between is the unit
      let range: { low: number | null; high: number | null } | null = null
      let unit = ''
      if (rest.length) {
        range = parseRange(rest.at(-1)!)
        unit = (range ? rest.slice(0, -1) : rest).join(' ')
      }
      const isNum = VALUE.test(res)
      last = {
        marker: '', name, section, value: isNum ? num(res) : null, text: isNum ? null : res.replace(/^\*\s*|\s*\*$/g, ''), unit,
        refLow: range?.low ?? null, refHigh: range?.high ?? null, refNote: '', marked,
      }
      results.push(last)
      lastWasRow = true
      continue
    }
    // A name carried on from the row just above ("VOLUMEN CORPUSCULAR" / "MEDIO"): letters only, nothing else
    if (lastWasRow && last && cells.length === 1 && /^[A-ZÁÉÍÓÚÑ .]+$/.test(cells[0]) && cells[0].length <= 30) {
      last.name = `${last.name} ${cells[0].replace(/\s*\.\s*$/, '')}`.trim()
      lastWasRow = false
      continue
    }
    // A heading in capitals on its own (after a gap, so not a name carried on): a new section
    if (hasHeader && cells.length === 1 && CAPS.test(cells[0]) && /[A-ZÁÉÍÓÚÑ]{4}/.test(cells[0])) { section = cells[0]; lastWasRow = false; continue }
    lastWasRow = false
  }
  for (const r of results) {
    r.marker = markerOf(r.name, r.section)
    // A floor printed as a ceiling (HDL "< 40"): it is the lowest healthy value
    if (FLOOR_MARKERS.has(r.marker) && r.refLow === null && r.refHigh !== null) { r.refLow = r.refHigh; r.refHigh = null }
  }
  return { date, results }
}

// ---------- Checks ----------

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** A report as sent (POST /api/v1/labs), checked and cleaned. */
export function checkLabReport(b: unknown): { ok: true; r: Omit<LabReport, 'id' | 'createdAt' | 'updatedAt'> & { id: string | null } } | { ok: false; problem: string } {
  if (typeof b !== 'object' || b === null) return { ok: false, problem: 'a report must be an object' }
  const x = b as Record<string, unknown>
  if (x.id !== undefined && (typeof x.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(x.id))) return { ok: false, problem: 'id must be a uuid' }
  if (typeof x.date !== 'string' || !DAY_RE.test(x.date) || Number.isNaN(Date.parse(x.date + 'T00:00:00Z'))) return { ok: false, problem: 'date must be YYYY-MM-DD' }
  if (!Array.isArray(x.results) || !x.results.length || x.results.length > 300) return { ok: false, problem: 'from 1 to 300 results' }
  const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
  const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : typeof v === 'number' && Number.isFinite(v) ? v : NaN)
  const results: LabResult[] = []
  for (const [i, r] of (x.results as Record<string, unknown>[]).entries()) {
    if (typeof r !== 'object' || r === null) return { ok: false, problem: `result ${i} must be an object` }
    const name = str(r.name, 80)
    if (!name) return { ok: false, problem: `result ${i} needs a name` }
    const value = n(r.value), refLow = n(r.refLow), refHigh = n(r.refHigh)
    if ([value, refLow, refHigh].some(v => Number.isNaN(v))) return { ok: false, problem: `result ${i}: numbers or nothing` }
    const text = r.text == null || r.text === '' ? null : str(r.text, 40)
    if (value === null && text === null) return { ok: false, problem: `result ${i} needs a value` }
    const section = str(r.section, 60)
    results.push({
      marker: typeof r.marker === 'string' && /^[a-z0-9_%]{1,70}$/.test(r.marker) ? r.marker : markerOf(name, section),
      name, section, value, text: value === null ? text : null, unit: str(r.unit, 30), refLow, refHigh,
      refNote: str(r.refNote, 300), marked: r.marked === true,
    })
  }
  const source = x.source === 'pdf' ? 'pdf' : 'manual'
  return { ok: true, r: { id: (x.id as string | undefined)?.toLowerCase() ?? null, date: x.date, title: str(x.title, 80), note: str(x.note, 1000), source, results } }
}
