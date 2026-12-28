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
    // A database one version behind: what the last migration makes not there yet (whichever migration is last)
    const old = openDb(dir)
    const current = old.prepare('PRAGMA user_version').get().user_version
    const sql = fs.readFileSync(new URL(`../migrations/${current}.sql`, import.meta.url), 'utf8')
    const tables = [...sql.matchAll(/CREATE TABLE (\w+)/g)].map(m => m[1])
    const columns = [...sql.matchAll(/ALTER TABLE (\w+) ADD COLUMN (\w+)/g)].map(m => [m[1], m[2]])
    assert.ok(tables.length || columns.length, `migrations/${current}.sql makes a table or a column (otherwise this test needs another way to go one back)`)
    for (const x of tables) old.exec(`DROP TABLE ${x}`)
    for (const [x, c] of columns) old.exec(`ALTER TABLE ${x} DROP COLUMN ${c}`)
    old.exec(`PRAGMA user_version = ${current - 1}`)
    old.close()
    const has = d => tables.every(x => d.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(x))
      && columns.every(([x, c]) => d.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(x, c))
    const db = openDb(dir)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, current)
    assert.ok(has(db))
    db.close()
    const snap = path.join(dir, 'snapshots', `pre-migration-${current}.db`)
    assert.ok(fs.existsSync(snap))
    // The copy is the database before: one version behind, without what the migration makes
    const before = new DatabaseSync(snap, { readOnly: true })
    assert.equal(before.prepare('PRAGMA user_version').get().user_version, current - 1)
    assert.equal(has(before), false)
    before.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
