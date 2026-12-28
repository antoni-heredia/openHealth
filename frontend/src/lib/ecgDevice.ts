// The openHealth ECG device from the phone: connect (the remembered one, or the first that shows up), its status and
// pulse as they change, and a strip recorded from its packets. The radio is in BlePlugin.kt; the bytes are read by
// core/ecgBle.ts.

import { hexBytes, bytesHex } from '../../../core/gatt.ts'
import {
  ecgCommands, parseEcgInfo, parseEcgPacket, parseEcgStatus, parseHeartRate, StripAssembler,
  type EcgDeviceInfo, type EcgDeviceStatus, type HeartRate,
} from '../../../core/ecgBle.ts'
import { yieldBand } from './bands.ts'
import { Ble, phoneSettings, setPhoneSettings, type EcgEvent } from './native.ts'

export interface EcgHandlers {
  phase?: (p: 'searching' | 'connecting' | 'connected') => void
  status?: (s: EcgDeviceStatus) => void
  heartRate?: (h: HeartRate) => void
  /** Each data packet while recording, already added to the strip. */
  strip?: (a: StripAssembler) => void
  disconnected?: () => void
}

export interface EcgConnection {
  name: string; address: string; info: EcgDeviceInfo; status: EcgDeviceStatus | null
  /** Records a strip; done when its last packet came (or the strip was cut). */
  record(seconds?: number): Promise<StripAssembler>
  /** Stops a strip being recorded, which then is not kept. */
  cancel(): Promise<void>
  close(): Promise<void>
}

export class EcgError extends Error {}

export async function connectEcg(on: EcgHandlers): Promise<EcgConnection> {
  yieldBand()
  let strip: StripAssembler | null = null
  let finish: ((a: StripAssembler) => void) | null = null
  let fail: ((e: Error) => void) | null = null
  const listener = await Ble.addListener('ecg', (e: EcgEvent) => {
    const b = e.data ? hexBytes(e.data) : null
    if (e.kind === 'searching' || e.kind === 'connecting' || e.kind === 'connected') on.phase?.(e.kind)
    else if (e.kind === 'status' && b) { const s = parseEcgStatus(b); if (s) on.status?.(s) }
    else if (e.kind === 'hr' && b) { const h = parseHeartRate(b); if (h) on.heartRate?.(h) }
    else if (e.kind === 'data' && b && strip) {
      const p = parseEcgPacket(b)
      if (!p) return
      strip.push(p)
      on.strip?.(strip)
      if (strip.done) { const s = strip; strip = null; finish?.(s) }
    } else if (e.kind === 'disconnected') {
      fail?.(new EcgError('disconnected'))
      on.disconnected?.()
    }
  })
  const send = (b: Uint8Array) => Ble.ecgCommand({ data: bytesHex(b) })
  try {
    const remembered = phoneSettings().ecg
    let r = remembered ? await Ble.connectEcg({ address: remembered.address, seconds: 10 }).catch(() => null) : null
    r ??= await Ble.connectEcg({ seconds: 25 })
    const info = parseEcgInfo(hexBytes(r.info))
    if (!info) { await Ble.disconnectEcg(); throw new EcgError('not-an-ecg') }
    setPhoneSettings({ ecg: { address: r.address, name: r.name } })
    return {
      name: r.name || 'openHealth ECG', address: r.address, info, status: r.status ? parseEcgStatus(hexBytes(r.status)) : null,
      record(seconds) {
        strip = new StripAssembler()
        const done = new Promise<StripAssembler>((resolve, reject) => { finish = resolve; fail = reject })
        send(ecgCommands.start(seconds)).catch(e => fail?.(e))
        return done.finally(() => { finish = null; fail = null })
      },
      async cancel() {
        strip = null
        fail?.(new EcgError('cancelled'))
        await send(ecgCommands.stop()).catch(() => {})
      },
      async close() {
        strip = null
        listener.remove()
        await Ble.disconnectEcg().catch(() => {})
      },
    }
  } catch (e) {
    listener.remove()
    const code = (e as { code?: string; message?: string }).code ?? (e as Error).message
    throw e instanceof EcgError ? e : new EcgError(code || 'not-found')
  }
}
