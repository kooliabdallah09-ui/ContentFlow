import { describe, expect, it } from 'vitest'
import {
  addAudio, addText, appendClip, clipDuration, detachSound, duplicateItem, emptyProject, freezeAt, makeClip, removeItem, sourceTime,
  spans, splitAt, targetAt, totalDuration, transitionWindows, trimAt, trimClipEdge, trimItemEdge, updateItem, type MediaAsset, type Project,
} from '@/lib/editor/model'
import { mixProject, speechMask, timeStretch } from '@/lib/editor/audio'
import { TRANSITIONS, seeded, transitionSound } from '@/lib/editor/transitions'
import { applyAiPlan, summarize } from '@/lib/editor/ai'
import { frameRequests, frameSize } from '@/lib/editor/compose'

const video: MediaAsset = { id: 'v', kind: 'video', name: 'clip', duration: 10, width: 720, height: 1280 }
const sound: MediaAsset = { id: 's', kind: 'audio', name: 'song', duration: 4, width: 0, height: 0 }

function two(): Project {
  let p = appendClip(emptyProject(), video, { id: 'a', in: 0, out: 4 }).project
  p = appendClip(p, video, { id: 'b', in: 5, out: 8 }).project
  return p
}

describe('editor timeline', () => {
  it('lays clips end to end, speed included', () => {
    const p = updateItem(two(), 'a', { speed: 2 })
    expect(spans(p).map(s => [s.start, s.len])).toEqual([[0, 2], [2, 3]])
    expect(totalDuration(p)).toBe(5)
  })

  it('splits a clip at the playhead without changing what plays', () => {
    const p = two()
    const split = splitAt(p, 'a', 1.5)!.project
    expect(split.video.map(c => [c.in, c.out])).toEqual([[0, 1.5], [1.5, 4], [5, 8]])
    expect(totalDuration(split)).toBe(totalDuration(p))
    expect(splitAt(p, 'a', 0.05)).toBeNull()
  })

  it('keeps the transition and fade-out on the end that survives a split', () => {
    const p = updateItem(two(), 'a', { transition: 'whip', fadeOut: true })
    const [first, second] = splitAt(p, 'a', 2)!.project.video
    expect(first.transition).toBe('none')
    expect(first.fadeOut).toBe(false)
    expect(second.transition).toBe('whip')
    expect(trimAt(p, 'a', 2, 'before')!.video[0]).toMatchObject({ in: 2, out: 4, transition: 'whip' })
    expect(trimAt(p, 'a', 2, 'after')!.video[0]).toMatchObject({ in: 0, out: 2, transition: 'whip' })
  })

  it('splits a speeded clip at the right source time', () => {
    const p = updateItem(two(), 'a', { speed: 2 })
    expect(splitAt(p, 'a', 1)!.project.video[0].out).toBe(2)
  })

  it('splits sound and text, advancing where the sound starts', () => {
    let p = addAudio(two(), 'voice', sound, { id: 'x', start: 1, len: 3 }).project
    p = splitAt(p, 'x', 2)!.project
    expect(p.voice.map(v => [v.start, v.len, v.in])).toEqual([[1, 1, 0], [2, 2, 1]])
  })

  it('acts on the selection only when the playhead is inside it', () => {
    const p = two()
    expect(targetAt(p, 'a', 5)).toBe('b')
    expect(targetAt(p, 'b', 5)).toBe('b')
  })

  it('duplicates, removes and freezes', () => {
    const p = two()
    expect(duplicateItem(p, 'a')!.project.video).toHaveLength(3)
    expect(removeItem(p, 'a').video.map(c => c.id)).toEqual(['b'])
    const frozen = freezeAt(p, 2)!.project
    expect(frozen.video.map(c => c.still)).toEqual([undefined, 2, undefined, undefined])
    expect(totalDuration(frozen)).toBe(totalDuration(p) + 2)
    expect(freezeAt(p, 0)!.project.video[0].still).toBe(0)
  })

  it('moves a clip’s sound to the voice track', () => {
    const p = detachSound(two(), 'b')!.project
    expect(p.video[1].volume).toBe(0)
    expect(p.voice[0]).toMatchObject({ start: 4, len: 3, in: 5 })
  })

  it('trims inside the source', () => {
    const clip = makeClip(video, { in: 2, out: 6 })
    expect(trimClipEdge(clip, 'left', -5, 10)).toEqual({ in: 0 })
    expect(trimClipEdge(clip, 'right', 50, 10)).toEqual({ out: 10 })
    expect(trimClipEdge(clip, 'left', 50, 10).in).toBeLessThan(6)
    expect(trimItemEdge({ start: 3, len: 2, in: 1, speed: 1 }, 'left', -3, 10)).toMatchObject({ start: 2, in: 0, len: 3 })
    expect(clipDuration({ ...clip, ...trimClipEdge(clip, 'right', -100, 10) })).toBeGreaterThan(0)
  })
})

