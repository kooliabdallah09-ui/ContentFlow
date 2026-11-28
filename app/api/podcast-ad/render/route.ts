import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { submitSeedanceJob } from '@/lib/seedance'
import { buildShotPrompt, PODCAST_SHOT_DURATIONS, type PodcastScript, type PodcastCharacter } from '@/lib/podcast-ad'
import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { settleStartingFrames } from '@/lib/unpaid-renders'
import { SEEDANCE_CR_PER_SECOND } from '@/lib/ugc-pricing'

export const maxDuration = 180

// Podcast Ad — kicks off all 6 Seedance jobs at once.
// Returns 6 predictionIds; client polls each via /api/ugc/video-status.
//
// Shot 6 is the product-reveal outro — it wants shot 5's LAST frame as its
// start_image, but we don't have that yet at kickoff time. Workaround for v1:
// use the influencer portraits as reference anchors and let Seedance
// synthesise the seated composition. Once we add frame-extraction from a
// finished Seedance video, shot 6 can chain from shot 5 properly.

async function handlePOST(credit: CreditHolder, request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
    const { data: userData } = await supabase.auth.getUser(authHeader.slice(7))
    if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const userId = userData.user.id

    const body = await request.json()
    const {
      script,
      hostInfluencerId,
      expertInfluencerId,
      productName,
      productDescription,
      productImageUrl,
      resolution,
      aspect,
      selectedFrameUrl,
      sceneId,
    } = body as {
      script?: PodcastScript
      hostInfluencerId?: string
      expertInfluencerId?: string
      productName?: string
      productDescription?: string
      productImageUrl?: string
      resolution?: '720p' | '1080p'
      aspect?: '9:16' | '3:4' | '4:5' | '1:1' | '16:9'
      selectedFrameUrl?: string
      sceneId?: string
    }

    if (!script || typeof script !== 'object') return NextResponse.json({ error: 'Script required' }, { status: 400 })
    if (!hostInfluencerId || !expertInfluencerId) return NextResponse.json({ error: 'Host + Expert influencers required' }, { status: 400 })
    if (!productName) return NextResponse.json({ error: 'Product name required' }, { status: 400 })

    // Load both influencers for character sheets + portraits.
    const { data: infs } = await supabase
      .from('user_influencers')
      .select('id, name, appearance_prompt, portrait_url, character_sheet_url')
      .in('id', [hostInfluencerId, expertInfluencerId])
      .eq('user_id', userId)
    const byId = new Map((infs ?? []).map(r => [String(r.id), r]))
    const hostRow = byId.get(hostInfluencerId)
    const expertRow = byId.get(expertInfluencerId)
    if (!hostRow || !expertRow) return NextResponse.json({ error: 'Both influencers must exist in your library' }, { status: 404 })

    const host: PodcastCharacter = { role: 'host', name: hostRow.name, appearanceLine: hostRow.appearance_prompt.slice(0, 400) }
    const expert: PodcastCharacter = { role: 'expert', name: expertRow.name, appearanceLine: expertRow.appearance_prompt.slice(0, 400) }

    // Reference images for Seedance — anchor frame first (if chosen), then
    // scene anchor, character sheet + portrait per person. Cap the list to
    // prevent overrunning the reference budget.
    const refUrls: string[] = []
    if (selectedFrameUrl) refUrls.push(selectedFrameUrl)   // anchor frame first
    if (sceneId) {
      try {
        const { data: sceneRow } = await supabase
          .from('user_scenes')
          .select('hero_image_url, scene_prompt')
          .eq('id', sceneId)
          .eq('user_id', userId)
          .maybeSingle()
        if (sceneRow?.hero_image_url) refUrls.push(sceneRow.hero_image_url)
      } catch { /* best-effort */ }
    }
    if (hostRow.character_sheet_url) refUrls.push(hostRow.character_sheet_url)
    if (hostRow.portrait_url) refUrls.push(hostRow.portrait_url)
    if (expertRow.character_sheet_url) refUrls.push(expertRow.character_sheet_url)
    if (expertRow.portrait_url) refUrls.push(expertRow.portrait_url)

    // Cost — Seedance per-second at chosen resolution × sum of shot durations.
    const totalSeconds = Object.values(PODCAST_SHOT_DURATIONS).reduce((a, b) => a + b, 0)
    const res: '720p' | '1080p' = resolution === '1080p' ? '1080p' : '720p'
    const perSec = SEEDANCE_CR_PER_SECOND[res]
    const totalCost = Math.ceil(perSec * totalSeconds)

    const charge = await chargeCredits(supabase, userId, totalCost)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    // Submit all 6 shots in parallel.
    const shotIndices = [1, 2, 3, 4, 5, 6] as const
    const submits = await Promise.allSettled(shotIndices.map(async idx => {
      const prompt = buildShotPrompt({
        host, expert,
        productName,
        productDescription,
        script,
        shotIndex: idx,
      })
      const { predictionId } = await submitSeedanceJob({
        prompt,
        durationSeconds: PODCAST_SHOT_DURATIONS[idx],
        aspectRatio: (aspect === '4:5' ? '3:4' : aspect) ?? '9:16',
        resolution: res,
        enableAudio: true,   // podcast ad needs native dialogue audio
        engine: 'seedance-2',
        // Shot 6 wants product image as anchor for the reveal; shots 1-5
        // use the character references.
        referenceImageUrls: idx === 6 && productImageUrl ? [...refUrls.slice(0, 4), productImageUrl] : refUrls.slice(0, 4),
      })
      return { shot: idx, predictionId }
    }))

    const jobs: Array<{ shot: number; predictionId: string | null; error?: string }> = submits.map((r, i) => {
      if (r.status === 'fulfilled') return { shot: shotIndices[i], predictionId: r.value.predictionId }
      return { shot: shotIndices[i], predictionId: null, error: r.reason instanceof Error ? r.reason.message : 'submit failed' }
    })

    const succeeded = jobs.filter(j => j.predictionId).length
    if (succeeded === 0) {
      return NextResponse.json({ error: 'All shots failed to submit', jobs }, { status: 500 })
    }

    // Charged for all shots up front; give back the share that didn't submit.
    const charged = Math.ceil((totalCost * succeeded) / shotIndices.length)
    await credit.charge?.refund(totalCost - charged)
    credit.charge?.commit()
    const newBalance = (credit.charge?.newBalance ?? 0) + (totalCost - charged)
    await settleStartingFrames(userId)

    return NextResponse.json({
      jobs,
      creditsCharged: charged,
      newBalance,
      totalShots: shotIndices.length,
      submitted: succeeded,
    })
  } catch (err) {
    console.error('podcast-ad/render error:', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Render failed' }, { status: 500 })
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
