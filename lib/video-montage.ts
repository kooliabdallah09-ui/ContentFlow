// Joins clips into one MP4 in the user's browser (WebCodecs via mediabunny).
// Replaces the server-side Shotstack stitch: no per-render cost, no watermark.
//
//   clips     play one after the other, each with its own sound
//   overlays  silent cut-aways drawn on top for a window of time
//   music     optional looped track under everything
//
// Browser only. The tab has to stay open while it renders.

import {
  Input, ALL_FORMATS, BlobSource, Output, Mp4OutputFormat, BufferTarget,
  CanvasSource, AudioBufferSource, VideoSampleSink, AudioBufferSink,
  getFirstEncodableVideoCodec, getFirstEncodableAudioCodec,
  type InputVideoTrack, type VideoSample,
} from 'mediabunny'
import { coverRect, outputSize, overlayAlpha, planSequence, type MontageAspect } from '@/lib/video-geometry'

export interface MontageOptions {
  clips: Array<{ url: string; trimTo?: number }>
  overlays?: Array<{ url: string; start: number; duration: number }>
  music?: { url: string; volume: number }
  aspect: MontageAspect
  /** Fetches a video's bytes (handles hosts that need the proxy). */
  loadBlob: (url: string) => Promise<Blob>
  onProgress?: (fraction: number) => void
}

export interface MontageResult {
  blob: Blob
  duration: number
  width: number
  height: number
  /** Optional extras that failed and were left out ('music', 'cutaway'). */
  warnings: string[]
}

const FPS = 30
const SAMPLE_RATE = 48000
const MUSIC_FADE_SECONDS = 0.8

interface Source {
  blob: Blob
  input: Input
  video: InputVideoTrack
  firstTimestamp: number
  duration: number
}

async function openSource(blob: Blob): Promise<Source> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) })
  const video = await input.getPrimaryVideoTrack()
  if (!video) throw new Error('A clip has no video track')
  if (!(await video.canDecode())) throw new Error('This browser can’t read one of the clips')
  const firstTimestamp = await video.getFirstTimestamp()
  const duration = (await video.computeDuration()) - firstTimestamp
  if (!(duration > 0)) throw new Error('A clip is empty')
  return { blob, input, video, firstTimestamp, duration }
}

/** Places one clip's sound on the mix. Returns false when the clip is silent. */
async function addClipAudio(ctx: OfflineAudioContext, source: Source, at: number, duration: number): Promise<boolean> {
  const place = (buffer: AudioBuffer, when: number, length: number) => {
    if (length <= 0) return
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.connect(ctx.destination)
    node.start(when, 0, length)
  }
  try {
    const buffer = await ctx.decodeAudioData(await source.blob.arrayBuffer())
    place(buffer, at, duration)
    return true
  } catch { /* container the browser can't decode whole — read it in chunks */ }

  const track = await source.input.getPrimaryAudioTrack().catch(() => null)
  if (!track) return false
  let added = false
  const from = source.firstTimestamp
  for await (const chunk of new AudioBufferSink(track).buffers(from, from + duration)) {
    const offset = Math.max(0, chunk.timestamp - from)
    place(chunk.buffer, at + offset, Math.min(chunk.buffer.duration, duration - offset))
    added = true
  }
  return added
}

