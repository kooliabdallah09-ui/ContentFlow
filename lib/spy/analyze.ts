// The Spy's two Claude jobs:
//   patterns  — one call over the top results: what formats/hooks are winning
//               right now, with the videos that prove it. Cheap (text only).
//   teardown  — one call per video, on demand, cached per item: cover image +
//               transcript + caption + numbers -> hook, script beats, why it
//               works, and a remake prompt in the watchlist teardown shape.

import Anthropic from '@anthropic-ai/sdk'
import { SMART } from '@/lib/ai-models'
import { transcribeAudioUrl } from '@/lib/scribe'
import { fetchTikTokDeep, fetchTranscript, type TikTokDeep } from './sources'
import { clip } from './text'
import { describeOnScreen } from '@/lib/on-screen-text'
import { watchVideo } from './watch'
import type { SpyPatterns, SpyProduct, SpyRanked, SpyTeardown } from './types'

const productLine = (p?: SpyProduct | null) =>
  p ? `The brand sells: ${p.name}${p.category ? ` (${p.category})` : ''}${p.description ? ` — ${clip(p.description, 300)}` : ''}` : ''

let client: Anthropic | null = null
function claude() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set')
  return (client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }))
}

function jsonFrom(text: string): unknown {
  const s = text.indexOf('{'), e = text.lastIndexOf('}')
  if (s < 0 || e <= s) throw new Error('No JSON in model reply')
  return JSON.parse(text.slice(s, e + 1))
}

const textOf = (msg: Anthropic.Message) =>
  msg.content.map(b => (b.type === 'text' ? b.text : '')).join('')

const fmt = (v: number | null | undefined) =>
  v == null ? '?' : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(Math.round(v))

function describe(r: SpyRanked): string {
  const i = r.item
  if (i.platform === 'meta') {
    return `Meta ad by ${i.author}; running ${r.signals.daysRunning ?? '?'} days; ${i.ad?.variants ?? '?'} variants; ${i.ad?.active ? 'still live' : 'stopped'}`
  }
  return `${i.platform === 'instagram' ? 'Instagram Reel' : 'TikTok'} by @${i.author} (${fmt(i.authorFollowers)} followers); ${fmt(i.metrics.views)} views, ${fmt(i.metrics.likes)} likes, ${fmt(i.metrics.comments)} comments, ${fmt(i.metrics.shares)} shares, ${fmt(i.metrics.saves)} saves; ${fmt(r.signals.viewsPerHour)} views/hour${r.signals.measured ? ' (measured)' : ''}; ${r.signals.ageHours ? Math.round(r.signals.ageHours / 24) : '?'} days old; ${i.durationSec ?? '?'}s`
}

