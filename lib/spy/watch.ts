// Gemini watches the video itself: real shots, the words spoken and the text
// laid over the picture. Claude then writes the breakdown from those facts.
//
// Gemini 3.1 Pro first. If Google refuses it on both of our accounts (it has no
// free plan, so it needs billing), Gemini 3.8 Flash is asked. If nothing answers
// the breakdown still works from the cover, caption and transcript, as before.

import { getVertexAccessToken, getVertexSA } from '@/lib/nanobanana'
import { LOOKS, PLACES, SIZES, cleanOnScreen, type OnScreenText } from '@/lib/on-screen-text'
import { clip } from './text'
import type { SpyScene } from './types'

const PRO = process.env.GOOGLE_VIDEO_MODEL || 'gemini-3.1-pro-preview'
const FLASH = process.env.GOOGLE_VIDEO_BACKUP_MODEL || 'gemini-3.8-flash'
// Google takes requests up to 20 MB, and base64 adds a third.
const MAX_BYTES = 14_000_000
const TOTAL_MS = 100_000

export interface Watched {
  model: string
  scenes: SpyScene[]
  transcript: string | null
  musicMood: string
  onScreen: OnScreenText | null
}

const PROMPT = `Watch this short social video from start to finish and report exactly what is in it. Times are in seconds from the start.

shots: what happens, in order, one plain sentence each. Start a new entry at every cut, and also inside one take whenever a new product, person, place or action appears. Never sum up several changes in one entry. Say how it changes too: a hard cut, a hand pulling something away, a swipe, a camera move.
spoken: every word said by a person on camera or a voice-over, in the original language. Song lyrics are music, not speech: never write them down, even when sung or rapped clearly. Empty if nobody speaks.
musicMood: a few words.
lines: text that was ADDED over the picture in editing: titles, hooks, "POV:" labels, price or benefit callouts, captions that tell the story. Copy the words exactly, with when each appears and disappears.
subtitles: only if the spoken words are written on screen as they are said. Then describe their place and look here and do NOT repeat them in lines. Otherwise null.

Leave out of lines anything that is not an added text: words printed on a product, its packaging, its label or clothing; signs, screens and books in the scene; logos and watermarks; usernames, buttons and other parts of the TikTok, Instagram or Facebook app.

place is how far down the frame: top, upper, middle, lower or bottom.
style: outline = plain letters with a dark edge or shadow; highlight = on a coloured block; label = on a white rounded box; clean = thin, plain letters.
color: the letters' colour as #rrggbb.`

const num = { type: 'NUMBER' }, text = { type: 'STRING' }
const pick = (values: readonly string[]) => ({ type: 'STRING', enum: [...values] })
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    shots: { type: 'ARRAY', items: { type: 'OBJECT', properties: { from: num, to: num, what: text }, required: ['from', 'to', 'what'] } },
    spoken: text,
    musicMood: text,
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { text, from: num, to: num, place: pick(PLACES), size: pick(SIZES), style: pick(LOOKS), color: text },
        required: ['text', 'from', 'to', 'place', 'size', 'style'],
      },
    },
    subtitles: { type: 'OBJECT', nullable: true, properties: { place: pick(PLACES), style: pick(LOOKS) }, required: ['place', 'style'] },
  },
  required: ['shots', 'spoken', 'musicMood', 'lines'],
}

async function download(url: string): Promise<{ data: string; mimeType: string } | null> {
  if (!url.startsWith('https://')) return null
  const res = await fetch(url, { signal: AbortSignal.timeout(25_000) })
  const mimeType = (res.headers.get('content-type') || '').split(';')[0]
  if (!res.ok || !mimeType.startsWith('video/') || Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) {
    await res.body?.cancel()
    return null
  }
  const buf = Buffer.from(await res.arrayBuffer())
  return buf.length && buf.length <= MAX_BYTES ? { data: buf.toString('base64'), mimeType } : null
}

async function ask(where: 'vertex' | 'key', model: string, body: string, ms: number): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  let url: string
  if (where === 'vertex') {
    const sa = getVertexSA()!
    headers.Authorization = `Bearer ${await getVertexAccessToken(sa)}`
    url = `https://aiplatform.googleapis.com/v1/projects/${sa.project_id}/locations/global/publishers/google/models/${model}:generateContent`
  } else {
    headers['x-goog-api-key'] = process.env.GOOGLE_GENAI_API_KEY!
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
  }
  const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(ms) })
  if (!res.ok) throw new Error(`${res.status}: ${(await res.text()).replace(/\s+/g, ' ').slice(0, 240)}`)
  const parts = (await res.json())?.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined
  const reply = (parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('')
  if (!reply) throw new Error('empty reply')
  return reply
}

/** Null when there is no video to watch or Google can't be reached: never throws. */
export async function watchVideo(videoUrl: string | null, seconds: number | null): Promise<Watched | null> {
  const places = [getVertexSA() ? 'vertex' as const : null, process.env.GOOGLE_GENAI_API_KEY ? 'key' as const : null].filter(p => p !== null)
  if (!videoUrl || !places.length || (seconds ?? 0) > 180) return null
  const deadline = Date.now() + TOTAL_MS
  try {
    const video = await download(videoUrl)
    if (!video) return null
    const body = JSON.stringify({
      contents: [{ role: 'user', parts: [{ inlineData: video, videoMetadata: { fps: 2 } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, thinkingConfig: { thinkingLevel: 'LOW' } },
    })
    for (const model of [PRO, FLASH]) {
      for (const where of places) {
        const left = deadline - Date.now()
        if (left < 5_000) return null
        try {
          return parse(await ask(where, model, body, Math.min(70_000, left)), model, seconds)
        } catch (e) {
          console.warn(`[spy] ${model} (${where}) could not watch the video:`, e instanceof Error ? e.message : e)
        }
      }
    }
  } catch (e) {
    console.warn('[spy] video download failed:', e instanceof Error ? e.message : e)
  }
  return null
}

export function parse(reply: string, model: string, seconds: number | null): Watched {
  const raw = JSON.parse(reply) as Record<string, unknown>
  const shots = (Array.isArray(raw.shots) ? raw.shots : []) as Array<{ from?: unknown; to?: unknown; what?: unknown }>
  const length = seconds ?? (Math.max(0, ...shots.map(s => Number(s?.to) || 0)) || null)
  return {
    model,
    scenes: shots.filter(s => typeof s?.what === 'string' && s.what).slice(0, 40)
      .map(s => ({ t: `${Math.round((Number(s.from) || 0) * 10) / 10}–${Math.round((Number(s.to) || 0) * 10) / 10}s`, shot: clip(String(s.what), 300) })),
    transcript: typeof raw.spoken === 'string' && raw.spoken.trim() ? clip(raw.spoken, 4000) : null,
    musicMood: typeof raw.musicMood === 'string' ? raw.musicMood.slice(0, 80) : '',
    onScreen: cleanOnScreen(raw, length),
  }
}
