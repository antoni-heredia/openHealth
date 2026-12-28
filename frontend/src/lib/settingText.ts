// The screens of the settings, by their path under /you, and their titles: plain text, so the locale test can read it.

export const SETTINGS = {
  profile: 'About you', method: 'Body composition and energy', look: 'Language, units and charts', apps: 'Connected apps and import',
  devices: 'Scale and monitor', 'health-connect': 'Health Connect', server: 'Server', about: 'App',
  account: 'Ways to sign in', phone: 'Phone app', admin: 'People and invites',
} as const
export type Setting = keyof typeof SETTINGS
