// Break down one more video/ad. Costs SPY_BREAKDOWN_CR credits; a saved
// breakdown is free. The breakdown of #1 is part of the scan, not this route.
//
// POST { result: SpyRanked, product? } -> { teardown, cached, charged }
//
// TODO before opening the Spy to customers: the browser sends the item itself
// (migration 026 isn't applied, so the server may not have it), and its image
// and video links are fetched by the server. Load the item from spy_items
// instead, so nobody can make the server fetch a link of their choice.

import { NextRequest, NextResponse } from 'next/server'
import { chargeCredits, type Charge } from '@/lib/deduct-credits'
import { spyAuth } from '@/lib/spy/auth'
import { cleanProduct } from '@/lib/spy/input'
import { SPY_BREAKDOWN_CR } from '@/lib/spy/pricing'
import { newBreakdown, savedBreakdown } from '@/lib/spy/scan'
import type { SpyRanked } from '@/lib/spy/types'

export const maxDuration = 180

export async function POST(request: NextRequest) {
  const auth = await spyAuth(request)
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const body = await request.json().catch(() => ({}))
  const r = body.result as SpyRanked | undefined
  if (!r?.item?.key || !/^(tiktok|instagram|meta):[\w-]{1,40}$/.test(r.item.key)) {
    return NextResponse.json({ error: 'Missing item' }, { status: 400 })
  }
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
