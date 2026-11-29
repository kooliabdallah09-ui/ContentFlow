// Transitions between two clips, drawn on a 2D canvas. The preview and the
// export call the same function, so what you see is what you get.
//
// Every effect is a pure function of the progress p (0 → 1): randomness is
// seeded from p, never from Math.random. No ctx.filter is used, so they look
// the same in Safari.

export type TransitionId =
  | 'none' | 'whip' | 'punch' | 'glitch' | 'flash' | 'spin' | 'slices'
  | 'swipe' | 'shake' | 'burn' | 'pixel' | 'blur' | 'strobe' | 'fade'

export type SoundId = 'whoosh' | 'impact' | 'glitch' | 'shutter' | 'none'

export const TRANSITIONS: Array<{ id: TransitionId; name: string; sound: SoundId }> = [
  { id: 'none', name: 'Hard cut', sound: 'none' },
  { id: 'whip', name: 'Whip pan', sound: 'whoosh' },
  { id: 'punch', name: 'Zoom punch', sound: 'impact' },
  { id: 'glitch', name: 'Glitch', sound: 'glitch' },
  { id: 'flash', name: 'Camera flash', sound: 'shutter' },
  { id: 'spin', name: 'Spin', sound: 'whoosh' },
  { id: 'slices', name: 'Slices', sound: 'shutter' },
  { id: 'swipe', name: 'Scroll up', sound: 'whoosh' },
  { id: 'shake', name: 'Impact shake', sound: 'impact' },
  { id: 'burn', name: 'Film burn', sound: 'whoosh' },
  { id: 'pixel', name: 'Pixel pop', sound: 'glitch' },
  { id: 'blur', name: 'Dream blur', sound: 'whoosh' },
  { id: 'strobe', name: 'Strobe', sound: 'shutter' },
  { id: 'fade', name: 'Soft fade', sound: 'none' },
]

type Image = CanvasImageSource
type Ctx = CanvasRenderingContext2D

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeIn = (t: number) => t * t * t
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
/** 0 at both ends, 1 in the middle. */
const peak = (p: number) => Math.sin(Math.PI * clamp01(p))

/** Repeatable "random" number in [0, 1) for an integer pair. */
export function seeded(a: number, b = 0) {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return x - Math.floor(x)
}

const scratches = new Map<string, HTMLCanvasElement>()
function scratch(name: string, w: number, h: number): [HTMLCanvasElement, Ctx] {
  let canvas = scratches.get(name)
  if (!canvas) {
    canvas = document.createElement('canvas')
    scratches.set(name, canvas)
  }
  const width = Math.max(1, Math.round(w))
  const height = Math.max(1, Math.round(h))
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  return [canvas, canvas.getContext('2d')!]
}

/** Draws a full frame scaled and rotated around the centre. */
function placed(ctx: Ctx, img: Image, w: number, h: number, o: { x?: number; y?: number; scale?: number; angle?: number; alpha?: number } = {}) {
  ctx.save()
  ctx.globalAlpha *= o.alpha ?? 1
  ctx.translate(w / 2 + (o.x ?? 0), h / 2 + (o.y ?? 0))
  if (o.angle) ctx.rotate(o.angle)
  const s = o.scale ?? 1
  ctx.scale(s, s)
  ctx.drawImage(img, -w / 2, -h / 2, w, h)
  ctx.restore()
}

/** The smallest zoom that leaves no empty corners when a frame is turned. */
export function coverScale(angle: number, w: number, h: number) {
  const sin = Math.abs(Math.sin(angle))
  return Math.abs(Math.cos(angle)) + Math.max(w / h, h / w) * sin
}

/** Averages several placements of the same frame: motion blur. */
function smear(ctx: Ctx, samples: number, draw: (k: number, alpha: number) => void) {
  for (let i = 0; i < samples; i++) {
    // Alpha 1, 1/2, 1/3… gives every sample the same weight.
    draw(samples === 1 ? 0 : i / (samples - 1) - 0.5, 1 / (i + 1))
  }
}

/** Shifts the red and blue channels apart, like a broken video signal. */
function rgbSplit(ctx: Ctx, img: Image, w: number, h: number, dx: number, dy = 0, scale = 1, move: { x?: number; y?: number; angle?: number } = {}) {
  const [layer, g] = scratch('rgb', w, h)
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.globalCompositeOperation = 'lighter'
  for (const [color, k] of [['#f00', 1], ['#0f0', 0], ['#00f', -1]] as const) {
    g.globalCompositeOperation = 'source-over'
    g.fillStyle = '#000'
    g.fillRect(0, 0, w, h)
    placed(g, img, w, h, { x: (move.x ?? 0) + dx * k, y: (move.y ?? 0) + dy * k, angle: move.angle, scale: scale + (2 * Math.abs(dx)) / w + (2 * Math.abs(dy)) / h })
    g.globalCompositeOperation = 'multiply'
    g.fillStyle = color
    g.fillRect(0, 0, w, h)
    ctx.drawImage(layer, 0, 0)
  }
  ctx.restore()
}