describe('transitions', () => {
  it('overlaps both clips around the cut without changing the length', () => {
    const p = updateItem(two(), 'a', { transition: 'glitch', transitionLength: 1 })
    expect(transitionWindows(p)).toEqual([{ from: 0, cut: 4, start: 3.5, end: 4.5 }])
    const during = frameRequests(p, 4.25)
    expect(during.map(r => r.key)).toEqual(['v:a', 'v:b'])
    expect(during[0].time).toBeCloseTo(4.25) // runs past its out point
    expect(during[1].time).toBeCloseTo(5.25)
    expect(during[0].volume).toBe(0) // only the clip that owns this moment is heard
    expect(frameRequests(p, 2)).toHaveLength(1)
  })

  it('holds the first frame when there is nothing before the cut', () => {
    const p = updateItem(updateItem(two(), 'b', { in: 0, out: 3 }), 'a', { transition: 'whip' })
    expect(frameRequests(p, 3.8)[1].time).toBe(0)
    expect(sourceTime(p.video[0], 0, 99, 10)).toBeLessThan(10)
  })

  it('never overlaps two windows', () => {
    let p = two()
    p = appendClip(p, video, { id: 'c', in: 0, out: 1 }).project
    p = updateItem(p, 'b', { out: 5.4, transition: 'spin', transitionLength: 1.2 })
    p = updateItem(p, 'a', { transition: 'spin', transitionLength: 1.2 })
    const [one, next] = transitionWindows(p)
    expect(one.end).toBeLessThanOrEqual(next.start + 1e-9)
  })

  it('makes repeatable randomness and audible, safe sounds', () => {
    expect(seeded(3, 4)).toBe(seeded(3, 4))
    for (const t of TRANSITIONS) {
      if (t.sound === 'none') continue
      const samples = transitionSound(t.sound, 48000)
      const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
      expect(peak, t.id).toBeGreaterThan(0.05)
      expect(peak, t.id).toBeLessThanOrEqual(1)
    }
  })
})

const tone = (seconds: number, hz: number, level = 0.5) => Float32Array.from({ length: Math.round(seconds * 48000) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / 48000))
const pitch = (x: Float32Array, from = 0.1, to = 0.9) => {
  let crossings = 0
  for (let i = Math.round(from * 48000) + 1; i < Math.round(to * 48000); i++) if (x[i - 1] < 0 && x[i] >= 0) crossings++
  return crossings / (to - from)
}
const level = (x: Float32Array, from: number, to: number) => {
  let sum = 0
  for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) sum += x[i] ** 2
  return Math.sqrt(sum / ((to - from) * 48000))
}

