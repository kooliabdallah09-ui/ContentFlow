import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { submitVideoJob as generateVideo } from '@/lib/heygen'
import { CREDIT_COSTS } from '@/lib/credits'
import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'

async function handlePOST(credit: CreditHolder, request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json(
        { error: 'Server not configured' },
        { status: 500 }
      )
    }

    // Get and validate auth token
    const authHeader = request.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const token = authHeader.slice(7)
    const supabase = createClient(supabaseUrl, supabaseKey)

    // Verify user
    const { data: userData, error: userError } = await supabase.auth.getUser(token)
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const userId = userData.user.id

    // Parse request body
    const { script, avatarId = 'avtr_1', voiceId = 'en-US-Neural2-A' } =
      await request.json()

    if (!script || typeof script !== 'string' || script.trim().length === 0) {
      return NextResponse.json(
        { error: 'Script is required and cannot be empty' },
        { status: 400 }
      )
    }

    if (script.length > 3000) {
      return NextResponse.json(
        { error: 'Script exceeds maximum length of 3000 characters' },
        { status: 400 }
      )
    }

    // Calculate credit cost
    const creditCost = CREDIT_COSTS.video

    const charge = await chargeCredits(supabase, userId, creditCost)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    // Submit HeyGen job (async)
    const result = await generateVideo(script, avatarId, voiceId)

    // Store in database with processing status
    const { error: insertError } = await supabase
      .from('ugc_content')
      .insert({
        user_id: userId,
        content_type: 'video',
        external_id: result.videoId,
        storage_url: null,
        metadata: {
          script: script.substring(0, 500),
          avatarId,
          voiceId,
          characterCount: script.length,
          generatedAt: new Date().toISOString(),
          heygenVideoId: result.videoId,
        },
        credit_cost: creditCost,
        status: 'processing',
      })

    if (insertError) {
      console.error('Database insert error:', insertError)
      return NextResponse.json(
        { error: 'Failed to save generated video' },
        { status: 500 }
      )
    }

    // Deduct credits
    credit.charge?.commit()
    const newBalance = credit.charge?.newBalance ?? 0

    // Log transaction
    await supabase.from('credit_transactions').insert({
      user_id: userId,
      amount: creditCost,
      transaction_type: 'generation',
      content_type: 'video',
      description: `Video generation submitted`,
    })

    return NextResponse.json(
      {
        success: true,
        videoId: result.videoId,
        status: 'processing',
        creditDeducted: creditCost,
        newBalance,
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('Video generation error:', error)

    if (error instanceof Error) {
      if (error.message.includes('API key not configured')) {
        return NextResponse.json(
          { error: 'Video generation service not configured' },
          { status: 500 }
        )
      }
      if (error.message.includes('exceeds maximum')) {
        return NextResponse.json(
          { error: error.message },
          { status: 400 }
        )
      }
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Generation failed' },
      { status: 500 }
    )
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
