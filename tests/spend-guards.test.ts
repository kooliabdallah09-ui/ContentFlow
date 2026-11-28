// Paid provider calls must never run for free: the video route charges by what
// it renders (not by what the client labels it), and uncharged image routes are
// capped.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const db = vi.hoisted(() => ({
  email: 'someone@example.com',
  credits: { balance: 0, pack_credits: 0, plan: 'free' } as Record<string, unknown>,
  allowed: true,
  rpc: [] as Array<{ name: string; key: string }>,
}))
const images = vi.hoisted(() => vi.fn(async () => { throw new Error('provider down') }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1', email: db.email } }, error: null }) },
    from: () => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'order', 'limit', 'update']) q[m] = () => q
      q.maybeSingle = async () => ({ data: db.credits, error: null })
      q.single = q.maybeSingle
      return q
    },
    rpc: async (name: string, args: { p_key?: string; p_amount?: number }) => {
      if (name === 'spend_credits') {
        const balance = Number(db.credits.balance ?? 0)
        const amount = Number(args.p_amount)
        if (balance < amount) return { data: null, error: { message: `insufficient_credits: balance=${balance} needed=${amount}` } }
        db.credits = { ...db.credits, balance: balance - amount }
        return { data: [{ new_balance: balance - amount, new_pack_credits: 0, pack_spent: 0 }], error: null }
      }
      db.rpc.push({ name, key: String(args.p_key) })
      return { data: [{ allowed: db.allowed, remaining: 0, retry_after_seconds: 3600 }], error: null }
    },
  }),
}))
vi.mock('@/lib/nanobanana', async importOriginal => ({
  ...(await importOriginal<Record<string, unknown>>()),
  generateNanoBananaImage: images,
  generateCharacterWithProduct: images,
  generateTextToImage: images,
}))

import { POST as animate } from '@/app/api/ugc/animate/route'
import { POST as brollFrames } from '@/app/api/ugc/motion-broll-frames/route'
import { POST as voxFrames } from '@/app/api/vox/frames/route'
import { reserveStartingFrames, unpaidFrameLimit, isPaidPortraitPath } from '@/lib/unpaid-renders'
import { ugcPackageCost, CHEAPEST_AD_CR } from '@/lib/ugc-pricing'
import { createClient } from '@supabase/supabase-js'

const post = (body: unknown) => new NextRequest('http://localhost/api', {
  method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body),
})

beforeEach(() => {
  db.email = 'someone@example.com'
  db.credits = { balance: 0, pack_credits: 0, plan: 'free' }
  db.allowed = true
  db.rpc = []
  images.mockClear()
})

describe('video route charges the video price whatever ugcType says', () => {
  for (const ugcType of ['image-with-voiceover', 'video-with-voiceover', 'anything', undefined]) {
    it(String(ugcType), async () => {
      db.credits = { balance: 6, pack_credits: 0 } // enough for the old 5-credit charge
      const res = await animate(post({
        ugcType, selectedFrameUrl: 'https://example.com/f.png', script: 'Hello',
        duration: 15, resolution: '720p', engine: 'seedance-2',
      }))
      expect(res.status).toBe(402)
      expect((await res.json()).error).toContain(`Need ${ugcPackageCost(15, '720p', 'seedance-2')}`)
    })
  }
})

describe('uncharged starting frames are capped', () => {
  const body = { formatKey: 'crush-test', productName: 'Mug' }

  it('refuses an account that cannot afford any video', async () => {
    db.credits = { balance: CHEAPEST_AD_CR - 1, pack_credits: 0, plan: 'free' }
    const res = await brollFrames(post(body))
    expect(res.status).toBe(402)
    expect(images).not.toHaveBeenCalled()
  })
  it('refuses once the allowance is used up', async () => {
    db.credits = { balance: 500, pack_credits: 0, plan: 'starter' }
    db.allowed = false
    const res = await brollFrames(post(body))
    expect(res.status).toBe(429)
    expect(images).not.toHaveBeenCalled()
  })
  it('gives the slot back when the request fails before any image is made', async () => {
    db.credits = { balance: 500, pack_credits: 0, plan: 'starter' }
    const res = await brollFrames(post({ formatKey: 'not-a-format' }))
    expect(res.status).toBe(400)
    expect(db.rpc.map(c => c.name)).toEqual(['check_rate_limit', 'release_rate_limit'])
  })
  it('does not limit admins', async () => {
    const slot = await reserveStartingFrames(
      createClient('x', 'y'), { id: 'a', email: 'abdallah.kooli@icloud.com' }, 999,
    )
    expect(slot.ok).toBe(true)
    expect(db.rpc).toEqual([])
  })
  it('gives bigger plans and pack buyers more room', () => {
    expect(unpaidFrameLimit('free')).toBe(5)
    expect(unpaidFrameLimit('free', 100)).toBe(10)
    expect(unpaidFrameLimit('pro')).toBeGreaterThan(unpaidFrameLimit('starter'))
    expect(unpaidFrameLimit('unknown-plan')).toBe(5)
  })
})

describe('Vox frames', () => {
  it('are refused to non-admins', async () => {
    db.credits = { balance: 5000 }
    const res = await voxFrames(post({ beats: [{}] }))
    expect(res.status).toBe(403)
    expect(images).not.toHaveBeenCalled()
  })
})

describe('a character sheet is only included with a paid portrait', () => {
  const now = 1_800_000_000_000
  const at = (ms: number, kind = 'candidate', user = 'user-1') => `influencers/${user}-${ms}-${kind}-0.png`
  it('accepts fresh create and regenerate portraits', () => {
    expect(isPaidPortraitPath(at(now - 1000), 'user-1', now)).toBe(true)
    expect(isPaidPortraitPath(at(now - 1000, 'regen'), 'user-1', now)).toBe(true)
  })
  it('rejects old, foreign and hand-uploaded files', () => {
    expect(isPaidPortraitPath(at(now - 31 * 86_400_000), 'user-1', now)).toBe(false)
    expect(isPaidPortraitPath(at(now, 'candidate', 'user-2'), 'user-1', now)).toBe(false)
    expect(isPaidPortraitPath(at(now, 'ref'), 'user-1', now)).toBe(false)
    // shapes the generic signed-upload route can produce
    expect(isPaidPortraitPath(`influencers/user-1-${now}.x-candidate-0.png`, 'user-1', now)).toBe(false)
    expect(isPaidPortraitPath(`${at(now)}/user-1-${now}.png`, 'user-1', now)).toBe(false)
  })
})
