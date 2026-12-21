// The proof that it is the owner, asked before what leaves a lasting way in (pairing a phone, adding or removing a
// passkey, changing the password): a fresh passkey assertion, answering a challenge from the server, or, for an
// account that only has a password, that password. An account with nothing to prove with is not asked. The result goes
// in the request as { proof }.

import { startAuthentication } from '@simplewebauthn/browser'
import { serverApi } from '../api.ts'
import { askPassword } from '../components/PasswordDialog.tsx'
import { t } from '../i18n.ts'

export type Proof = { cid: string; credential: unknown } | { password: string }

/** The proof to send, or undefined when the account has nothing to prove with. Throws when the person cancels. */
export async function getProof(): Promise<Proof | undefined> {
  const { cid, options, password } = await serverApi.proofOptions()
  if (cid && options) return { cid, credential: await startAuthentication({ optionsJSON: options }) }
  if (password) {
    const pw = await askPassword({ title: t('Your current password'), hint: t('Confirm it is you.') })
    if (pw === null) throw new DOMException('cancelled', 'NotAllowedError')
    return { password: pw }
  }
  return undefined
}
