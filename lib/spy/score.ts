// Ranking for the Spy. Pure functions, no I/O, so they are unit-tested.
//
// TikTok — what makes a video worth copying is speed and reach beyond the
// creator's audience, not raw views (big accounts always get views):
//   viewsPerHour  views / hours since posting, or the measured growth between
//                 two scans when we have seen the video before
//   engagement    (likes + 2·comments + 3·shares + 2·saves) / views
//   outlier       views / followers: a small account with huge views = breakout
//   paid reach    many views, almost no likes: pushed far down (looksPaid)
//   reach         log views, so a 5K-view video with great ratios can't beat
//                 a 1.5M one (seen in the first real scan)
// Videos older than FRESH_DAYS are tagged Evergreen, scored at 60% and listed
// after every fresh video.
// Meta ads — brands stop paying for ads that don't sell, so:
//   daysRunning   longer = proven
//   variants      many copies of one creative = the brand is scaling it
//   impressions   Ad Library's own ranking, when given
// Each signal becomes a percentile within its platform's batch, so one
// freak number can't swamp the others, then a weighted sum gives 0-100.

import type { SpyItem, SpyRanked, SpySignals, SpyTag } from './types'

export interface Snapshot { t: string; views: number | null; likes: number | null; comments: number | null; shares: number | null }

const HOUR = 3_600_000
const DAY = 24 * HOUR
// Also the age limit of the searches (sources.ts), so Evergreen only shows up
// when a fallback source was used.
export const FRESH_DAYS: Record<'tiktok' | 'instagram', number> = { tiktok: 92, instagram: 182 }
const SAVES_MIN = 0.03 // TikTok saves/views; ~1% is ordinary, 3%+ is "people keep this"

const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function signalsFor(item: SpyItem, now: number, prev?: Snapshot | null): SpySignals {
  if (item.platform === 'meta') {
    const start = item.ad?.startedAt ? Date.parse(item.ad.startedAt) : NaN
    const end = item.ad?.endedAt ? Date.parse(item.ad.endedAt) : now
    const daysRunning = Number.isFinite(start) ? Math.max(0, Math.floor((Math.min(end, now) - start) / DAY)) : null
    return { ageHours: null, viewsPerHour: null, measured: false, engagement: null, outlier: null, daysRunning }
  }

  const posted = item.postedAt ? Date.parse(item.postedAt) : NaN
  // Floor at 6h: a 40-minute-old post with 3K views isn't "4K views/hour" yet.
  const ageHours = Number.isFinite(posted) ? Math.max(6, (now - posted) / HOUR) : null
  const views = item.metrics.views

  let viewsPerHour: number | null = views != null && ageHours ? views / ageHours : null
  let measured = false
  // Real growth beats the since-posting average (which flatters old videos
  // that peaked long ago). Need at least an hour between snapshots.
  if (prev && prev.views != null && views != null) {
    const dh = (now - Date.parse(prev.t)) / HOUR
    if (dh >= 1 && views >= prev.views) {
      viewsPerHour = (views - prev.views) / dh
      measured = true
    }
  }

  // No like count (hidden on Instagram) means no fair engagement rate.
  const engagement = views && views > 0 && item.metrics.likes != null
    ? (n(item.metrics.likes) + (isLinkBait(item.caption) ? 0 : 2 * n(item.metrics.comments)) + 3 * n(item.metrics.shares) + 2 * n(item.metrics.saves)) / views
    : null
  const outlier = views != null && item.authorFollowers != null ? views / Math.max(item.authorFollowers, 1000) : null

  return { ageHours, viewsPerHour, measured, engagement, outlier, daysRunning: null }
}

// Fraction of values strictly below v, ties counted half (0..1).
function percentile(values: number[], v: number): number {
  if (values.length <= 1) return 1
  let below = 0, equal = 0
  for (const x of values) { if (x < v) below++; else if (x === v) equal++ }
  return (below + (equal - 1) / 2) / (values.length - 1)
}

const log = (v: number | null) => (v == null ? null : Math.log10(Math.max(v, 0) + 1))

function weighted(parts: Array<[number | null, number[], number]>): number {
  let sum = 0, w = 0
  for (const [v, all, weight] of parts) {
    if (v == null || all.length === 0) continue
    sum += percentile(all, v) * weight
    w += weight
  }
  return w ? Math.round((sum / w) * 100) : 0
}

const isEvergreen = (i: SpyItem, s: SpySignals) => i.platform !== 'meta' && (s.ageHours ?? 0) > FRESH_DAYS[i.platform] * 24

