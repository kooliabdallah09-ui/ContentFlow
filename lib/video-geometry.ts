// Frame maths shared by the browser renderers (montage + editor export).
// Pure functions only, so they can be tested without a browser.

export type MontageAspect = 'portrait' | 'square' | 'landscape'

const even = (n: number) => 2 * Math.round(n / 2)

/**
 * Output size for an aspect ratio. The short side follows the source (capped at
 * 1080) so a 720p render isn't upscaled into a bigger, softer file.
 */
export function outputSize(aspect: MontageAspect, srcW: number, srcH: number): { width: number; height: number } {
  const short = even(Math.min(1080, Math.max(2, Math.min(srcW, srcH))))
  const long = even((short * 16) / 9)
  if (aspect === 'square') return { width: short, height: short }
  if (aspect === 'landscape') return { width: long, height: short }
  return { width: short, height: long }
}

/**
 * Where to draw a source frame so it fills the output without stretching, like
 * CSS `object-fit: cover`. focusX / focusY (0–1) pick which part survives the
 * crop, like `object-position`.
 */
export function coverRect(srcW: number, srcH: number, outW: number, outH: number, focusX = 0.5, focusY = 0.5) {
  const scale = Math.max(outW / srcW, outH / srcH)
  const width = srcW * scale
  const height = srcH * scale
  return { x: (outW - width) * focusX, y: (outH - height) * focusY, width, height }
}

/** Lays clips end to end. `trimTo` shortens a clip, never lengthens it. */
export function planSequence(clips: Array<{ sourceDuration: number; trimTo?: number }>) {
  let cursor = 0
  const segments = clips.map(c => {
    const duration = c.trimTo && c.trimTo > 0 ? Math.min(c.trimTo, c.sourceDuration) : c.sourceDuration
    const segment = { start: cursor, duration }
    cursor += duration
    return segment
  })
  return { segments, total: cursor }
}

/** Opacity of a cut-away at time t: short fade in and out, 0 outside its window. */
export function overlayAlpha(t: number, start: number, duration: number, fade = 0.25): number {
  const into = t - start
  const left = start + duration - t
  if (into < 0 || left <= 0) return 0
  const edge = Math.min(fade, duration / 2)
  if (edge <= 0) return 1
  // The first frame of a fade is faint rather than invisible.
  return Math.min(1, (into + 1 / 30) / edge, left / edge)
}
