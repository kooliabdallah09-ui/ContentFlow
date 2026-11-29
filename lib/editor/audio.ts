// The editor's sound, mixed as plain arrays so it can be tested without a
// browser: clip sound, voiceover, music (looped, faded, lowered under speech)
// and transition effects.

import { clipDuration, spans, transitionWindows, type AudioItem, type Project } from './model'
import { TRANSITIONS, transitionSound } from './transitions'

export type Channels = Float32Array[] // one per channel, same length

const FADE_SECONDS = 0.5
const MUSIC_FADE_SECONDS = 0.8
const DECLICK_SECONDS = 0.008
const DUCK_LEVEL = 0.35

/**
 * Changes the length of a sound without changing its pitch (overlap-add with
 * a search for the best-matching splice point).
 */
export function timeStretch(input: Channels, speed: number, sampleRate: number): Channels {
  if (Math.abs(speed - 1) < 0.001) return input
  const length = input[0]?.length ?? 0
  const outLength = Math.round(length / speed)
  const size = Math.min(length, Math.round(sampleRate * 0.046) & ~1)
  if (size < 64 || outLength < 1) return input.map(() => new Float32Array(Math.max(0, outLength)))
  const hop = size >> 1
  const reach = size >> 2
  const window = new Float32Array(size)
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)

  const out = input.map(() => new Float32Array(outLength))
  const weight = new Float32Array(outLength)
  const guide = input[0]
  let previous = 0
  for (let k = 0; k * hop < outLength; k++) {
    let position = Math.round(k * hop * speed)
    if (k > 0) {
      // Pick the nearby start that best continues the previous grain.
      const natural = previous + hop
      let best = -Infinity
      let chosen = position
      const from = Math.max(0, position - reach)
      const to = Math.min(length - size, position + reach)
      for (let candidate = from; candidate <= to; candidate += 2) {
        let score = 0
        for (let i = 0; i < hop && natural + i < length; i += 4) score += guide[candidate + i] * guide[natural + i]
        if (score > best) { best = score; chosen = candidate }
      }
      position = chosen
    }
    position = Math.max(0, Math.min(length - size, position))
    previous = position
    const at = k * hop
    for (let i = 0; i < size && at + i < outLength; i++) {
      weight[at + i] += window[i]
      for (let c = 0; c < input.length; c++) out[c][at + i] += input[c][position + i] * window[i]
    }
  }
  for (let c = 0; c < out.length; c++) {
    for (let i = 0; i < outLength; i++) if (weight[i] > 0.001) out[c][i] /= weight[i]
  }
  return out
}

export function slice(source: Channels, from: number, to: number, sampleRate: number): Channels {
  const a = Math.max(0, Math.round(from * sampleRate))
  const b = Math.max(a, Math.round(to * sampleRate))
  return source.map(c => c.subarray(Math.min(a, c.length), Math.min(b, c.length)))
}

/** Adds a piece onto the mix at `at` seconds, shaped by gain(secondsIntoPiece). */
function place(mix: Channels, piece: Channels, at: number, maxSeconds: number, sampleRate: number, gain: (t: number) => number) {
  if (!piece.length || !piece[0].length) return
  const start = Math.round(at * sampleRate)
  const count = Math.min(piece[0].length, Math.round(maxSeconds * sampleRate), mix[0].length - start)
  for (let i = Math.max(0, -start); i < count; i++) {
    const g = gain(i / sampleRate)
    mix[0][start + i] += piece[0][i] * g
    mix[1][start + i] += (piece[1] ?? piece[0])[i] * g
  }
}

function envelope(length: number, fadeIn: number, fadeOut: number) {
  return (t: number) => {
    let g = Math.min(1, t / DECLICK_SECONDS, Math.max(0, length - t) / DECLICK_SECONDS)
    if (fadeIn) g *= Math.min(1, t / fadeIn)
    if (fadeOut) g *= Math.min(1, Math.max(0, length - t) / fadeOut)
    return g
  }
}

