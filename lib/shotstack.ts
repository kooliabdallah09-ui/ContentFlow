// Shotstack renders, used by the extra tools only (screen demo, app demo, Vox,
// b-roll motion). Ordinary clips are joined in the browser: lib/video-montage.ts.
// Set SHOTSTACK_ENV=production to use the paid endpoint. Default is 'stage', which
// is Shotstack's free sandbox, whose renders carry a Shotstack watermark.

const SHOTSTACK_BASE = process.env.SHOTSTACK_ENV === 'production'
  ? 'https://api.shotstack.io/edge'
  : 'https://api.shotstack.io/stage'

// Single caption clip with TikTok-style centering. Shared between Whisper-synced
// chunks and the script-fallback chunker so both paths render identically.
function makeCaptionClip(text: string, start: number, length: number): Record<string, unknown> {
  // Custom HTML title so we control wrap-width, font size and bottom-safe
  // padding precisely. Shotstack's 'subtitle' preset rendered too large and
  // sometimes overflowed the 9:16 frame on longer chunks. We cap text-block
  // width at 70vw and use a smaller font, plus a 5vh bottom offset so captions
  // sit clearly above the bottom edge but never spill outside it.
  const safeText = String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return {
    asset: {
      type: 'html',
      html: `<p>${safeText}</p>`,
      css: 'p{font-family:"Inter",sans-serif;font-size:3.4vh;font-weight:700;line-height:1.2;color:#fff;text-align:center;margin:0;padding:8px 14px;background:rgba(0,0,0,0.55);border-radius:8px;display:inline-block;max-width:88%;white-space:normal;word-break:break-word;}',
      width: 900,
      height: 240,
      background: 'transparent',
    },
    start,
    length,
    position: 'bottom',
    offset: { y: 0.06 },
    transition: { in: 'fade', out: 'fade' },
  }
}

// Fallback: split the spoken script into 5-word chunks and time them evenly.
// Used only when Whisper transcription is unavailable.
function buildCaptionClips(script: string, startAt: number, totalLength: number): Record<string, unknown>[] {
  const cleaned = script
    .replace(/\[[^\]]*\]/g, '')          // [BACKGROUND:], [HOOK ...] etc
    .replace(/\([^)]*\)/g, '')           // (energetic, slightly amazed)
    .replace(/["“”]/g, '')               // surrounding quotes
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleaned) return []
  const words = cleaned.split(' ').filter(Boolean)
  if (!words.length) return []

  const WORDS_PER_CHUNK = 5
  const chunks: string[] = []
  for (let i = 0; i < words.length; i += WORDS_PER_CHUNK) {
    chunks.push(words.slice(i, i + WORDS_PER_CHUNK).join(' '))
  }

  const perChunk = totalLength / chunks.length
  return chunks.map((text, i) => makeCaptionClip(text, startAt + i * perChunk, perChunk))
}

