// Where Spy items come from.
//
// TikTok  — Apify "clockworks/tiktok-scraper": hashtag feeds.
//           Subtitles are requested ("only when present", no extra charge) so
//           teardowns get a transcript without paying for speech-to-text.
// Reels   — Apify "apify/instagram-hashtag-scraper" in keyword-search mode:
//           organic Instagram Reels, with view counts and a few comments.
// Meta    — the official Ad Library API when META_AD_LIBRARY_TOKEN is set (a
//           user token from an ID-verified Facebook account; the app token is
//           refused). Otherwise Apify "apify/facebook-ads-scraper" on an Ad
//           Library keyword search: active video ads, sorted by impressions.
//
// ScrapeCreators can replace Apify for TikTok and Meta, but it is switched off
// (see lib/spy/scrapecreators.ts).
//
// Every fetcher throws a short readable error; the scan route catches per
// source so one failing platform never blocks the other.

import { hasScrapeCreators, scMetaRows, scTikTok, scTikTokComments } from './scrapecreators'
import { clip } from './text'
import type { SpyItem } from './types'

const APIFY = 'https://api.apify.com/v2'
const TIKTOK_ACTOR = process.env.APIFY_SPY_TIKTOK_ACTOR || 'clockworks~tiktok-scraper'
const META_ACTOR = process.env.APIFY_SPY_META_ACTOR || 'apify~facebook-ads-scraper'
const INSTAGRAM_ACTOR = process.env.APIFY_SPY_INSTAGRAM_ACTOR || 'apify~instagram-hashtag-scraper'
const GRAPH = 'https://graph.facebook.com/v21.0'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = Record<string, any>

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => {
  const x = typeof v === 'string' ? Number(v) : v
  return typeof x === 'number' && Number.isFinite(x) ? x : null
}
// Apify actors flip between snake_case and camelCase across versions.
const pick = (o: Raw | null | undefined, ...keys: string[]) => {
  if (!o) return undefined
  for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]
  return undefined
}
const iso = (v: unknown): string | null => {
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v).toISOString()
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return new Date(v).toISOString()
  return null
}

