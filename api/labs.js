// Lab tests (docs/HEALTH.md#lab-tests): reports of a day with their results. A lab's PDF is read here (pdftotext, in
// memory: the file is never written anywhere) into a draft the person checks before it is saved; nothing but the date
// and the results is taken from it. The checks and the reading are core/labs.ts, shared with the phone.

import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { HttpError, json, readJson } from './http.js'
import { checkLabReport, parseLabText } from '../core/labs.ts'

const MAX_PDF = 10 * 1024 * 1024

/** The PDF's text in its layout, by pdftotext (poppler-utils, in the api's image), from memory to memory. */
export function pdfToText(pdf) {
  return new Promise((resolve, reject) => {
    const p = spawn('pdftotext', ['-layout', '-enc', 'UTF-8', '-q', '-', '-'], { stdio: ['pipe', 'pipe', 'ignore'] })
    const out = []
    let size = 0
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('timeout')) }, 20_000)
    p.stdout.on('data', c => { size += c.length; if (size > 4 * 1024 * 1024) p.kill('SIGKILL'); else out.push(c) })
    p.on('error', e => { clearTimeout(timer); reject(e) })
    p.on('close', code => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(`pdftotext ${code}`)) })
    p.stdin.on('error', () => {})
    p.stdin.end(pdf)
  })
}

/** The PDF: the body as it is (application/pdf), or { pdf: base64 } (the phone app sends JSON). */
async function readPdf(req) {
  if (String(req.headers['content-type'] || '').startsWith('application/json')) {
    const b = await readJson(req, Math.ceil(MAX_PDF * 4 / 3) + 1024)
    if (typeof b.pdf !== 'string') throw new HttpError(400, 'not-pdf', 'that is not a PDF')
    const pdf = Buffer.from(b.pdf, 'base64')
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(400, 'not-pdf', 'that is not a PDF')
    return pdf
  }
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > MAX_PDF) throw new HttpError(413, 'too-large', 'a PDF of up to 10 MB')
    chunks.push(c)
  }
  const pdf = Buffer.concat(chunks)
  if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(400, 'not-pdf', 'that is not a PDF')
  return pdf
}

export function createLabs({ db, auth, toText = pdfToText }) {
  const q = {
    list: db.prepare('SELECT * FROM lab_reports WHERE user_id = ? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC'),
    byId: db.prepare('SELECT * FROM lab_reports WHERE id = ?'),
    mine: db.prepare('SELECT * FROM lab_reports WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    insert: db.prepare(`INSERT INTO lab_reports (id, user_id, date, title, note, source, results, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    update: db.prepare('UPDATE lab_reports SET date = ?, title = ?, note = ?, results = ?, updated_at = ? WHERE id = ?'),
    remove: db.prepare('UPDATE lab_reports SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL'),
    restore: db.prepare('UPDATE lab_reports SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL'),
  }
  const view = r => ({ id: r.id, date: r.date, title: r.title, note: r.note, source: r.source, results: JSON.parse(r.results), createdAt: r.created_at, updatedAt: r.updated_at })
  const checked = body => {
    const c = checkLabReport(body)
    if (!c.ok) throw new HttpError(400, 'invalid', c.problem)
    return c.r
  }
  const ids = body => {
    if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 1000 || body.ids.some(x => typeof x !== 'string')) throw new HttpError(400, 'invalid', 'from 1 to 1000 ids')
    return [...new Set(body.ids)]
  }

  const routes = {
    'GET /api/v1/labs': async (req, res) => {
      const user = auth.requireUser(req)
      json(res, 200, { reports: q.list.all(user.id).map(view) })
    },

    // A lab's PDF (the body, application/pdf) → a draft to check: { date, results }. Nothing is saved, nor the file kept
    'POST /api/v1/labs/read': async (req, res) => {
      auth.requireUser(req)
      const pdf = await readPdf(req)
      let text
      try { text = await toText(pdf) } catch { throw new HttpError(422, 'unreadable', 'the PDF could not be read') }
      const draft = parseLabText(text)
      // A scanned PDF (an image, no text) or a layout this does not know
      if (!draft.results.length) throw new HttpError(422, 'no-results', 'no results found in that PDF')
      json(res, 200, draft)
    },

    'POST /api/v1/labs': async (req, res) => {
      const user = auth.requireUser(req)
      const r = checked(await readJson(req, 512 * 1024))
      if (r.id) {
        const same = q.byId.get(r.id)
        if (same) {
          if (same.user_id !== user.id) throw new HttpError(409, 'id-taken', 'that id belongs to another report')
          return json(res, 200, view(same))
        }
      }
      const id = r.id ?? crypto.randomUUID()
      const now = Date.now()
      q.insert.run(id, user.id, r.date, r.title, r.note, r.source, JSON.stringify(r.results), now, now)
      json(res, 201, view(q.byId.get(id)))
    },

    'GET /api/v1/labs/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const r = q.mine.get(id, user.id)
      if (!r) throw new HttpError(404, 'not-found', 'no such report')
      json(res, 200, view(r))
    },

    // A report fixed by hand: its date, title, note and results
    'PUT /api/v1/labs/:id': async (req, res, { id }) => {
      const user = auth.requireUser(req)
      const old = q.mine.get(id, user.id)
      if (!old) throw new HttpError(404, 'not-found', 'no such report')
      const r = checked({ ...(await readJson(req, 512 * 1024)), id: undefined })
      q.update.run(r.date, r.title, r.note, JSON.stringify(r.results), Date.now(), id)
      json(res, 200, view(q.byId.get(id)))
    },

    'POST /api/v1/labs/delete': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { deleted: db.tx(() => list.filter(id => q.remove.run(now, now, id, user.id).changes)) })
    },

    'POST /api/v1/labs/restore': async (req, res) => {
      const user = auth.requireUser(req)
      const list = ids(await readJson(req))
      const now = Date.now()
      json(res, 200, { restored: db.tx(() => list.filter(id => q.restore.run(now, id, user.id).changes)).length })
    },
  }
  return { routes, view }
}
