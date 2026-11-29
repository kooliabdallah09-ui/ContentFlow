// Live preview: one media element per clip, kept in step with a clock, drawn
// through the same compositor the export uses.

import { activeWindow, drawProject, frameRequests, frameSize, type Frame, type HitBox } from './compose'
import { spans, totalDuration, transitionWindows, type Project } from './model'
import type { LoadedMedia } from './media'
import { SAMPLE_RATE } from './media'
import { TRANSITIONS, transitionSound, type SoundId, type TransitionId } from './transitions'

export interface PlayerHost {
  project(): Project
  media(id: string): LoadedMedia | undefined
  selected(): string | null
  onTime(t: number, playing: boolean): void
}

interface Voice { el: HTMLMediaElement; mediaId: string; gain: GainNode | null }

export class EditorPlayer {
  t = 0
  playing = false
  safeAreas = false
  boxes: HitBox[] = []
  private elements = new Map<string, Voice>()
  private images = new Map<string, HTMLImageElement>()
  private buffers: [HTMLCanvasElement, HTMLCanvasElement] = [document.createElement('canvas'), document.createElement('canvas')]
  private audio: AudioContext | null = null
  private sounds = new Map<SoundId, AudioBuffer>()
  private fired = new Set<string>()
  private raf = 0
  private last = 0
  /** A transition being tried out: plays that window, then stops. */
  private until: number | null = null

  constructor(private canvas: HTMLCanvasElement, private host: PlayerHost) {}