/** One loop of a sound repeated to cover `seconds`, starting `offset` in. */
function looped(source: Channels, offset: number, seconds: number, sampleRate: number): Channels {
  const total = Math.round(seconds * sampleRate)
  const size = source[0]?.length ?? 0
  const first = Math.round(offset * sampleRate)
  return source.map(channel => {
    const out = new Float32Array(size ? total : 0)
    for (let i = 0; i < out.length; i++) out[i] = channel[(first + i) % size]
    return out
  })
}

/** For each 50 ms of the speech mix: is somebody talking? (held briefly). */
export function speechMask(speech: Channels, sampleRate: number): { step: number; talking: boolean[] } {
  const step = 0.05
  const size = Math.round(step * sampleRate)
  const talking: boolean[] = []
  let hold = 0
  for (let at = 0; at < speech[0].length; at += size) {
    let sum = 0
    let n = 0
    for (let i = at; i < Math.min(at + size, speech[0].length); i += 4) { sum += speech[0][i] ** 2; n++ }
    if (Math.sqrt(sum / Math.max(1, n)) > 0.025) hold = 8
    talking.push(hold > 0)
    hold--
  }
  return { step, talking }
}

export function mixProject(project: Project, sources: Record<string, Channels | undefined>, sampleRate: number, seconds: number, options: { effects?: boolean } = {}): Channels {
  const total = Math.max(1, Math.round(seconds * sampleRate))
  const mix: Channels = [new Float32Array(total), new Float32Array(total)]

  for (const s of spans(project)) {
    const c = s.clip
    const source = sources[c.mediaId]
    if (!source || !c.volume || c.still !== undefined) continue
    const piece = timeStretch(slice(source, c.in, c.out, sampleRate), c.speed, sampleRate)
    const length = clipDuration(c)
    const shape = envelope(length, c.fadeIn ? FADE_SECONDS : 0, c.fadeOut ? FADE_SECONDS : 0)
    place(mix, piece, s.start, length, sampleRate, t => shape(t) * (c.volume / 100))
  }

  const addItem = (item: AudioItem, duck?: ReturnType<typeof speechMask>) => {
    const source = sources[item.mediaId]
    if (!source || !item.volume) return
    const raw = item.loop
      ? looped(source, item.in, item.len * item.speed, sampleRate)
      : slice(source, item.in, item.in + item.len * item.speed, sampleRate)
    const piece = timeStretch(raw, item.speed, sampleRate)
    const length = Math.min(item.len, seconds - item.start)
    const fade = item.loop ? MUSIC_FADE_SECONDS : FADE_SECONDS
    const shape = envelope(length, item.fadeIn ? fade : 0, item.fadeOut ? fade : 0)
    let level = 1
    place(mix, piece, item.start, length, sampleRate, t => {
      if (duck) {
        const wanted = duck.talking[Math.floor((item.start + t) / duck.step)] ? DUCK_LEVEL : 1
        level += (wanted - level) * (1 / (sampleRate * 0.12)) // glide, no pumping
      }
      return shape(t) * level * (item.volume / 100)
    })
  }

  if (!project.muted.voice) project.voice.forEach(item => addItem(item))
  if (!project.muted.music) {
    // Measured before music goes in: only clips and voiceover count as speech.
    const duck = project.music.some(m => m.duck) ? speechMask(mix, sampleRate) : undefined
    project.music.forEach(item => addItem(item, item.duck ? duck : undefined))
  }

  if (options.effects !== false) {
    for (const w of transitionWindows(project)) {
      const clip = project.video[w.from]
      const sound = TRANSITIONS.find(t => t.id === clip.transition)?.sound ?? 'none'
      if (!clip.transitionSound || sound === 'none') continue
      const samples = transitionSound(sound, sampleRate)
      place(mix, [samples], w.cut - samples.length / sampleRate / 2, 5, sampleRate, () => 0.7)
    }
  }

  // Soft limit, so stacked tracks can't crackle.
  for (const channel of mix) {
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i]
      if (v > 0.9 || v < -0.9) channel[i] = Math.sign(v) * (0.9 + 0.1 * Math.tanh((Math.abs(v) - 0.9) / 0.1))
    }
  }
  return mix
}
