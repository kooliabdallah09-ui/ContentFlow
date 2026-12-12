// ScrapeCreators (scrapecreators.com): TikTok and the Meta Ad Library for
// about $0.002 per call, whatever the number of results.
//
// OFF: the founder chose to stay on Apify (2026-12-12). To turn it on, set
// SPY_USE_SCRAPECREATORS=1 next to SCRAPECREATORS_API_KEY; Apify then becomes
// the fallback.
//
// Compared 2026-12-12 on "t shirts" in France:
//   Meta     same ads as Apify, 30 per call ($0.002 vs about $0.17)
//   TikTok   20 videos per hashtag call, and search can ask for the most liked
//            videos of the last months, which Apify's hashtag feed can't
//   Reels    worse (mostly under 10K views, view counts often missing), so
//            Reels stay on Apify, where a scan costs about $0.06

import { clip } from './text'
import type { SpyItem } from './types'

const BASE = 'https://api.scrapecreators.com'
const TIMEOUT_MS = 60_000

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = Record<string, any>

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export const hasScrapeCreators = () => process.env.SPY_USE_SCRAPECREATORS === '1' && !!process.env.SCRAPECREATORS_API_KEY

async function get(path: string, params: Record<string, string>): Promise<Raw> {
  const res = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
    headers: { 'x-api-key': process.env.SCRAPECREATORS_API_KEY ?? '' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const data = await res.json().catch(() => ({})) as Raw
  if (!res.ok || data.success === false) {
    throw new Error(`ScrapeCreators ${res.status}: ${String(data.message ?? data.error ?? 'failed').slice(0, 150)}`)
  }
  if (typeof data.credits_remaining === 'number' && data.credits_remaining < 500) {
    console.warn(`[spy] ScrapeCreators: ${data.credits_remaining} credits left`)
  }
  return data
}

// Several calls at once: keep what worked, fail only if everything did.
async function settle(calls: Array<Promise<Raw[]>>): Promise<Raw[]> {
  const done = await Promise.allSettled(calls)
  const ok = done.filter(d => d.status === 'fulfilled')
  const failed = done.filter(d => d.status === 'rejected')
  if (!ok.length && failed.length) throw failed[0].reason
  for (const f of failed) console.warn('[spy]', f.reason instanceof Error ? f.reason.message : f.reason)
  return ok.flatMap(d => d.value)
}

export function normalizeScTikTok(r: Raw): SpyItem | null {
  const id = str(r.aweme_id)
  if (!id || r.image_post_info) return null // photo carousels aren't video
  const author: Raw = r.author ?? {}
  const v: Raw = r.video ?? {}
  const s: Raw = r.statistics ?? {}
  const handle = str(author.unique_id) ?? 'unknown'
  // Browsers can't show HEIC, so skip those covers.
  const covers: string[] = [...(v.cover?.url_list ?? []), ...(v.origin_cover?.url_list ?? [])].filter((u: unknown): u is string => typeof u === 'string')
  const subs: Raw[] = v.cla_info?.caption_infos ?? []
  const sub = subs.find(x => x.is_original_caption) ?? subs[0]
  return {
    key: `tiktok:${id}`,
    platform: 'tiktok',
    externalId: id,
    url: `https://www.tiktok.com/@${handle}/video/${id}`,
    author: handle,
    authorFollowers: num(author.follower_count) || null, // hashtag results say 0, meaning unknown
    caption: clip(str(r.desc) ?? '', 2000),
    thumb: covers.find(u => !/\.heic/i.test(u)) ?? null,
    videoUrl: str(v.play_addr?.url_list?.[0]),
    postedAt: num(r.create_time) ? new Date(r.create_time * 1000).toISOString() : null,
    durationSec: num(v.duration) != null ? Math.round(v.duration / 1000) : null,
    metrics: { views: num(s.play_count), likes: num(s.digg_count), comments: num(s.comment_count), shares: num(s.share_count), saves: num(s.collect_count) },
    ad: null,
    isAd: !!(r.is_ads || r.is_paid_partnership || r.commerce_info?.branded_content_type),
    transcriptUrl: str(sub?.url),
    hashtags: (Array.isArray(r.cha_list) ? r.cha_list as Raw[] : []).map(c => str(c?.cha_name)).filter((h): h is string => !!h).slice(0, 12),
    source: 'scrapecreators',
  }
}

// One call per hashtag, plus two per search phrase: what is most liked over
// the last 3 months, and what is relevant this month.
export async function scTikTok(hashtags: string[], searches: string[], country: string): Promise<Array<SpyItem | null>> {
  const raw = await settle([
    ...hashtags.map(async hashtag => (await get('/v1/tiktok/search/hashtag', { hashtag, region: country })).aweme_list ?? []),
    ...searches.flatMap(query => [
      { sort_by: 'most-liked', date_posted: 'last-3-months' },
      { sort_by: 'relevance', date_posted: 'this-month' },
    ].map(async o => ((await get('/v1/tiktok/search/keyword', { query, region: country, ...o })).search_item_list ?? []).map((x: Raw) => x.aweme_info ?? x))),
  ])
  return raw.map(normalizeScTikTok)
}

export async function scTikTokComments(url: string, max = 25): Promise<Array<{ text: string; likes: number }>> {
  const list = (await get('/v1/tiktok/video/comments', { url })).comments
  return (Array.isArray(list) ? list as Raw[] : [])
    .filter(c => str(c.text))
    .map(c => ({ text: clip(String(c.text), 220), likes: num(c.digg_count) ?? 0 }))
    .sort((a, b) => b.likes - a.likes)
    .slice(0, max)
}

// Ad Library rows in the field names normalizeMetaApify already reads.
export async function scMetaRows(searches: string[], country: string): Promise<Raw[]> {
  const rows = await settle(searches.map(async query =>
    (await get('/v1/facebook/adLibrary/search/ads', { query, country, status: 'ACTIVE', media_type: 'VIDEO' })).searchResults ?? []))
  return rows.map(r => ({
    adArchiveID: r.ad_archive_id,
    pageName: r.page_name,
    startDate: r.start_date,
    endDate: r.end_date,
    isActive: r.is_active,
    collationCount: r.collation_count,
    publisherPlatform: r.publisher_platform,
    impressionsWithIndex: { impressionsText: r.impressions_with_index?.impressions_text },
    snapshot: r.snapshot,
  }))
}
