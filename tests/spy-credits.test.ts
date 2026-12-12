import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SpyItem, SpyRanked, SpyTeardown } from '@/lib/spy/types'

const m = vi.hoisted(() => ({ tiktok: vi.fn(), instagram: vi.fn(), meta: vi.fn(), patterns: vi.fn(), teardown: vi.fn(), cached: vi.fn(), plan: vi.fn(), saveScan: vi.fn() }))
vi.mock('@/lib/spy/plan', () => ({ makePlan: m.plan }))
vi.mock('@/lib/spy/judge', () => ({ judge: async (ranked: SpyRanked[]) => ranked }))
vi.mock('@/lib/spy/analyze', () => ({ findPatterns: m.patterns, teardown: m.teardown }))
vi.mock('@/lib/spy/sources', () => ({ fetchTikTok: m.tiktok, fetchInstagram: m.instagram, fetchMeta: m.meta }))
vi.mock('@/lib/spy/store', () => ({
  cachedScan: m.cached, cachedTeardowns: async () => new Map(), getTeardown: async () => null,
  previousSnapshots: async () => new Map(), saveItems: async () => {}, saveScan: m.saveScan, saveTeardown: async () => {},
}))

import { chargeCredits, type Charge } from '@/lib/deduct-credits'
import { runScan, type ScanEvent } from '@/lib/spy/scan'

// A tiny stand-in for the spend_credits / add_credits database functions.
function bank(balance: number) {
  const b = { balance }
  const db = {
    rpc: async (name: string, a: { p_amount: number }) => {
      if (name === 'spend_credits') {
        if (b.balance < a.p_amount) return { data: null, error: { message: `insufficient_credits: balance=${b.balance} needed=${a.p_amount}` } }
        b.balance -= a.p_amount
      } else b.balance += a.p_amount
      return { data: [{ new_balance: b.balance, new_pack_credits: 0, pack_spent: 0 }], error: null }
    },
  } as unknown as SupabaseClient
  return { b, db }
}

const video = (platform: 'tiktok' | 'instagram', id: string): SpyItem => ({
  key: `${platform}:${id}`, platform, externalId: id, url: null, author: id, authorFollowers: 1000, caption: 't-shirt', thumb: null, videoUrl: null,
  postedAt: new Date(Date.now() - 48 * 3_600_000).toISOString(), durationSec: 10,
  metrics: { views: 50_000, likes: 500, comments: 5, shares: 5, saves: 5 }, ad: null, isAd: false, transcriptUrl: null, hashtags: [], source: 'apify',
})

const savedScan = (id: string, terms: string[]) => ({
  id, query: { keywords: terms, platforms: [], country: 'FR' }, createdAt: new Date().toISOString(), cached: true, patterns: null, sources: {},
  results: [{ item: video('tiktok', id), score: 50, tags: [], signals: { ageHours: 48, viewsPerHour: 1, measured: false, engagement: null, outlier: null, daysRunning: null } }],
})

async function scan(opts: { budget?: number; force?: boolean } = {}) {
  const { b, db } = bank(100)
  const charge = await chargeCredits(db, 'u', 25) as Charge
  const events: ScanEvent[] = []
  await runScan(db, 'u', { keywords: ['t shirts'], platforms: ['tiktok', 'instagram', 'meta'], country: 'FR', product: null, force: !!opts.force }, charge, e => events.push(e), opts.budget)
  charge.commit()
  return { balance: b.balance, events, done: events.at(-1) }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.cached.mockResolvedValue(null); m.saveScan.mockResolvedValue(null)
  m.plan.mockImplementation(async () => ({ tiktokSearches: ['t shirt'], hashtags: ['tshirt'], reelSearches: ['t shirt'], metaTerms: ['t-shirt'] }))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  m.tiktok.mockResolvedValue({ items: [video('tiktok', 'a')], via: 'x' })
  m.instagram.mockResolvedValue([video('instagram', 'b')])
  m.meta.mockResolvedValue({ items: [], via: 'x' })
  m.patterns.mockResolvedValue(null)
  m.teardown.mockResolvedValue({ hook: 'h' } as SpyTeardown)
})

