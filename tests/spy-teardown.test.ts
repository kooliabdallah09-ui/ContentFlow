import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({ row: vi.fn(), teardown: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/spy/analyze', () => ({ findPatterns: vi.fn(), teardown: m.teardown }))
vi.mock('@/lib/spy/auth', () => ({
  spyAuth: async () => {
    const q = { select: () => q, eq: () => q, update: () => q, maybeSingle: m.row, then: (f: (v: object) => void) => f({ error: null }) }
    return { ok: true, userId: 'u', db: { rpc: m.rpc, from: () => q } }
  },
}))
import { POST } from '@/app/api/spy/teardown/route'

const key = 'instagram:abc'
const stored = {
  key, platform: 'instagram', externalId: 'abc', url: 'https://www.instagram.com/reel/abc', author: 'real', authorFollowers: 1000, caption: 'real caption',
  thumb: 'https://cdn.example/real.jpg', videoUrl: 'https://cdn.example/real.mp4', postedAt: '2026-12-10T00:00:00Z', durationSec: 10,
  metrics: { views: 9000, likes: 5, comments: 1, shares: 1, saves: 1 }, ad: null, isAd: false, transcriptUrl: null, hashtags: [], source: 'apify',
}
const send = (body: unknown) => POST(new NextRequest('http://localhost/api/spy/teardown', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.rpc.mockResolvedValue({ data: [{ new_balance: 1, new_pack_credits: 0, pack_spent: 0 }], error: null })
  m.row.mockResolvedValue({ data: { data: stored, snapshots: [], last_seen_at: '2026-12-12T00:00:00Z' }, error: null })
  m.teardown.mockResolvedValue({ hook: 'h' })
})

describe('spy breakdown route', () => {
  it('uses the stored video, never links sent by the browser', async () => {
    const evil = { ...stored, thumb: 'http://169.254.169.254/latest', videoUrl: 'http://localhost/x', url: 'http://evil.test', transcriptUrl: 'http://evil.test/t' }
    const res = await send({ result: { item: evil, score: 1, tags: ['Proven'], signals: {} } })
    expect(res.status).toBe(200)
    const used = m.teardown.mock.calls[0][0]
    expect(used.item).toEqual(stored)
    expect(used.tags).not.toContain('Rising')
  })

  it('charges nothing for an unknown video', async () => {
    m.row.mockResolvedValue({ data: null, error: null })
    expect((await send({ key })).status).toBe(404)
    expect(m.rpc).not.toHaveBeenCalled()
    expect(m.teardown).not.toHaveBeenCalled()
  })

  it('charges nothing when the database is down', async () => {
    m.row.mockResolvedValue({ data: null, error: { message: 'down' } })
    expect((await send({ key })).status).toBe(503)
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it('rejects a bad key', async () => {
    for (const body of [null, {}, { key: 5 }, { key: 'http://x' }]) expect((await send(body)).status).toBe(400)
  })

  it('gives the 5 credits back when the breakdown fails', async () => {
    m.teardown.mockRejectedValue(new Error('down'))
    expect((await send({ key })).status).toBe(500)
    expect(m.rpc.mock.calls.map(c => [c[0], c[1].p_amount])).toEqual([['spend_credits', 5], ['add_credits', 5]])
  })
})
