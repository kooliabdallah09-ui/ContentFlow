// Everything about the files in a project: reading them, and the little
// pictures and waveforms the timeline shows. Browser only.

import { Input, ALL_FORMATS, BlobSource, VideoSampleSink, AudioBufferSink } from 'mediabunny'
import type { MediaAsset } from './model'
import { newId } from './model'
import type { Channels } from './audio'

export const SAMPLE_RATE = 48000
const FRAME_H = 128
const MAX_FRAMES = 60

export interface Filmstrip { url: string; count: number; frameWidth: number; frameHeight: number; every: number }

export interface LoadedMedia {
  asset: MediaAsset
  blob: Blob
  url: string // object URL of the blob
  poster: string | null
  film: Filmstrip | null
  /** Loudness 0–1, PEAKS_PER_SECOND values a second. */
  peaks: Float32Array | null
  audio: Promise<Channels | null> | null
}

export const PEAKS_PER_SECOND = 40

export function kindOf(type: string, name: string): MediaAsset['kind'] {
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif)$/i.test(name)) return 'image'
  if (type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg)$/i.test(name)) return 'audio'
  return 'video'
}

function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => reject(new Error('That image couldn’t be read'))
    image.src = url
  })
}

/** Length and size, via the browser's own player (handles whatever it can play). */
function probeElement(url: string, tag: 'video' | 'audio'): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(tag)
    el.preload = 'metadata'
    const fail = () => reject(new Error(`This browser can’t play that ${tag} file`))
    el.onerror = fail
    el.onloadedmetadata = () => {
      const video = el as HTMLVideoElement
      if (!Number.isFinite(el.duration) || el.duration <= 0) return fail()
      resolve({ duration: el.duration, width: video.videoWidth ?? 0, height: video.videoHeight ?? 0 })
    }
    el.src = url
  })
}

export async function readAsset(blob: Blob, name: string, id = newId()): Promise<{ asset: MediaAsset; url: string }> {
  const kind = kindOf(blob.type, name)
  const url = URL.createObjectURL(blob)
  const base = { id, kind, name: name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Clip' }
  if (kind === 'image') return { asset: { ...base, duration: 0, ...(await imageSize(url)) }, url }
  if (kind === 'audio') {
    const { duration } = await probeElement(url, 'audio').catch(async () => {
      // Some recordings report no length until decoded.
      const channels = await decodeAudio(blob)
      if (!channels) throw new Error('That audio file couldn’t be read')
      return { duration: channels[0].length / SAMPLE_RATE }
    })
    return { asset: { ...base, duration, width: 0, height: 0 }, url }
  }
  // Container metadata first: some files only report a length once played through.
  try {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) })
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('no video')
    const duration = (await track.computeDuration()) - (await track.getFirstTimestamp())
    return { asset: { ...base, duration, width: track.displayWidth, height: track.displayHeight }, url }
  } catch {
    return { asset: { ...base, ...(await probeElement(url, 'video')) }, url }
  }
}

export async function decodeAudio(blob: Blob): Promise<Channels | null> {
  try {
    const context = new OfflineAudioContext(2, 1, SAMPLE_RATE)
    const buffer = await context.decodeAudioData(await blob.arrayBuffer())
    return Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i))
  } catch { /* some containers can't be decoded whole — read them in chunks */ }
  try {
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) })
    const track = await input.getPrimaryAudioTrack()
    if (!track) return null
    const duration = await track.computeDuration()
    const context = new OfflineAudioContext(2, Math.ceil(duration * SAMPLE_RATE) + 1, SAMPLE_RATE)
    for await (const chunk of new AudioBufferSink(track).buffers()) {
      const node = context.createBufferSource()
      node.buffer = chunk.buffer
      node.connect(context.destination)
      node.start(Math.max(0, chunk.timestamp))
    }
    const rendered = await context.startRendering()
    return [rendered.getChannelData(0), rendered.getChannelData(1)]
  } catch {
    return null
  }
}

export function peaksOf(channels: Channels): Float32Array {
  const size = Math.round(SAMPLE_RATE / PEAKS_PER_SECOND)
  const out = new Float32Array(Math.ceil(channels[0].length / size))
  for (let i = 0; i < out.length; i++) {
    let max = 0
    for (let j = i * size; j < Math.min((i + 1) * size, channels[0].length); j += 8) max = Math.max(max, Math.abs(channels[0][j]))
    out[i] = max
  }
  return out
}

const toUrl = (canvas: HTMLCanvasElement) => canvas.toDataURL('image/jpeg', 0.72)

async function videoPictures(blob: Blob, asset: MediaAsset): Promise<{ poster: string; film: Filmstrip }> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error('no video')
  const first = await track.getFirstTimestamp()
  const every = Math.max(0.5, asset.duration / MAX_FRAMES)
  const count = Math.max(1, Math.ceil(asset.duration / every))
  const frameWidth = Math.max(16, Math.round((FRAME_H * 9) / 16))
  const strip = document.createElement('canvas')
  strip.width = frameWidth * count
  strip.height = FRAME_H
  const poster = document.createElement('canvas')
  const scale = 360 / Math.max(1, asset.width)
  poster.width = 360
  poster.height = Math.round(asset.height * scale) || 640
  const g = strip.getContext('2d')!
  const times = Array.from({ length: count }, (_, i) => first + Math.min(asset.duration - 0.05, i * every + every / 2))
  const posterAt = Math.min(count - 1, Math.round(0.6 / every))
  let i = 0
  for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(times)) {
    if (sample) {
      const cover = Math.max(frameWidth / sample.displayWidth, FRAME_H / sample.displayHeight)
      const w = sample.displayWidth * cover
      const h = sample.displayHeight * cover
      g.save()
      g.beginPath()
      g.rect(i * frameWidth, 0, frameWidth, FRAME_H)
      g.clip()
      sample.draw(g, i * frameWidth + (frameWidth - w) / 2, (FRAME_H - h) / 2, w, h)
      g.restore()
      if (i === posterAt) sample.draw(poster.getContext('2d')!, 0, 0, poster.width, poster.height)
      sample.close()
    }
    i++
  }
  return { poster: toUrl(poster), film: { url: toUrl(strip), count, frameWidth, frameHeight: FRAME_H, every } }
}

/**
 * Wraps a file for use in the editor. The pictures and waveform arrive after
 * it is usable; `onUpdate` fires when each is ready.
 */
export function loadMedia(asset: MediaAsset, blob: Blob, url: string, onUpdate: () => void): LoadedMedia {
  const media: LoadedMedia = { asset, blob, url, poster: asset.kind === 'image' ? url : null, film: null, peaks: null, audio: null }
  if (asset.kind !== 'image') {
    media.audio = decodeAudio(blob).then(channels => {
      if (channels) { media.peaks = peaksOf(channels); onUpdate() }
      return channels
    })
  }
  if (asset.kind === 'video') {
    videoPictures(blob, asset)
      .then(({ poster, film }) => { media.poster = poster; media.film = film; onUpdate() })
      .catch(err => console.warn('[editor] thumbnails unavailable', err))
  }
  return media
}