/** A cheap, even blur: shrink twice, then stretch back. */
function blurred(img: Image, w: number, h: number, amount: number): Image {
  if (amount <= 0.01) return img
  const k = 1 + amount * 22
  const [mid, m] = scratch('blur-mid', w / Math.sqrt(k), h / Math.sqrt(k))
  m.imageSmoothingQuality = 'high'
  m.drawImage(img, 0, 0, mid.width, mid.height)
  const [small, s] = scratch('blur-small', w / k, h / k)
  s.imageSmoothingQuality = 'high'
  s.drawImage(mid, 0, 0, small.width, small.height)
  const [full, f] = scratch('blur-full', w, h)
  f.imageSmoothingQuality = 'high'
  f.drawImage(small, 0, 0, w, h)
  return full
}

function wash(ctx: Ctx, w: number, h: number, color: string, alpha: number, blend: GlobalCompositeOperation = 'source-over') {
  if (alpha <= 0) return
  ctx.save()
  ctx.globalCompositeOperation = blend
  ctx.globalAlpha = clamp01(alpha)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, w, h)
  ctx.restore()
}

type Effect = (ctx: Ctx, a: Image, b: Image, p: number, w: number, h: number) => void

const EFFECTS: Record<Exclude<TransitionId, 'none'>, Effect> = {
  // The camera whips sideways: both shots ride one fast, smeared pan.
  whip(ctx, a, b, p, w, h) {
    const travel = easeInOut(p) * w
    const spread = peak(p) ** 2 * w * 0.32
    smear(ctx, spread < 4 ? 1 : 12, (k, alpha) => {
      const x = -travel + k * spread
      placed(ctx, a, w, h, { x, alpha, scale: 1.001 })
      placed(ctx, b, w, h, { x: x + w, alpha, scale: 1.001 })
    })
    wash(ctx, w, h, '#fff', peak(p) ** 6 * 0.18, 'screen')
  },

  // Crash zoom into the first shot, slam out of the second.
  punch(ctx, a, b, p, w, h) {
    const first = p < 0.5
    const k = first ? easeIn(p * 2) : easeOut((p - 0.5) * 2)
    const scale = first ? 1 + k * 1.3 : 2 - k
    const spread = peak(p) ** 2 * 0.35
    smear(ctx, spread < 0.01 ? 1 : 10, (s, alpha) => placed(ctx, first ? a : b, w, h, { scale: scale * (1 + (s + 0.5) * spread), alpha }))
    wash(ctx, w, h, '#fff', peak(p) ** 8 * 0.55, 'screen')
  },

  glitch(ctx, a, b, p, w, h) {
    const power = peak(p)
    const step = Math.floor(p * 16)
    // Near the cut the picture jumps back and forth between the two shots.
    const showB = p > 0.62 || (p > 0.34 && seeded(step, 7) > 0.5)
    const main = showB ? b : a
    const other = showB ? a : b
    rgbSplit(ctx, main, w, h, power * w * (0.025 + seeded(step, 1) * 0.05), (seeded(step, 2) - 0.5) * power * h * 0.012)
    const bands = 9
    for (let i = 0; i < bands; i++) {
      if (seeded(step, i + 10) > power * 0.75) continue
      const y = seeded(step, i + 30) * h
      const band = h * (0.012 + seeded(step, i + 50) * 0.085)
      const shift = (seeded(step, i + 70) - 0.5) * w * 0.34 * power
      const src = seeded(step, i + 90) > 0.72 ? other : main
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, y, w, band)
      ctx.clip()
      placed(ctx, src, w, h, { x: shift })
      if (seeded(step, i + 110) > 0.7) wash(ctx, w, h, seeded(step, i) > 0.5 ? '#00e5ff' : '#ff2bd6', 0.45, 'screen')
      ctx.restore()
    }
    ctx.save()
    ctx.globalAlpha = power * 0.28
    ctx.fillStyle = '#000'
    const line = Math.max(2, Math.round(h / 240))
    for (let y = (step % 2) * line; y < h; y += line * 3) ctx.fillRect(0, y, w, line)
    ctx.restore()
  },

  flash(ctx, a, b, p, w, h) {
    const first = p < 0.46
    const img = first ? a : b
    const hit = Math.max(0, 1 - Math.abs(p - 0.46) / (first ? 0.3 : 0.54)) ** 2
    placed(ctx, img, w, h, { scale: 1 + (first ? p * 0.12 : (1 - p) * 0.16) })
    // Overexpose before going fully white, like a real flash.
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    placed(ctx, blurred(img, w, h, hit * 0.4), w, h, { scale: 1.04, alpha: hit * 0.9 })
    ctx.restore()
    wash(ctx, w, h, '#fffdf6', hit ** 1.6)
  },

  spin(ctx, a, b, p, w, h) {
    const first = p < 0.5
    const k = first ? easeIn(p * 2) : easeOut((p - 0.5) * 2)
    const angle = first ? k * Math.PI * 0.75 : (k - 1) * Math.PI * 0.75
    const scale = first ? 1 + k * 1.1 : 2.1 - k * 1.1
    const spread = peak(p) ** 2 * 0.55
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    smear(ctx, spread < 0.02 ? 1 : 12, (s, alpha) => {
      const turned = angle + s * spread
      placed(ctx, first ? a : b, w, h, { angle: turned, scale: Math.max(scale, coverScale(turned, w, h)), alpha })
    })
  },

  // Vertical strips of the next shot slam in from alternate sides.
  slices(ctx, a, b, p, w, h) {
    placed(ctx, a, w, h, { scale: 1 + p * 0.12 })
    wash(ctx, w, h, '#000', p * 0.5)
    const count = 5
    const strip = w / count
    for (let i = 0; i < count; i++) {
      const local = clamp01((p - i * 0.09) / (1 - (count - 1) * 0.09))
      if (local <= 0) continue
      const y = (1 - easeOut(local)) * h * (i % 2 ? 1 : -1)
      ctx.save()
      ctx.beginPath()
      ctx.rect(i * strip - 0.5, y, strip + 1, h)
      ctx.clip()
      ctx.drawImage(b, 0, y, w, h)
      ctx.restore()
      if (local < 1) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)'
        ctx.fillRect(i * strip, y > 0 ? y : y + h - 3, strip, 3)
      }
    }
  },

  // The feed scrolls to the next video, with a little overshoot.
  swipe(ctx, a, b, p, w, h) {
    const c = 1.4
    const k = 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2) // easeOutBack
    const travel = k * h
    const spread = peak(p) ** 2 * h * 0.1
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, w, h)
    smear(ctx, spread < 4 ? 1 : 10, (s, alpha) => {
      const y = -travel + s * spread
      placed(ctx, a, w, h, { y, alpha })
      placed(ctx, b, w, h, { y: y + h, alpha })
      // Under the overshoot, so the bounce never shows a gap.
      if (k > 1) placed(ctx, b, w, h, { y: y + 2 * h - 1, alpha })
    })
  },

  shake(ctx, a, b, p, w, h) {
    const img = p < 0.5 ? a : b
    const power = peak(p) ** 1.4
    const step = Math.floor(p * 22)
    const dx = (seeded(step, 3) - 0.5) * w * 0.14 * power
    const dy = (seeded(step, 4) - 0.5) * h * 0.07 * power
    const angle = (seeded(step, 5) - 0.5) * 0.12 * power
    // Zoomed just enough that the jolt never shows an edge.
    const cover = coverScale(angle, w, h) + (2 * Math.abs(dx)) / w + (2 * Math.abs(dy)) / h
    rgbSplit(ctx, img, w, h, w * 0.03 * power, 0, Math.max(cover, 1 + 0.2 * power), { x: dx, y: dy, angle })
    wash(ctx, w, h, '#fff', peak(p) ** 10 * 0.5, 'screen')
  },

  // Warm light leaks sweep across the cut.
  burn(ctx, a, b, p, w, h) {
    placed(ctx, a, w, h, { scale: 1 + p * 0.08 })
    placed(ctx, b, w, h, { scale: 1.08 - p * 0.08, alpha: easeInOut(clamp01((p - 0.3) / 0.4)) })
    const power = peak(p)
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    const blobs: Array<[string, number, number, number]> = [
      ['255,106,0', -0.35 + p * 1.5, 0.3, 1.0],
      ['255,38,90', 1.25 - p * 1.4, 0.72, 0.8],
      ['255,214,120', -0.1 + p * 1.2, 0.55, 0.55],
    ]
    for (const [rgb, bx, by, size] of blobs) {
      const r = Math.max(w, h) * size * (0.35 + power * 0.55)
      const glow = ctx.createRadialGradient(bx * w, by * h, 0, bx * w, by * h, r)
      glow.addColorStop(0, `rgba(${rgb},${power * 0.85})`)
      glow.addColorStop(0.55, `rgba(${rgb},${power * 0.42})`)
      glow.addColorStop(1, `rgba(${rgb},0)`)
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, w, h)
    }
    ctx.restore()
    wash(ctx, w, h, '#ffe9c7', power ** 6 * 0.35)
  },

  pixel(ctx, a, b, p, w, h) {
    const img = p < 0.5 ? a : b
    const block = 1 + Math.round(peak(p) ** 2 * w * 0.085)
    const [small, g] = scratch('pixel', w / block, h / block)
    g.drawImage(img, 0, 0, small.width, small.height)
    ctx.save()
    ctx.imageSmoothingEnabled = false
    placed(ctx, small, w, h, { scale: 1 + peak(p) * 0.12 })
    ctx.restore()
  },

  blur(ctx, a, b, p, w, h) {
    const amount = peak(p)
    placed(ctx, blurred(a, w, h, amount), w, h, { scale: 1 + p * 0.25 })
    const mix = easeInOut(clamp01((p - 0.25) / 0.5))
    if (mix > 0) placed(ctx, blurred(b, w, h, amount), w, h, { scale: 1.25 - p * 0.25, alpha: mix })
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    placed(ctx, blurred(p < 0.5 ? a : b, w, h, 1), w, h, { scale: 1.1, alpha: amount * 0.55 })
    ctx.restore()
  },

  strobe(ctx, a, b, p, w, h) {
    const beat = Math.floor(p * 8)
    const showB = beat >= 6 || (beat >= 2 && beat % 2 === 1)
    const inBeat = (p * 8) % 1
    placed(ctx, showB ? b : a, w, h, { scale: 1 + (1 - inBeat) * 0.1 * peak(p) })
    wash(ctx, w, h, beat % 3 === 2 ? '#000' : '#fff', Math.max(0, 0.75 - inBeat * 2.2) * Math.min(1, peak(p) * 1.6))
  },

  fade(ctx, a, b, p, w, h) {
    ctx.drawImage(a, 0, 0, w, h)
    placed(ctx, b, w, h, { alpha: easeInOut(p) })
  },
}

