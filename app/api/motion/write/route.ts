// POST { brief } → { code, jobToken, creditDeducted, newBalance }
// Writes the ad's code and charges for the whole ad (write + self-review +
// fixes). Charged before the model call and refunded if it fails; the job token
// lets the page call /api/motion/revise for the review and any fixes.

import { NextRequest, NextResponse } from 'next/server'
import { writeMotionAd } from '@/lib/motion/generate'
import { MOTION_AD_CREDITS, adminClient, authUser, creditBalance, issueJobToken, parseBrief } from '@/lib/motion/server'
import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { checkRateLimit, releaseRateLimit } from '@/lib/rate-limit'

export const maxDuration = 300

async function handlePOST(credit: CreditHolder, req: NextRequest) {
  const userId = await authUser(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const brief = parseBrief(body?.brief)
  if (typeof brief === 'string') return NextResponse.json({ error: brief }, { status: 400 })

  void creditBalance
  // Reserved up front so a burst of requests can't all pass; handed back if
  // the write fails, so a model error doesn't eat the user's hourly quota.
  const limit = await checkRateLimit('motion-write', userId, 10, 3600 * 1000)
  if (!limit.ok) return NextResponse.json({ error: 'Too many motion ads this hour' }, { status: 429 })

  const supabase = adminClient()
  const charge = await chargeCredits(supabase, userId, MOTION_AD_CREDITS)
  if (!charge.ok) {
    await releaseRateLimit('motion-write', userId)
    return NextResponse.json({ error: `A motion ad costs ${MOTION_AD_CREDITS} credits` }, { status: 402 })
  }
  credit.charge = charge

  try {
    const r = await writeMotionAd(brief)
    if (!r.code) throw new Error('The model returned no code')

    charge.commit()
    const newBalance = charge.newBalance
    await supabase.from('credit_transactions').insert({
      user_id: userId,
      amount: MOTION_AD_CREDITS,
      transaction_type: 'generation',
      content_type: 'video',
      description: `Motion ad: ${brief.brandName}`,
    })

    const { jobId, token } = issueJobToken(userId)
    console.info('[motion/write]', { userId, jobId, costUsd: r.costUsd.toFixed(4), ms: r.ms })
    return NextResponse.json({ code: r.code, jobToken: token, creditDeducted: MOTION_AD_CREDITS, newBalance })
  } catch (err) {
    await releaseRateLimit('motion-write', userId)
    console.error('[motion/write]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not write the ad' }, { status: 500 })
  }
}

// Any way out of handlePOST that didn't commit the charge refunds it.
export async function POST(req: NextRequest) {
  const credit: CreditHolder = {}
  try {
    return await handlePOST(credit, req)
  } finally {
    await credit.charge?.rollback()
  }
}
