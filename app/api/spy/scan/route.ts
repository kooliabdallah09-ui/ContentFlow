// A Spy scan. Costs SPY_SCAN_CR credits, charged before any work.
//
// GET  -> { ok }  is the Spy open to this user (admin-only while testing)?
// POST { keywords, platforms, country, product?, force? }
//   -> one JSON object per line (ScanEvent in lib/spy/scan.ts), as parts land.
//   402 when the balance is too low. Refund rules are in lib/spy/scan.ts; any
//   unexpected error gives everything back.

import { NextRequest, NextResponse } from 'next/server'
import { chargeCredits } from '@/lib/deduct-credits'
import { spyAuth } from '@/lib/spy/auth'
import { cleanCountry, cleanKeywords, cleanProduct } from '@/lib/spy/input'
import { SPY_SCAN_CR } from '@/lib/spy/pricing'
import { runScan } from '@/lib/spy/scan'
import type { SpyPlatform } from '@/lib/spy/types'

export const maxDuration = 300

const PLATFORMS: SpyPlatform[] = ['tiktok', 'instagram', 'meta']

export async function GET(request: NextRequest) {
  const auth = await spyAuth(request)
  return NextResponse.json({ ok: auth.ok }, { status: auth.ok ? 200 : auth.status })
}

export async function POST(request: NextRequest) {
  const auth = await spyAuth(request)
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

  const body = await request.json().catch(() => ({}))
  const keywords = cleanKeywords(body.keywords)
  if (!keywords.length) return NextResponse.json({ error: 'Type at least one keyword' }, { status: 400 })
  const platforms = PLATFORMS.filter(p => Array.isArray(body.platforms) && body.platforms.includes(p))
  if (!platforms.length) return NextResponse.json({ error: 'Pick a platform' }, { status: 400 })
  const input = { keywords, platforms, country: cleanCountry(body.country), product: cleanProduct(body.product), force: body.force === true }

  let charge
  try {
    charge = await chargeCredits(auth.db, auth.userId, SPY_SCAN_CR)
  } catch (e) {
    console.error('[spy] charge failed:', e)
    return NextResponse.json({ error: 'Could not charge credits. Nothing was taken.' }, { status: 500 })
  }
  if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
  const paid = charge

  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // The reader may be gone (tab closed): finish quietly.
      const emit = (e: object) => { try { controller.enqueue(enc.encode(JSON.stringify(e) + '\n')) } catch { /* closed */ } }
      try {
        await runScan(auth.db, auth.userId, input, paid, emit)
        paid.commit()
      } catch (e) {
        console.error('[spy] scan failed:', e)
        await paid.rollback()
        emit({ type: 'failed', error: 'The scan failed. Your credits were given back.' })
      } finally {
        try { controller.close() } catch { /* closed */ }
      }
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } })
}