// Run an actor and collect its dataset, keeping partial results.
// Start async, wait in 60s long-polls until done or our deadline, then read
// the dataset whatever the status: a run that timed out or stalled on retries
// has still scraped (and charged for) items, and throwing them away wastes
// money. A run still going at the deadline is aborted so it stops spending.
async function runActor(actor: string, input: unknown, deadlineSec: number): Promise<Raw[]> {
  const token = process.env.APIFY_TOKEN
  if (!token) throw new Error('APIFY_TOKEN is not set')
  const auth = { Authorization: `Bearer ${token}` }
  const deadline = Date.now() + deadlineSec * 1000

  const start = await fetch(`${APIFY}/acts/${actor}/runs?timeout=${deadlineSec + 30}&waitForFinish=${Math.min(60, deadlineSec)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify(input),
  })
  if (!start.ok) throw new Error(`Apify ${actor} ${start.status}: ${(await start.text().catch(() => '')).slice(0, 200)}`)
  let run = (await start.json()).data as Raw

  const done = (st: string) => ['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED'].includes(st)
  while (!done(run.status) && Date.now() < deadline) {
    const wait = Math.max(1, Math.min(60, Math.floor((deadline - Date.now()) / 1000)))
    const res = await fetch(`${APIFY}/actor-runs/${run.id}?waitForFinish=${wait}`, { headers: auth })
    if (res.ok) run = (await res.json()).data
  }
  if (!done(run.status)) {
    await fetch(`${APIFY}/actor-runs/${run.id}/abort?gracefully=true`, { method: 'POST', headers: auth }).catch(() => {})
    console.warn(`[spy] ${actor} hit the ${deadlineSec}s deadline, using partial results`)
  }

  const items = await fetch(`${APIFY}/datasets/${run.defaultDatasetId}/items?clean=true&format=json`, { headers: auth })
  const data = items.ok ? await items.json() : []
  const list = Array.isArray(data) ? data as Raw[] : []
  if (!list.length && run.status !== 'SUCCEEDED') throw new Error(`Apify ${actor} ${run.status.toLowerCase()} with no results`)
  return list
}

// ---------------- TikTok ----------------

export function normalizeTikTok(r: Raw): SpyItem | null {
  const id = str(r.id)
  if (!id || r.error) return null
  const vm = r.videoMeta ?? {}
  const subs: Raw[] = Array.isArray(vm.subtitleLinks) ? vm.subtitleLinks : []
  // Prefer English or the caption's language, else whatever exists.
  const sub = subs.find(s => s.language?.startsWith?.(r.textLanguage || 'en')) ?? subs.find(s => s.language?.startsWith?.('en')) ?? subs[0]
  return {
    key: `tiktok:${id}`,
    platform: 'tiktok',
    externalId: id,
    url: str(r.webVideoUrl),
    author: str(r.authorMeta?.name) ?? str(r.authorMeta?.nickName) ?? 'unknown',
    authorFollowers: num(r.authorMeta?.fans),
    caption: clip(str(r.text) ?? '', 2000),
    thumb: str(vm.originalCoverUrl) ?? str(vm.coverUrl),
    videoUrl: Array.isArray(r.mediaUrls) ? str(r.mediaUrls[0]) : null,
    postedAt: iso(r.createTimeISO ?? r.createTime),
    durationSec: num(vm.duration),
    metrics: {
      views: num(r.playCount),
      likes: num(r.diggCount),
      comments: num(r.commentCount),
      shares: num(r.shareCount),
      saves: num(r.collectCount),
    },
    ad: null,
    isAd: !!(r.isAd || r.isSponsored),
    transcriptUrl: str(sub?.downloadLink) ?? str(vm.transcriptionLink),
    hashtags: Array.isArray(r.hashtags) ? r.hashtags.map((h: Raw) => str(h?.name)).filter(Boolean).slice(0, 12) as string[] : [],
    source: 'apify',
  }
}

// Tested 2026-12-11: video *search* returned mostly hours-old, low-view,
// off-topic posts and stalled on proxy retries; the *hashtag* feed returned
// on-topic videos with real reach in ~16s for $0.10 / 20. So: hashtags, with
// the proxy in the user's country, and anything older than MAX_AGE_DAYS
// The feed mixes in hits from months or years ago. They are kept (already
// paid for, and they prove a format lasts) and ranked lower as "Evergreen".
// Videos under MIN_VIEWS aren't signal, so they are dropped.
const MIN_VIEWS = 10_000

export const toHashtag = (k: string) => k.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '')

export async function fetchTikTok(tags: string[], searches: string[], country: string, perTag = 30): Promise<{ items: SpyItem[]; via: string }> {
  const hashtags = [...new Set(tags.map(toHashtag).filter(Boolean))]
  if (!hashtags.length) return { items: [], via: '' }
  if (hasScrapeCreators()) {
    try {
      const items = dedupe(await scTikTok(hashtags, searches, country)).filter(i => (i.metrics.views ?? 0) >= MIN_VIEWS)
      return { items, via: 'ScrapeCreators TikTok' }
    } catch (e) {
      if (!process.env.APIFY_TOKEN) throw e
      console.warn('[spy] ScrapeCreators failed, using Apify:', (e as Error).message)
    }
  }
  const raw = await runActor(TIKTOK_ACTOR, {
    hashtags,
    resultsPerPage: perTag,
    downloadSubtitlesOptions: 'DOWNLOAD_SUBTITLES',
    shouldDownloadCovers: false,
    shouldDownloadVideos: false,
    proxyCountryCode: country,
  }, 150)
  const seen = new Set<string>()
  const out: SpyItem[] = []
  for (const r of raw) {
    const item = normalizeTikTok(r)
    if (!item || seen.has(item.key) || r.isSlideshow) continue
    if ((item.metrics.views ?? 0) < MIN_VIEWS) continue
    seen.add(item.key)
    out.push(item)
  }
  return { items: out, via: 'Apify TikTok hashtags' }
}

// One video in depth, for its teardown: TikTok's AI scene description (real
// shot timeline with on-screen text) + the top comments (what buyers ask and
// doubt). Tested 2026-12-11: 10s video + 20 comments = $0.026 in ~28s.
// The description is billed per second, so long videos skip it.
const DEEP_MAX_SECONDS = 90
const DEEP_COMMENTS = 25

export interface TikTokDeep {
  scenes: Array<{ t: string; shot: string }>
  comments: Array<{ text: string; likes: number }>
  transcript: string | null
  videoUrl: string | null       // signed link to the file, for Gemini to watch
}

export async function fetchTikTokDeep(url: string, durationSec: number | null): Promise<TikTokDeep> {
  const describe = (durationSec ?? 0) > 0 && (durationSec ?? 0) <= DEEP_MAX_SECONDS
  // Comments cost about $0.002 a page there, $0.03 for 25 on Apify.
  const cheapComments = hasScrapeCreators() ? await scTikTokComments(url, DEEP_COMMENTS).catch(() => null) : null
  const perPost = cheapComments ? 0 : DEEP_COMMENTS
  const raw = await runActor(TIKTOK_ACTOR, {
    postURLs: [url],
    aiVideoDescription: describe,
    commentsPerPost: perPost,
    topLevelCommentsPerPost: perPost,
    downloadSubtitlesOptions: 'DOWNLOAD_SUBTITLES',
    shouldDownloadCovers: false,
    // Search results have no file; asking for this one costs about $0.005.
    shouldDownloadVideos: true,
  }, 90).catch(e => {
    // Comments alone are still useful without the shot list.
    if (!cheapComments?.length) throw e
    return [] as Raw[]
  })
  const r = raw.find(x => x.id) ?? {}
  const vm = r.videoMeta ?? {}
  const scenes = (Array.isArray(vm.aiVideoDescription) ? vm.aiVideoDescription : [])
    .map((d: Raw) => ({ t: `${num(d.startSecond) ?? 0}–${num(d.endSecond) ?? ''}s`, shot: str(d.description) ?? '' }))
    .filter((d: { shot: string }) => d.shot)

  let comments: TikTokDeep['comments'] = cheapComments ?? []
  if (!cheapComments && str(r.commentsDatasetUrl)) {
    try {
      // Signed URL: readable without the token.
      const res = await fetch(`${r.commentsDatasetUrl}&clean=true&format=json`)
      const list = res.ok ? await res.json() as Raw[] : []
      comments = list
        .filter(c => str(c.text) && !c.repliesToId)
        .map(c => ({ text: clip(String(c.text), 220), likes: num(c.diggCount) ?? 0 }))
        .sort((a, b) => b.likes - a.likes)
        .slice(0, DEEP_COMMENTS)
    } catch { /* comments are a bonus */ }
  }

  const subs: Raw[] = Array.isArray(vm.subtitleLinks) ? vm.subtitleLinks : []
  const transcript = await fetchTranscript(str(subs[0]?.downloadLink) ?? null)
  return { scenes, comments, transcript, videoUrl: Array.isArray(r.mediaUrls) ? str(r.mediaUrls[0]) : null }
}

// ---------------- Instagram Reels ----------------

export function normalizeInstagram(r: Raw): SpyItem | null {
  const id = str(r.shortCode) ?? str(r.id)
  if (!id || r.error || r.type !== 'Video') return null
  const likes = num(r.likesCount)
  const comments = (Array.isArray(r.latestComments) ? r.latestComments as Raw[] : [])
    .filter(c => str(c?.text))
    .map(c => ({ text: clip(String(c.text), 220), likes: num(c.likesCount) ?? 0 }))
    .slice(0, 15)
  return {
    key: `instagram:${id}`,
    platform: 'instagram',
    externalId: id,
    url: str(r.url) ?? `https://www.instagram.com/reel/${id}/`,
    author: str(r.ownerUsername) ?? 'unknown',
    authorFollowers: null, // not in search results
    caption: clip(str(r.caption) ?? '', 2000),
    thumb: str(r.displayUrl),
    videoUrl: str(r.videoUrl),
    postedAt: iso(r.timestamp),
    durationSec: num(r.videoDuration),
    metrics: {
      views: num(r.videoPlayCount) ?? num(r.igPlayCount),
      likes: likes != null && likes >= 0 ? likes : null, // -1 = hidden by the creator
      comments: num(r.commentsCount),
      shares: num(r.sharesCount),
      saves: null,
    },
    ad: null,
    isAd: r.paidPartnership === true,
    transcriptUrl: null,
    hashtags: Array.isArray(r.hashtags) ? r.hashtags.map(str).filter((h): h is string => !!h).slice(0, 12) : [],
    comments,
    source: 'apify',
  }
}