describe('spy credits', () => {
  it('charges 25 for a scan, with the breakdown of #1 included', async () => {
    const r = await scan()
    expect(r.balance).toBe(75)
    expect(r.events.find(e => e.type === 'breakdown')).toMatchObject({ key: 'tiktok:a', teardown: { hook: 'h' } })
    expect(m.teardown).toHaveBeenCalled()
  })

  it('gives everything back when nothing is found', async () => {
    m.tiktok.mockResolvedValue({ items: [], via: 'x' }); m.instagram.mockRejectedValue(new Error('down'))
    const r = await scan()
    expect(r.balance).toBe(100)
    expect(r.done).toMatchObject({ charged: 25, refunded: 25 })
  })

  it('gives back the share of a platform that failed', async () => {
    m.meta.mockRejectedValue(new Error('down'))
    expect((await scan()).balance).toBe(83)
  })

  it('gives back 5 when the included breakdown fails', async () => {
    m.teardown.mockRejectedValue(new Error('down'))
    const r = await scan()
    expect(r.balance).toBe(80)
    expect(r.done).toMatchObject({ refunded: 5 })
  })

  it('charges 5 when every platform comes from a saved scan, with no data bought', async () => {
    m.cached.mockImplementation(async (_db: unknown, key: string) => savedScan(key.split('|')[1], ['saved term']))
    const r = await scan()
    expect(r.balance).toBe(95)
    expect(r.done).toMatchObject({ charged: 25, refunded: 0, saved: 20 })
    for (const f of [m.plan, m.tiktok, m.instagram, m.meta]) expect(f).not.toHaveBeenCalled()
    expect(r.events[0]).toMatchObject({ type: 'plan', plan: { tiktokSearches: ['saved term'], metaTerms: ['saved term'] } })
  })

  it('discounts only the platforms that were saved', async () => {
    m.cached.mockImplementation(async (_db: unknown, key: string) => key.includes('|tiktok|') ? savedScan('s', ['x']) : null)
    const r = await scan()
    expect(r.balance).toBe(81)
    expect(m.tiktok).not.toHaveBeenCalled()
    expect(m.instagram).toHaveBeenCalled()
  })

  it('never gives back more than was paid', async () => {
    m.cached.mockImplementation(async (_db: unknown, key: string) => key.includes('|tiktok|') ? null : savedScan('s', ['x']))
    m.tiktok.mockRejectedValue(new Error('down')); m.teardown.mockRejectedValue(new Error('down'))
    const r = await scan()
    expect(r.balance).toBeLessThanOrEqual(100)
    expect(r.balance).toBe(100)
  })

  it('a rescan ignores saved results and costs the full price', async () => {
    m.cached.mockImplementation(async () => savedScan('s', ['x']))
    expect((await scan({ force: true })).balance).toBe(75)
    expect(m.tiktok).toHaveBeenCalled()
  })

  it('looks up and saves a scan under the typed words, not the terms Claude picked', async () => {
    await scan()
    const looked = m.cached.mock.calls.map(c => c[1]).sort()
    expect(looked).toEqual(['t shirts|instagram|FR|2', 't shirts|meta|FR|2', 't shirts|tiktok|FR|2'])
    for (const c of m.saveScan.mock.calls) expect(looked).toContain(c[2])
    expect(m.saveScan).toHaveBeenCalled()
  })

  it('stops waiting before the server limit and refunds', async () => {
    m.tiktok.mockReturnValue(new Promise(() => {})); m.instagram.mockReturnValue(new Promise(() => {})); m.meta.mockReturnValue(new Promise(() => {}))
    expect((await scan({ budget: 30 })).balance).toBe(100)
  })

  it('refuses a scan when the balance is too low, taking nothing', async () => {
    const { b, db } = bank(10)
    expect(await chargeCredits(db, 'u', 25)).toMatchObject({ ok: false, balance: 10 })
    expect(b.balance).toBe(10)
  })
})
