import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DATA_FIRST, DATA_LAST, DATA_LEAD_OFF, DATA_OVERFLOW, StripAssembler, ecgCommands, parseEcgInfo, parseEcgPacket,
  parseEcgStatus, parseHeartRate,
} from './ecgBle.ts'

const packet = (seq: number, flags: number, samples: number[]) => {
  const b = new Uint8Array(4 + 2 * samples.length)
  const v = new DataView(b.buffer)
  v.setUint16(0, seq, true); b[2] = flags; b[3] = samples.length
  samples.forEach((s, i) => v.setInt16(4 + 2 * i, s, true))
  return b
}

test('info: the JSON the firmware writes', () => {
  const b = new TextEncoder().encode('{"protocol":1,"firmware":"0.1.0","board":"lilygo-t-display","hz":500,"seconds":30,"unitUv":0.9091,"lead":"I","battery":true,"sleep":10}')
  assert.deepEqual(parseEcgInfo(b), { protocol: 1, firmware: '0.1.0', board: 'lilygo-t-display', hz: 500, seconds: 30, unitUv: 0.9091, lead: 'I', battery: true, sleep: 10 })
  assert.equal(parseEcgInfo(new TextEncoder().encode('{"hz":5}')), null)
  assert.equal(parseEcgInfo(new TextEncoder().encode('nope')), null)
})

test('status: 8 bytes, little endian', () => {
  assert.deepEqual(parseEcgStatus(new Uint8Array([1, 0x03, 87, 0, 0xf4, 0x01, 30, 0])),
    { recording: true, leadOff: true, battery: 87, result: 'ok', hz: 500, seconds: 30 })
  // No battery measured, a busy answer
  assert.deepEqual(parseEcgStatus(new Uint8Array([0, 0, 0xff, 3, 0xfa, 0, 0x58, 0x02])),
    { recording: false, leadOff: false, battery: null, result: 'busy', hz: 250, seconds: 600 })
  assert.equal(parseEcgStatus(new Uint8Array(7)), null)
})

test('data packets', () => {
  const p = parseEcgPacket(packet(258, DATA_FIRST | DATA_LEAD_OFF, [1500, -3, 32767]))!
  assert.equal(p.seq, 258)
  assert.equal(p.flags, DATA_FIRST | DATA_LEAD_OFF)
  assert.deepEqual([...p.samples], [1500, -3, 32767])
  assert.equal(parseEcgPacket(new Uint8Array([0, 0, 0, 2, 1, 0])), null)  // says 2 samples, carries 1
})

test('heart rate: 8-bit with contact and RR, 16-bit without', () => {
  // flags 0x16: contact supported and made, RR present; 72 bpm; RR 1024 and 512 (1/1024 s)
  assert.deepEqual(parseHeartRate(new Uint8Array([0x16, 72, 0x00, 0x04, 0x00, 0x02])), { bpm: 72, contact: true, rrMs: [1000, 500] })
  assert.deepEqual(parseHeartRate(new Uint8Array([0x14, 0])), { bpm: 0, contact: false, rrMs: [] })
  assert.deepEqual(parseHeartRate(new Uint8Array([0x01, 0x2c, 0x01])), { bpm: 300, contact: null, rrMs: [] })
})

test('commands', () => {
  assert.deepEqual([...ecgCommands.start()], [1])
  assert.deepEqual([...ecgCommands.start(30)], [1, 30, 0])
  assert.deepEqual([...ecgCommands.setHz(500)], [0x10, 0xf4, 0x01])
  assert.deepEqual([...ecgCommands.setName('ECG')], [0x12, 69, 67, 71])
  assert.deepEqual([...ecgCommands.setSleep(0)], [0x13, 0, 0])
})

test('a strip from its packets: whole, lead off share, gaps and drops', () => {
  const a = new StripAssembler()
  a.push(parseEcgPacket(packet(0, DATA_FIRST, [1, 2, 3, 4]))!)
  a.push(parseEcgPacket(packet(1, DATA_LEAD_OFF, [5, 6, 7, 8]))!)
  a.push(parseEcgPacket(packet(2, DATA_LAST, []))!)
  assert.equal(a.done, true)
  assert.deepEqual([...a.samples()], [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(a.leadOff, 0.5)
  assert.equal(a.check(1), null)
  assert.equal(a.check(500), 'too-short')

  const lost = new StripAssembler()
  lost.push(parseEcgPacket(packet(0, DATA_FIRST, [1]))!)
  lost.push(parseEcgPacket(packet(2, DATA_LAST, [1]))!)
  assert.equal(lost.check(0), 'lost-packets')

  const late = new StripAssembler()
  late.push(parseEcgPacket(packet(5, 0, [1]))!)  // joined halfway
  assert.equal(late.problem, 'lost-packets')

  const dropped = new StripAssembler()
  dropped.push(parseEcgPacket(packet(0, DATA_FIRST | DATA_OVERFLOW, [1]))!)
  assert.equal(dropped.problem, 'dropped-samples')
})
