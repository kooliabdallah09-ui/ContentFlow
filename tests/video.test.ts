import { describe, expect, it } from 'vitest'
import { coverRect, outputSize, overlayAlpha, planSequence } from '@/lib/video-geometry'
import { createHistory, patchEntries, pushEdit, redoEdit, undoEdit } from '@/lib/edit-history'

describe('montage geometry', () => {
  it('keeps a 720p source at 720p and caps big ones at 1080', () => {
    expect(outputSize('portrait', 720, 1280)).toEqual({ width: 720, height: 1280 })
    expect(outputSize('landscape', 3840, 2160)).toEqual({ width: 1920, height: 1080 })
    expect(outputSize('square', 704, 1248)).toEqual({ width: 704, height: 704 })
  })
  it('fills the frame without stretching', () => {
    const r = coverRect(1920, 1080, 1080, 1920)
    expect(r.width / r.height).toBeCloseTo(1920 / 1080)
    expect(r.height).toBeCloseTo(1920)
    expect(r.x).toBeLessThan(0)
    expect(coverRect(1920, 1080, 1080, 1920, 0).x).toBeCloseTo(0)
  })
  it('lays clips end to end and only ever shortens them', () => {
    const plan = planSequence([{ sourceDuration: 3, trimTo: 1.5 }, { sourceDuration: 10, trimTo: 20 }])
    expect(plan.segments).toEqual([{ start: 0, duration: 1.5 }, { start: 1.5, duration: 10 }])
    expect(plan.total).toBe(11.5)
  })
  it('fades a cut-away in and out', () => {
    expect(overlayAlpha(0.9, 1, 2)).toBe(0)
    expect(overlayAlpha(2, 1, 2)).toBe(1)
    expect(overlayAlpha(1, 1, 2)).toBeGreaterThan(0)
    expect(overlayAlpha(2.95, 1, 2)).toBeLessThan(0.3)
    expect(overlayAlpha(3, 1, 2)).toBe(0)
  })
})

describe('editor undo history', () => {
  it('folds a slider drag into one step', () => {
    let h = createHistory(0)
    h = pushEdit(h, 1, 'volume', 1000)
    h = pushEdit(h, 2, 'volume', 1100)
    h = pushEdit(h, 3, 'volume', 1200)
    expect(h.entries).toEqual([0, 3])
    expect(undoEdit(h).index).toBe(0)
  })
  it('keeps separate edits separate and never overwrites the start', () => {
    let h = createHistory(0)
    h = pushEdit(h, 1, 'a', 1000)
    h = pushEdit(h, 2, 'a', 5000)
    h = pushEdit(h, 3, 'b', 5100)
    h = pushEdit(h, 4)
    expect(h.entries).toEqual([0, 1, 2, 3, 4])
  })
  it('drops the redo branch after a new edit, even mid-drag', () => {
    let h = createHistory(0)
    h = pushEdit(h, 1, 'a', 1000)
    h = pushEdit(h, 2, 'b', 1100)
    h = undoEdit(h)
    expect(redoEdit(h).entries[redoEdit(h).index]).toBe(2)
    h = pushEdit(h, 9, 'b', 1200)
    expect(h.entries).toEqual([0, 1, 9])
  })
  it('patches every step', () => {
    const h = patchEntries(pushEdit(createHistory(1), 2), n => n * 10)
    expect(h.entries).toEqual([10, 20])
  })
})