// Real hits get liked by 3-20% of viewers. Plenty of views with almost no likes
// is what a promoted product clip looks like (18M views, 0.2% liked, in a real
// scan), and those must not top a list of what people enjoy.
export const looksPaid = (i: SpyItem) =>
  i.platform !== 'meta' && i.metrics.likes != null && (i.metrics.views ?? 0) >= 50_000 && i.metrics.likes / (i.metrics.views ?? 1) < 0.012

// "Comment LINK and I'll DM you": affiliate pages buying comments. Their
// comment counts say nothing, and there is rarely an idea in the video.
export const isLinkBait = (caption: string) =>
  /\bcomment\b.{0,30}\b(links?|shop|details|price|dm)\b|\bcomment\b\s*(me\s+|us\s+)?[“”"'‘’~*]|\bdm\b.{0,15}\b(to|for) (order|price|buy)\b/i.test(caption)

// Gone when enough other videos are left, else last.
export function withoutBait(ranked: SpyRanked[], enough = 10): SpyRanked[] {
  const bait = (r: SpyRanked) => r.item.platform !== 'meta' && isLinkBait(r.item.caption)
  const clean = ranked.filter(r => !bait(r))
  return clean.length >= enough ? clean : [...clean, ...ranked.filter(bait).map(r => ({ ...r, score: Math.round(r.score * 0.5) }))]
}

function organicTags(item: SpyItem, s: SpySignals, vphTop: number, savesTop: number): SpyTag[] {
  const tags: SpyTag[] = []
  if (isEvergreen(item, s)) tags.push('Evergreen')
  else {
    if ((s.outlier ?? 0) >= 10 && (s.ageHours ?? Infinity) <= 14 * 24) tags.push('Breakout')
    if ((s.viewsPerHour ?? 0) > 0 && (s.viewsPerHour ?? 0) >= vphTop) tags.push('Rising')
  }
  const views = item.metrics.views ?? 0
  const saves = views > 0 ? n(item.metrics.saves) / views : 0
  if (saves >= SAVES_MIN && saves >= savesTop) tags.push('High saves')
  if (item.isAd) tags.push('Sponsored')
  return tags
}

function metaTags(item: SpyItem, s: SpySignals): SpyTag[] {
  const days = s.daysRunning ?? 0
  const tags: SpyTag[] = []
  if (item.ad?.active && days >= 30) tags.push('Proven')
  if ((item.ad?.variants ?? 0) >= 3 && days >= 7) tags.push('Scaling')
  if (days < 7) tags.push('Testing')
  return tags
}

function impressionsRank(text: string | null): number | null {
  if (!text) return null
  // "1M-5M", ">1M", "100K-500K": take the lower bound as a number.
  const m = text.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i)
  if (!m) return null
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase() as 'K' | 'M' | 'B'] ?? 1
  return parseFloat(m[1]) * mult
}

export function rank(
  items: SpyItem[],
  now: number,
  prevSnapshots: Map<string, Snapshot | null> = new Map(),
): SpyRanked[] {
  const meta = items.filter(i => i.platform === 'meta')
  const out: SpyRanked[] = []

  // Organic video: each platform is its own batch, same signals.
  for (const pf of ['tiktok', 'instagram'] as const) {
    const organic = items.filter(i => i.platform === pf)
    if (!organic.length) continue
    const sig = organic.map(i => signalsFor(i, now, prevSnapshots.get(i.key)))
    const vph = sig.map(s => log(s.viewsPerHour)).filter((v): v is number => v != null)
    const eng = sig.map(s => s.engagement).filter((v): v is number => v != null)
    const out_ = sig.map(s => log(s.outlier)).filter((v): v is number => v != null)
    // Top 20% by speed earns "Rising".
    const reach = organic.map(i => log(i.metrics.views)).filter((v): v is number => v != null)
    const top20 = (vals: number[]) => { const s = [...vals].sort((a, b) => b - a); return s[Math.max(0, Math.ceil(s.length * 0.2) - 1)] ?? Infinity }
    const vphTop = top20(sig.filter((s, i) => !isEvergreen(organic[i], s)).map(s => s.viewsPerHour ?? 0))
    const savesTop = top20(organic.map(i => (i.metrics.views ? n(i.metrics.saves) / i.metrics.views : 0)))
    organic.forEach((item, i) => {
      const s = sig[i]
      const base = weighted([
        [log(s.viewsPerHour), vph, 0.25],
        [s.outlier == null ? null : log(s.outlier), out_, 0.20],
        [log(item.metrics.views), reach, 0.25],
        [s.engagement, eng, 0.30],
      ])
      const score = Math.round(base * (isEvergreen(item, s) ? 0.6 : 1) * (looksPaid(item) ? 0.4 : 1))
      out.push({ item, score, tags: organicTags(item, s, vphTop, savesTop), signals: s })
    })
  }

  if (meta.length) {
    const sig = meta.map(i => signalsFor(i, now))
    const days = sig.map(s => s.daysRunning).filter((v): v is number => v != null)
    const vars = meta.map(i => i.ad?.variants ?? null).filter((v): v is number => v != null)
    const imps = meta.map(i => impressionsRank(i.ad?.impressionsText ?? null)).filter((v): v is number => v != null)
    meta.forEach((item, i) => {
      const s = sig[i]
      // A stopped ad is history, not a live signal: halve it.
      const live = item.ad?.active === false ? 0.5 : 1
      const score = Math.round(live * weighted([
        [s.daysRunning, days, 0.6],
        [item.ad?.variants ?? null, vars, 0.25],
        [impressionsRank(item.ad?.impressionsText ?? null), imps, 0.15],
      ]))
      out.push({ item, score, tags: metaTags(item, s), signals: s })
    })
  }

  // Fresh first, always: the hashtag feed is mostly years-old mega-hits that
  // would otherwise bury this month's trends. Evergreen follows, by score.
  const old = (r: SpyRanked) => (r.tags.includes('Evergreen') ? 1 : 0)
  return out.sort((a, b) => old(a) - old(b) || b.score - a.score)
}

