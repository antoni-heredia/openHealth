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
