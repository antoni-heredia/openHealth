// What the sign-in and account screens say for each error code of the server.

export const SIGNIN_ERRORS: Record<string, string> = {
  'handle-taken': 'That name is taken.',
  handle: 'Use 2 to 30 letters, digits, dots, dashes or underscores.',
  invite: 'A valid invite code is needed to sign up here.',
  'unknown-passkey': 'This passkey has no account here. Create one first.',
  'challenge-expired': 'That took too long. Try again.',
  'slow-down': 'Too many attempts. Wait a minute.',
  'bad-code': 'That code is wrong, used or expired.',
  proof: 'Could not confirm it is you.',
  'bad-password': 'Wrong name or password.',
  'too-short': 'The password needs at least 10 characters.',
  'too-long': 'The password is too long.',
  'too-common': 'That password is too easy to guess. Use a longer phrase.',
  busy: 'The server is busy. Try again in a moment.',
  'only-way-in': 'It is the only way in: add a passkey first.',
  'last-passkey': 'It is the only way in: add another first.',
  'passkey-exists': 'This passkey is already registered.',
}

/** What the Connected apps section says when linking or reading another app fails, by the server's code. */
export const LINK_ERRORS: Record<string, string> = {
  url: 'Use the https:// address of your openGym.',
  token: 'An openGym API token starts with ogt_.',
  scope: 'The token must see Body weight (in openGym: Settings → Integrations → API tokens).',
  unreachable: 'openGym could not be reached at that address.',
  'not-opengym': 'That address does not answer as openGym.',
  revoked: 'openGym refused the token: make a new one and link again.',
  'slow-down': 'openGym asks to wait a little. Try again in a minute.',
}
