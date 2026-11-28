// Credits are taken before paid work and handed back if it fails, through
// atomic database functions (migrations/024_atomic_credits.sql). The SQL itself
// was checked against a real Postgres, including concurrent calls; these tests
// cover the TypeScript side and a route end to end.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// A tiny in-memory stand-in for the two SQL functions.
const db = vi.hoisted(() => ({
  row: { balance: 0, pack: 0 } as { balance: number; pack: number } | null,
  calls: [] as Array<{ name: string; args: Record<string, number> }>,
  failAdd: false,
  missing: false,
}))
function rpc(name: string, args: Record<string, number>) {
  db.calls.push({ name, args })
  if (db.missing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
  const row = db.row
  if (name === 'spend_credits') {
    if (!row || row.balance < args.p_amount) {
      return { data: null, error: { message: `insufficient_credits: balance=${row?.balance ?? 0} needed=${args.p_amount}` } }
    }
    const monthly = row.balance - row.pack
    const fromPack = args.p_amount > monthly ? Math.min(row.pack, args.p_amount - Math.max(0, monthly)) : 0
    row.balance -= args.p_amount
    row.pack -= fromPack
    return { data: [{ new_balance: row.balance, new_pack_credits: row.pack, pack_spent: fromPack }], error: null }
  }
  if (name === 'add_credits') {
    if (db.failAdd || !row) return { data: null, error: { message: 'boom' } }
    row.balance += args.p_amount
    row.pack += args.p_pack_amount
    return { data: [{ new_balance: row.balance, new_pack_credits: row.pack }], error: null }
  }
  return { data: [{ allowed: true, remaining: 1, retry_after_seconds: 0 }], error: null }
}
const fake = {
  rpc: async (name: string, args: Record<string, number>) => rpc(name, args),
  auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'someone@example.com' } }, error: null }) },
  from: () => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'insert', 'update', 'order', 'limit']) q[m] = () => q
    q.maybeSingle = async () => ({ data: null, error: null })
    q.single = q.maybeSingle
    q.then = (r: (v: unknown) => void) => r({ data: null, error: null })
    return q
  },
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => fake }))
const claude = vi.hoisted(() => vi.fn())
vi.mock('@anthropic-ai/sdk', () => ({ default: class { messages = { create: claude } } }))

import { chargeCredits, deductCredits, addCredits, InsufficientCreditsError } from '@/lib/deduct-credits'
import { POST as niche } from '@/app/api/brand-launch/niche/route'
import { createClient } from '@supabase/supabase-js'

const supabase = createClient('x', 'y')
beforeEach(() => {
  db.row = { balance: 100, pack: 30 }
  db.calls = []
  db.failAdd = false
  db.missing = false
  claude.mockReset()
})

describe('chargeCredits', () => {
  it('takes the credits up front', async () => {
    const c = await chargeCredits(supabase, 'u1', 80)
    expect(c.ok).toBe(true)
    expect(db.row).toEqual({ balance: 20, pack: 20 })
  })
  it('refuses without touching the balance when it is too low', async () => {
    const c = await chargeCredits(supabase, 'u1', 101)
    expect(c).toEqual({ ok: false, balance: 100, error: 'Insufficient credits. Need 101, have 100' })
    expect(db.row).toEqual({ balance: 100, pack: 30 })
  })
  it('rollback gives everything back, pack credits to the pack', async () => {
    const c = await chargeCredits(supabase, 'u1', 80)
    if (!c.ok) throw new Error()
    await c.rollback()
    await c.rollback()
    expect(db.row).toEqual({ balance: 100, pack: 30 })
  })
  it('commit keeps the charge', async () => {
    const c = await chargeCredits(supabase, 'u1', 80)
    if (!c.ok) throw new Error()
    c.commit()
    await c.rollback()
    expect(db.row).toEqual({ balance: 20, pack: 20 })
  })
  it('partial refunds never exceed the charge', async () => {
    const c = await chargeCredits(supabase, 'u1', 80)
    if (!c.ok) throw new Error()
    await c.refund(30)
    await c.rollback()
    await c.refund(500)
    expect(db.row).toEqual({ balance: 100, pack: 30 })
  })
  it('a failed refund is logged, not thrown, and can be retried', async () => {
    const c = await chargeCredits(supabase, 'u1', 10)
    if (!c.ok) throw new Error()
    db.failAdd = true
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await c.rollback()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
    db.failAdd = false
    await c.refund(10)
    expect(db.row?.balance).toBe(100)
  })
  it('fails closed with a clear message if the migration was not run', async () => {
    db.missing = true
    await expect(chargeCredits(supabase, 'u1', 5)).rejects.toThrow('024_atomic_credits.sql')
  })
})

describe('deductCredits (admin routes) and addCredits', () => {
  it('deductCredits is atomic and throws when the balance is too low', async () => {
    await deductCredits(supabase, 'u1', 60, 999, 999)
    await expect(deductCredits(supabase, 'u1', 60)).rejects.toBeInstanceOf(InsufficientCreditsError)
    expect(db.row?.balance).toBe(40)
  })
  it('addCredits puts pack purchases in the pack pool', async () => {
    await addCredits(supabase, 'u1', 350, 350)
    expect(db.row).toEqual({ balance: 450, pack: 380 })
  })
})

describe('a route charges first and refunds when the work fails', () => {
  const req = () => new NextRequest('http://localhost/api', {
    method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ topic: 'mugs' }),
  })
  it('refunds when the model call throws', async () => {
    claude.mockRejectedValue(new Error('overloaded'))
    const res = await niche(req())
    expect(res.status).toBe(500)
    expect(db.calls.map(c => c.name)).toEqual(['spend_credits', 'add_credits'])
    expect(db.row?.balance).toBe(100)
  })
  it('keeps the charge when the work succeeds', async () => {
    claude.mockResolvedValue({ content: [{ type: 'text', text: '{"niches":["a"]}' }] })
    const res = await niche(req())
    expect(res.status).toBe(200)
    expect(db.calls.map(c => c.name)).toEqual(['spend_credits'])
    expect(db.row?.balance).toBe(98)
  })
  it('does no paid work when the balance is too low', async () => {
    db.row = { balance: 1, pack: 0 }
    const res = await niche(req())
    expect(res.status).toBe(402)
    expect(claude).not.toHaveBeenCalled()
  })
  it('two requests at once with credit for one: one runs, one is refused', async () => {
    db.row = { balance: 2, pack: 0 }
    claude.mockResolvedValue({ content: [{ type: 'text', text: '{"niches":["a"]}' }] })
    const statuses = (await Promise.all([niche(req()), niche(req())])).map(r => r.status).sort()
    expect(statuses).toEqual([200, 402])
    expect(claude).toHaveBeenCalledTimes(1)
    expect(db.row.balance).toBe(0)
  })
})