export async function findPatterns(ranked: SpyRanked[], keywords: string[], product?: SpyProduct | null): Promise<SpyPatterns | null> {
  const top = ranked.slice(0, 12)
  if (top.length < 3) return null
  // Transcripts make the hooks real; fetch them in parallel, short.
  const transcripts = await Promise.all(top.map(r => fetchTranscript(r.item.transcriptUrl, 600)))
  const lines = top.map((r, i) => [
    `[${r.item.key}] score ${r.score} ${r.tags.join(', ')}`,
    describe(r),
    `Caption: ${clip(r.item.caption, 300) || '-'}`,
    r.idea?.note ? `Idea: ${r.idea.note}` : '',
    r.item.ad?.bodies.length ? `Ad copy: ${clip(r.item.ad.bodies[0], 300)}` : '',
    transcripts[i] ? `Spoken: ${transcripts[i]}` : '',
  ].filter(Boolean).join('\n'))

  const msg = await claude().messages.create({
    ...SMART,
    max_tokens: 1500,
    messages: [{
      role: 'user',
      content: `You analyse short-form video ads for a small e-commerce brand. Below are the top-ranked TikToks, Instagram Reels and Meta ads right now for: ${keywords.join(', ')}.
${productLine(product)}
Items tagged Evergreen are older hits (proven formats); the rest are recent (what is moving now). Weight what is moving now.

${lines.join('\n\n')}

Find what is actually working. Be concrete and plain (no marketing jargon). Only claim a pattern if at least 2 items show it. Reply with JSON only:
{
  "summary": "2 sentences: what is winning in this niche right now",
  "patterns": [ { "name": "short name (max 5 words)", "what": "1 sentence: what the videos do", "howToUse": "1 sentence: how ${product ? `they should use it for ${product.name}` : 'a brand should copy it'}", "examples": ["item keys from the brackets"] } ],
  "hooks": ["5 opening lines ${product ? `for ${product.name}` : 'a brand could film'}, in the style that is working, in the language most items use"]
}
3 to 5 patterns.`,
    }],
  })
  const raw = jsonFrom(textOf(msg)) as Partial<SpyPatterns>
  const valid = new Set(top.map(r => r.item.key))
  return {
    summary: String(raw.summary ?? ''),
    patterns: (raw.patterns ?? []).slice(0, 5).map(p => ({
      name: String(p.name ?? ''),
      what: String(p.what ?? ''),
      howToUse: String(p.howToUse ?? ''),
      examples: (p.examples ?? []).filter(k => valid.has(k)).slice(0, 4),
    })),
    hooks: (raw.hooks ?? []).map(String).slice(0, 5),
  }
}

export async function imageBlock(url: string | null): Promise<Anthropic.ImageBlockParam | null> {
  if (!url) return null
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 8000)
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(t)
    const type = (res.headers.get('content-type') || '').split(';')[0]
    if (!res.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length > 4_500_000) return null
    return { type: 'image', source: { type: 'base64', media_type: type as 'image/jpeg', data: buf.toString('base64') } }
  } catch {
    return null
  }
}

// Subtitles first (free). For Meta video ads with a direct file, fall back to
// speech-to-text, only for short videos.
async function transcriptFor(r: SpyRanked): Promise<string | null> {
  const subs = await fetchTranscript(r.item.transcriptUrl)
  if (subs) return subs
  if (r.item.platform !== 'tiktok' && r.item.videoUrl && (r.item.durationSec ?? 0) <= 90 && process.env.ELEVENLABS_API_KEY) {
    try {
      const t = await transcribeAudioUrl(r.item.videoUrl)
      return clip(t.text, 4000) || null
    } catch { return null }
  }
  return null
}

// Deep data for TikTok (real scene timeline + comments). Fails soft: the
// teardown still runs on cover + subtitles if Apify is slow or down.
async function deepFor(r: SpyRanked): Promise<TikTokDeep | null> {
  if (r.item.platform !== 'tiktok' || !r.item.url || !process.env.APIFY_TOKEN) return null
  try {
    return await fetchTikTokDeep(r.item.url, r.item.durationSec)
  } catch (e) {
    console.warn('[spy] deep fetch failed:', e instanceof Error ? e.message : e)
    return null
  }
}

