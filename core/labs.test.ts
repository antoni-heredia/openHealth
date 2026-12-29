import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { checkLabReport, flagOf, markerOf, parseLabText, parseRange } from './labs.ts'

// A made-up report in the layout a lab's PDF gives through pdftotext -layout (no real person's data)
const text = fs.readFileSync(new URL('./fixtures/lab-report.txt', import.meta.url), 'utf8')

test('a lab report\'s text: the date and the results, nothing about the person', () => {
  const r = parseLabText(text)
  assert.equal(r.date, '2026-02-03')
  const by = Object.fromEntries(r.results.map(x => [x.marker, x]))
  assert.deepEqual(Object.keys(by), ['rbc', 'hemoglobin', 'mcv', 'monocytes_pct', 'glucose', 'uric_acid', 'ast', 'triglycerides', 'hdl', 'urine_glucose', 'urine_ph', 'urine_sediment'])
  // A name carried on to the next line
  assert.equal(by.mcv.name, 'VOLUMEN CORPUSCULAR MEDIO')
  assert.deepEqual([by.mcv.value, by.mcv.unit, by.mcv.refLow, by.mcv.refHigh], [88, 'fL', 80, 100])
  assert.equal(by.hemoglobin.name, 'HEMOGLOBINA')
  assert.deepEqual([by.monocytes_pct.refLow, by.monocytes_pct.refHigh], [null, 12])
  assert.equal(by.ast.unit, 'U/L a 37 ºC')
  // Marked by the lab
  assert.equal(by.glucose.marked, true)
  assert.equal(flagOf(by.glucose), 'high')
  // A range only in the notes below its row
  assert.equal(by.triglycerides.refHigh, 150)
  assert.match(by.triglycerides.refNote, /Tras ayuno/)
  assert.equal(flagOf(by.triglycerides), null)
  // HDL's "< 40" is a floor
  assert.deepEqual([by.hdl.refLow, by.hdl.refHigh], [40, null])
  assert.equal(flagOf(by.hdl), 'low')
  // Urine: its own markers, text results
  assert.equal(by.urine_glucose.text, 'Negativo')
  assert.equal(by.urine_glucose.value, null)
  assert.equal(by.urine_sediment.text, 'Normal')
  assert.equal(by.urine_ph.section, 'Análisis de orina')
  // Nothing of the name, the ID number, the employer
  const all = JSON.stringify(r)
  for (const s of ['00000000T', 'PERSONA', 'PRUEBA', 'EMPRESA', '123456789']) assert.ok(!all.includes(s), s)
})

test('ranges and markers', () => {
  assert.deepEqual(parseRange('4.60 - 6.20'), { low: 4.6, high: 6.2 })
  assert.deepEqual(parseRange('< 50.00'), { low: null, high: 50 })
  assert.deepEqual(parseRange('> 40'), { low: 40, high: null })
  assert.deepEqual(parseRange('(Inf. 116) Para pacientes con riesgo CV bajo'), { low: null, high: 116 })
  assert.deepEqual(parseRange('3,5 – 7,2'), { low: 3.5, high: 7.2 })
  assert.equal(parseRange('mg/dL'), null)
  assert.equal(markerOf('ÁCIDO ÚRICO'), 'uric_acid')
  assert.equal(markerOf('GOT/AST'), 'ast')
  assert.equal(markerOf('Hemoglobina glicada'), 'hba1c')
  // The same name in the urine is another marker
  assert.equal(markerOf('LEUCOCITOS'), 'wbc')
  assert.equal(markerOf('LEUCOCITOS', 'Análisis de orina'), 'urine_leukocytes')
  // One not in the list: still the same key every time
  assert.equal(markerOf('Homocisteína'), 'homocisteina')
})

test('a report checked before it is saved', () => {
  const ok = checkLabReport({ date: '2026-02-03', source: 'pdf', results: [{ name: 'Glucosa', value: 92, unit: 'mg/dL', refLow: 60, refHigh: 100 }] })
  assert.ok(ok.ok)
  if (ok.ok) assert.equal(ok.r.results[0].marker, 'glucose')
  assert.equal(checkLabReport({ date: '03/02/2026', results: [{ name: 'x', value: 1 }] }).ok, false)
  assert.equal(checkLabReport({ date: '2026-02-03', results: [] }).ok, false)
  assert.equal(checkLabReport({ date: '2026-02-03', results: [{ name: 'x' }] }).ok, false)
  assert.equal(checkLabReport({ date: '2026-02-03', results: [{ name: 'x', value: 'mucho' }] }).ok, false)
})

// Another lab's layout (a public health service's): the mark before the value, decimal commas, headings in capitals,
// names with what they are in brackets, and much more about the person above the table
const text2 = fs.readFileSync(new URL('./fixtures/lab-report-2.txt', import.meta.url), 'utf8')

test('another layout: the date of the sample, marks before the value, sections in capitals', () => {
  const r = parseLabText(text2)
  // The sample's date, not the request's nor the birth date
  assert.equal(r.date, '2025-02-10')
  const by = Object.fromEntries(r.results.map(x => [x.marker, x]))
  assert.deepEqual(Object.keys(by), ['wbc', 'hemoglobin', 'neutrophils', 'neutrophils_pct', 'glucose', 'hdl', 'ldl', 'ast', 'urine_density', 'urine_glucose', 'iga'])
  assert.deepEqual([by.wbc.value, by.wbc.marked, flagOf(by.wbc)], [11.2, true, 'high'])
  assert.equal(by.wbc.section, 'HEMATOLOGÍA GENERAL')
  assert.equal(flagOf(by.hdl), 'low')
  // "La determinación de esta magnitud no procede" is not a result; the calculated one is
  assert.equal(by.ldl.name, 'Colesterol de LDL (calculado)')
  assert.equal(by.ldl.value, 130)
  assert.equal(by.urine_density.value, 1.02)
  // A section in capitals ends the urine's: immunoglobulin A is blood again
  assert.equal(by.iga.section, 'INMUNOLOGÍA GENERAL')
  const all = JSON.stringify(r)
  for (const s of ['000000000T', 'AN0000000000', 'PERSONA', 'PRUEBA', '1990', 'inventado', 'Inventado', 'MOTIVO', 'Firma']) assert.ok(!all.includes(s), s)
})

test('the lab mark alone flags nothing', () => {
  const r = (marker: string, value: number | null, text: string | null, refLow: number | null = null, refHigh: number | null = null) =>
    ({ marker, value, text, refLow, refHigh, marked: true })
  // A positive serology, a value with its range only in the notes: marked, not out of range
  assert.equal(flagOf(r('some_igg', null, 'Positivo *')), null)
  assert.equal(flagOf(r('some_antibody', 50, null)), null)
  // Within its range, marked or not
  assert.equal(flagOf(r('glucose', 92, null, 60, 100)), null)
  assert.equal(flagOf(r('ldl', 130, null, null, 115)), 'high')
  // A urine strip that found something, with or without the mark; negative or normal, nothing
  assert.equal(flagOf(r('urine_protein', null, 'Indicios')), 'text')
  assert.equal(flagOf(r('urine_blood', null, '* ++')), 'text')
  assert.equal(flagOf(r('urine_glucose', null, 'Negativo')), null)
  assert.equal(flagOf(r('urine_sediment', null, 'Normal')), null)
})
