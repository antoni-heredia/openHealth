// What most screens need: the signed-in user and their profile (units, height, goal).

import { createContext, useContext } from 'react'
import type { Profile, User } from './api.ts'

export interface Session {
  user: User
  profile: Profile | null
  imperial: boolean
  setProfile: (p: Profile) => void
  /** [everywhere]: on every device. */
  signOut: (everywhere?: boolean) => void
  /** After moving between the phone on its own and a server: everything read again from where it is now. */
  restart: () => void
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const s = useContext(SessionContext)
  if (!s) throw new Error('useSession outside the signed-in app')
  return s
}
