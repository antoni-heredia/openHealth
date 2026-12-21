# Security policy

openHealth is a self-hosted app: you run the server, you hold the data. It is in early development.

## Reporting

Use GitHub's private vulnerability reporting on this repository (Security → Report a vulnerability). Please don't
open a public issue for something that could put someone's health data at risk.

## What it protects, by design

- **Health data is the person's alone.** Every reading route answers only the signed-in person's own readings. An
  admin looks after accounts (lock, roles, recovery codes, deletion) and never sees anyone's readings.
- **Accounts**: passkeys by default, optional password with throttling, invite-only signup (the first account too,
  with a code only the server's owner can read), one-time pairing codes; tokens and codes stored hashed. The model is
  openGym's ([its SECURITY.md](https://github.com/DuarteSantos8/openGym/blob/main/SECURITY.md)).
- **Linked apps** (planned) get scoped tokens that open only the routes their scope covers, and their tokens to read
  openGym, openRunning or openNutrition stay on the server, never in an answer or a log.

## What it can't protect

- Anyone with access to the server's `data/` folder can read everything in it. Encrypt the disk and the backups.
