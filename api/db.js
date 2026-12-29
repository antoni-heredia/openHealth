// The database: SQLite through node:sqlite (docs/DATA_MODEL.md). One connection, WAL, one writer.

import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const SCHEMA_VERSION = 11

export function openDb(dataDir, { file = 'openhealth.db' } = {}) {
  fs.mkdirSync(dataDir, { recursive: true })
  const db = new DatabaseSync(file === ':memory:' ? ':memory:' : path.join(dataDir, file))
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const version = db.prepare('PRAGMA user_version').get().user_version
  if (version === 0) {
    db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'))
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  } else if (version > SCHEMA_VERSION) {
    throw new Error(`the database is version ${version}, newer than this server (${SCHEMA_VERSION})`)
  }
  // Before a migration, a copy of the database as it was (data/snapshots/pre-migration-<n>.db): a new version going wrong
  // can be undone without it depending on someone remembering (docs/RELEASING.md)
  if (version > 0 && version < SCHEMA_VERSION && file !== ':memory:') {
    const dir = path.join(dataDir, 'snapshots')
    fs.mkdirSync(dir, { recursive: true })
    const to = path.join(dir, `pre-migration-${SCHEMA_VERSION}.db`)
    if (!fs.existsSync(to)) db.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`)
  }
  for (let v = version + 1; version > 0 && v <= SCHEMA_VERSION; v++) {
    // api/migrations/<n>.sql takes a database from version n − 1 to n, in a transaction
    const sql = fs.readFileSync(path.join(here, 'migrations', `${v}.sql`), 'utf8')
    db.exec('BEGIN')
    try {
      db.exec(sql)
      db.exec(`PRAGMA user_version = ${v}`)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw new Error(`migration ${v} failed: ${e.message}`)
    }
  }

  /** Runs fn in a transaction; rolls back if it throws. */
  db.tx = fn => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  return db
}

/**
 * A consistent copy of the database once a day in data/snapshots/, the last 7 kept, so that
 * `tar czf backup.tgz data/` is safe while the server runs (docs/DATA_MODEL.md#backups-and-restore).
 */
export function startSnapshots(db, dataDir, keep = 7) {
  const dir = path.join(dataDir, 'snapshots')
  const take = () => {
    try {
      fs.mkdirSync(dir, { recursive: true })
      const day = new Date().toISOString().slice(0, 10)
      const file = path.join(dir, `openhealth-${day}.db`)
      if (fs.existsSync(file)) return
      db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`)
      const old = fs.readdirSync(dir).filter(f => /^openhealth-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort()
      for (const f of old.slice(0, Math.max(0, old.length - keep))) fs.rmSync(path.join(dir, f))
    } catch (e) {
      console.error('snapshot failed:', e.message)
    }
  }
  take()
  return setInterval(take, 3 * 3600_000).unref()
}
