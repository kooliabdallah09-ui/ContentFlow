// One paid Spy scan, start to finish, in one server call:
//   plan -> platforms in parallel -> patterns + breakdown of #1
// It is a single call so it can be charged once: separate endpoints would let
// a browser repeat the expensive steps after paying for one scan.
//
// The caller charges SPY_SCAN_CR first. Refunds made here:
//   nothing found anywhere        everything
//   a platform failed             that platform's share
//   the breakdown of #1 failed    SPY_BREAKDOWN_CR

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Charge } from '@/lib/deduct-credits'
import { findPatterns, teardown } from './analyze'
import { makePlan } from './plan'
import { platformShare, SPY_BREAKDOWN_CR, SPY_SCAN_CR } from './pricing'
import { keepRelevant } from './relevance'
import { collapseBrands, mixPlatforms, queryKey, rank } from './score'
import { fetchInstagram, fetchMeta, fetchTikTok } from './sources'
import { cachedScan, cachedTeardowns, getTeardown, previousSnapshots, saveItems, saveScan, saveTeardown } from './store'
import type { SpyPatterns, SpyPlan, SpyPlatform, SpyProduct, SpyRanked, SpySourceStatus, SpyTeardown } from './types'

const MAX_RESULTS = 40
// Per term, on Apify: TikTok 3 x 15 (~$0.23), Reels 2 x 20 (~$0.07), Meta 2 x 15 (~$0.17).
const PER_TERM: Record<SpyPlatform, number> = { tiktok: 15, instagram: 20, meta: 15 }
// The route is killed at 300s, which would skip refunds. Stop waiting before.
const BUDGET_MS = 280_000

export interface PlatformResult { results: SpyRanked[]; source: SpySourceStatus | null; cached: boolean; createdAt: string }

// What the browser receives, one JSON object per line, as each part lands.
export type ScanEvent =
  | { type: 'plan'; plan: SpyPlan }
  | ({ type: 'platform'; platform: SpyPlatform } & PlatformResult)
  | { type: 'platformError'; platform: SpyPlatform; error: string }
  | { type: 'patterns'; patterns: SpyPatterns | null }
  | { type: 'breakdown'; key: string; teardown: SpyTeardown | null }
  | { type: 'done'; charged: number; refunded: number }

export interface ScanInput {
  keywords: string[]
  platforms: SpyPlatform[]
  country: string
  product: SpyProduct | null
  force: boolean
}

async function scanPlatform(
  db: SupabaseClient, userId: string, platform: SpyPlatform, plan: SpyPlan, niche: string[], country: string, force: boolean,
): Promise<PlatformResult> {
  const terms = platform === 'tiktok' ? plan.hashtags : platform === 'instagram' ? plan.reelSearches : plan.metaTerms
  // The niche is part of the key: the relevance filter depends on it.
  const key = `${queryKey(terms, [platform], country)}|${[...niche].sort().join(',')}`
  if (!force) {
    const hit = await cachedScan(db, key)
    if (hit?.results.length) return { results: hit.results, source: hit.sources[platform] ?? null, cached: true, createdAt: hit.createdAt }
  }

  const started = Date.now()
  let items, via
  if (platform === 'tiktok') {
    const r = await fetchTikTok(terms, plan.reelSearches, country, PER_TERM.tiktok)
    items = r.items
    via = r.via
  } else if (platform === 'instagram') {
    items = await fetchInstagram(terms, PER_TERM.instagram)
    via = 'Apify Instagram search'
  } else {
    const r = await fetchMeta(terms, country, PER_TERM.meta)
    items = r.items
    via = r.via
  }
  const checked = await keepRelevant(items, niche)
  items = checked.items
  const source: SpySourceStatus = { ok: true, count: items.length, dropped: checked.dropped, via }
  const now = new Date()
  if (!items.length) return { results: [], source, cached: false, createdAt: now.toISOString() }

  // Previous snapshots BEFORE saving today's, or measured growth would be 0.
  const prev = await previousSnapshots(db, items.map(i => i.key))
  const ranked = collapseBrands(rank(items, now.getTime(), prev)).slice(0, MAX_RESULTS)
  await saveItems(db, items, now)
  const tds = await cachedTeardowns(db, ranked.map(r => r.item.key))
  for (const r of ranked) r.teardown = tds.get(r.item.key) ?? null
  const saved = await saveScan(db, userId, key, { keywords: terms, platforms: [platform], country }, ranked, null, { [platform]: source })
  console.log(`[spy] ${platform} "${key}" ${items.length} items via ${via} in ${Math.round((Date.now() - started) / 1000)}s`)
  return { results: ranked, source, cached: false, createdAt: saved?.created_at ?? now.toISOString() }
}

// The breakdown for one video. Product advice is personal, so only
// product-less breakdowns are saved and reused.
export async function savedBreakdown(db: SupabaseClient, r: SpyRanked, product: SpyProduct | null): Promise<SpyTeardown | null> {
  if (product) return null
  const hit = await getTeardown(db, r.item.key)
  return hit && (hit.deep || r.item.platform !== 'tiktok') ? hit : null
}

export async function newBreakdown(db: SupabaseClient, r: SpyRanked, product: SpyProduct | null): Promise<SpyTeardown> {
  const td = await teardown(r, { deep: true, product })
  if (!product) await saveTeardown(db, r.item.key, td)
  return td
}

function within<T>(work: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Took too long')), Math.max(0, deadline - Date.now()))
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export async function runScan(
  db: SupabaseClient, userId: string, input: ScanInput, charge: Charge, emit: (e: ScanEvent) => void, budgetMs = BUDGET_MS,
): Promise<void> {
  const deadline = Date.now() + budgetMs
  let refunded = 0
  const refund = async (amount: number) => {
    try {
      await charge.refund(amount)
      refunded += amount
    } catch (e) {
      // Logged loudly so it can be put right by hand; the results still stand.
      console.error(`[credits] SPY REFUND FAILED for ${userId} (${amount} cr):`, e)
    }
  }

  const plan = await within(makePlan(input.keywords, input.country), deadline)
  emit({ type: 'plan', plan })

  let all: SpyRanked[] = []
  let failed = 0
  await Promise.all(input.platforms.map(async platform => {
    try {
      const got = await within(scanPlatform(db, userId, platform, plan, input.keywords, input.country, input.force), deadline)
      all = [...all, ...got.results]
      emit({ type: 'platform', platform, ...got })
    } catch (e) {
      failed++
      const error = e instanceof Error ? e.message : 'Failed'
      console.error(`[spy] ${platform} failed:`, error)
      emit({ type: 'platformError', platform, error: error.slice(0, 300) })
    }
  }))

  if (!all.length) {
    await refund(SPY_SCAN_CR)
    emit({ type: 'done', charged: SPY_SCAN_CR, refunded })
    return
  }
  if (failed) await refund(failed * platformShare(input.platforms.length))

  all = mixPlatforms(all)
  const first = all[0]
  await Promise.all([
    within(findPatterns(all.slice(0, 12), input.keywords, input.product), deadline)
      .catch(e => { console.error('[spy] patterns failed:', e); return null })
      .then(patterns => emit({ type: 'patterns', patterns })),
    within((async () => await savedBreakdown(db, first, input.product) ?? await newBreakdown(db, first, input.product))(), deadline)
      .catch(async e => {
        console.error('[spy] breakdown of #1 failed:', e)
        await refund(SPY_BREAKDOWN_CR)
        return null
      })
      .then(td => emit({ type: 'breakdown', key: first.item.key, teardown: td })),
  ])
  emit({ type: 'done', charged: SPY_SCAN_CR, refunded })
}
