// The conversation with a connected band: a question written to a characteristic, and the notifications that answer it.
// Every band works this way whatever its bytes say. The radio itself is the phone's (GattPlugin.kt) or, in the tests, a
// band made of code (core/bands/fake.ts).

/** no-answer: silence; refused: the band says it does not know that; disconnected: it is gone. */
export class BandError extends Error {
  code: 'no-answer' | 'refused' | 'disconnected'
  /** What had come of the answer by then. */
  got: Uint8Array[]
  constructor(code: 'no-answer' | 'refused' | 'disconnected', got: Uint8Array[] = []) { super(code); this.code = code; this.got = got }
}

export interface Radio {
  write(char: string, bytes: Uint8Array): Promise<void>
  read(char: string): Promise<Uint8Array>
}

export interface Question {
  /** Which notifications are its answer. Others are left alone: bands also talk without being asked. */
  match: (bytes: Uint8Array, char: string) => boolean
  /** With what came so far, is that all? One notification when left out. */
  done?: (got: Uint8Array[]) => boolean
  /** The band saying no. */
  refused?: (bytes: Uint8Array, char: string) => boolean
  /** How long to wait in silence, from the question or from the last piece. */
  ms?: number
  /** Enough: what came so far is the answer. */
  stop?: AbortSignal
}

export interface BandLink {
  write(char: string, bytes: Uint8Array): Promise<void>
  read(char: string): Promise<Uint8Array>
  ask(char: string, bytes: Uint8Array, q: Question): Promise<Uint8Array[]>
  pause(ms: number): Promise<void>
}

/** One line of what went by: for the diagnostics that a band nobody has tried needs (docs/BANDS.md). */
export interface Heard { at: number; way: 'out' | 'in'; char: string; bytes: Uint8Array }

export function createLink(radio: Radio, opts: { log?: (h: Heard) => void; pause?: (ms: number) => Promise<void> } = {}) {
  let waiting: (Question & { got: Uint8Array[]; settle: (e: BandError | null) => void; touch: () => void }) | null = null
  let gone = false
  const log = (way: Heard['way'], char: string, bytes: Uint8Array) => opts.log?.({ at: Date.now(), way, char, bytes })
  const alive = () => { if (gone) throw new BandError('disconnected') }

  const write = async (char: string, bytes: Uint8Array) => {
    alive()
    log('out', char, bytes)
    try { await radio.write(char, bytes) } catch (e) { alive(); throw e }
  }

  const link: BandLink = {
    write,
    async read(char) {
      alive()
      const bytes = await radio.read(char)
      log('in', char, bytes)
      return bytes
    },
    async ask(char, bytes, q) {
      alive()
      if (waiting) throw new Error('one question at a time')
      let timer: ReturnType<typeof setTimeout> | undefined
      const got: Uint8Array[] = []
      let end: (e: BandError | null) => void = () => {}
      const answer = new Promise<Uint8Array[]>((resolve, reject) => {
        const enough = () => settle(null)
        const settle = (e: BandError | null) => {
          clearTimeout(timer); q.stop?.removeEventListener('abort', enough); waiting = null
          if (e) reject(e); else resolve(got)
        }
        end = settle
        const touch = () => { clearTimeout(timer); timer = setTimeout(() => settle(new BandError('no-answer', got)), q.ms ?? 8000) }
        waiting = { ...q, got, settle, touch }
        touch()
        q.stop?.addEventListener('abort', enough)
      })
      // Listening before asking: a quick band answers before the write is confirmed
      answer.catch(() => {})
      try { await write(char, bytes) } catch (e) { end(e as BandError); throw e }
      return answer
    },
    pause: opts.pause ?? (ms => new Promise(r => setTimeout(r, ms))),
  }

  return {
    link,
    /** The radio's notifications go in here. */
    heard(char: string, bytes: Uint8Array) {
      log('in', char, bytes)
      const w = waiting
      if (!w) return
      if (w.refused?.(bytes, char)) return w.settle(new BandError('refused'))
      if (!w.match(bytes, char)) return
      w.got.push(bytes)
      // It was enough with this one
      if (waiting !== w) return
      if (!w.done || w.done(w.got)) w.settle(null); else w.touch()
    },
    /** The band hung up. */
    gone() { gone = true; waiting?.settle(new BandError('disconnected', waiting.got)) },
  }
}
