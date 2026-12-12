import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { checkRateLimit, getClientIp, formatRetryAfter } from '@/lib/rate-limit'

export const maxDuration = 30

// Fetch a landing-page screenshot for a given URL via the Microlink API
// (free tier, no key required). Returns the screenshot's public URL, plus a
// base64-encoded copy so callers can feed it directly into Nano Banana as a
// reference image the same way they do product photos.
//
// The response is intentionally shaped like the productImage state slot in
// UGCPackageBuilder — `imageBase64` + `mimeType` — so the website product-
// type path can drop straight into the existing pipeline with no new
// plumbing downstream.
export async function POST(request: NextRequest) {
  // Each call costs a Microlink request, so cap it per IP.
  const limit = await checkRateLimit('screenshot', getClientIp(request), 30, 60 * 60 * 1000)
  if (!limit.ok) {
    return NextResponse.json(
      { error: `Too many screenshots. Try again in ${formatRetryAfter(limit.retryAfterSeconds)}.` },
      { status: 429 },
    )
  }

  try {
    const body = await request.json().catch(() => ({}))
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : ''
    if (!rawUrl) {
      return NextResponse.json({ error: 'url is required' }, { status: 400 })
    }

    // Normalise — accept "example.com" as well as full URLs.
    let normalised = rawUrl
    if (!/^https?:\/\//i.test(normalised)) normalised = `https://${normalised}`
    try { new URL(normalised) } catch {
      return NextResponse.json({ error: 'Invalid URL' }, { status: 400 })
    }

    // Ask Microlink for a screenshot. We use the JSON endpoint (no embed)
    // so we can pull the exact screenshot URL out of the payload, then
    // download the image bytes ourselves — this gives us clean base64 for
    // downstream Nano Banana use.
    // `compact` (Motion Ads) asks for a 1440x900 JPEG: the default 2x PNG can be
    // several MB, past Vercel's 4.5 MB response limit once base64-encoded.
    const shot = body?.compact === true ? 'type=jpeg&quality=85&viewport.deviceScaleFactor=1' : 'type=png'
    const microlinkEndpoint = `https://api.microlink.io/?url=${encodeURIComponent(normalised)}&screenshot=true&meta=false&viewport.width=1440&viewport.height=900&${shot}`

    const res = await fetch(microlinkEndpoint, {
      headers: { Accept: 'application/json' },
      // Microlink can take a while to render a heavy page.
      signal: AbortSignal.timeout(25_000),
    })
    if (!res.ok) {
      return NextResponse.json(
        { error: `Screenshot service returned ${res.status}. Try a different URL.` },
        { status: 502 },
      )
    }

    const contentType = res.headers.get('content-type') ?? ''
    let screenshotUrl: string | null = null
    let imageBuffer: ArrayBuffer | null = null
    let mimeType = 'image/png'

    if (contentType.includes('application/json')) {
      const json = (await res.json()) as {
        status?: string
        data?: { screenshot?: { url?: string; type?: string } }
        message?: string
      }
      if (json.status !== 'success' || !json.data?.screenshot?.url) {
        return NextResponse.json(
          { error: json.message || 'Could not capture a screenshot of that URL.' },
          { status: 502 },
        )
      }
      screenshotUrl = json.data.screenshot.url
      const imgRes = await fetch(screenshotUrl, { signal: AbortSignal.timeout(20_000) })
      if (!imgRes.ok) {
        return NextResponse.json(
          { error: `Downloading screenshot failed (${imgRes.status})` },
          { status: 502 },
        )
      }
      imageBuffer = await imgRes.arrayBuffer()
      mimeType = imgRes.headers.get('content-type') || json.data.screenshot.type || 'image/png'
    } else if (contentType.startsWith('image/')) {
      // Microlink returned raw image bytes directly.
      imageBuffer = await res.arrayBuffer()
      mimeType = contentType
    } else {
      return NextResponse.json(
        { error: `Unexpected response type from screenshot service: ${contentType}` },
        { status: 502 },
      )
    }

    if (!imageBuffer) {
      return NextResponse.json({ error: 'No image data returned' }, { status: 502 })
    }

    // The default 2x PNG can weigh several MB. Callers send it back to us, and
    // requests over 4.5 MB are refused, so keep it sharp but light.
    let image: Buffer = Buffer.from(imageBuffer)
    if (image.length > 700_000) {
      image = await sharp(image).resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer()
      mimeType = 'image/jpeg'
    }
    const imageBase64 = image.toString('base64')
    return NextResponse.json({
      imageUrl: screenshotUrl,
      imageBase64,
      mimeType,
      sourceUrl: normalised,
    })
  } catch (err) {
    console.error('[screenshot]', err)
    return NextResponse.json({ error: 'Screenshot failed. Try again or use a different URL.' }, { status: 500 })
  }
}