// Screen Demo: screen recording + AI voiceover mixed. Much simpler than UGC —
// no talking head, no B-roll, just video + audio + optional captions + watermark.
export async function submitScreenDemoJob({
  screenRecordingUrl,
  voiceoverUrl,
  voiceoverDuration,
  spokenScript,
  watermark,
  aspect,
}: {
  screenRecordingUrl: string
  voiceoverUrl: string
  voiceoverDuration?: number  // actual audio duration in seconds (from buffer size)
  spokenScript?: string
  watermark?: boolean
  aspect?: 'portrait' | 'tall' | 'square' | 'landscape'
}): Promise<{ renderId: string }> {
  const apiKey = process.env.SHOTSTACK_API_KEY
  if (!apiKey) throw new Error('SHOTSTACK_API_KEY not configured')

  // Use actual voiceover duration when available; fall back to script-length estimate.
  // Add 0.5s tail so the last syllable isn't cut off at the exact frame boundary.
  const estimatedDuration = voiceoverDuration
    ? voiceoverDuration + 0.5
    : Math.max(15, Math.ceil((spokenScript?.length ?? 150) / 10))

  const outputSize =
    aspect === 'square'    ? { width: 1080, height: 1080 } :
    aspect === 'tall'      ? { width: 1080, height: 1440 } :
    aspect === 'portrait'  ? { width: 1080, height: 1920 } :
                             { width: 1920, height: 1080 }  // landscape default

  const tracks: Record<string, unknown>[] = [
    // Track 1 (bottom): screen recording, muted — voiceover carries the audio
    {
      clips: [{
        asset: { type: 'video', src: screenRecordingUrl, volume: 0 },
        start: 0,
        length: estimatedDuration,
        fit: 'contain',
      }],
    },
    // Track 2: AI voiceover audio
    {
      clips: [{
        asset: { type: 'audio', src: voiceoverUrl, volume: 1 },
        start: 0,
        length: estimatedDuration,
      }],
    },
  ]

  // Captions from script (script-based fallback, same as UGC stitch)
  if (spokenScript?.trim()) {
    const captionClips = buildCaptionClips(spokenScript.trim(), 0, estimatedDuration)
    if (captionClips.length) tracks.unshift({ clips: captionClips })
  }

  if (watermark) {
    tracks.unshift({
      clips: [{
        asset: {
          type: 'html',
          html: '<p>Made with ContentFlow</p>',
          css: 'p { font-family: "Inter", sans-serif; font-size: 26px; font-weight: 700; color: #FFFFFF; text-shadow: 0 1px 3px rgba(0,0,0,0.7); margin: 0; padding: 6px 12px; background: rgba(0,0,0,0.45); border-radius: 6px; display: inline-block; white-space: nowrap; }',
          width: 380, height: 60, background: 'transparent',
        },
        start: 0,
        length: estimatedDuration,
        position: 'bottomRight',
        offset: { x: -0.02, y: 0.02 },
      }],
    })
  }

  const body = {
    timeline: { background: '#000000', tracks },
    output: { format: 'mp4', size: outputSize, fps: 30 },
  }

  const res = await fetch(`${SHOTSTACK_BASE}/render`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Shotstack ${res.status}: ${text.slice(0, 300)}`)
  }

  const data = await res.json()
  const renderId = data?.response?.id ?? data?.id
  if (!renderId) throw new Error(`Shotstack did not return a render ID: ${JSON.stringify(data)}`)
  return { renderId }
}

// Scroll-stop hook stitch: concat a trimmed hook clip in front of the main
// talking-head clip. Seedance's hard floor is 3s, but the design target for
// the hook is 1.5s — we absorb the delta by setting the hook clip's `length`
// to 1.5, which tells Shotstack to only play the first 1.5s before cutting
// to the next clip on the timeline. Audio + captions stay on both clips.
//
// Both clips render on the same track sequentially — hook at start=0 length=1.5,
// main at start=1.5 length=mainDuration.
// Status normalised to match the Creatomate interface used by the route + UI.
//   Shotstack:    queued | fetching | rendering | saving | done | failed
//   Creatomate:   planned | waiting | transcribing | rendering | succeeded | failed
export async function getStitchStatus(renderId: string): Promise<{
  status: 'planned' | 'waiting' | 'transcribing' | 'rendering' | 'succeeded' | 'failed'
  url?: string
  error?: string
}> {
  const apiKey = process.env.SHOTSTACK_API_KEY
  if (!apiKey) throw new Error('SHOTSTACK_API_KEY not configured')

  const res = await fetch(`${SHOTSTACK_BASE}/render/${renderId}`, {
    headers: { 'x-api-key': apiKey },
  })

  if (!res.ok) throw new Error(`Failed to get Shotstack render status: ${res.statusText}`)

  const data = await res.json()
  const r = data?.response ?? data
  const rawStatus: string = r?.status ?? 'queued'
  const url: string | undefined = r?.url ?? undefined
  const error: string | undefined = r?.error ?? undefined

  const mapped: 'planned' | 'waiting' | 'transcribing' | 'rendering' | 'succeeded' | 'failed' =
    rawStatus === 'done' ? 'succeeded'
    : rawStatus === 'failed' ? 'failed'
    : rawStatus === 'rendering' || rawStatus === 'saving' ? 'rendering'
    : rawStatus === 'fetching' ? 'waiting'
    : 'planned'

  return { status: mapped, url, error }
}

// ── Vox Studio stitch ────────────────────────────────────────────────────────
// N animated clips sequentially on Track 1 (muted), voiceover audio on
// Track 2 spanning full duration, per-beat headline text overlays on Track 3.
import type { VoxBeat } from './vox-beatmap'

export async function submitVoxStitch({
  beats,
  videoUrls,
  voiceoverUrl,
  aspect,
}: {
  beats: VoxBeat[]
  videoUrls: string[]
  voiceoverUrl: string
  aspect?: 'portrait' | 'square' | 'landscape'
}): Promise<{ renderId: string }> {
  const apiKey = process.env.SHOTSTACK_API_KEY
  if (!apiKey) throw new Error('SHOTSTACK_API_KEY not configured')

  const totalDuration = beats.reduce((sum, b) => sum + b.duration_sec, 0)

  let cursor = 0
  const videoClips = videoUrls.map((src, i) => {
    const len = beats[i]?.duration_sec ?? 5
    const clip = { asset: { type: 'video', src, volume: 0 }, start: cursor, length: len, fit: 'cover' as const }
    cursor += len
    return clip
  })

  cursor = 0
  const headlineClips = beats.map((beat, i) => {
    if (!videoUrls[i]) { cursor += beat.duration_sec; return null }
    const safeText = beat.headline.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const clip = {
      asset: {
        type: 'html',
        html: `<p>${safeText}</p>`,
        css: `p { font-family: 'Inter', 'Arial Black', sans-serif; font-size: 3.2vh; font-weight: 900; letter-spacing: -0.02em; color: #FFFFFF; text-align: center; text-transform: uppercase; margin: 0; padding: 10px 20px; text-shadow: 0 2px 16px rgba(0,0,0,0.8); }`,
        width: 900, height: 120, background: 'transparent',
      },
      start: cursor, length: beat.duration_sec,
      position: 'bottom', offset: { y: 0.12 },
      transition: { in: 'fade', out: 'fade' },
    }
    cursor += beat.duration_sec
    return clip
  }).filter(Boolean)

  const outputSize =
    aspect === 'square'    ? { width: 1080, height: 1080 } :
    aspect === 'landscape' ? { width: 1920, height: 1080 } :
                             { width: 1080, height: 1920 }

  const body = {
    timeline: {
      background: '#000000',
      tracks: [
        { clips: headlineClips },
        { clips: [{ asset: { type: 'audio', src: voiceoverUrl, volume: 1 }, start: 0, length: totalDuration }] },
        { clips: videoClips },
      ],
    },
    output: { format: 'mp4', size: outputSize, fps: 30 },
  }

  const res = await fetch(`${SHOTSTACK_BASE}/render`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const msg = await res.text().catch(() => '')
    throw new Error(`Shotstack Vox ${res.status}: ${msg.slice(0, 300)}`)
  }
  const data = await res.json()
  const renderId = data?.response?.id ?? data?.id
  if (!renderId) throw new Error('Shotstack Vox: no render ID returned')
  return { renderId }
}