// Mixed list for the "All" tab. Scores are percentiles within a platform, so
// they can't be compared across platforms; take turns instead, organic first,
// so ads never crowd out normal videos. Fresh before Evergreen.
// Creators post the same video on TikTok and Instagram: keep the better one.
function dropReposts(ranked: SpyRanked[]): SpyRanked[] {
  const seen = new Set<string>()
  return [...ranked].sort((a, b) => b.score - a.score).filter(r => {
    const text = r.item.caption.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 50)
    if (r.item.platform === 'meta' || text.length < 25) return true
    if (seen.has(text)) return false
    seen.add(text)
    return true
  })
}

export function mixPlatforms(all: SpyRanked[]): SpyRanked[] {
  const rs = dropReposts(all)
  const turns = (list: SpyRanked[]) => {
    const queues = (['tiktok', 'instagram', 'meta'] as const)
      .map(p => list.filter(r => r.item.platform === p).sort((a, b) => b.score - a.score))
    const out: SpyRanked[] = []
    for (let i = 0; out.length < list.length; i++) for (const q of queues) if (q[i]) out.push(q[i])
    return out
  }
  const old = (r: SpyRanked) => r.tags.includes('Evergreen')
  return [...turns(rs.filter(r => !old(r))), ...turns(rs.filter(old))]
}

// One card per Meta brand: keep its best ad and count the rest. A brand
// running 6 ads on the same niche is scaling, which is itself the signal
// (first real scan: Fincut x6, Le Garde-Temps x6 filled the list).
export function collapseBrands(ranked: SpyRanked[]): SpyRanked[] {
  const counts = new Map<string, number>()
  for (const r of ranked) if (r.item.platform === 'meta') counts.set(r.item.author, (counts.get(r.item.author) ?? 0) + 1)
  const seen = new Set<string>()
  const out: SpyRanked[] = []
  for (const r of ranked) {
    if (r.item.platform !== 'meta') { out.push(r); continue }
    if (seen.has(r.item.author)) continue
    seen.add(r.item.author)
    const n = counts.get(r.item.author) ?? 1
    const tags = n >= 3 && !r.tags.includes('Scaling') ? [...r.tags, 'Scaling' as const] : r.tags
    out.push({ ...r, tags, signals: { ...r.signals, brandAds: n } })
  }
  return out
}

// One creator can't fill the list.
export function limitCreators(ranked: SpyRanked[], max = 2): SpyRanked[] {
  const seen = new Map<string, number>()
  return ranked.filter(r => {
    if (r.item.platform === 'meta') return true
    const c = (seen.get(r.item.author) ?? 0) + 1
    seen.set(r.item.author, c)
    return c <= max
  })
}

// Normalize keywords so "Skincare, serum" and "serum,skincare " share a cache key.
export function queryKey(keywords: string[], platforms: string[], country: string): string {
  const k = [...new Set(keywords.map(w => w.trim().toLowerCase()).filter(Boolean))].sort().join(',')
  return `${k}|${[...platforms].sort().join(',')}|${country.toUpperCase()}`
}