export async function teardown(r: SpyRanked, opts: { deep?: boolean; product?: SpyProduct | null } = {}): Promise<SpyTeardown> {
  const [image, deep] = await Promise.all([imageBlock(r.item.thumb), opts.deep ? deepFor(r) : Promise.resolve(null)])
  const comments = deep?.comments.length ? deep.comments : r.item.comments ?? []
  const i = r.item
  const seen = opts.deep ? await watchVideo(deep?.videoUrl ?? i.videoUrl, i.durationSec) : null
  const transcript = deep?.transcript ?? seen?.transcript ?? await transcriptFor(r)
  const scenes = seen?.scenes.length ? seen.scenes : deep?.scenes ?? []
  const facts = [
    describe(r),
    `Tags: ${r.tags.join(', ') || '-'}`,
    `Caption: ${i.caption || '-'}`,
    i.hashtags.length ? `Hashtags: ${i.hashtags.map(h => '#' + h).join(' ')}` : '',
    i.ad?.bodies.length ? `Ad copy variants:\n- ${i.ad.bodies.join('\n- ')}` : '',
    i.ad?.linkTitle ? `Ad headline: ${i.ad.linkTitle}` : '',
    transcript ? `Transcript (spoken words): ${transcript}` : 'No transcript available.',
    scenes.length ? `Shot timeline (from watching the video):\n${scenes.map(s => `${s.t}: ${s.shot}`).join('\n')}` : '',
    seen?.onScreen ? `Text added on screen: ${describeOnScreen(seen.onScreen, i.durationSec)}` : '',
    seen?.musicMood ? `Music: ${seen.musicMood}` : '',
    comments.length ? `Top comments (likes):\n${comments.map(c => `(${c.likes}) ${c.text}`).join('\n')}` : '',
    image ? 'The image is the video cover / first frame.' : 'No image available.',
    productLine(opts.product),
  ].filter(Boolean).join('\n')

  const content: Anthropic.ContentBlockParam[] = []
  if (image) content.push(image)
  content.push({
    type: 'text',
    text: `Tear down this short-form video so a small brand can remake the format for their own product.

${facts}

Work only from what is given. ${scenes.length ? 'Base the beats and cut count on the shot timeline.' : 'Without the shot timeline, estimate beats and cuts from the transcript and keep them plausible.'} Reply with JSON only:
{
  "hook": "the opening line or visual, quoted if spoken or shown as text",
  "beats": ["4-7 beats, each 'what is shown / said' in one line"],
  "pacing": "slow | medium | fast",
  "cuts": 0,
  "musicMood": "short",
  "character": "who is on screen, one dense line",
  "scene": "where it is filmed, one dense line",
  "captionStyle": "caption | bold-white | tiktok | outline | highlight | bubble | minimal",
  "angle": "the selling angle in one line",
  "audience": "who it is for, one line",
  "whyItWorks": ["3 short reasons tied to the numbers and content"],
  "buyerQuestions": [${comments.length ? '"up to 4 questions or doubts buyers raise in the comments, in plain English, most common first: an ad should answer these"' : ''}],
  "remakeIdeas": ["2 ways to remake this ${opts.product ? `for ${opts.product.name}` : 'for a different product'}, one line each"],
  "videoPrompt": "a clean prompt for an AI video generator that recreates the format${opts.product ? ` with ${opts.product.name}` : ''} (no on-screen text, no brand names)"
}`,
  })

  const msg = await claude().messages.create({ ...SMART, max_tokens: 2000, messages: [{ role: 'user', content }] })
  const raw = jsonFrom(textOf(msg)) as Partial<SpyTeardown>
  const pacing = ['slow', 'medium', 'fast'].includes(String(raw.pacing)) ? raw.pacing as SpyTeardown['pacing'] : 'medium'
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, max) : [])
  return {
    hook: String(raw.hook ?? ''),
    beats: list(raw.beats, 8),
    pacing,
    cuts: scenes.length ? Math.max(scenes.length - 1, Math.round(Number(raw.cuts) || 0)) : Math.max(0, Math.round(Number(raw.cuts) || 0)),
    musicMood: String(raw.musicMood ?? ''),
    character: String(raw.character ?? ''),
    scene: String(raw.scene ?? ''),
    captionStyle: String(raw.captionStyle ?? 'caption'),
    videoPrompt: String(raw.videoPrompt ?? ''),
    angle: String(raw.angle ?? ''),
    audience: String(raw.audience ?? ''),
    whyItWorks: list(raw.whyItWorks, 4),
    remakeIdeas: list(raw.remakeIdeas, 3),
    buyerQuestions: comments.length ? list(raw.buyerQuestions, 4) : [],
    scenes,
    onScreen: seen?.onScreen ?? null,
    watchedBy: seen?.model,
    hadTranscript: !!transcript,
    hadImage: !!image,
    deep: scenes.length > 0 || !!deep?.comments.length,
  }
}
