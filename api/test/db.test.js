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
    // A database one version behind: the table the last migration makes not there yet (whichever migration is last)
    const old = openDb(dir)
    const current = old.prepare('PRAGMA user_version').get().user_version
    const sql = fs.readFileSync(new URL(`../migrations/${current}.sql`, import.meta.url), 'utf8')
    const table = /CREATE TABLE (\w+)/.exec(sql)?.[1]
    assert.ok(table, `migrations/${current}.sql makes a table (otherwise this test needs another way to go one back)`)
    old.exec(`DROP TABLE ${table}`)
    old.exec(`PRAGMA user_version = ${current - 1}`)
    old.close()
    const has = (d, name) => !!d.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name)
    const db = openDb(dir)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, current)
    assert.ok(has(db, table))
    db.close()
    const snap = path.join(dir, 'snapshots', `pre-migration-${current}.db`)
    assert.ok(fs.existsSync(snap))
    // The copy is the database before: one version behind, without the new table
    const before = new DatabaseSync(snap, { readOnly: true })
    assert.equal(before.prepare('PRAGMA user_version').get().user_version, current - 1)
    assert.equal(has(before, table), false)
    before.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