describe('editor sound', () => {
  it('changes speed without changing pitch', () => {
    const [fast] = timeStretch([tone(2, 440)], 2, 48000)
    expect(fast.length).toBe(48000)
    expect(pitch(fast)).toBeGreaterThan(425)
    expect(pitch(fast)).toBeLessThan(455)
    expect(level(fast, 0.1, 0.9)).toBeGreaterThan(0.28)
    const [slow] = timeStretch([tone(1, 440)], 0.5, 48000)
    expect(slow.length).toBe(96000)
    expect(pitch(slow, 0.2, 1.8)).toBeGreaterThan(425)
    expect(pitch(slow, 0.2, 1.8)).toBeLessThan(455)
  })

  it('applies clip volume and silences freeze frames', () => {
    let p = appendClip(emptyProject(), video, { id: 'a', in: 0, out: 2, volume: 50 }).project
    const sources = { v: [tone(10, 300)] }
    expect(level(mixProject(p, sources, 48000, 2)[0], 0.5, 1.5)).toBeCloseTo(0.5 * 0.5 * Math.SQRT1_2, 2)
    p = updateItem(p, 'a', { volume: 0 })
    expect(level(mixProject(p, sources, 48000, 2)[0], 0.5, 1.5)).toBe(0)
  })

  it('lowers music while someone talks, and loops it', () => {
    let p = appendClip(emptyProject(), video, { id: 'a', in: 0, out: 6, volume: 0 }).project
    p = addAudio(p, 'voice', { ...sound, id: 'talk' }, { start: 3, len: 2 }).project
    p = addAudio(p, 'music', sound, { len: 6, volume: 100, fadeOut: false }).project
    const music = tone(1, 200, 0.4)
    const quiet = mixProject({ ...p, voice: [] }, { s: [music] }, 48000, 6)[0]
    const ducked = mixProject(p, { s: [music], talk: [tone(2, 900, 0.3)] }, 48000, 6)[0]
    expect(level(quiet, 4, 5)).toBeCloseTo(0.4 * Math.SQRT1_2, 2) // still playing long after one loop
    expect(level(ducked, 1, 2)).toBeCloseTo(level(quiet, 1, 2), 2)
    expect(level(ducked, 4, 4.9)).toBeLessThan(Math.hypot(level(quiet, 4, 4.9) * 0.55, 0.3 * Math.SQRT1_2))
    expect(speechMask([tone(1, 500), tone(1, 500)], 48000).talking.every(Boolean)).toBe(true)
  })

  it('adds the transition sound at the cut', () => {
    const p = updateItem(two(), 'a', { transition: 'punch', volume: 0 })
    const out = mixProject(updateItem(p, 'b', { volume: 0 }), {}, 48000, 7)[0]
    expect(level(out, 4, 4.2)).toBeGreaterThan(0.05)
    expect(level(out, 1, 2)).toBe(0)
    expect(level(mixProject(updateItem(p, 'a', { transitionSound: false }), {}, 48000, 7)[0], 4, 4.2)).toBe(0)
  })
})

describe('AI edits', () => {
  const base = addText(updateItem(two(), 'a', { zoom: 150 }), 1, { id: 't', name: 'Hi', color: '#ff0000' }).project

  it('changes only what the reply names, within limits', () => {
    const out = applyAiPlan(base, { clips: [{ id: 'a', speed: 99, transition: 'glitch', zoom: 999, cutEnd: 1 }, { id: 'nope', speed: 2 }] })
    expect(out.video[0]).toMatchObject({ speed: 4, transition: 'glitch', zoom: 150, out: 3 })
    expect(out.video[1]).toEqual(base.video[1])
    expect(out.text).toEqual(base.text)
  })

  it('keeps hand-set text settings and drops broken entries', () => {
    const out = applyAiPlan(base, { texts: [{ id: 't', text: 'Hello' }, { text: 'no timing' }] })
    expect(out.text).toHaveLength(1)
    expect(out.text[0]).toMatchObject({ name: 'Hello', color: '#ff0000', start: 1 })
  })

  it('never removes every clip and ignores unknown music or junk', () => {
    expect(applyAiPlan(base, { removeClips: ['a', 'b'] }).video).toHaveLength(2)
    expect(applyAiPlan(base, { music: { name: 'Pirate song' } }).music).toHaveLength(0)
    expect(applyAiPlan(base, { music: { name: 'Upbeat Pop', volume: 30 } }).music[0]).toMatchObject({ volume: 30, len: 7 })
    expect(applyAiPlan(base, 'nonsense')).toBe(base)
    expect(summarize(base).clips).toHaveLength(2)
  })

  it('sizes the output for each shape', () => {
    expect(frameSize('9:16', 1080)).toEqual([1080, 1920])
    expect(frameSize('16:9', 720)).toEqual([1280, 720])
  })
})