export async function renderMontage(options: MontageOptions): Promise<MontageResult> {
  const { clips, aspect, loadBlob, onProgress } = options
  if (!clips.length) throw new Error('No clips to join')
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('This browser can’t build videos. Use a recent Chrome, Edge or Safari.')
  }
  const warnings: string[] = []

  const sources = await Promise.all(clips.map(async c => openSource(await loadBlob(c.url))))
  const { segments, total } = planSequence(
    sources.map((s, i) => ({ sourceDuration: s.duration, trimTo: clips[i].trimTo })),
  )

  const overlays: Array<{ start: number; duration: number; source: Source }> = []
  for (const o of options.overlays ?? []) {
    try {
      const source = await openSource(await loadBlob(o.url))
      const start = Math.max(0, o.start)
      const duration = Math.min(o.duration, source.duration, total - start)
      if (duration > 0) overlays.push({ start, duration, source })
    } catch (err) {
      console.warn('[montage] cut-away skipped', err)
      warnings.push('cutaway')
    }
  }

  const { width, height } = outputSize(aspect, sources[0].video.displayWidth, sources[0].video.displayHeight)

  // ── Sound ──────────────────────────────────────────────────────────
  const mix = new OfflineAudioContext(2, Math.max(1, Math.ceil(total * SAMPLE_RATE)), SAMPLE_RATE)
  let hasAudio = false
  for (let i = 0; i < sources.length; i++) {
    if (await addClipAudio(mix, sources[i], segments[i].start, segments[i].duration)) hasAudio = true
  }
  if (options.music) {
    try {
      const res = await fetch(options.music.url)
      if (!res.ok) throw new Error(`music ${res.status}`)
      const node = mix.createBufferSource()
      node.buffer = await mix.decodeAudioData(await res.arrayBuffer())
      node.loop = true
      const gain = mix.createGain()
      const volume = options.music.volume
      gain.gain.setValueAtTime(volume, 0)
      gain.gain.setValueAtTime(volume, Math.max(0, total - MUSIC_FADE_SECONDS))
      gain.gain.linearRampToValueAtTime(0, total)
      node.connect(gain)
      gain.connect(mix.destination)
      node.start(0)
      hasAudio = true
    } catch (err) {
      console.warn('[montage] music skipped', err)
      warnings.push('music')
    }
  }
  const mixed = hasAudio ? await mix.startRendering() : null

  // ── Output ─────────────────────────────────────────────────────────
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Could not create a drawing surface')
  ctx.imageSmoothingQuality = 'high'

  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height })
  if (!videoCodec) throw new Error('This browser can’t encode video')

  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const videoOut = new CanvasSource(canvas, { codec: videoCodec, bitrate: 8_000_000 })
  output.addVideoTrack(videoOut)
  let audioOut: AudioBufferSource | null = null
  if (mixed) {
    const audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: SAMPLE_RATE })
    if (!audioCodec) throw new Error('This browser can’t encode sound')
    audioOut = new AudioBufferSource({ codec: audioCodec, bitrate: 192_000 })
    output.addAudioTrack(audioOut)
  }

  await output.start()
  try {
    if (audioOut && mixed) await audioOut.add(mixed)

    const frameCount = Math.max(1, Math.round(total * FPS))
    const draw = (sample: VideoSample, alpha: number) => {
      const r = coverRect(sample.displayWidth, sample.displayHeight, width, height)
      ctx.globalAlpha = alpha
      sample.draw(ctx, r.x, r.y, r.width, r.height)
      ctx.globalAlpha = 1
    }
    /** Output frame numbers whose time falls inside [start, start + duration). */
    const framesIn = (start: number, duration: number) => {
      const list: number[] = []
      for (let f = Math.ceil(start * FPS - 1e-6); f < frameCount && f / FPS < start + duration - 1e-6; f++) list.push(f)
      return list
    }
    // One decoder cursor per cut-away, advanced once per frame it appears in.
    const cursors = overlays.map(o => {
      const frames = framesIn(o.start, o.duration)
      const times = frames.map(f => o.source.firstTimestamp + Math.max(0, f / FPS - o.start))
      return { ...o, frames: new Set(frames), samples: new VideoSampleSink(o.source.video).samplesAtTimestamps(times) }
    })

    for (let i = 0; i < sources.length; i++) {
      const source = sources[i]
      const frames = framesIn(segments[i].start, segments[i].duration)
      const times = frames.map(f => source.firstTimestamp + Math.max(0, f / FPS - segments[i].start))
      let index = 0
      for await (const sample of new VideoSampleSink(source.video).samplesAtTimestamps(times)) {
        const frame = frames[index++]
        const t = frame / FPS
        // A missing sample keeps the previous picture on screen.
        if (sample) {
          ctx.fillStyle = '#000'
          ctx.fillRect(0, 0, width, height)
          draw(sample, 1)
          sample.close()
        }
        for (const o of cursors) {
          if (!o.frames.has(frame)) continue
          const next = await o.samples.next()
          if (next.done || !next.value) continue
          draw(next.value, overlayAlpha(t, o.start, o.duration))
          next.value.close()
        }
        await videoOut.add(t, 1 / FPS)
        if (frame % 5 === 0) onProgress?.(frame / frameCount)
      }
    }
    await output.finalize()
  } catch (err) {
    await output.cancel().catch(() => {})
    throw err
  }

  if (!target.buffer) throw new Error('The video came out empty')
  onProgress?.(1)
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), duration: total, width, height, warnings }
}