  /* ── Transport ── */
  play(until: number | null = null) {
    const total = totalDuration(this.host.project())
    if (!total) return
    if (this.t >= total - 0.05) this.t = 0
    this.until = until
    this.audio ??= new AudioContext()
    void this.audio.resume()
    this.playing = true
    this.fired.clear()
    this.last = performance.now()
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.tick)
    this.update()
  }

  pause() {
    if (!this.playing) return
    this.playing = false
    this.until = null
    cancelAnimationFrame(this.raf)
    this.update()
  }

  seek(t: number) {
    this.t = Math.max(0, Math.min(totalDuration(this.host.project()), t))
    this.fired.clear()
    this.update()
  }

  /** Re-reads the project after an edit. */
  update() {
    const total = totalDuration(this.host.project())
    if (this.t > total) this.t = total
    this.sync()
    this.draw()
    this.host.onTime(this.t, this.playing)
  }

  private tick = (now: number) => {
    if (!this.playing) return
    // A background tab pauses frames; don't leap ahead when it returns.
    this.t += Math.min(0.25, (now - this.last) / 1000)
    this.last = now
    const total = totalDuration(this.host.project())
    if (this.until !== null && this.t >= this.until) return this.pause()
    if (this.t >= total) { this.t = total; return this.pause() }
    this.sync()
    this.draw()
    this.effects()
    this.host.onTime(this.t, true)
    this.raf = requestAnimationFrame(this.tick)
  }

  /* ── Media elements ── */
  private element(key: string, mediaId: string): Voice | null {
    let voice = this.elements.get(key)
    if (voice && voice.mediaId === mediaId) return voice
    const media = this.host.media(mediaId)
    if (!media) return null
    const el = document.createElement(media.asset.kind === 'audio' || key.startsWith('a:') ? 'audio' : 'video')
    el.preload = 'auto'
    if (el instanceof HTMLVideoElement) el.playsInline = true
    const redraw = () => { if (!this.playing) this.draw() }
    el.addEventListener('seeked', redraw)
    el.addEventListener('loadeddata', () => { this.sync(); redraw() })
    el.src = media.url
    voice = { el, mediaId, gain: null }
    this.elements.set(key, voice)
    return voice
  }

  private volume(voice: Voice, level: number) {
    const value = Math.max(0, level / 100)
    if (this.audio && !voice.gain) {
      // Through a gain node, so volume can go past 100%.
      voice.gain = this.audio.createGain()
      this.audio.createMediaElementSource(voice.el).connect(voice.gain)
      voice.gain.connect(this.audio.destination)
    }
    if (voice.gain) { voice.gain.gain.value = value; voice.el.volume = 1 }
    else voice.el.volume = Math.min(1, value)
  }

  private drive(voice: Voice, time: number, speed: number, moving: boolean) {
    const el = voice.el
    if (this.playing && moving) {
      if (el.playbackRate !== speed) el.playbackRate = Math.max(0.1, Math.min(4, speed))
      if (Math.abs(el.currentTime - time) > 0.3) el.currentTime = time
      if (el.paused) el.play().catch(() => { el.muted = true; el.play().catch(() => {}) })
    } else {
      if (!el.paused) el.pause()
      if (Math.abs(el.currentTime - time) > 0.02) el.currentTime = time
    }
  }

  private sync() {
    const project = this.host.project()
    const live = new Set<string>()
    for (const request of frameRequests(project, this.t)) {
      if (this.host.media(request.mediaId)?.asset.kind !== 'video') continue
      const voice = this.element(request.key, request.mediaId)
      if (!voice) continue
      live.add(request.key)
      this.drive(voice, request.time, request.speed, request.moving)
      this.volume(voice, request.volume)
    }
    // Get the next clip ready so cuts don't stall.
    const upcoming = spans(project).find(s => s.start > this.t && s.start - this.t < 1.5)
    if (upcoming && this.host.media(upcoming.clip.mediaId)?.asset.kind === 'video') {
      const key = `v:${upcoming.clip.id}`
      const voice = this.element(key, upcoming.clip.mediaId)
      if (voice && !live.has(key)) {
        live.add(key)
        const at = upcoming.clip.still ?? upcoming.clip.in
        if (voice.el.paused && Math.abs(voice.el.currentTime - at) > 0.05) voice.el.currentTime = at
      }
    }
    const talking = !project.muted.voice && project.voice.some(v => this.t >= v.start && this.t < v.start + v.len && v.volume > 0)
    for (const track of ['voice', 'music'] as const) {
      if (project.muted[track]) continue
      for (const item of project[track]) {
        if (this.t < item.start || this.t >= item.start + item.len) continue
        const key = `a:${item.id}`
        const voice = this.element(key, item.mediaId)
        if (!voice) continue
        live.add(key)
        const length = voice.el.duration
        let time = item.in + (this.t - item.start) * item.speed
        if (item.loop && length > 0) time %= length
        this.drive(voice, time, item.speed, true)
        const into = this.t - item.start
        const fade = Math.min(1, item.fadeIn ? into / 0.6 : 1, item.fadeOut ? (item.len - into) / 0.6 : 1)
        this.volume(voice, item.volume * Math.max(0, fade) * (item.duck && talking ? 0.35 : 1))
      }
    }
    for (const [key, voice] of this.elements) if (!live.has(key) && !voice.el.paused) voice.el.pause()
  }

  private sound(id: SoundId) {
    if (!this.audio || id === 'none') return
    let buffer = this.sounds.get(id)
    if (!buffer) {
      const samples = transitionSound(id, SAMPLE_RATE)
      buffer = this.audio.createBuffer(1, samples.length, SAMPLE_RATE)
      buffer.getChannelData(0).set(samples)
      this.sounds.set(id, buffer)
    }
    const node = this.audio.createBufferSource()
    const gain = this.audio.createGain()
    gain.gain.value = 0.7
    node.buffer = buffer
    node.connect(gain).connect(this.audio.destination)
    node.start()
  }

  private effects() {
    const project = this.host.project()
    for (const w of transitionWindows(project)) {
      const clip = project.video[w.from]
      const sound = TRANSITIONS.find(x => x.id === clip.transition)?.sound ?? 'none'
      if (!clip.transitionSound || sound === 'none' || this.fired.has(clip.id)) continue
      const lead = (sound === 'shutter' ? 0.3 : 0.6) / 2
      if (this.t >= w.cut - lead && this.t < w.cut) { this.fired.add(clip.id); this.sound(sound) }
    }
  }

  /** Plays one transition from just before to just after its cut. */
  preview(clipId: string, id?: TransitionId) {
    const w = transitionWindows(this.host.project()).find(x => this.host.project().video[x.from].id === clipId)
    if (!w || id === 'none') return
    this.pause()
    this.t = Math.max(0, w.start - 0.35)
    this.play(w.end + 0.35)
  }

  /* ── Picture ── */
  private image(url: string) {
    let image = this.images.get(url)
    if (!image) {
      image = new Image()
      image.onload = () => this.draw()
      image.src = url
      this.images.set(url, image)
    }
    return image
  }

  private frame = (key: string, mediaId: string): Frame | null => {
    const media = this.host.media(mediaId)
    if (!media) return null
    const video = this.elements.get(key)?.el
    let source: HTMLVideoElement | HTMLImageElement | null = null
    if (video instanceof HTMLVideoElement && video.readyState >= 2 && video.videoWidth) source = video
    else if (media.poster) { const still = this.image(media.poster); if (still.naturalWidth) source = still }
    if (!source) return null
    const element = source
    const width = element instanceof HTMLVideoElement ? element.videoWidth : element.naturalWidth
    const height = element instanceof HTMLVideoElement ? element.videoHeight : element.naturalHeight
    return { width, height, draw: (ctx, x, y, w, h) => ctx.drawImage(element, x, y, w, h) }
  }

  draw() {
    const project = this.host.project()
    // The preview draws at half resolution while playing effects, to stay smooth.
    const [W, H] = frameSize(project.aspect, activeWindow(project, this.t) && this.playing ? 360 : 540)
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H }
    const ctx = this.canvas.getContext('2d')
    if (!ctx) return
    const requests = new Map(frameRequests(project, this.t).map(r => [r.key, r.mediaId]))
    this.boxes = drawProject(ctx, project, this.t, key => {
      const mediaId = requests.get(key)
      return mediaId ? this.frame(key, mediaId) : null
    }, { width: W, height: H, animate: this.playing, buffers: this.buffers })
    const selected = this.host.selected()
    const box = !this.playing && this.boxes.find(b => b.id === selected)
    if (box && !(box.w >= W && box.h >= H)) {
      ctx.save()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = Math.max(2, W / 220)
      ctx.setLineDash([W / 60, W / 80])
      ctx.strokeRect(box.x, box.y, box.w, box.h)
      ctx.restore()
    }
    if (this.safeAreas) {
      ctx.save()
      ctx.fillStyle = 'rgba(169,61,42,0.3)'
      ctx.strokeStyle = 'rgba(255,255,255,0.5)'
      ctx.setLineDash([6, 6])
      for (const [x, y, w, h] of [[0, 0, W, H * 0.1], [0, H * 0.82, W, H * 0.18], [W * 0.85, H * 0.42, W * 0.15, H * 0.4]]) { ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h) }
      ctx.restore()
    }
  }

  /** Drops players for media that no longer exists. */
  forget(mediaId: string) {
    for (const [key, voice] of this.elements) {
      if (voice.mediaId !== mediaId) continue
      voice.el.pause()
      voice.el.removeAttribute('src')
      voice.gain?.disconnect()
      this.elements.delete(key)
    }
  }

  dispose() {
    this.playing = false
    cancelAnimationFrame(this.raf)
    for (const voice of this.elements.values()) { voice.el.pause(); voice.el.removeAttribute('src') }
    this.elements.clear()
    void this.audio?.close()
    this.audio = null
  }
}