// ── Product B-roll cutaways ───────────────────────────────────────────────
//
// Two pieces, used by /api/ugc/broll/*:
//   1. submitKenBurnsClip  — turn an existing product still into a short
//      moving clip. Pure Shotstack, no model call, so a cutaway costs nothing
//      beyond the render itself.
//   2. submitBrollCutaway  — lay that clip over a finished UGC video for a
//      couple of seconds.

export type KenBurnsMotion = 'zoomIn' | 'zoomOut' | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown'

function sizeFor(aspect?: 'portrait' | 'square' | 'landscape') {
  return aspect === 'square'    ? { width: 1080, height: 1080 }
       : aspect === 'landscape' ? { width: 1920, height: 1080 }
       :                          { width: 1080, height: 1920 }
}

async function postRender(body: unknown, label: string): Promise<{ renderId: string }> {
  const apiKey = process.env.SHOTSTACK_API_KEY
  if (!apiKey) throw new Error('SHOTSTACK_API_KEY not configured')
  const res = await fetch(`${SHOTSTACK_BASE}/render`, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    console.error(`[shotstack] ${label} rejected`, { status: res.status, detail: text.slice(0, 400) })
    throw new Error(`Shotstack ${res.status}: ${text.slice(0, 300)}`)
  }
  const data = await res.json()
  const renderId = data?.response?.id ?? data?.id
  if (!renderId) throw new Error(`Shotstack: no render id returned for ${label}`)
  return { renderId }
}

