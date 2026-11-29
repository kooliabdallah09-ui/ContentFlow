// Draws one moment of a project onto a canvas. The preview and the export
// both use this, so the downloaded video matches the screen.

import { coverRect } from '@/lib/video-geometry'
import {
  clipDuration, sourceTime, spanAt, spans, transitionWindows,
  type Aspect, type Clip, type LookId, type Overlay, type Project, type TextItem,
} from './model'
import { drawTransition } from './transitions'

export interface Frame {
  width: number
  height: number
  draw(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void
}

/** A picture the compositor needs for a moment in time. */
export interface FrameRequest {
  key: string // one player (or decoder) per key
  mediaId: string
  time: number // seconds into the source
  speed: number
  moving: boolean
  volume: number // 0–200, the clip's own sound
}

export const LOOKS: Record<LookId, { name: string; filter: string }> = {
  none: { name: 'Original', filter: '' },
  warm: { name: 'Warm', filter: 'sepia(0.28) saturate(1.25)' },
  cool: { name: 'Cool', filter: 'saturate(0.9) hue-rotate(12deg) brightness(1.03)' },
  punch: { name: 'Punch', filter: 'contrast(1.22) saturate(1.35)' },
  film: { name: 'Film', filter: 'sepia(0.18) contrast(0.94) saturate(0.82)' },
  mono: { name: 'Mono', filter: 'grayscale(1) contrast(1.08)' },
  vintage: { name: 'Vintage', filter: 'sepia(0.4) contrast(0.9) brightness(1.06) saturate(0.85)' },
  cinema: { name: 'Cinema', filter: 'brightness(0.92) contrast(1.28) saturate(0.86)' },
}

export function filterFor(clip: Clip) {
  const parts = [LOOKS[clip.look]?.filter ?? '']
  if (clip.brightness !== 100) parts.push(`brightness(${clip.brightness / 100})`)
  if (clip.contrast !== 100) parts.push(`contrast(${clip.contrast / 100})`)
  if (clip.saturation !== 100) parts.push(`saturate(${clip.saturation / 100})`)
  return parts.filter(Boolean).join(' ') || 'none'
}

/** Output size: `short` is the shorter side. */
export function frameSize(aspect: Aspect, short: number): [number, number] {
  const long = 2 * Math.round((short * 16) / 9 / 2)
  if (aspect === '1:1') return [short, short]
  return aspect === '16:9' ? [long, short] : [short, long]
}

function clipRequest(project: Project, index: number, t: number): FrameRequest {
  const s = spans(project)[index]
  const media = project.media[s.clip.mediaId]
  const time = sourceTime(s.clip, s.start, t, media?.duration ?? 0)
  const inside = t >= s.start && t < s.start + s.len
  return {
    key: `v:${s.clip.id}`, mediaId: s.clip.mediaId, time, speed: s.clip.speed,
    moving: s.clip.still === undefined && media?.kind === 'video',
    volume: inside && s.clip.still === undefined ? s.clip.volume : 0,
  }
}

export function activeWindow(project: Project, t: number) {
  return transitionWindows(project).find(w => t >= w.start && t < w.end)
}

export function frameRequests(project: Project, t: number): FrameRequest[] {
  const list: FrameRequest[] = []
  if (project.video.length && !project.muted.video) {
    const window = activeWindow(project, t)
    if (window) list.push(clipRequest(project, window.from, t), clipRequest(project, window.from + 1, t))
    else list.push(clipRequest(project, spanAt(project, t).index, t))
  }
  if (!project.muted.over) {
    for (const o of project.over) {
      if (t < o.start || t >= o.start + o.len) continue
      const media = project.media[o.mediaId]
      const end = media?.duration ? media.duration - 0.04 : o.in + o.len
      list.push({ key: `o:${o.id}`, mediaId: o.mediaId, time: Math.max(0, Math.min(end, o.in + t - o.start)), speed: 1, moving: media?.kind === 'video', volume: 0 })
    }
  }
  return list
}

export interface HitBox { id: string; kind: 'text' | 'over'; x: number; y: number; w: number; h: number }

export interface DrawOptions {
  width: number
  height: number
  /** Run text entrances (playing or exporting). Paused editing shows them settled. */
  animate: boolean
  buffers: [HTMLCanvasElement, HTMLCanvasElement]
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

function paintClip(ctx: CanvasRenderingContext2D, clip: Clip, frame: Frame, W: number, H: number, progress: number, into: number, left: number) {
  const p = clamp01(progress)
  const motionScale = clip.motion === 'in' ? 1 + 0.18 * p : clip.motion === 'out' ? 1.18 - 0.18 * p : clip.motion === 'none' ? 1 : 1.16
  let fx = clip.x / 100
  const fy = clip.y / 100
  if (clip.motion === 'left') fx = 0.85 - 0.7 * p
  if (clip.motion === 'right') fx = 0.15 + 0.7 * p
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, W, H)
  ctx.clip()
  const filter = filterFor(clip)
  if (filter !== 'none') ctx.filter = filter
  const scale = (clip.zoom / 100) * motionScale
  const px = W * fx
  const py = H * fy
  ctx.translate(px, py)
  ctx.scale(clip.flip ? -scale : scale, scale)
  ctx.translate(-px, -py)
  if (clip.rotate) {
    ctx.translate(W / 2, H / 2)
    ctx.rotate((clip.rotate * Math.PI) / 180)
    ctx.translate(-W / 2, -H / 2)
  }
  if (clip.fit === 'fit') {
    const k = Math.min(W / frame.width, H / frame.height)
    frame.draw(ctx, (W - frame.width * k) / 2, (H - frame.height * k) / 2, frame.width * k, frame.height * k)
  } else {
    const r = coverRect(frame.width, frame.height, W, H, fx, fy)
    frame.draw(ctx, r.x, r.y, r.width, r.height)
  }
  ctx.restore()
  let dark = 0
  if (clip.fadeIn && into < 0.5) dark = 1 - into / 0.5
  if (clip.fadeOut && left < 0.5) dark = Math.max(dark, 1 - left / 0.5)
  if (dark > 0) {
    ctx.fillStyle = `rgba(0,0,0,${clamp01(dark)})`
    ctx.fillRect(0, 0, W, H)
  }
}

function paintClipAt(ctx: CanvasRenderingContext2D, project: Project, index: number, t: number, frame: Frame | null, W: number, H: number) {
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)
  if (!frame) return
  const s = spans(project)[index]
  const length = clipDuration(s.clip)
  paintClip(ctx, s.clip, frame, W, H, (t - s.start) / length, t - s.start, s.start + length - t)
}

function roundedPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

function paintOverlay(ctx: CanvasRenderingContext2D, o: Overlay, frame: Frame, W: number, H: number): HitBox {
  let box = { x: 0, y: 0, w: W, h: H }
  if (o.mode === 'corner') {
    const w = Math.min(W, H) * 0.38
    const h = w * 1.3
    const m = Math.min(W, H) * 0.05
    box = { x: W - w - m, y: H * 0.07, w, h }
  } else if (o.mode === 'free') {
    const w = (W * o.scale) / 100
    const h = (w * frame.height) / frame.width
    box = { x: (W * o.x) / 100 - w / 2, y: (H * o.y) / 100 - h / 2, w, h }
  }
  const radius = o.mode === 'corner' ? Math.min(W, H) * 0.033 : 0
  ctx.save()
  ctx.globalAlpha = o.opacity / 100
  ctx.save()
  roundedPath(ctx, box.x, box.y, box.w, box.h, radius)
  ctx.clip()
  const r = coverRect(frame.width, frame.height, box.w, box.h)
  frame.draw(ctx, box.x + r.x, box.y + r.y, r.width, r.height)
  ctx.restore()
  if (o.mode === 'corner') {
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = Math.max(2, Math.min(W, H) * 0.009)
    roundedPath(ctx, box.x, box.y, box.w, box.h, radius)
    ctx.stroke()
  }
  ctx.restore()
  return { id: o.id, kind: 'over', ...box }
}

