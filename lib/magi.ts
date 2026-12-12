// Sand AI MAGI-2 video client, through Sand's Ark-compatible endpoint (the
// same request shape as BytePlus Seedance).
//
// Docs (read 2026-12-11): https://platform.sand.ai/docs/ark-generations/
//   - POST/GET {base}/contents/generations/tasks[/id], Bearer SANDAI_API_KEY
//   - model "magi-2", 1080p only, duration 4-30 s, native audio on by default
//   - ratio: 21:9 16:9 4:3 1:1 3:4 9:16 adaptive
//   - statuses: queued, running, succeeded, failed, expired, cancelled
//   - content.video_url is valid for ONE HOUR, so finished videos are copied
//     to our own storage (rehostMagiVideo) before anything saves the URL.
//   - Limits: 20 creates/min, 20 reads/min, 5 renders at once (per org).
//   - No watermark field exists; sending unknown fields returns HTTP 400.
//   - Creating is not idempotent: never auto-resubmit after a lost response.
// Price: $0.08 per second at 1080p (https://platform.sand.ai/docs/model-pricing/).

import { createClient } from '@supabase/supabase-js'

const BASE = process.env.SANDAI_BASE_URL || 'https://api.sand.ai/compatible/ark/api/v3'
const MODEL = process.env.SANDAI_MAGI_MODEL || 'magi-2'

export const MAGI_MIN_SECONDS = 4
export const MAGI_MAX_SECONDS = 30

function apiKey(): string {
  const key = process.env.SANDAI_API_KEY
  if (!key) throw new Error('SANDAI_API_KEY not configured')
  return key
}

export function isMagiEnabled(): boolean {
  return !!process.env.SANDAI_API_KEY
}

export async function submitMagiJob(params: {
  prompt: string
  durationSeconds: number
  aspectRatio?: '9:16' | '16:9' | '1:1' | '3:4' | '4:3'
  startImageUrl?: string
  /** A recorded voice to speak and lip-sync. Sand allows no first frame next to a
   *  voice or several pictures: send those as imageUrls instead of startImageUrl. */
  voiceUrl?: string
  imageUrls?: string[]
  enableAudio?: boolean
  /** Hashed end-user id; Sand echoes it back for abuse tracing. */
  safetyId?: string
}): Promise<{ predictionId: string }> {
  const duration = Math.max(MAGI_MIN_SECONDS, Math.min(MAGI_MAX_SECONDS, Math.round(params.durationSeconds)))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const content: any[] = [{ type: 'text', text: params.prompt.slice(0, 15_000) }]
  if (params.voiceUrl || params.imageUrls?.length) {
    for (const url of params.imageUrls ?? []) content.push({ type: 'image_url', role: 'reference_image', image_url: { url } })
    if (params.voiceUrl) content.push({ type: 'audio_url', role: 'reference_audio', audio_url: { url: params.voiceUrl } })
  } else if (params.startImageUrl) {
    content.push({ type: 'image_url', role: 'first_frame', image_url: { url: params.startImageUrl } })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: Record<string, any> = {
    model: MODEL,
    content,
    duration,
    ratio: params.aspectRatio ?? '9:16',
    resolution: '1080p',
    generate_audio: params.enableAudio ?? true,
  }
  if (params.safetyId) body.safety_identifier = params.safetyId.replace(/[^\x21-\x7e]/g, '').slice(0, 64)

  const res = await fetch(`${BASE}/contents/generations/tasks`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`MAGI-2 error ${res.status}: ${errText.slice(0, 500)}`)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await res.json() as any
  const id = data?.id != null ? String(data.id) : ''
  if (!id) throw new Error(`MAGI-2: no task id in response. Got: ${JSON.stringify(data).slice(0, 300)}`)
  return { predictionId: id }
}

export async function getMagiStatus(taskId: string): Promise<{
  status: 'pending' | 'processing' | 'completed' | 'failed'
  videoUrl?: string
  error?: string
}> {
  const res = await fetch(`${BASE}/contents/generations/tasks/${encodeURIComponent(taskId)}`, {
    headers: { Authorization: `Bearer ${apiKey()}` },
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`MAGI-2 poll ${res.status}: ${errText.slice(0, 200)}`)
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await res.json() as any
  const status: string | undefined = data?.status
  if (status === 'succeeded') {
    const url: string | undefined = data?.content?.video_url
    if (!url) return { status: 'failed', error: 'succeeded but no video_url in response' }
    // Sand's link dies after an hour: hand back our own copy.
    const kept = await rehostMagiVideo(taskId, url)
    if (!kept) return { status: 'processing' } // copy failed; the next poll retries (link refreshes on each read)
    return { status: 'completed', videoUrl: kept }
  }
  if (status === 'failed' || status === 'expired' || status === 'cancelled') {
    return { status: 'failed', error: data?.error?.message ?? status }
  }
  if (status === 'running') return { status: 'processing' }
  return { status: 'pending' }
}

// Copy a finished clip into Supabase storage under a stable name, so repeat
// polls reuse the same file instead of uploading twice.
async function rehostMagiVideo(taskId: string, url: string): Promise<string | undefined> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !supabaseKey) return undefined
  const supabase = createClient(supabaseUrl, supabaseKey)
  const stableId = taskId.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 60)
  const filename = `magi-output/${stableId}.mp4`
  const publicUrl = () => supabase.storage.from('ugc-assets').getPublicUrl(filename).data.publicUrl
  try {
    const { data: existing } = await supabase.storage.from('ugc-assets').list('magi-output', { search: `${stableId}.mp4` })
    if (existing?.some(f => f.name === `${stableId}.mp4`)) return publicUrl()
    const r = await fetch(url)
    if (!r.ok) return undefined
    const buf = Buffer.from(await r.arrayBuffer())
    const { error } = await supabase.storage.from('ugc-assets').upload(filename, buf, { contentType: 'video/mp4', upsert: false })
    if (error && !error.message?.includes('already exists')) return undefined
    return publicUrl()
  } catch {
    return undefined
  }
}
