import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import Anthropic from '@anthropic-ai/sdk'
import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { FAST } from '@/lib/ai-models'

export const maxDuration = 30

const NICHE_CR = 2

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
    const charge = await chargeCredits(supabase, userId, NICHE_CR)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    const body = await request.json()
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 200) : ''

    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

    const prompt = `You are a brand strategist helping someone launch a dropshipping brand. Generate exactly 3 winning niche ideas${topic ? ` related to: "${topic}"` : ' (choose profitable trending niches)'}.

For each niche return:
- name: the niche name (2-4 words)
- angle: the specific positioning angle that makes it stand out (e.g. "eco-conscious minimalists", "busy parents", "remote workers")
- why: 1 sentence explaining why this niche is profitable right now
- target_audience: who buys this (age, lifestyle, pain point — 1 sentence)
- example_products: array of 3 example product names to sell

Output ONLY valid JSON:
{
  "niches": [
    {
      "name": "...",
      "angle": "...",
      "why": "...",
      "target_audience": "...",
      "example_products": ["...", "...", "..."]
    }
  ]
}`

    const msg = await anthropic.messages.create({
      ...FAST,
      max_tokens: 800,
      messages: [{ role: 'user', content: prompt }],
    })

    const raw = (msg.content[0] as { text: string }).text.trim()
    const jsonStr = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    const parsed = JSON.parse(jsonStr)

    credit.charge?.commit()

    return NextResponse.json({ niches: parsed.niches, creditsCharged: NICHE_CR })
  } catch (err) {
    console.error('[brand-launch/niche]', err)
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
