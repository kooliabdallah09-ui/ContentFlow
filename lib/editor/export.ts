// Renders a project to an MP4 in the browser: every frame is decoded, drawn
// by the same compositor as the preview, and encoded. Nothing is uploaded and
// there is no render fee.

import {
  Input, ALL_FORMATS, BlobSource, Output, Mp4OutputFormat, BufferTarget, CanvasSource,
  AudioBufferSource, VideoSampleSink, getFirstEncodableVideoCodec, getFirstEncodableAudioCodec,
  type VideoSample,
} from 'mediabunny'
import { drawProject, frameRequests, frameSize, type Frame } from './compose'
import { totalDuration, type Project } from './model'
import { mixProject, type Channels } from './audio'
import { SAMPLE_RATE, type LoadedMedia } from './media'

export interface ExportOptions {
  short: 720 | 1080
  fps: 30 | 60
  /** A finished outro clip to add on the end, rendered at the same shape. */
  outro?: Blob | null
  onProgress?: (fraction: number, step: string) => void
  signal?: AbortSignal
}

const sampleFrame = (sample: VideoSample): Frame => ({
  width: sample.displayWidth,
  height: sample.displayHeight,
  draw: (ctx, x, y, w, h) => sample.draw(ctx, x, y, w, h),
})

async function openVideo(blob: Blob, name: string) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) })
  const track = await input.getPrimaryVideoTrack()
  if (!track || !(await track.canDecode())) throw new Error(`This browser can’t read “${name}”. Try Chrome or Edge, or convert it to MP4.`)
  return { track, first: await track.getFirstTimestamp() }
}

