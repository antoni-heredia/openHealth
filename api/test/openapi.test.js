// Every route the server answers is in api/openapi.yaml, and every route there is either answered or
// marked `x-status: planned` (as in openGym, where a test keeps the spec honest).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { start } from './helpers.js'

function specRoutes() {
  const lines = fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8').split('\n')
  const ops = []
  let inPaths = false
  let path = null
  let op = null
  for (const line of lines) {
    if (line === 'paths:') { inPaths = true; continue }
    if (inPaths && /^\S/.test(line)) break
    let m
    if ((m = line.match(/^  (\/\S+):$/))) { path = m[1]; continue }
    if ((m = line.match(/^    (get|post|put|patch|delete):$/))) { op = { key: `${m[1].toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`, planned: false }; ops.push(op); continue }
    if (op && /^      x-status: planned/.test(line)) op.planned = true
  }
  return ops
}

test('the spec and the server agree', async () => {
  const t = await start()
  try {
    const answered = new Set(t.app.routes)
    const ops = specRoutes()
    const inSpec = new Set(ops.map(o => o.key))
    for (const r of answered) assert.ok(inSpec.has(r), `${r} is answered but not in openapi.yaml`)
    for (const o of ops) {
      if (o.planned) assert.ok(!answered.has(o.key), `${o.key} is answered: drop its x-status: planned`)
      else assert.ok(answered.has(o.key), `${o.key} is in openapi.yaml but not answered (mark it x-status: planned)`)
    }
  } finally {
    await t.stop()
  }
})
