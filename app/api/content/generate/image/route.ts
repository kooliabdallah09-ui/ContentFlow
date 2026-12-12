import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { generateNanoBananaImage } from '@/lib/nanobanana'
import { loadAdProducts } from '@/lib/ad-products'
import { writePhotoPrompt } from '@/lib/photo-prompt'
import { CREDIT_COSTS } from '@/lib/credits'
import { NB_PRO_IMAGE_CR, NB_PRO_IMAGE_4K_CR } from '@/lib/image-pricing'
import sharp from 'sharp'

// NB Pro 4K can take 25-40s per image; 4 images × 2 batches + upload = 200s+ on cold start.
export const maxDuration = 300
import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'

// History for the persistent gallery: every image URL this user has
// generated here, newest first (batch rows flattened via metadata.urls).
export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
    const { data: userData } = await supabase.auth.getUser(authHeader.slice(7))
    if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data } = await supabase
      .from('ugc_content')
      .select('storage_url, metadata, created_at')
      .eq('user_id', userData.user.id)
      .eq('content_type', 'image')
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(60)

    const images = (data ?? []).flatMap(row => {
      const meta = (row.metadata ?? {}) as { urls?: string[]; prompt?: string }
      const urls = Array.isArray(meta.urls) && meta.urls.length ? meta.urls : [row.storage_url]
      return urls
        .filter((u): u is string => typeof u === 'string' && u.startsWith('http'))
        .map(url => ({ url, prompt: meta.prompt ?? '', created_at: row.created_at }))
    })
    return NextResponse.json({ images })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const authHeader = request.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
    const { data: userData } = await supabase.auth.getUser(authHeader.slice(7))
    if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { url } = await request.json()
    if (typeof url !== 'string') return NextResponse.json({ error: 'Missing url' }, { status: 400 })
    await supabase.from('ugc_content')
      .delete()
      .eq('user_id', userData.user.id)
      .eq('content_type', 'image')
      .eq('storage_url', url)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 })
  }
}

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
    const {
      prompt,
      style = 'realistic',
      model: modelRaw,
      resolution: resolutionRaw,
      influencerId,
      creatorRequired, // the user chose this creator: they are in the photo, always
      studioProductId,
      moreProductIds, // other saved products in the same photo
      size = '1024x1024',
      quantity = 1,
      ratio,
      referenceImageBase64,
      referenceImageMimeType,
      userRefImages, // new: array of { base64, mimeType } for multi-ref upload
      understand, // true when a person typed the prompt: Haiku turns it into the real one
    } = await request.json()

    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return NextResponse.json(
        { error: 'Prompt is required and cannot be empty' },
        { status: 400 }
      )
    }

    // Sanity cap quantity to prevent abuse / cost runaway.
    const safeQuantity = Math.max(1, Math.min(4, Number(quantity) || 1))
    const model: 'pro' | 'nb2' = modelRaw === 'nb2' ? 'nb2' : 'pro'
    const resolution: '2K' | '4K' = resolutionRaw === '4K' && model === 'pro' ? '4K' : '2K'
    const rawMode = style === 'raw'
    const safeStyle = (['realistic', 'artistic', 'professional', 'minimalist'] as const).includes(style)
      ? (style as 'realistic' | 'artistic' | 'professional' | 'minimalist')
      : 'realistic'
    const safeRatio = (['1:1', '3:4', '4:5', '9:16', '16:9'] as const).includes(ratio)
      ? (ratio as '1:1' | '3:4' | '4:5' | '9:16' | '16:9')
      : '1:1'

    // Normalize uploaded reference images (single legacy path + new multi-ref array).
    async function normalizeRef(b64: string): Promise<{ base64: string; mimeType: string } | null> {
      try {
        const buf = Buffer.from(b64, 'base64')
        if (buf.length > 20 * 1024 * 1024) return null
        const resized = await sharp(buf)
          .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
          .png()
          .toBuffer()
        return { base64: resized.toString('base64'), mimeType: 'image/png' }
      } catch { return null }
    }

    // Collect all user-uploaded refs (new array format takes priority; legacy single also supported).
    const uploadedRefs: Array<{ base64: string; mimeType: string }> = []
    if (Array.isArray(userRefImages) && userRefImages.length > 0) {
      for (const r of userRefImages.slice(0, 3)) {
        if (typeof r?.base64 === 'string') {
          const norm = await normalizeRef(r.base64)
          if (norm) uploadedRefs.push(norm)
        }
      }
    } else if (typeof referenceImageBase64 === 'string' && typeof referenceImageMimeType === 'string') {
      const norm = await normalizeRef(referenceImageBase64)
      if (norm) uploadedRefs.push(norm)
    }
    // Keep legacy compat vars for the featureRefs path below
    const safeRefBase64 = uploadedRefs[0]?.base64
    const safeRefMime = uploadedRefs[0]?.mimeType

    // Per-image pricing (lib/image-pricing): NB2 setting 5 cr · premium
    // (Nano Banana 3) 2K 6 cr · 4K 14 cr.
    const perImage = model === 'nb2' ? CREDIT_COSTS.image : resolution === '4K' ? NB_PRO_IMAGE_4K_CR : NB_PRO_IMAGE_CR
    const creditCost = perImage * safeQuantity

    const charge = await chargeCredits(supabase, userId, creditCost)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    // Optional feature refs: an AI influencer (identity) and/or a Product
    // Studio product (exact packaging).
    const featureRefs: Array<{ base64: string; mimeType: string }> = []
    let identityCount = 0
    let featureHint = ''
    let promptPrefix = ''
    let productName: string | undefined
    const fetchRef = async (url: string) => {
      try {
        const r = await fetch(url)
        if (!r.ok) return null
        return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mimeType: r.headers.get('content-type') || 'image/png' }
      } catch { return null }
    }
    if (typeof influencerId === 'string' && influencerId.length > 0) {
      const { data: inf } = await supabase
        .from('user_influencers')
        .select('appearance_prompt, portrait_url, character_sheet_url')
        .eq('id', influencerId).eq('user_id', userId).maybeSingle()
      if (inf) {
        for (const u of [inf.character_sheet_url, inf.portrait_url]) {
          if (typeof u === 'string' && u.startsWith('http')) {
            const ref = await fetchRef(u)
            if (ref) { featureRefs.push(ref); identityCount++ }
          }
        }
        // IDENTITY LOCK — the scene direction below is the primary subject.
        // The influencer is an OPTIONAL identity to apply IF the scene features
        // a human, and only if the scene's described subject (gender, age,
        // demographic) matches this identity. If the scene explicitly calls
        // for a different subject ("a young man at a desk"), that wins — do
        // NOT swap it for the influencer's face. This avoids the failure mode
        // where a female influencer + "young man at desk" prompt produces
        // just the influencer's stock portrait with no scene.
        promptPrefix += creatorRequired === true
          ? `THE PERSON: exactly one person is in this photo, and it is the person in the first reference image(s). Same face, hair, skin tone, age and build. If a reference shows several views of them, it is still one person. They look natural and candid, with real skin.\n\n`
          : `IDENTITY LOCK (apply only if compatible with the scene): if the scene below shows a person AND the described subject (gender, age, ethnicity) is compatible with this identity, render THAT person with this exact face, hair, skin tone, and build:\n\n${inf.appearance_prompt}\n\nIf the scene explicitly describes a subject that CONTRADICTS this identity (different gender, very different age), IGNORE this identity block and render the scene's subject as described. The scene direction always wins over the identity lock.\n\nWhen this identity IS used, they appear candidly in the visual — mid-action, natural face, no plastic face, no AI-smooth skin, not posing at the camera, not necessarily centered.\n\n`
      }
    }
    if (typeof studioProductId === 'string' && studioProductId.length > 0) {
      const { data: prod } = await supabase
        .from('user_studio_products')
        .select('name, photo_urls')
        .eq('id', studioProductId).eq('user_id', userId).maybeSingle()
      if (prod) {
        productName = prod.name ?? undefined
        const urls: string[] = Array.isArray(prod.photo_urls) ? prod.photo_urls.slice(0, 2) : []
        for (const u of urls) {
          const ref = await fetchRef(u)
          if (ref) featureRefs.push(ref)
        }
        promptPrefix += `PRODUCT LOCK — the attached reference photo(s) show the EXACT product "${prod.name}". The rendered image MUST feature THIS product, faithfully reproduced from the reference. Do NOT invent a different product from the same category. Do NOT redesign, restyle, recolour, or "upgrade" the product. Do NOT swap it for a generic stand-in. Every scene, prop, and lighting choice in the prompt is styling AROUND this specific product.\n\n`
      }
    }
    // An uploaded product photo goes next to the creator, not instead of them.
    if (identityCount && featureRefs.length === identityCount) featureRefs.push(...uploadedRefs)
    if (featureRefs.length) {
      featureHint = identityCount > 0
        ? `The FIRST ${identityCount} reference image(s) define an exact person — face, hair, skin tone, build ONLY; clothing may change per the prompt.${featureRefs.length > identityCount ? ' The remaining image(s) show the EXACT product — preserve its packaging, label text, colours, shape and proportions perfectly; never redesign it, never substitute a similar-looking product.' : ''} Apply the prompt as scene + styling around them.`
        : 'CRITICAL: The attached reference photos show the ACTUAL product. Reproduce it faithfully — packaging, label text, colours, shape, proportions, materials. Do NOT invent a different-looking product from the same category. Do NOT substitute a generic stand-in. The prompt describes the scene AROUND this exact product; the product itself must be visually identical to the reference.'
    }

    // Several products: one photo each, the main one first (its saved photo, or
    // the one the user attached).
    const others = await loadAdProducts(supabase, userId, moreProductIds)
    if (others.length) {
      const main = featureRefs[identityCount] ?? uploadedRefs[0]
      featureRefs.splice(identityCount, featureRefs.length, ...(main ? [main] : []), ...others)
      const names = [...(main ? [productName ?? 'the main product'] : []), ...others.map(p => p.name)]
      promptPrefix = promptPrefix.replace(/PRODUCT LOCK[\s\S]*$/, '')
      productName = names.join(', ')
      featureHint = `${identityCount ? `The FIRST ${identityCount} reference image(s) define an exact person: face, hair, skin tone, build only. ` : ''}The photo shows ${names.length} DIFFERENT products, once each: ${names.map((n, i) => `reference image ${identityCount + i + 1} is "${n}"`).join(', ')}. Each keeps its own shape, colours, print and lettering exactly, at its real size. Never mix their designs, never repeat one in place of another, never leave one out.`
    }

    // Generate all images in parallel — NB Pro can take 130-250s per call so
    // sequential batches blow the 300s Vercel limit for count > 1.
    const generationId = `nb-${Date.now()}`
    const written = understand === true && !rawMode
      ? await writePhotoPrompt(prompt, {
          ratio: safeRatio,
          // Only product photos: a saved person's pictures come first in featureRefs.
          refs: featureRefs.length ? featureRefs.slice(identityCount) : uploadedRefs,
          productName,
          hasPerson: identityCount > 0,
        })
      : prompt
    const imagePrompt = promptPrefix ? `${promptPrefix}${written}` : written
    const imageOpts = {
      style: safeStyle,
      ratio: safeRatio,
      model,
      resolution: model === 'pro' ? resolution : undefined,
      raw: rawMode,
      ownLook: written !== prompt,
      referenceImages: featureRefs.length ? featureRefs : uploadedRefs.length ? uploadedRefs : undefined,
      referenceHint: featureHint || undefined,
      referenceImageBase64: (featureRefs.length || uploadedRefs.length > 1) ? undefined : safeRefBase64,
      referenceImageMimeType: (featureRefs.length || uploadedRefs.length > 1) ? undefined : safeRefMime,
    }
    const settled = await Promise.allSettled(
      Array.from({ length: safeQuantity }, () => generateNanoBananaImage(imagePrompt, imageOpts))
    )
    const generated = settled.flatMap(r => r.status === 'fulfilled' ? [r.value] : [])
    for (const r of settled) {
      if (r.status === 'rejected') console.error('[generate/image] render failed:', r.reason instanceof Error ? r.reason.message : r.reason)
    }
    if (generated.length === 0) {
      return NextResponse.json({ error: "We couldn't make this photo right now. You weren't charged. Please try again in a few minutes." }, { status: 502 })
    }

    const urls: string[] = []
    for (let i = 0; i < generated.length; i++) {
      const img = generated[i]
      const filename = `image-gen/${userId}-${Date.now()}-${i}.png`
      const buf = Buffer.from(img.imageBase64, 'base64')
      const { error: upErr } = await supabase.storage
        .from('ugc-assets')
        .upload(filename, buf, { contentType: img.mimeType || 'image/png', upsert: false })
      if (upErr) {
        console.error('image upload error:', upErr.message)
        continue
      }
      const { data: { publicUrl } } = supabase.storage.from('ugc-assets').getPublicUrl(filename)
      urls.push(publicUrl)
    }

    if (urls.length === 0) {
      return NextResponse.json({ error: 'All image uploads failed' }, { status: 500 })
    }

    // Store one DB row per generation batch — keeps Library clean.
    const { error: insertError } = await supabase.from('ugc_content').insert([{
      user_id: userId,
      content_type: 'image',
      external_id: generationId,
      storage_url: urls[0],
      metadata: {
        prompt,
        promptSent: written === prompt ? undefined : written,
        style: rawMode ? 'raw' : safeStyle,
        ratio: safeRatio,
        size,
        urls,
        usedReference: !!safeRefBase64,
        referenceCount: imageOpts.referenceImages?.length ?? (safeRefBase64 ? 1 : 0),
        model: model === 'nb2' ? 'nano-banana-2' : 'nano-banana-pro',
        modelUsed: generated[0]?.modelUsed ?? null, // Google's id for the model that really ran
        resolution: model === 'pro' ? resolution : null,
        generatedAt: new Date().toISOString(),
      },
      credit_cost: creditCost,
      status: 'completed',
    }])
    if (insertError) {
      console.error('Database insert error:', insertError)
    }

    // Deduct credits
    credit.charge?.commit()
    const newBalance = credit.charge?.newBalance ?? 0

    // Log transaction
    await supabase.from('credit_transactions').insert({
      user_id: userId,
      amount: creditCost,
      transaction_type: 'generation',
      content_type: 'image',
      description: `Image generation (${safeQuantity} image${safeQuantity > 1 ? 's' : ''})`,
    })

    return NextResponse.json(
      {
        success: true,
        images: urls,
        generationId,
        creditDeducted: creditCost,
        newBalance,
      },
      { status: 201 }
    )
  } catch (error) {
    console.error('Image generation error:', error)

    if (error instanceof Error) {
      if (error.message.includes('API key not configured')) {
        return NextResponse.json(
          { error: 'Image generation service not configured' },
          { status: 500 }
        )
      }
      if (error.message.includes('timeout')) {
        return NextResponse.json(
          { error: 'Generation timeout, please retry' },
          { status: 503 }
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
