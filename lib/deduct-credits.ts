// Credit spending, refunds and grants, all atomic in the database
// (migrations/024_atomic_credits.sql). Monthly credits are spent before pack
// credits, so pack_credits always says how many purchased credits remain.
//
// Paid routes charge BEFORE doing the paid work:
//
//   let charge: Charge | undefined
//   try {
//     const charged = await chargeCredits(supabase, userId, cost)
//     if (!charged.ok) return NextResponse.json({ error: charged.error }, { status: 402 })
//     charge = charged
//     ...paid work...
//     charge.commit()            // the user keeps what they paid for
//     return NextResponse.json(...)
//   } finally {
//     await charge?.rollback()   // any other way out refunds in full
//   }
//
// The old way (read the balance, do the work, write "balance - cost") let two
// requests at the same time both pass the check and pay once.

import type { SupabaseClient } from '@supabase/supabase-js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = SupabaseClient<any, any, any>

const MIGRATION = 'migrations/024_atomic_credits.sql'

function firstRow<T>(data: unknown): T | null {
  return (Array.isArray(data) ? data[0] : data) as T | null
}

function rpcError(name: string, error: { message?: string; code?: string }): Error {
  const missing = error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')
  return new Error(missing
    ? `Credit system not set up: run ${MIGRATION} in Supabase (${name} is missing).`
    : `${name} failed: ${error.message ?? 'unknown error'}`)
}

export interface Charge {
  ok: true
  amount: number
  newBalance: number
  newPackCredits: number
  /** Refund part of the charge now (e.g. failed slides). Pack credits go back first. */
  refund: (amount: number) => Promise<void>
  /** Keep whatever has not been refunded: a later rollback() does nothing. */
  commit: () => void
  /** Refund everything not yet refunded, unless commit() was called. Safe to call twice. */
  rollback: () => Promise<void>
}

export type ChargeResult = Charge | { ok: false; error: string; balance: number }

/** Atomically take `amount` credits, or report that the balance is too low. */
export async function chargeCredits(supabase: Supa, userId: string, amount: number): Promise<ChargeResult> {
  const cost = Math.ceil(amount)
  if (!(cost > 0)) throw new Error(`chargeCredits: invalid amount ${amount}`)

  const { data, error } = await supabase.rpc('spend_credits', { p_user_id: userId, p_amount: cost })
  if (error) {
    const m = (error.message ?? '').match(/insufficient_credits: balance=(-?\d+)/)
    if (m) {
      const balance = Number(m[1])
      return { ok: false, balance, error: `Insufficient credits. Need ${cost}, have ${balance}` }
    }
    throw rpcError('spend_credits', error)
  }
  const row = firstRow<{ new_balance: number; new_pack_credits: number; pack_spent: number }>(data)
  if (!row) throw new Error('spend_credits returned no row')

  let refunded = 0
  let packLeft = row.pack_spent ?? 0
  let committed = false

  const refund = async (part: number) => {
    const amt = Math.min(Math.ceil(part), cost - refunded)
    if (!(amt > 0)) return
    const pack = Math.min(packLeft, amt)
    refunded += amt
    packLeft -= pack
    try {
      await addCredits(supabase, userId, amt, pack)
    } catch (err) {
      refunded -= amt
      packLeft += pack
      throw err
    }
  }

  return {
    ok: true,
    amount: cost,
    newBalance: row.new_balance,
    newPackCredits: row.new_pack_credits,
    refund,
    commit: () => { committed = true },
    rollback: async () => {
      if (committed) return
      committed = true
      try {
        await refund(cost - refunded)
      } catch (err) {
        // Never let a failed refund hide the original error. Logged loudly so
        // it can be put right by hand.
        console.error(`[credits] REFUND FAILED for ${userId} (${cost - refunded} cr):`, err)
      }
    },
  }
}

/** Atomically add credits (refunds, purchases). `packAmount` of them count as pack credits. */
export async function addCredits(
  supabase: Supa,
  userId: string,
  amount: number,
  packAmount = 0,
): Promise<{ newBalance: number; newPackCredits: number }> {
  const amt = Math.ceil(amount)
  if (!(amt > 0)) throw new Error(`addCredits: invalid amount ${amount}`)
  const { data, error } = await supabase.rpc('add_credits', {
    p_user_id: userId,
    p_amount: amt,
    p_pack_amount: Math.max(0, Math.min(amt, Math.ceil(packAmount))),
  })
  if (error) throw rpcError('add_credits', error)
  const row = firstRow<{ new_balance: number; new_pack_credits: number }>(data)
  if (!row) throw new Error('add_credits returned no row')
  return { newBalance: row.new_balance, newPackCredits: row.new_pack_credits }
}

export class InsufficientCreditsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InsufficientCreditsError'
  }
}

/**
 * Charge after the work is done, for the few admin-only routes that still do
 * that. Atomic, so concurrent requests can no longer pay once for two; the
 * losing one throws InsufficientCreditsError instead. The balance arguments are
 * ignored and kept only so old call sites compile.
 */
export async function deductCredits(
  supabase: Supa,
  userId: string,
  cost: number,
  _currentBalance?: number,
  _currentPackCredits?: number,
): Promise<{ newBalance: number; newPackCredits: number }> {
  void _currentBalance; void _currentPackCredits
  const charged = await chargeCredits(supabase, userId, cost)
  if (!charged.ok) throw new InsufficientCreditsError(charged.error)
  charged.commit()
  return { newBalance: charged.newBalance, newPackCredits: charged.newPackCredits }
}

/** Holds the charge a route made, so its wrapper can refund it on any failure. */
export type CreditHolder = { charge?: Charge }
