import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openDb } from '../db.js'

test('a migration leaves a copy of the database as it was', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oh-db-'))
  try {
    // A database one version behind: the last migration's table not there yet
    const old = openDb(dir)
    const current = old.prepare('PRAGMA user_version').get().user_version
    old.exec('DROP TABLE lab_reports')
    old.exec(`PRAGMA user_version = ${current - 1}`)
    old.close()
    const db = openDb(dir)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, current)
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'lab_reports'").get())
    db.close()
    const snap = path.join(dir, 'snapshots', `pre-migration-${current}.db`)
    assert.ok(fs.existsSync(snap))
    // The copy is the database before: one version behind, without the new table
    const before = new DatabaseSync(snap, { readOnly: true })
    assert.equal(before.prepare('PRAGMA user_version').get().user_version, current - 1)
    assert.equal(before.prepare("SELECT 1 FROM sqlite_master WHERE name = 'lab_reports'").get(), undefined)
    before.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