/** Draws the transition between two full frames at progress p. */
export function drawTransition(ctx: Ctx, id: TransitionId, a: Image, b: Image, p: number, w: number, h: number) {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  const k = clamp01(p)
  if (id === 'none' || !EFFECTS[id]) ctx.drawImage(k < 0.5 ? a : b, 0, 0, w, h)
  else EFFECTS[id](ctx, a, b, k, w, h)
  ctx.restore()
}

/* ── Sounds ─────────────────────────────────────────────────────────── */

/**
 * Short effect sounds made in code (no files, no licences). Returns mono
 * samples; the hit lands in the middle, to be centred on the cut.
 */
export function transitionSound(id: SoundId, sampleRate: number): Float32Array {
  const seconds = id === 'shutter' ? 0.3 : 0.6
  const out = new Float32Array(Math.round(seconds * sampleRate))
  if (id === 'none') return out
  let low = 0
  let band = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate
    const p = i / out.length
    const noise = seeded(i, 13) * 2 - 1
    if (id === 'whoosh') {
      // Noise through a band-pass that sweeps up and back down.
      const f = 2 * Math.sin((Math.PI * (300 + 3600 * peak(p) ** 2)) / sampleRate)
      low += f * band
      band += f * (noise - low - 0.55 * band)
      out[i] = band * peak(p) ** 2.4 * 0.5
    } else if (id === 'impact') {
      const since = t - seconds / 2
      const rise = since < 0 ? Math.max(0, 1 + since / 0.2) ** 3 * noise * 0.12 : 0
      const boom = since >= 0 ? Math.sin(2 * Math.PI * (42 * since + (70 / 14) * (1 - Math.exp(-14 * since)))) * Math.exp(-9 * since) : 0
      out[i] = rise + boom * 0.7 + (since >= 0 ? noise * Math.exp(-55 * since) * 0.3 : 0)
    } else if (id === 'glitch') {
      const step = Math.floor(t * 28)
      const on = seeded(step, 3) > 0.35 ? 1 : 0
      const tone = Math.sign(Math.sin(2 * Math.PI * (180 + seeded(step, 4) * 1900) * t))
      out[i] = (tone * 0.6 + Math.round(noise * 3) / 3 * 0.4) * on * peak(p) * 0.28
    } else {
      // Two clicks, like a camera shutter.
      const click = (at: number) => (t >= at ? Math.exp(-(t - at) * 140) : 0)
      out[i] = noise * (click(0.11) + click(0.165) * 0.7) * 0.55
    }
  }
  return out
}
