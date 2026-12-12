import { describe, expect, it } from 'vitest'
import { appendClip, emptyProject, stackRows } from '@/lib/editor/model'
import { cleanOnScreen, describeOnScreen, placeOnScreen } from '@/lib/on-screen-text'
import { parse } from '@/lib/spy/watch'

const line = { text: 'POV: you found the tee', from: 0, to: 5, place: 'top', size: 'big', style: 'outline' }
const ad = (duration: number) => appendClip(emptyProject(), { id: 'v', kind: 'video', name: 'v', duration, width: 1080, height: 1920 }).project

describe('cleanOnScreen', () => {
  it('drops junk, empty lines and lines after the end, and bounds the rest', () => {
    const o = cleanOnScreen({ lines: [line, { text: '  ' }, { ...line, from: 9, to: 12 }, null, { text: 'x', from: -4, to: 99, place: 'moon', color: 'red' }] }, 5)!
    expect(o.lines).toEqual([
      { text: 'POV: you found the tee', from: 0, to: 5, place: 'top', size: 'big', style: 'outline' },
      { text: 'x', from: 0, to: 5, place: 'upper', size: 'medium', style: 'outline' },
    ])
    expect(o.subtitles).toBeNull()
  })
  it('never keeps a letter colour on a box, where it could be unreadable', () => {
    expect(cleanOnScreen({ lines: [{ ...line, style: 'label', color: '#ffffff' }] }, 5)!.lines[0].color).toBeUndefined()
    expect(cleanOnScreen({ lines: [{ ...line, color: '#ffffff' }] }, 5)!.lines[0].color).toBe('#ffffff')
  })
  it('is null when there is nothing to add', () => {
    for (const v of [null, undefined, 'x', {}, { lines: [], subtitles: null }]) expect(cleanOnScreen(v, 5)).toBeNull()
  })
})

describe('placeOnScreen', () => {
  it('stretches lasting text to the real end and keeps the timing of the rest', () => {
    const o = cleanOnScreen({ lines: [line, { ...line, text: 'Now -', from: 1, to: 2.5, place: 'lower' }] }, 5)!
    const [a, b] = placeOnScreen(ad(5.2), o, 5).text
    expect([a.name, a.start, a.len, a.y]).toEqual(['POV: you found the tee', 0, 5.2, 14])
    expect([b.start, b.len, b.y]).toEqual([1, 1.5, 66])
  })
  it('leaves the video alone when only subtitles were planned', () => {
    expect(placeOnScreen(ad(5), cleanOnScreen({ subtitles: { place: 'bottom', style: 'label' } }, 5)!, 5).text).toEqual([])
  })
})

it('reads a Gemini reply', () => {
  const w = parse(JSON.stringify({ shots: [{ from: 0, to: 2.04, what: 'A woman holds a tee' }], spoken: '', musicMood: 'soft', lines: [line], subtitles: { place: 'bottom', style: 'highlight' } }), 'gemini-3.1-pro-preview', 5)
  expect(w.scenes).toEqual([{ t: '0–2s', shot: 'A woman holds a tee' }])
  expect(w.transcript).toBeNull()
  expect(describeOnScreen(w.onScreen!, 5)).toBe('“POV: you found the tee” (the whole video, top, big, outline); subtitles of what is said (bottom, highlight)')
})

it('gives text that is on screen together its own row', () => {
  // Subtitles one after the other share a row, under the title that lasts.
  expect(stackRows([{ start: 0, len: 1 }, { start: 1, len: 1 }, { start: 0, len: 5 }])).toEqual({ rows: [1, 1, 0], count: 2 })
  expect(stackRows([{ start: 0, len: 1 }, { start: 1, len: 1 }]).count).toBe(1)
  expect(stackRows([]).count).toBe(1)
})