/**
 * Render a product still as a short pan/zoom clip — the cheap B-roll path.
 * `fit: 'cover'` plus a slow motion effect reads as a real cutaway without
 * paying for a video model.
 */
export async function submitKenBurnsClip({
  imageUrl,
  durationSeconds = 1.5,
  motion = 'zoomIn',
  aspect,
}: {
  imageUrl: string
  durationSeconds?: number
  motion?: KenBurnsMotion
  aspect?: 'portrait' | 'square' | 'landscape'
}): Promise<{ renderId: string }> {
  const length = Math.min(Math.max(durationSeconds, 0.8), 4)
  return postRender({
    timeline: {
      background: '#000000',
      tracks: [{
        clips: [{
          asset: { type: 'image', src: imageUrl },
          start: 0,
          length,
          fit: 'cover',
          scale: 1,
          effect: motion,
        }],
      }],
    },
    output: { format: 'mp4', size: sizeFor(aspect), fps: 30 },
  }, 'ken burns clip')
}

/**
 * Overlay a B-roll cutaway on top of a finished UGC video.
 *
 * The cutaway sits on the upper track and is muted while the full main video
 * runs underneath at full volume — so the creator keeps talking over the
 * product shot and the total duration never changes. Cutting the main video
 * into segments instead would break the voiceover mid-word.
 */
export async function submitBrollCutaway({
  mainUrl,
  mainDuration,
  brollUrl,
  atSeconds,
  cutawayDuration = 1.5,
  aspect,
}: {
  mainUrl: string
  mainDuration: number
  brollUrl: string
  atSeconds: number
  cutawayDuration?: number
  aspect?: 'portrait' | 'square' | 'landscape'
}): Promise<{ renderId: string }> {
  const mainLen = mainDuration > 0 ? mainDuration : 12
  // Refuse rather than clamp: on a very short clip there's no placement that
  // keeps the overlay inside the video, and forcing one leaves a black tail
  // past the end. Callers should check canCutaway() first.
  if (mainLen < 2.5) {
    throw new Error(`Video too short for a cutaway (${mainLen.toFixed(1)}s, need 2.5s+)`)
  }
  // Keep the cutaway fully inside the main clip.
  const length = Math.min(Math.max(cutawayDuration, 0.6), mainLen - 0.4)
  const start = Math.min(Math.max(atSeconds, 0.3), mainLen - length - 0.2)

  return postRender({
    timeline: {
      background: '#000000',
      tracks: [
        // Upper track: the muted cutaway.
        {
          clips: [{
            asset: { type: 'video', src: brollUrl, volume: 0 },
            start,
            length,
            fit: 'cover',
            transition: { in: 'fade', out: 'fade' },
          }],
        },
        // Lower track: the untouched ad, audio intact.
        {
          clips: [{
            asset: { type: 'video', src: mainUrl, volume: 1 },
            start: 0,
            length: mainLen,
            fit: 'cover',
          }],
        },
      ],
    },
    output: { format: 'mp4', size: sizeFor(aspect), fps: 30 },
  }, 'broll cutaway')
}