export function paintText(ctx: CanvasRenderingContext2D, item: TextItem, t: number, W: number, H: number, animate: boolean): HitBox {
  const fs = (item.size * Math.min(W, H)) / 540
  const into = t - item.start
  const k = clamp01((into + 1 / 60) / 0.28)
  ctx.save()
  ctx.font = `${item.style === 'clean' ? 500 : 700} ${fs}px Geist, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const lines: string[] = []
  for (const paragraph of item.name.split('\n')) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (line && ctx.measureText(next).width > W * 0.84) { lines.push(line); line = word }
      else line = next
    }
    lines.push(line)
  }
  const cx = (W * item.x) / 100
  const cy = (H * item.y) / 100
  const lh = fs * 1.28
  const widths = lines.map(l => ctx.measureText(l).width)
  const widest = Math.max(0, ...widths)

  let typed = Infinity
  if (animate) {
    if (item.anim === 'fade') ctx.globalAlpha = k
    if (item.anim === 'pop') {
      const s = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2) // overshoots, then settles
      const scale = 0.6 + 0.4 * s
      ctx.globalAlpha = Math.min(1, k * 2)
      ctx.translate(cx, cy)
      ctx.scale(scale, scale)
      ctx.translate(-cx, -cy)
    }
    if (item.anim === 'slide') {
      ctx.globalAlpha = k
      ctx.translate(0, (1 - k) ** 3 * fs * 1.6)
    }
    if (item.anim === 'type') typed = Math.floor(item.name.length * clamp01(into / Math.min(1.2, item.len * 0.7)))
  }

  let used = 0
  lines.forEach((line, i) => {
    const y = cy + (i - (lines.length - 1) / 2) * lh
    const shown = line.slice(0, Math.max(0, typed - used))
    used += line.length + 1
    if (!shown) return
    const tw = widths[i]
    if (item.style === 'highlight' || item.style === 'label') {
      ctx.fillStyle = item.style === 'label' ? '#fff' : '#ffe14d'
      roundedPath(ctx, cx - tw / 2 - fs * 0.32, y - lh / 2, tw + fs * 0.64, lh + 1, item.style === 'label' ? lh / 2 : fs * 0.1)
      ctx.fill()
      ctx.fillStyle = item.color ?? '#141414'
    } else {
      if (item.style === 'outline') {
        ctx.lineJoin = 'round'
        ctx.lineWidth = fs * 0.19
        ctx.strokeStyle = '#000'
        ctx.strokeText(shown, cx, y)
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.65)'
        ctx.shadowBlur = fs * 0.32
      }
      ctx.fillStyle = item.color ?? '#fff'
    }
    ctx.fillText(shown, cx, y)
  })
  ctx.restore()
  const pad = fs * 0.4
  return { id: item.id, kind: 'text', x: cx - widest / 2 - pad, y: cy - (lines.length * lh) / 2 - pad / 2, w: widest + pad * 2, h: lines.length * lh + pad }
}

export function drawProject(ctx: CanvasRenderingContext2D, project: Project, t: number, frames: (key: string) => Frame | null, options: DrawOptions): HitBox[] {
  const { width: W, height: H } = options
  const boxes: HitBox[] = []
  ctx.save()
  ctx.globalAlpha = 1
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)

  if (project.video.length && !project.muted.video) {
    const window = activeWindow(project, t)
    if (window) {
      const [a, b] = options.buffers.map(canvas => {
        if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
        return canvas.getContext('2d')!
      })
      const from = project.video[window.from]
      paintClipAt(a, project, window.from, t, frames(`v:${from.id}`), W, H)
      paintClipAt(b, project, window.from + 1, t, frames(`v:${project.video[window.from + 1].id}`), W, H)
      drawTransition(ctx, from.transition, options.buffers[0], options.buffers[1], (t - window.start) / (window.end - window.start), W, H)
    } else {
      const s = spanAt(project, t)
      paintClipAt(ctx, project, s.index, t, frames(`v:${s.clip.id}`), W, H)
    }
  }
  if (!project.muted.over) {
    for (const o of project.over) {
      if (t < o.start || t >= o.start + o.len) continue
      const frame = frames(`o:${o.id}`)
      if (frame) boxes.push(paintOverlay(ctx, o, frame, W, H))
    }
  }
  if (!project.muted.text) {
    for (const item of project.text) {
      if (t >= item.start && t < item.start + item.len) boxes.push(paintText(ctx, item, t, W, H, options.animate))
    }
  }
  ctx.restore()
  return boxes
}
