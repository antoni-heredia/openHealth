// The app's own updates (lib/update.ts): a card on Today when there is a new version of its channel, the version and the
// beta switch under You on the phone, and on the web the download for a first install (a QR code to scan with the
// phone) and the beta for whoever wants to try it.

import { useEffect, useState } from 'react'
import { t } from '../i18n.ts'
import { Icon } from './icons.tsx'
import { Card, Group, Row } from './ui.tsx'
import { QrCode } from './QrCode.tsx'
import { APK_URL, checkForUpdate, installUpdate, isBeta, newestOf, releases, setWantsBetas, wantsBetas, type Release, type UpdateCheck } from '../lib/update.ts'

function useUpdate() {
  const [check, setCheck] = useState<UpdateCheck | null>(null)
  const [failed, setFailed] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  // Asked again when the channel changes (the beta switch)
  const [channel, setChannel] = useState(wantsBetas())
  useEffect(() => { setCheck(null); setFailed(false); checkForUpdate().then(setCheck, () => setFailed(true)) }, [channel])
  const install = async () => {
    if (!check?.latest) return
    setProblem(null); setProgress(0)
    try {
      await installUpdate(check.latest, setProgress)
    } catch (e) {
      const code = (e as { code?: string }).code
      setProblem(code === 'permission' ? t('Allow openHealth to install apps, then tap Update again.')
        : code === 'checksum' ? t('The download was not right. Try again.') : t('Could not download the update. Try again.'))
    } finally { setProgress(null) }
  }
  const changeChannel = (betas: boolean) => { setWantsBetas(betas); setChannel(betas) }
  return { check, failed, progress, problem, install, channel, changeChannel }
}

const percent = (p: number) => `${Math.round(p * 100)} %`

/** On Today, only when there is something to install. */
export function UpdateCard() {
  const { check, progress, problem, install } = useUpdate()
  if (!check?.hasUpdate || !check.latest) return null
  return (
    <Card className="appear">
      <div className="card-head"><span className="kicker" style={{ color: 'var(--acc)' }}>{t('New version')}</span></div>
      <div style={{ fontWeight: 600, fontSize: 17 }}>
        {t('openHealth {version} is ready', { version: check.latest.version })}
        {check.latest.beta && <span className="tag" style={{ marginLeft: 8 }}>{t('Beta')}</span>}
      </div>
      {check.latest.beta && <div className="small muted" style={{ marginTop: 4 }}>{t('A beta: new things to try, and it may have faults.')}</div>}
      {problem && <div className="error" style={{ marginTop: 6 }}>{problem}</div>}
      <button className="btn" style={{ marginTop: 12, width: '100%' }} disabled={progress !== null} onClick={install}>
        <Icon.download />{progress !== null ? t('Downloading… {p}', { p: percent(progress) }) : t('Update')}
      </button>
    </Card>
  )
}

/** Under You on the phone: the version, the update when there is one, and the switch for the betas. */
export function AppVersionGroup() {
  const { check, failed, progress, problem, install, channel, changeChannel } = useUpdate()
  const toggle = (on: boolean) => {
    // Leaving the betas on one: Android does not install an older version over a newer one
    if (!on && check && isBeta(check.installed) && !confirm(t('This phone has a beta. It cannot go back to an older version: it will move to the next stable one when it comes out. Stop receiving betas?'))) return
    changeChannel(on)
  }
  const sub = failed ? t('Could not check for updates')
    : !check ? t('Checking…')
    : check.hasUpdate && check.latest ? t('{version} is ready to install', { version: check.latest.version })
    : t('Up to date')
  return (
    <Group title={t('App')} foot={problem ?? undefined}>
      <Row plain icon={<Icon.health />} color="var(--pink)" title={check ? t('Version {version}', { version: check.installed }) : 'openHealth'} sub={sub} />
      {check?.hasUpdate && (
        <Row icon={<Icon.download />} color="var(--acc)" chevron={false} title={progress !== null ? t('Downloading… {p}', { p: percent(progress) }) : t('Update')}
          onClick={progress !== null ? undefined : install} />
      )}
      <Row plain icon={<Icon.bolt />} color="var(--orange)" title={t('I want betas')} sub={t('New versions before anyone else; they may have faults.')} chevron={false}
        right={<label className="switch"><input type="checkbox" checked={channel} onChange={e => toggle(e.target.checked)} /><span /></label>} />
    </Group>
  )
}

/** On the web: the Android app for a first install, as a link and a QR code to scan with the phone. */
export function AndroidAppGroup() {
  const [qr, setQr] = useState(false)
  // The newest beta, when there is one newer than the stable version: for whoever wants to try it
  const [beta, setBeta] = useState<Release | null>(null)
  useEffect(() => {
    releases().then(list => {
      const b = newestOf(list, true), s = newestOf(list, false)
      setBeta(b && b.beta && b !== s ? b : null)
    }, () => {})
  }, [])
  return (
    <Group title={t('Android app')} foot={t('To install it: scan this code with the phone camera (not with the app). When opening the file, Android asks to allow installing apps from the browser: allow it. From then on the app updates itself.')}>
      {qr ? (
        <div style={{ padding: '18px 16px', display: 'flex', justifyContent: 'center' }}><QrCode text={APK_URL} label={t('QR code to download the app')} /></div>
      ) : (
        <Row icon={<Icon.image />} color="var(--acc)" title={t('Show the QR code to download it')} chevron={false} onClick={() => setQr(true)} />
      )}
      <Row icon={<Icon.download />} color="var(--indigo)" title={t('Download the app')} href={{ href: APK_URL }} />
      {beta && <Row icon={<Icon.bolt />} color="var(--orange)" title={t('Try the beta')} sub={t('{version}: new things to try, and it may have faults.', { version: beta.version })} href={{ href: beta.apkUrl }} />}
    </Group>
  )
}