export async function exportProject(project: Project, media: (id: string) => LoadedMedia | undefined, options: ExportOptions) {
  const { fps, onProgress, signal } = options
  const seconds = totalDuration(project)
  if (!seconds) throw new Error('Add a clip before exporting')
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser can’t export video. Use a recent Chrome, Edge or Safari.')
  const stopIfAsked = () => { if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError') }
  const [W, H] = frameSize(project.aspect, options.short)
  await document.fonts?.load(`700 48px Geist`).catch(() => {})

  /* ── Sound ── */
  onProgress?.(0, 'Mixing sound')
  const outro = options.outro ? await openVideo(options.outro, 'outro') : null
  const outroSeconds = outro ? (await outro.track.computeDuration()) - outro.first : 0
  const used = new Set([...project.video, ...project.voice, ...project.music].map(x => x.mediaId))
  const sources: Record<string, Channels | undefined> = {}
  for (const id of used) sources[id] = (await media(id)?.audio) ?? undefined
  // Music that runs to the end of the video carries on through the outro.
  const forAudio: Project = outroSeconds
    ? { ...project, music: project.music.map(m => (m.start + m.len >= seconds - 0.15 ? { ...m, len: m.len + outroSeconds } : m)) }
    : project
  const mix = mixProject(forAudio, sources, SAMPLE_RATE, seconds + outroSeconds)
  const audible = mix.some(c => c.some(v => v !== 0))
  stopIfAsked()

  /* ── Which source frames each clip needs, in order ── */
  const frameCount = Math.max(1, Math.round(seconds * fps))
  const wanted = new Map<string, { mediaId: string; times: number[] }>()
  for (let f = 0; f < frameCount; f++) {
    for (const r of frameRequests(project, f / fps)) {
      if (media(r.mediaId)?.asset.kind !== 'video') continue
      const entry = wanted.get(r.key) ?? { mediaId: r.mediaId, times: [] }
      entry.times.push(r.time)
      wanted.set(r.key, entry)
    }
  }
  const opened = new Map<string, Awaited<ReturnType<typeof openVideo>>>()
  const cursors = new Map<string, { samples: AsyncGenerator<VideoSample | null>; left: number; current: VideoSample | null }>()
  const stills = new Map<string, ImageBitmap>()

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Could not create a drawing surface')
  const buffers: [HTMLCanvasElement, HTMLCanvasElement] = [document.createElement('canvas'), document.createElement('canvas')]

  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width: W, height: H })
  if (!videoCodec) throw new Error('This browser can’t encode video at this size. Try 720p.')
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const videoOut = new CanvasSource(canvas, { codec: videoCodec, bitrate: options.short >= 1080 ? 10_000_000 : 5_000_000 })
  output.addVideoTrack(videoOut)
  let audioOut: AudioBufferSource | null = null
  if (audible) {
    const codec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: SAMPLE_RATE })
    if (!codec) throw new Error('This browser can’t encode sound')
    audioOut = new AudioBufferSource({ codec, bitrate: 192_000 })
    output.addAudioTrack(audioOut)
  }

  try {
    await output.start()
    if (audioOut) {
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: mix[0].length, sampleRate: SAMPLE_RATE })
      buffer.getChannelData(0).set(mix[0])
      buffer.getChannelData(1).set(mix[1])
      await audioOut.add(buffer)
    }

    for (let f = 0; f < frameCount; f++) {
      stopIfAsked()
      const t = f / fps
      const frames = new Map<string, Frame>()
      for (const r of frameRequests(project, t)) {
        const item = media(r.mediaId)
        if (!item) throw new Error('A file used in this edit is missing. Remove that clip or add the file again.')
        if (item.asset.kind === 'image') {
          let bitmap = stills.get(r.mediaId)
          if (!bitmap) { bitmap = await createImageBitmap(item.blob); stills.set(r.mediaId, bitmap) }
          const still = bitmap
          frames.set(r.key, { width: still.width, height: still.height, draw: (c, x, y, w, h) => c.drawImage(still, x, y, w, h) })
          continue
        }
        let cursor = cursors.get(r.key)
        if (!cursor) {
          let source = opened.get(r.mediaId)
          if (!source) { source = await openVideo(item.blob, item.asset.name); opened.set(r.mediaId, source) }
          const { first, track } = source
          const times = wanted.get(r.key)!.times
          cursor = { samples: new VideoSampleSink(track).samplesAtTimestamps(times.map(x => first + x)), left: times.length, current: null }
          cursors.set(r.key, cursor)
        }
        const next = await cursor.samples.next()
        cursor.left--
        // A missing sample keeps the previous picture.
        if (next.value) { cursor.current?.close(); cursor.current = next.value }
        if (cursor.current) frames.set(r.key, sampleFrame(cursor.current))
      }
      drawProject(ctx, project, t, key => frames.get(key) ?? null, { width: W, height: H, animate: true, buffers })
      await videoOut.add(t, 1 / fps)
      // Finished with this clip: free its decoder.
      for (const [key, cursor] of cursors) {
        if (cursor.left > 0) continue
        cursor.current?.close()
        await cursor.samples.return(undefined)
        cursors.delete(key)
      }
      if (f % 6 === 0) onProgress?.(f / frameCount, 'Drawing frames')
    }

    if (outro) {
      onProgress?.(0.99, 'Adding the outro')
      const start = frameCount / fps
      let last = start - 1 / fps
      for await (const sample of new VideoSampleSink(outro.track).samples()) {
        const t = start + sample.timestamp - outro.first
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, W, H)
        sample.draw(ctx, 0, 0, W, H)
        const safe = Math.max(t, last + 0.001)
        last = safe
        await videoOut.add(safe, sample.duration || 1 / 30)
        sample.close()
      }
    }

    onProgress?.(0.995, 'Finishing')
    await output.finalize()
  } catch (err) {
    await output.cancel().catch(() => {})
    throw err
  } finally {
    for (const cursor of cursors.values()) { cursor.current?.close(); void cursor.samples.return(undefined) }
    for (const bitmap of stills.values()) bitmap.close()
  }

  if (!target.buffer) throw new Error('The video came out empty')
  onProgress?.(1, 'Done')
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), duration: seconds + outroSeconds, width: W, height: H }
}

/** Just the speech (clip sound and voiceover) as an audio file, for captions. */
export async function exportSpeech(project: Project, media: (id: string) => LoadedMedia | undefined) {
  const seconds = totalDuration(project)
  const sources: Record<string, Channels | undefined> = {}
  for (const x of [...project.video, ...project.voice]) sources[x.mediaId] = (await media(x.mediaId)?.audio) ?? undefined
  const mix = mixProject({ ...project, music: [] }, sources, SAMPLE_RATE, seconds, { effects: false })
  if (!mix.some(c => c.some(v => Math.abs(v) > 0.01))) throw new Error('There’s no sound to caption')
  const codec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: SAMPLE_RATE })
  if (!codec) throw new Error('This browser can’t prepare the sound. Try Chrome or Edge.')
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const source = new AudioBufferSource({ codec, bitrate: 96_000 })
  output.addAudioTrack(source)
  await output.start()
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: mix[0].length, sampleRate: SAMPLE_RATE })
  buffer.getChannelData(0).set(mix[0])
  buffer.getChannelData(1).set(mix[1])
  await source.add(buffer)
  await output.finalize()
  return { blob: new Blob([target.buffer!], { type: 'audio/mp4' }), seconds }
}
