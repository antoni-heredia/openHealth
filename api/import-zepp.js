// Imports a Zepp Life BODY csv for someone, on the server (as recover.js):
//   docker compose exec -T -u node api node api/import-zepp.js "their name" Europe/Madrid < BODY_….csv
// The same as You → Connected apps and import on the web (api/imports.js): nothing already here is added twice.

import { loadConfig } from './config.js'
import { openDb } from './db.js'
import { createImports } from './imports.js'

const [name, tz = 'UTC'] = process.argv.slice(2)
if (!name) {
  console.error('Usage: node api/import-zepp.js "user name" [time zone] < BODY.csv')
  process.exit(2)
}
const db = openDb(loadConfig().dataDir)
const user = db.prepare('SELECT id, handle FROM users WHERE handle = ?').get(name)
if (!user) {
  console.error(`No user "${name}".`)
  process.exit(1)
}
let csv = ''
for await (const chunk of process.stdin) csv += chunk
const imports = createImports({ db, auth: { requireUser: () => user } })
console.log(JSON.stringify(imports.zepp(user.id, csv, tz)))
db.close()
