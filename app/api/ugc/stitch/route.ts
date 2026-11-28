import { submitStitchJob, getStitchStatus } from '@/lib/shotstack'
import { getMusicTrack, type MusicMood } from '@/lib/music-library'
import { NextRequest, NextResponse } from 'next/server'

// Stitch concatenates Kling clips and applies aspect ratio.
// Output is always clean: no watermark on any plan (a burned-in watermark
// stops Instagram recommending the reel to non-followers).
export const maxDuration = 120

export async function POST(request: NextRequest) {
  try {
    const {
      talkingHeadUrl,
      talkingHeadDuration,
      additionalTalkingHeadUrls,
      aspect,
      musicMood,
      audioOverlayUrl,
    } = await request.json()

    if (!talkingHeadUrl) {
      return NextResponse.json({ error: 'Missing talkingHeadUrl' }, { status: 400 })
    }

    const track = getMusicTrack(musicMood as MusicMood | null)

    const { renderId } = await submitStitchJob({
      talkingHeadUrl,
      talkingHeadDuration: typeof talkingHeadDuration === 'number' ? talkingHeadDuration : undefined,
      additionalTalkingHeadUrls: Array.isArray(additionalTalkingHeadUrls) ? additionalTalkingHeadUrls : undefined,
      aspect: typeof aspect === 'string' ? aspect as 'portrait' | 'square' | 'landscape' : undefined,
      music: track ? { url: track.url, volume: track.volume } : undefined,
      audioOverlayUrl: typeof audioOverlayUrl === 'string' && audioOverlayUrl.startsWith('http') ? audioOverlayUrl : undefined,
    })
    return NextResponse.json({ renderId })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Stitch submission failed' },
      { status: 500 },
    )
  }
}

export async function GET(request: NextRequest) {
  const renderId = request.nextUrl.searchParams.get('renderId')
  if (!renderId) {
    return NextResponse.json({ error: 'Missing renderId' }, { status: 400 })
  }

  try {
    const result = await getStitchStatus(renderId)
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Status check failed' },
      { status: 500 },
    )
  }
}
