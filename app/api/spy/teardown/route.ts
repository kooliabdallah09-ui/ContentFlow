// Break down one more video/ad. Costs SPY_BREAKDOWN_CR credits; a saved
// breakdown is free. The breakdown of #1 is part of the scan, not this route.
//
// POST { key, product? } or { result: { item: { key } }, product? }
//   -> { teardown, cached, charged }
//
// Only the key is read from the request. The video itself comes from our
// database, because the server fetches its image and video links: taking those
// from the browser would let anyone make the server open a link of their choice.

import { NextRequest, NextResponse } from 'next/server'
import { chargeCredits, type Charge } from '@/lib/deduct-credits'
import { spyAuth } from '@/lib/spy/auth'
import { cleanProduct } from '@/lib/spy/input'
import { SPY_BREAKDOWN_CR } from '@/lib/spy/pricing'
import { newBreakdown, savedBreakdown } from '@/lib/spy/scan'
import { getItem } from '@/lib/spy/store'
import type { SpyRanked } from '@/lib/spy/types'

// Comments + watching the video + writing it up. Killed early, it couldn't refund.
export const maxDuration = 300

export async function POST(request: NextRequest) {
  const auth = await spyAuth(request)
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const body = await request.json().catch(() => ({}))
  const key = body?.key ?? body?.result?.item?.key
  if (typeof key !== 'string' || !/^(tiktok|instagram|meta):[\w-]{1,40}$/.test(key)) {
    return NextResponse.json({ error: 'Missing item' }, { status: 400 })
  }
  let r: SpyRanked | null
  try {
    r = await getItem(auth.db, key)
  } catch (e) {
    console.error('[spy] item lookup failed:', e)
    return NextResponse.json({ error: 'Could not load this video. Nothing was charged, try again.' }, { status: 503 })
  }
  if (!r) return NextResponse.json({ error: 'This result is from an older scan. Scan again to break it down. Nothing was charged.' }, { status: 404 })
  const product = cleanProduct(body.product)
  const hit = await savedBreakdown(auth.db, r, product)
  if (hit) return NextResponse.json({ teardown: hit, cached: true, charged: 0 })

  let charge: Charge | undefined
  try {
    const charged = await chargeCredits(auth.db, auth.userId, SPY_BREAKDOWN_CR)
    if (!charged.ok) return NextResponse.json({ error: charged.error }, { status: 402 })
    charge = charged
    const td = await newBreakdown(auth.db, r, product)
    charge.commit()
    return NextResponse.json({ teardown: td, cached: false, charged: SPY_BREAKDOWN_CR })
  } catch (e) {
    console.error('[spy] teardown failed:', e)
    return NextResponse.json({ error: 'The breakdown failed. Your credits were given back.' }, { status: 500 })
  } finally {
    await charge?.rollback()
  }
}
