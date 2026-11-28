import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import Anthropic from '@anthropic-ai/sdk'
import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { FAST } from '@/lib/ai-models'

export const maxDuration = 30

const PRODUCTS_CR = 2

function supa() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )
}

async function authUser(request: NextRequest): Promise<string | null> {
  const header = request.headers.get('Authorization')
  if (!header?.startsWith('Bearer ')) return null
  const { data } = await supa().auth.getUser(header.slice(7))
  return data.user?.id ?? null
}

async function handlePOST(credit: CreditHolder, request: NextRequest) {
  try {
    const userId = await authUser(request)
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const supabase = supa()
    const charge = await chargeCredits(supabase, userId, PRODUCTS_CR)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    const body = await request.json()
    const niche = typeof body.niche === 'string' ? body.niche.trim() : ''
    const angle = typeof body.angle === 'string' ? body.angle.trim() : ''
    const brandName = typeof body.brandName === 'string' ? body.brandName.trim() : ''

    if (!niche) return NextResponse.json({ error: 'niche is required' }, { status: 400 })

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

    const prompt = `You are a product strategist for e-commerce brands. Generate 8 winning product ideas for a brand in this niche.

BRAND: ${brandName || 'Unnamed Brand'}
NICHE: ${niche}
ANGLE: ${angle || 'general'}

For each product:
- name: specific product name (not generic — be precise, e.g. "Bamboo Travel Cutlery Set" not "Cutlery")
- description: 1 sentence describing what it is and who it's for
- category: product category (1-2 words)
- price: suggested retail price in USD (number only, e.g. 34)
- cost: estimated sourcing cost in USD (number only, e.g. 8)
- margin: profit margin percentage (number only, e.g. 76)
- why: 1 sentence why this product sells well in this niche

Mix price points: include 2-3 under $30, 3-4 in $30-80 range, 1-2 premium $80+.

Output ONLY valid JSON:
{
  "products": [
    {
      "name": "...",
      "description": "...",
      "category": "...",
      "price": 0,
      "cost": 0,
      "margin": 0,
      "why": "..."
    }
  ]
}`

    const msg = await anthropic.messages.create({
      ...FAST,
      max_tokens: 1200,
      messages: [{ role: 'user', content: prompt }],
    })

    const raw = (msg.content[0] as { text: string }).text.trim()
    const jsonStr = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    const parsed = JSON.parse(jsonStr)

    credit.charge?.commit()

    return NextResponse.json({ products: parsed.products, creditsCharged: PRODUCTS_CR })
  } catch (err) {
    console.error('[brand-launch/products]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 })
  }
}

// Any way out of handlePOST that didn't commit the charge refunds it.
export async function POST(request: NextRequest) {
  const credit: CreditHolder = {}
  try {
    return await handlePOST(credit, request)
  } finally {
    await credit.charge?.rollback()
  }
}
