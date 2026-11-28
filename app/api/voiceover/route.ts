import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { generateSpeech } from '@/lib/tts'

// POST { text, voiceId, language?, speed? } → { audioUrl, creditDeducted, newBalance }
// ElevenLabs v3 via Replicate. v3 is ~2-3× the price of turbo-v2.5 but supports
// speed control + the most expressive voice quality.
// Pricing target ~2x markup: ceil(chars/80) credits min 5.
const CHAR_BLOCK = 80
const MIN_CREDITS = 5
const MAX_CHARS = 2000

function calcCreditCost(text: string): number {
  return Math.max(MIN_CREDITS, Math.ceil(text.length / CHAR_BLOCK))
}

async function handlePOST(credit: CreditHolder, req: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json({ error: 'Server not configured' }, { status: 500 })
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const supabase = createClient(supabaseUrl, supabaseKey)
    const { data: userData, error: userErr } = await supabase.auth.getUser(authHeader.slice(7))
    if (userErr || !userData?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const userId = userData.user.id

    const body = await req.json()
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const voiceId = typeof body.voiceId === 'string' ? body.voiceId.trim() : 'Rachel'
    const speed = typeof body.speed === 'number' ? body.speed : 1.0

    if (!text || text.length < 3) {
      return NextResponse.json({ error: 'Text is required (min 3 characters)' }, { status: 400 })
    }
    if (text.length > MAX_CHARS) {
      return NextResponse.json({ error: `Text must be under ${MAX_CHARS} characters` }, { status: 400 })
    }

    const CREDIT_COST = calcCreditCost(text)

    const charge = await chargeCredits(supabase, userId, CREDIT_COST)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    const audioBuf = await generateSpeech(text, voiceId, { speed })

    const filename = `voiceover/${userId}-${Date.now()}.mp3`
    const { error: uploadErr } = await supabase.storage
      .from('ugc-assets')
      .upload(filename, audioBuf, { contentType: 'audio/mpeg', upsert: false })
    if (uploadErr) {
      return NextResponse.json({ error: `Upload failed: ${uploadErr.message}` }, { status: 500 })
    }

    const { data: { publicUrl: audioUrl } } = supabase.storage.from('ugc-assets').getPublicUrl(filename)

    credit.charge?.commit()
    const newBalance = credit.charge?.newBalance ?? 0
    await supabase.from('credit_transactions').insert({
      user_id: userId,
      amount: CREDIT_COST,
      transaction_type: 'generation',
      content_type: 'voiceover',
      description: `Voiceover · ${voiceId}`,
    })

    return NextResponse.json({ audioUrl, creditDeducted: CREDIT_COST, newBalance })
  } catch (err) {
    console.error('voiceover error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Generation failed' },
      { status: 500 },
    )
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