// Tested 2026-12-12: keyword search gave 23/23 videos with view counts, almost
// all on topic, for $0.0026 each; hashtag pages mixed in photos and mostly
// had no view counts.
export async function fetchInstagram(searches: string[], perSearch = 20): Promise<SpyItem[]> {
  const raw = await runActor(INSTAGRAM_ACTOR, {
    hashtags: searches,
    keywordSearch: true,
    resultsType: 'reels',
    resultsLimit: perSearch,
  }, 150)
  return dedupe(raw.map(normalizeInstagram)).filter(i => (i.metrics.views ?? 0) >= MIN_VIEWS)
}

// ---------------- Meta (Apify scraper) ----------------

export function normalizeMetaApify(r: Raw): SpyItem | null {
  const id = str(r.adArchiveID ?? r.adArchiveId ?? r.adId)
  if (!id || r.error) return null
  const snap: Raw = r.snapshot ?? {}
  const cards: Raw[] = Array.isArray(snap.cards) ? snap.cards : []
  const videos: Raw[] = Array.isArray(snap.videos) ? snap.videos : []
  const images: Raw[] = Array.isArray(snap.images) ? snap.images : []
  const media = videos[0] ?? cards.find(c => pick(c, 'video_hd_url', 'videoHdUrl', 'video_sd_url', 'videoSdUrl')) ?? cards[0] ?? images[0] ?? {}
  const body = typeof snap.body === 'string' ? snap.body : str(snap.body?.text)
  const bodies = [body, ...cards.map(c => str(c.body))].filter((b): b is string => !!b && !b.includes('{{product.'))
  const startedAt = iso(r.startDate ?? r.startDateFormatted)
  const endedAt = r.isActive ? null : iso(r.endDate ?? r.endDateFormatted)
  return {
    key: `meta:${id}`,
    platform: 'meta',
    externalId: id,
    url: `https://www.facebook.com/ads/library/?id=${id}`,
    author: str(r.pageName) ?? str(snap.page_name ?? snap.pageName) ?? 'unknown',
    authorFollowers: num(pick(snap, 'page_like_count', 'pageLikeCount')),
    caption: clip(bodies[0] ?? str(snap.title) ?? '', 2000),
    thumb: str(pick(media, 'video_preview_image_url', 'videoPreviewImageUrl', 'original_image_url', 'originalImageUrl', 'resized_image_url', 'resizedImageUrl')),
    videoUrl: str(pick(media, 'video_hd_url', 'videoHdUrl', 'video_sd_url', 'videoSdUrl')),
    postedAt: startedAt,
    durationSec: null,
    metrics: { views: null, likes: null, comments: null, shares: null, saves: null },
    ad: {
      startedAt,
      endedAt,
      active: r.isActive !== false,
      variants: num(r.collationCount),
      platforms: Array.isArray(r.publisherPlatform) ? r.publisherPlatform.map(String) : [],
      impressionsText: str(r.impressionsWithIndex?.impressionsText),
      bodies: [...new Set(bodies)].slice(0, 5),
      linkTitle: str(pick(snap, 'title', 'link_description')),
      snapshotUrl: `https://www.facebook.com/ads/library/?id=${id}`,
    },
    isAd: true,
    transcriptUrl: null,
    hashtags: [],
    source: 'apify',
  }
}

