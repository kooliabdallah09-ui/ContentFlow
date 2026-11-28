// Spend ceilings for image calls that are not charged at the moment they run.
// Without them a signed-in account could call those routes in a loop and spend
// real provider money without ever paying. Counters live in the shared
// `rate_limits` table, which fails closed if it can't be read.
//
// 1. Starting frames are paid for as part of the video rendered next. Each set
//    takes a slot, a paid render gives one back, and slots reset every 30 days.
// 2. A creator's character sheet is paid for with its portrait. Each paid
//    portrait can be turned into a sheet once.

import type { SupabaseClient } from '@supabase/supabase-js'
import { checkRateLimit, releaseRateLimit, formatRetryAfter } from './rate-limit'
import { isAdminEmail } from './pov-access'

const DAY_MS = 24 * 60 * 60 * 1000
const FRAME_WINDOW_MS = 30 * DAY_MS
const FRAME_LIMITER = 'unpaid-frames'

// Sets of starting frames a user may have outstanding (generated, not yet
// followed by a paid video). One set is at most 4 images.
export const UNPAID_FRAME_SETS: Record<string, number> = {
  free: 5, lite: 10, starter: 20, pro: 40, agency: 100, enterprise: 100,
}

export function unpaidFrameLimit(plan: string | null | undefined, packCredits = 0): number {
  const byPlan = UNPAID_FRAME_SETS[plan ?? 'free'] ?? UNPAID_FRAME_SETS.free
  // Someone who bought a credit pack is a paying customer even on the free plan.
  return packCredits > 0 ? Math.max(byPlan, UNPAID_FRAME_SETS.lite) : byPlan
}

type User = { id: string; email?: string | null }

export type SpendSlot =
  | { ok: true; cancel: () => Promise<void> }
  | { ok: false; status: 402 | 429; error: string }

const noop = async () => {}

/**
 * Take a slot before generating starting frames. Call `cancel()` if nothing was
 * generated. `minCredits` is the price of the video these frames lead to: an
 * account that can't afford it has no use for them.
 */
export async function reserveStartingFrames(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  user: User,
  minCredits: number,
): Promise<SpendSlot> {
  if (isAdminEmail(user.email)) return { ok: true, cancel: noop }

  const { data } = await supabase
    .from('user_credits')
    .select('balance, pack_credits, plan')
    .eq('user_id', user.id)
    .maybeSingle()
  const balance = data?.balance ?? 0
  if (balance < minCredits) {
    return { ok: false, status: 402, error: `Insufficient credits. The video needs at least ${minCredits}, you have ${balance}.` }
  }

  const limit = unpaidFrameLimit(data?.plan, data?.pack_credits ?? 0)
  const result = await checkRateLimit(FRAME_LIMITER, user.id, limit, FRAME_WINDOW_MS)
  if (!result.ok) {
    return {
      ok: false,
      status: 429,
      error: `You've reached the limit of starting frames that haven't become a video yet. Render a video to free up a slot, or try again in ${formatRetryAfter(result.retryAfterSeconds)}.`,
    }
  }
  return { ok: true, cancel: () => releaseRateLimit(FRAME_LIMITER, user.id) }
}

/** The user just paid for a video: give one frame slot back. */
export async function settleStartingFrames(userId: string): Promise<void> {
  await releaseRateLimit(FRAME_LIMITER, userId)
}

const PORTRAIT_MAX_AGE_MS = 30 * DAY_MS
const SHEET_LIMITER = 'portrait-sheet'

/**
 * True only for a portrait that the paid create / regenerate routes saved for
 * this user, recently enough to still be inside the once-only window.
 */
export function isPaidPortraitPath(path: string, userId: string, now = Date.now()): boolean {
  const prefix = `influencers/${userId}-`
  if (!path.startsWith(prefix)) return false
  const m = path.slice(prefix.length).match(/^(\d{13})-(?:candidate|regen)-\d+\.png$/)
  if (!m) return false
  const age = now - Number(m[1])
  return age >= -5 * 60 * 1000 && age < PORTRAIT_MAX_AGE_MS
}

/** Claim the one character sheet that comes with a paid portrait. */
export async function claimPortraitSheet(user: User, path: string): Promise<SpendSlot> {
  if (isAdminEmail(user.email)) return { ok: true, cancel: noop }
  if (!isPaidPortraitPath(path, user.id)) {
    return { ok: false, status: 402, error: 'This portrait has no character sheet included.' }
  }
  // Window is longer than the maximum portrait age, so one claim is final.
  const result = await checkRateLimit(SHEET_LIMITER, path, 1, PORTRAIT_MAX_AGE_MS + DAY_MS)
  if (!result.ok) {
    return { ok: false, status: 429, error: 'The character sheet for this portrait was already made.' }
  }
  return { ok: true, cancel: () => releaseRateLimit(SHEET_LIMITER, path) }
}
