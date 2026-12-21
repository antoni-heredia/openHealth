#!/usr/bin/env node
// A one-time recovery code for an account that lost every way in, made on the server itself: for the owner, whom
// nobody else can help, and for anyone when there is no admin to ask.
//
//   docker compose exec -u node api node api/recover.js "their name"
//
// (-u node: the database is owned by that user.) The person enters the code on the sign-in screen ("Lost access?");
// the device gets a new passkey and is signed in. It works once, for 24 hours; making it signs the account out
// everywhere. SQLite lets this run beside the server.

import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { issueRecovery } from './recovery.js'

const name = process.argv.slice(2).filter(a => !a.startsWith('-')).join(' ').trim()
if (!name) {
  console.error('Usage: node api/recover.js "user name"')
  process.exit(2)
}
const config = loadConfig()
const db = openDb(config.dataDir)
const user = db.prepare('SELECT id, handle FROM users WHERE handle = ?').get(name)
if (!user) {
  console.error(`No user called "${name}". The names:`)
  for (const u of db.prepare('SELECT handle FROM users ORDER BY created_at').all()) console.error('  ' + u.handle)
  process.exit(1)
}
const { code, expiresAt } = issueRecovery(db, user.id, null)
db.prepare('INSERT INTO audit (at, user_id, action, detail, ip) VALUES (?, ?, ?, ?, ?)').run(Date.now(), user.id, 'server.recovery.create', user.handle, null)
console.log(`Recovery code for ${user.handle}: ${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`)
console.log(`Valid until ${new Date(expiresAt).toISOString()}, works once, and every session of ${user.handle} has just ended.`)
db.close()