async function fetchMetaApify(keywords: string[], country: string, limit: number): Promise<SpyItem[]> {
  const startUrls = keywords.map(q => ({
    url: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${encodeURIComponent(country)}&q=${encodeURIComponent(q)}&search_type=keyword_unordered&media_type=video`,
  }))
  const raw = await runActor(META_ACTOR, {
    startUrls,
    resultsLimit: limit,
    activeStatus: 'active',
    sorting: 'total_impressions',
  }, 150)
  return dedupe(raw.map(normalizeMetaApify))
}

// ---------------- Meta (official Ad Library API) ----------------

export function normalizeMetaApi(r: Raw): SpyItem | null {
  const id = str(r.id)
  if (!id) return null
  const bodies: string[] = Array.isArray(r.ad_creative_bodies) ? r.ad_creative_bodies.filter((b: unknown) => typeof b === 'string') : []
  const startedAt = iso(r.ad_delivery_start_time)
  const endedAt = iso(r.ad_delivery_stop_time)
  const reach = num(r.eu_total_reach)
  return {
    key: `meta:${id}`,
    platform: 'meta',
    externalId: id,
    url: `https://www.facebook.com/ads/library/?id=${id}`,
    author: str(r.page_name) ?? 'unknown',
    authorFollowers: null,
    caption: clip(bodies[0] ?? '', 2000),
    thumb: null, // the API gives no media, only the snapshot page
    videoUrl: null,
    postedAt: startedAt,
    durationSec: null,
    metrics: { views: reach, likes: null, comments: null, shares: null, saves: null },
    ad: {
      startedAt,
      endedAt,
      active: !endedAt || Date.parse(endedAt) > Date.now(),
      variants: null,
      platforms: Array.isArray(r.publisher_platforms) ? r.publisher_platforms.map(String) : [],
      impressionsText: reach != null ? String(reach) : null,
      bodies: [...new Set(bodies)].slice(0, 5),
      linkTitle: Array.isArray(r.ad_creative_link_titles) ? str(r.ad_creative_link_titles[0]) : null,
      snapshotUrl: str(r.ad_snapshot_url),
    },
    isAd: true,
    transcriptUrl: null,
    hashtags: [],
    source: 'meta-api',
  }
}

async function fetchMetaApi(keywords: string[], country: string, limit: number, token: string): Promise<SpyItem[]> {
  const pages = await Promise.all(keywords.map(async q => {
    const params = new URLSearchParams({
      access_token: token,
      search_terms: q,
      ad_reached_countries: JSON.stringify([country]),
      ad_active_status: 'ACTIVE',
      ad_type: 'ALL',
      media_type: 'VIDEO',
      fields: 'id,page_name,ad_delivery_start_time,ad_delivery_stop_time,ad_creative_bodies,ad_creative_link_titles,ad_snapshot_url,publisher_platforms,eu_total_reach',
      limit: String(limit),
    })
    const res = await fetch(`${GRAPH}/ads_archive?${params}`)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`Meta Ad Library: ${data?.error?.message ?? res.status}`)
    return (data.data ?? []) as Raw[]
  }))
  return dedupe(pages.flat().map(normalizeMetaApi))
}

export async function fetchMeta(keywords: string[], country: string, limit = 25): Promise<{ items: SpyItem[]; via: string }> {
  const token = process.env.META_AD_LIBRARY_TOKEN
  if (token) {
    try {
      return { items: await fetchMetaApi(keywords, country, limit, token), via: 'Meta Ad Library API' }
    } catch (e) {
      // Expired/unverified token: fall through to the scraper rather than fail.
      if (!process.env.APIFY_TOKEN) throw e
      console.warn('[spy] Meta API failed, using Apify:', (e as Error).message)
    }
  }
  if (hasScrapeCreators()) {
    try {
      return { items: dedupe((await scMetaRows(keywords, country)).map(normalizeMetaApify)).map(i => ({ ...i, source: 'scrapecreators' as const })), via: 'ScrapeCreators Ad Library' }
    } catch (e) {
      if (!process.env.APIFY_TOKEN) throw e
      console.warn('[spy] ScrapeCreators failed, using Apify:', (e as Error).message)
    }
  }
  return { items: await fetchMetaApify(keywords, country, limit), via: 'Apify Ad Library scraper' }
}

function dedupe(items: Array<SpyItem | null>): SpyItem[] {
  const seen = new Set<string>()
  return items.filter((i): i is SpyItem => {
    if (!i || seen.has(i.key)) return false
    seen.add(i.key)
    return true
  })
}

// WebVTT/SRT -> plain text. Drops timing lines, cue numbers and repeats.
export function subtitlesToText(vtt: string): string {
  const lines: string[] = []
  for (const raw of vtt.split(/\r?\n/)) {
    const l = raw.replace(/<[^>]+>/g, '').trim()
    if (!l || l === 'WEBVTT' || /^\d+$/.test(l) || l.includes('-->') || /^(NOTE|STYLE|Kind:|Language:)/.test(l)) continue
    if (lines[lines.length - 1] !== l) lines.push(l)
  }
  return lines.join(' ').replace(/\s+/g, ' ').trim()
}

export async function fetchTranscript(url: string | null, maxChars = 4000): Promise<string | null> {
  if (!url) return null
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 8000)
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(t)
    if (!res.ok) return null
    const text = subtitlesToText(await res.text())
    return text ? text.slice(0, maxChars) : null
  } catch {
    return null
  }
}
