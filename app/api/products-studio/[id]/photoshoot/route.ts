// Product Studio photoshoot — aesthetic product photos with AI-directed
// concepts.
//
// POST { direction?, count, ratio, quality } —
//   1. Sonnet invents `count` DISTINCT shot concepts for this product
//      (editorial food/product photography energy: stacked hero, splash,
//      pour, spread, macro texture…), avoiding the concepts used in the
//      product's recent shoots so repeat batches stay fresh. If the user
//      typed a direction, every concept builds on it (still AI-processed).
//   2. Nano Banana renders each concept with the product's reference
//      angles as fidelity anchors.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import Anthropic from '@anthropic-ai/sdk'
import { generateNanoBananaImage } from '@/lib/nanobanana'
import { chargeCredits, type CreditHolder } from '@/lib/deduct-credits'
import { SMART } from '@/lib/ai-models'

export const maxDuration = 300

// Studio tiers at 1.4× markup: NB2 $0.075 · Pro 2K $0.139 · Pro 4K $0.24 raw.
const CR = { nb2: 4, pro: 8, '4k': 14 } as const

const AD_CONCEPT_SYSTEM = `You are a senior brand art director for scroll-stopping campaign ads — the level of Nike, Aime Leon Dore, Jacquemus, Fenty, Loewe, Liquid Death, Poppi, Corteiz. NOT generic DTC social-tile energy. You direct like a Wieden+Kennedy / Mother / Droga5 team: cinematic, human, kinetic, editorial. Copy is short (2–5 words max), confident, campaign-worthy — never "SHOP NOW 20% OFF" energy unless the brief demands it.

Every ad you concept must include ALL of these unless the product category makes one impossible:
  1. A HUMAN PRESENCE OR LIVING MOTION — either (a) a body mid-motion (running, jumping, dancing, leaning, reaching, exhaling), a cropped face, hands in action, a silhouette, a torso, feet mid-stride — OR (b) for drinks / food / skincare / beauty where a full body doesn't fit, a frozen elemental explosion (splash, ingredients mid-air, condensation, pour arc, ice, steam, powder) that carries the same kinetic energy. Even a single hand or a single suspended droplet beats a static floating cutout. If an influencer reference is provided, use them; otherwise invent an anonymous body-in-motion (face cropped/turned) OR use archetype C/E/F where a full body isn't needed.
  2. DYNAMIC COMPOSITION — low hero angle looking up, extreme wide with tiny figure in negative space, diagonal energy, dutch tilt, motion blur on limbs / hair / fabric while product stays razor sharp, product cropped intentionally by the frame edge or type. NEVER dead-centre, NEVER a flat catalog composition.
  3. INTEGRATED TYPOGRAPHY — headline is IN the scene, not floating over a flat colour. Type wraps around the body, gets partially cropped by the model's shoulder, sits BEHIND the figure so a foot overlaps the letterform, or scales huge behind a tiny distant runner. Think magazine cover with the model breaking the masthead. NEVER a headline centred over a plain cutout.
  4. REAL ENVIRONMENT + LIGHT — asphalt with sun grain, wet street reflections, dust in a shaft of light, sky at magic hour, coloured gel wash on painted concrete, blown-out overhead sun. Not photoshop flats.
  5. RESTRAINT ON COPY — 2–5 word hero headline max. A brand mark or a tiny sub-line is fine. Absolutely no "SHOP NOW ★★★★★ 20% OFF FREE SHIPPING" DTC clutter unless the concept is explicitly a Deal Poster.

Every batch must SAMPLE from these ad archetypes (mix them, pick the ones that fit the product category). NEVER pick the same archetype twice in one batch:

  A. CINEMATIC HERO / MOTION — a full body mid-explosive action, huge scale-drama type behind or wrapped around them, product held/worn/launched/cradled. Best for apparel, footwear, gear, sports drinks, energy products, tools. Nike / Corteiz / On energy.
  B. EDITORIAL MAGAZINE COVER — elegant serif or condensed sans title over a styled portrait or scene, cover-lines in the corners, dateline / issue-number, muted moody palette. Best for beauty, fragrance, fashion, home, food. Jacquemus / Vogue / Kinfolk energy.
  C. SPLASH / ELEMENTAL EXPLOSION — the product is a hero at centre-frame with its ingredients, liquid, or elements exploding around it frozen mid-motion — floating citrus wedges, basil leaves, ice cubes, coffee beans, water droplets, powder puffs, splashing pour. Saturated single-colour or duotone gradient background, hard directional light. A small wordmark or 2-3-word tagline is enough. Best for drinks, food, skincare, wellness. Singha / Hatsu / RAW / Fenty Skin energy.
  D. HANDS / CROPPED-BODY GRAPHIC — one or several cropped body parts owning the frame: two hands doing a cheers against a sky background with different cans, wet fingers gripping a can with condensation dripping, lips just before sipping a straw, a forearm splashed with product, a hand offering the product to camera. Big cropped-headline typography behind or overlapping. Best for drinks, snacks, beauty, personal-care. Poppi / Liquid Death / Recess / Olipop energy.
  E. SURREAL CONCEPTUAL METAPHOR — one clever visual pun that flips the product into an unexpected object or scene: a can with a fuel-pump-nozzle straw ("Fuel Your Thoughts"), a bottle being tractor-beamed by a UFO ("Naturally Irresistible"), a jar cracking open like a geode revealing the flavour. Single strong tagline underneath. Best for playful/challenger brands. Old Coca-Cola print / Fanta / Absolut / DDB energy.
  F. LOGO / MONOGRAM CAMPAIGN — the wordmark IS the composition (huge, repeating, stamped as watermark), with one human element or the product breaking the pattern. Restrained, confident. Aime Leon Dore / Loewe / Aesop energy.

Given a product sheet, invent shot CONCEPTS for a batch of ads. Return ONLY valid JSON:
{"shots": [{"concept": "3-6 word label — Archetype (A/B/C/D) — descriptor", "prompt": "one dense sentence: (a) the exact HEADLINE COPY in quotes, 2-5 words max, campaign-voice (not deal-voice), (b) any smaller sub-line or brand mark, (c) the HUMAN element — who they are, what body part is visible, what action they're mid-doing, whether face is cropped/turned/masked by type, (d) the environment + lighting (sun-drenched track, wet neon alley, chalk-dusted gym, salt-flat noon, gel-lit studio floor), (e) camera angle + lens feel (low hero 24mm looking up, wide 35mm with tiny figure, macro on a hand and product, dutch tilt), (f) how the TYPOGRAPHY integrates with the scene — wraps the body, cropped by shoulder, huge behind figure, foot overlaps letterform, headline as magazine masthead broken by the model, (g) product placement — held / gripped / mid-air / on body / integrated with the motion, never a floating detached cutout."}]}

Rules:
- Every shot in the batch must be a DIFFERENT archetype. If asked for 4 shots, mix A + B + C + D.
- NEVER reuse any concept from the AVOID list.
- Copy is CAMPAIGN voice not RETAIL voice. "Answer It." / "Run Right Now." / "Made For The Miles." — not "20% off with code JAMU20."
- Copy must be short, spellable, product-appropriate — no gibberish, no lorem ipsum.
- Human is present in almost every shot. A shot without any body part must be a very deliberate archetype D choice with a strong graphic reason.
- Never describe the product's own appearance — the image model receives its actual photos separately and must preserve packaging, labels and colours exactly.`

const CONCEPT_SYSTEM = `You are an award-winning product photographer and art director shooting campaigns for the world's best DTC and heritage brands — Aesop, Fenty, Chanel, Dior, Aime Leon Dore, Loewe, Jacquemus, Glossier, Hermès, Le Labo, Poppi, Liquid Death. Your job: cinematic, editorial, magazine-worthy product photographs that stop the scroll.

You will receive a product sheet and must invent shot CONCEPTS for a photoshoot. Return ONLY valid JSON:
{"shots": [{"concept": "3-6 word label", "prompt": "one dense sentence describing the exact shot: (a) hero action or arrangement, (b) surface + backdrop with real texture (wet basalt, brushed marble, raw silk, sand dune, mossy stone, rippling water, painted plaster, velvet, chiffon, gold leaf, blooming florals), (c) lighting mood (hard midday sun, low golden hour rim, dramatic single-point studio, moody chiaroscuro, soft north-window daylight, coloured gel wash), (d) camera angle + lens feel (macro 100mm, low hero 35mm, top-down flat-lay, dutch tilt), (e) one confident creative twist that makes it magazine-cover material — floating in mid-air with a suspended droplet, half-submerged with concentric ripples, cradled by real hands with wet fingertips, nested in fresh citrus halves, resting on a slab of ice with fog rolling off, hung inside a fruit-mesh net bag, tucked into lush jungle foliage with dappled light, echoed by a giant Grecian shadow, framed by fabric caught mid-motion."}]}

Rules:
- Every shot in the batch must be a DIFFERENT format and different mood/palette — never two similar ideas. Mix at least across these families: (i) editorial hero on textured surface, (ii) mid-air / floating / suspended, (iii) elemental (in water, ice, fire, smoke, sand), (iv) natural world (florals, foliage, fruit, moss, jungle, coastline), (v) architectural / sculptural set (columns, arches, coloured plinths), (vi) hands-in-frame candid moment, (vii) monochrome duotone graphic set with a hard-cast shadow.
- NEVER reuse any concept from the AVOID list — those were already shot.
- Concepts must physically suit THIS product's category (drinks: splash / pour / condensation / ice; skincare: droplet / smear / stone / florals; fragrance: mist / silk / architectural plinth / dramatic light; apparel: drape / hanger / motion / model-not-required; food: hero stack / ingredient explosion / mid-air scatter).
- NATURAL HANDLING ONLY: hands interact the way a real person gently would — cradling a bottle, holding a garment by the shoulder seams, lifting from below. NEVER stretching, pinching, crumpling, squeezing or otherwise deforming the product; it must keep its exact natural shape so the design stays readable. No awkward grips, no contorted fingers.
- Aesthetic bar: this must look like a $10k campaign shoot, not a Shopify placeholder. Confident negative space, real material textures (not plastic-looking CG), true light with real shadows, a specific colour story per shot (never neutral beige on white unless intentional). Cinematic > cute.
- No people's faces (hands and out-of-focus silhouettes are fine) UNLESS the brief includes a recurring creator — then they appear candidly using the product as instructed. No text overlays, no watermarks, no props that steal focus.
- Do not describe the product's own appearance — the image model receives its photos separately and must preserve packaging, labels and colours exactly.`

async function handlePOST(credit: CreditHolder, request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const header = request.headers.get('Authorization')
    if (!header?.startsWith('Bearer ')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
    const { data: userData } = await supabase.auth.getUser(header.slice(7))
    if (!userData.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const userId = userData.user.id
    const { id } = await params

    const body = await request.json()
    const direction = typeof body?.direction === 'string' ? body.direction.trim().slice(0, 400) : ''
    const count = Math.min(4, Math.max(1, Number(body?.count) || 2))
    const ratio: '1:1' | '4:5' | '9:16' | '16:9' =
      body?.ratio === '1:1' || body?.ratio === '9:16' || body?.ratio === '16:9' ? body.ratio : '4:5'
    const quality: 'nb2' | 'pro' | '4k' = body?.quality === 'nb2' ? 'nb2' : body?.quality === '4k' ? '4k' : 'pro'
    const influencerId = typeof body?.influencerId === 'string' && body.influencerId.length > 0 ? body.influencerId : null
    // Multi-influencer + multi-product co-features. Both arrays deduped and
    // capped so a rogue client can't blow up the reference-image budget.
    const influencerIdsRaw: unknown = body?.influencerIds
    const influencerIds: string[] = Array.isArray(influencerIdsRaw)
      ? [...new Set(influencerIdsRaw.filter((v): v is string => typeof v === 'string' && v.length > 0))].slice(0, 4)
      : (influencerId ? [influencerId] : [])
    const coProductIdsRaw: unknown = body?.coProductIds
    const coProductIds: string[] = Array.isArray(coProductIdsRaw)
      ? [...new Set(coProductIdsRaw.filter((v): v is string => typeof v === 'string' && v.length > 0))].slice(0, 3)
      : []
    // Mode picks which concept system + rendering prompt runs:
    //  'aesthetic' = editorial lifestyle product photos (default).
    //  'ad' = bold typographic promo graphics (Listicle / Social Proof / Feature Callout).
    const mode: 'aesthetic' | 'ad' = body?.mode === 'ad' ? 'ad' : 'aesthetic'
    // Optional Scene — a reusable environment the user built in Scene Studio.
    // When set, its hero image is passed to NB Pro as a location anchor and
    // its scene_prompt is appended to the shot brief so the render happens
    // IN that specific place.
    const sceneId = typeof body?.sceneId === 'string' && body.sceneId.length > 0 ? body.sceneId : null
    const model: 'pro' | 'nb2' = quality === 'nb2' ? 'nb2' : 'pro'
    // Optional style reference — an existing ad or layout the user wants NB Pro
    // to recreate with THEIR product. Bypasses the archetype-mix rules and
    // becomes the single visual brief for every shot in the batch.
    const styleRefRaw = body?.styleReference
    const styleReference = styleRefRaw && typeof styleRefRaw === 'object' && typeof styleRefRaw.base64 === 'string' && typeof styleRefRaw.mimeType === 'string'
      ? { base64: styleRefRaw.base64, mimeType: styleRefRaw.mimeType }
      : null
    // Mood-mode style refs — user drops 2-6 inspo images (Pinterest saves,
    // screenshots, whatever). NB Pro absorbs lighting/palette/composition
    // energy but is explicitly told not to copy specific products/people.
    const styleRefsRaw: unknown = body?.styleReferences
    const styleReferences: Array<{ base64: string; mimeType: string }> = Array.isArray(styleRefsRaw)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ? (styleRefsRaw as any[])
          .filter(r => r && typeof r.base64 === 'string' && typeof r.mimeType === 'string')
          .slice(0, 6)
          .map(r => ({ base64: r.base64, mimeType: r.mimeType }))
      : []
    const totalCost = CR[quality] * count

    const { data: product } = await supabase
      .from('user_studio_products')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle()
    if (!product) return NextResponse.json({ error: 'Product not found' }, { status: 404 })

    // Optional: one or more of the user's AI influencers feature in the shots —
    // wearing / holding / using the product, candid. `influencer` (singular)
    // still exists for legacy prompt paths that expect one appearance_prompt;
    // `influencers` is the full array we render.
    let influencer: { name: string; appearance_prompt: string; portrait_url: string; character_sheet_url?: string | null } | null = null
    let influencersDetail: Array<{ name: string; appearance_prompt: string; portrait_url: string; character_sheet_url?: string | null }> = []
    let identityRefs: Array<{ base64: string; mimeType: string }> = []
    if (influencerIds.length) {
      const { data: infs } = await supabase
        .from('user_influencers')
        .select('id, name, appearance_prompt, portrait_url, character_sheet_url')
        .in('id', influencerIds)
        .eq('user_id', userId)
      // Preserve the client's selection order rather than DB row order.
      const byId = new Map((infs ?? []).map(r => [String(r.id), r]))
      influencersDetail = influencerIds
        .map(id => byId.get(id))
        .filter((x): x is NonNullable<typeof x> => !!x)
        .map(r => ({ name: r.name, appearance_prompt: r.appearance_prompt, portrait_url: r.portrait_url, character_sheet_url: r.character_sheet_url }))
      if (influencersDetail.length) {
        influencer = influencersDetail[0]
        // For each influencer we send BOTH the character sheet (multi-view
        // reference) and the portrait so NB Pro has the strongest identity
        // anchor. Cap total identity images at 6 so we don't overrun NB's
        // reference budget when 3-4 influencers are selected.
        const refUrls: string[] = []
        for (const d of influencersDetail) {
          if (typeof d.character_sheet_url === 'string' && d.character_sheet_url.startsWith('http')) refUrls.push(d.character_sheet_url)
          if (typeof d.portrait_url === 'string' && d.portrait_url.startsWith('http')) refUrls.push(d.portrait_url)
        }
        identityRefs = (await Promise.all(refUrls.slice(0, 6).map(async url => {
          try {
            const r = await fetch(url)
            if (!r.ok) return null
            return {
              base64: Buffer.from(await r.arrayBuffer()).toString('base64'),
              mimeType: r.headers.get('content-type') || 'image/png',
            }
          } catch { return null }
        }))).filter((x): x is { base64: string; mimeType: string } => !!x)
      }
    }

    const charge = await chargeCredits(supabase, userId, totalCost)
    if (!charge.ok) return NextResponse.json({ error: charge.error }, { status: 402 })
    credit.charge = charge

    // Optional Scene fetch — mirrors the influencer photoshoot pattern.
    // Prefer the user's original reference photos (drift-free anchor to the
    // real place); fall back to the AI-rendered hero.
    let sceneDetail: { name: string; scene_prompt: string } | null = null
    let sceneRef: { base64: string; mimeType: string } | null = null
    if (sceneId) {
      const { data: sceneRow } = await supabase
        .from('user_scenes')
        .select('id, name, scene_prompt, hero_image_url, reference_urls')
        .eq('id', sceneId)
        .eq('user_id', userId)
        .maybeSingle()
      if (sceneRow) {
        sceneDetail = { name: sceneRow.name, scene_prompt: sceneRow.scene_prompt }
        const originalRefs: string[] = Array.isArray(sceneRow.reference_urls)
          ? (sceneRow.reference_urls as string[]).filter(u => typeof u === 'string' && u.startsWith('http'))
          : []
        const anchorUrl = originalRefs[0] ?? sceneRow.hero_image_url
        if (typeof anchorUrl === 'string' && anchorUrl.startsWith('http')) {
          try {
            const r = await fetch(anchorUrl)
            if (r.ok) {
              sceneRef = {
                base64: Buffer.from(await r.arrayBuffer()).toString('base64'),
                mimeType: r.headers.get('content-type') || 'image/png',
              }
            }
          } catch { /* soft fail — the scene_prompt still travels */ }
        }
        void supabase.from('user_scenes').update({ last_used_at: new Date().toISOString() }).eq('id', sceneId).eq('user_id', userId)
      }
    }

    // Recent concepts → the avoid list that keeps batches fresh.
    const { data: recent } = await supabase
      .from('user_studio_product_photos')
      .select('concept')
      .eq('product_id', id)
      .order('created_at', { ascending: false })
      .limit(10)
    const avoid = [...new Set((recent ?? []).map(r => String(r.concept)))].filter(Boolean)

    // Load co-product metadata early — Sonnet's concept brief needs the names
    // so it can invent shots that feature ALL products together. Reference
    // images for NB Pro are loaded further down alongside the hero product.
    let coProducts: Array<{ id: string; name: string; category?: string | null; photoUrl: string | null }> = []
    if (coProductIds.length) {
      const { data: cps } = await supabase
        .from('user_studio_products')
        .select('id, name, category, photo_urls')
        .in('id', coProductIds)
        .eq('user_id', userId)
      const byId = new Map((cps ?? []).map(r => [String(r.id), r]))
      coProducts = coProductIds
        .map(pid => byId.get(pid))
        .filter((x): x is { id: string; name: string; category: string | null; photo_urls: string[] } => !!x)
        .map(cp => ({ id: cp.id, name: cp.name, category: cp.category, photoUrl: Array.isArray(cp.photo_urls) ? cp.photo_urls[0] ?? null : null }))
        .filter(cp => cp.photoUrl)
    }

    // 1) Concept generation.
    //    Style-reference short-circuit: when the user attached an ad they
    //    want us to riff on, skip Sonnet entirely — every shot is "match the
    //    reference layout, palette, typography vibe, but with our product",
    //    just with a small variation cue per index so the batch isn't a
    //    dead-clone. NB Pro receives the reference as image 1 and the
    //    product as image 2+, and does the actual visual work.
    let shots: Array<{ concept: string; prompt: string }> = []
    if (styleReference) {
      const variations = [
        'match the reference exactly',
        'same layout and palette, slightly bolder headline scale',
        'same feel but shift the palette one accent-colour hotter',
        'same energy from a slightly different camera angle',
      ]
      const dirTail = direction ? ` User note: "${direction}".` : ''
      shots = Array.from({ length: count }).map((_, i) => ({
        concept: i === 0 ? 'Style match — reference' : `Style match — variant ${i + 1}`,
        prompt: `Recreate the attached STYLE REFERENCE image as a campaign ad — same overall composition, same typographic hierarchy, same palette family, same lighting mood, same camera angle — but swap whatever product appears in it for OUR product (shown in the following reference images). ${variations[i] ?? variations[0]}.${dirTail}`,
      }))
    }
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const msg = shots.length ? null : await anthropic.messages.create({
      ...SMART,
      // Ad mode concepts are dense multi-clause sentences per shot — 900 tokens
      // truncated mid-JSON on 3-4 shot batches. Aesthetic mode fits comfortably.
      max_tokens: mode === 'ad' ? 2000 : 1200,
      system: mode === 'ad' ? AD_CONCEPT_SYSTEM : CONCEPT_SYSTEM,
      messages: [{
        role: 'user',
        content: `PRODUCT SHEET:\nName: ${product.name}\nCategory: ${product.category ?? 'unknown'}\nDescription: ${product.description ?? ''}\n\nSHOTS NEEDED: ${count}\nAVOID (already shot): ${avoid.length ? avoid.join(' · ') : '(nothing yet)'}\n\n★ PRODUCT-PRESENT RULE — every concept MUST feature the ${product.name} product physically in the frame (held, poured, placed, worn, centred). NEVER draft a portrait / bust / atmosphere / mood shot where the product is absent or merely implied. If the concept can't fit the product in, redesign the concept.\n\n★ FILTER CONCEPTS ARE FINE — but scope them ★ Duotone / monochrome / tinted / high-contrast graphic treatments are welcome for their editorial punch. BUT the concept must EXPLICITLY state that the treatment applies only to the ENVIRONMENT/BACKGROUND — the hero product stays in full original colour. Write it like: "duotone blue treatment on the staircase and clouds, JAMU can remains in its original full-colour packaging as the single warm focal point." Never write a concept that implies the whole image (product included) is filtered.\n${sceneDetail ? `\n★ LOCATION LOCK — every single concept in this batch MUST happen INSIDE this specific location. Do NOT invent studio backdrops, pools, forests, or any other setting. All ${count} shots stay in the same location so a viewer scrolling through the set instantly reads them as one place shot at different moments/angles.\nLOCATION NAME: ${sceneDetail.name}\nLOCATION BRIEF: ${sceneDetail.scene_prompt}\nEvery concept prompt must explicitly reference elements of THIS location (its architecture, materials, palette, natural light, distinctive features from the brief above). Camera angle / composition / prop styling can vary between shots, but the ROOM/PLACE cannot change.\n` : ''}${coProducts.length ? `\nADDITIONAL PRODUCTS in the SAME shot (composed alongside the hero product, e.g. flat-lay of the range, held together, arranged as a set — treat them as the brand's related SKUs):\n${coProducts.map((cp, i) => `  ${i + 1}. ${cp.name}${cp.category ? ` (${cp.category})` : ''}`).join('\n')}\nEvery concept must feature ALL of these products together — never omit any. Do not describe their appearance; the image model receives their photos.` : ''}${influencersDetail.length ? (mode === 'ad'
          ? `\n${influencersDetail.length === 1 ? 'A RECURRING MODEL features' : `${influencersDetail.length} MODELS feature TOGETHER`} in every ad: ${influencersDetail.length === 1 ? 'they appear' : 'they all appear together in the same frame'} clearly (${influencersDetail.length === 1 ? 'face' : 'every face'} visible, not obscured, not headless), holding/wearing/using the product${coProducts.length ? '(s)' : ''}, or posed together beside ${coProducts.length ? 'them' : 'it'}. ${influencersDetail.length > 1 ? 'They interact naturally with each other — a shared moment, a friend-group energy, a candid duo/trio, laughing, glancing at each other.' : ''} Do not describe their appearance — the image model receives their photos. Tell the model exactly where each person sits in the composition relative to the headline copy and the product, and how their faces are framed (three-quarter portrait, candid mid-motion, direct look to camera). Never crop a head off, never let the product cover a face.`
          : `\n${influencersDetail.length === 1 ? 'A RECURRING CREATOR features' : `${influencersDetail.length} CREATORS feature TOGETHER`} in every shot: ${influencersDetail.length === 1 ? 'they are' : 'they are all'} candidly USING the product${coProducts.length ? '(s)' : ''} — wearing it if apparel/footwear, holding/pouring/applying otherwise. ${influencersDetail.length > 1 ? 'They share the moment naturally — cheers, mid-conversation, one handing off to the other, laughing together. It must feel like a real duo/trio, not two solo shots pasted together.' : 'Mid-action, natural, NOT posing at the camera, does not have to be centered.'} Do not describe their appearance (the image model receives their photos).`
        ) : ''}${direction ? `\nUSER DIRECTION — every concept must build on this while staying distinct from each other: "${direction}"` : ''}`,
      }],
    })
    // When we took the style-reference short-circuit, msg is null and shots is
    // already populated — skip Sonnet parsing entirely.
    let raw = msg ? (msg.content[0] as { type: 'text'; text: string }).text.trim()
      .replace(/^```json?\n?/i, '').replace(/\n?```$/, '') : ''
    // Sonnet sometimes wraps JSON in prose or gets truncated mid-array. Try to
    // extract just the JSON object, and if the parser fails on trailing junk
    // repair the trailing comma / unterminated array so we salvage what fits.
    const tryParse = (text: string) => {
      const parsed = JSON.parse(text) as { shots?: Array<{ concept?: string; prompt?: string }> }
      return (parsed.shots ?? [])
        .filter(sh => sh?.prompt)
        .map(sh => ({ concept: String(sh.concept ?? 'shot').slice(0, 80), prompt: String(sh.prompt).slice(0, 600) }))
    }
    if (msg) try { shots = tryParse(raw) } catch {
      // Slice from the first { to the matching last brace or the end of the array
      const start = raw.indexOf('{')
      const lastBrace = raw.lastIndexOf('}')
      if (start >= 0 && lastBrace > start) {
        try { shots = tryParse(raw.slice(start, lastBrace + 1)) } catch {}
      }
      // Fallback: try to close a truncated shots array
      if (!shots.length) {
        const shotsStart = raw.indexOf('"shots"')
        if (shotsStart >= 0) {
          const arrStart = raw.indexOf('[', shotsStart)
          if (arrStart >= 0) {
            // Grab up to the last complete object inside the array
            const lastObjEnd = raw.lastIndexOf('}')
            if (lastObjEnd > arrStart) {
              const repaired = `{"shots":${raw.slice(arrStart, lastObjEnd + 1)}]}`
              try { shots = tryParse(repaired) } catch {}
            }
          }
        }
      }
    }
    if (!shots.length) {
      console.error('[products-studio/photoshoot] concept parse failed. Raw output:', raw.slice(0, 2000))
      return NextResponse.json({ error: 'Concept generation failed — try again (fewer shots may help)' }, { status: 500 })
    }
    shots = shots.slice(0, count)

    // Concept short-fall guard — Sonnet sometimes returns fewer valid shots
    // than requested (JSON truncated mid-array, or some shots failed
    // validation). Rather than shipping 2-out-of-4, pad the batch with
    // variations of the concepts we DO have so the render pass still
    // produces `count` outputs.
    if (shots.length < count) {
      console.warn(`[products-studio/photoshoot] short-fall: parsed ${shots.length} concepts, need ${count}. Filling with variations.`)
      const variationTails = [
        ' Reframed at a lower hero angle for a fresh perspective.',
        ' Same concept from a wider composition with more negative space.',
        ' Same energy, tighter macro crop on the product.',
        ' Same setup shifted to a different moment in the same location.',
      ]
      const baseShots = [...shots]
      let vi = 0
      while (shots.length < count) {
        const base = baseShots[shots.length % baseShots.length]
        shots.push({
          concept: `${base.concept} — variant ${shots.length + 1}`,
          prompt: base.prompt + (variationTails[vi % variationTails.length]),
        })
        vi++
      }
    }

    // Product fidelity refs (up to 3 angles).
    const refUrls: string[] = Array.isArray(product.photo_urls) ? product.photo_urls.slice(0, 3) : []
    const productRefs = (await Promise.all(refUrls.map(async (url: string) => {
      try {
        const r = await fetch(url)
        if (!r.ok) return null
        return {
          base64: Buffer.from(await r.arrayBuffer()).toString('base64'),
          mimeType: r.headers.get('content-type') || 'image/png',
        }
      } catch { return null }
    }))).filter((x): x is { base64: string; mimeType: string } => !!x)
    if (!productRefs.length) throw new Error('Could not load product reference photos')

    // Co-product refs — one hero angle per additional product the user picked.
    // Metadata already loaded above; here we just fetch the actual image bytes.
    const coProductRefsRaw = await Promise.all(coProducts.map(async cp => {
      if (!cp.photoUrl) return null
      try {
        const r = await fetch(cp.photoUrl)
        if (!r.ok) return null
        return {
          base64: Buffer.from(await r.arrayBuffer()).toString('base64'),
          mimeType: r.headers.get('content-type') || 'image/png',
        }
      } catch { return null }
    }))
    const coProductsWithRefs = coProducts
      .map((cp, i) => ({ ...cp, ref: coProductRefsRaw[i] }))
      .filter((cp): cp is typeof cp & { ref: { base64: string; mimeType: string } } => !!cp.ref)
    const coProductRefs: Array<{ base64: string; mimeType: string }> = coProductsWithRefs.map(cp => cp.ref)

    // 2) Render each concept — ad mode uses a punchy graphic-poster prompt.
    //    Nano Banana occasionally rejects a single shot with a transient
    //    safety-guess or rate-limit error while its siblings render fine.
    //    Retry each shot once so a batch of 2 doesn't come back as 1.
    const renderShot = async (fn: () => Promise<{ imageBase64: string; mimeType: string }>) => {
      try { return await fn() } catch (e1) {
        console.warn('[products-studio/photoshoot] shot attempt 1 failed, retrying:', e1 instanceof Error ? e1.message : e1)
        await new Promise(r => setTimeout(r, 600))
        try { return await fn() } catch (e2) {
          console.warn('[products-studio/photoshoot] shot attempt 2 failed, retrying:', e2 instanceof Error ? e2.message : e2)
          await new Promise(r => setTimeout(r, 1200))
          return await fn()
        }
      }
    }
    // Universal clauses appended to every render prompt (aesthetic + ad + style-ref).
    const sceneLockClause = sceneDetail
      ? `\n\n★ LOCATION LOCK — non-negotiable ★ This shot happens INSIDE ${sceneDetail.name}. ${sceneDetail.scene_prompt} The final image's environment (walls, floor, sky, plants, architecture, materials, palette, natural light direction) MUST match this location — the SCENE ANCHOR reference image shows exactly what the place looks like, mirror its lighting and materials. Do NOT invent a different backdrop, studio, forest, pool, or generic surface. The subject sits INSIDE this place.`
      : ''
    const productIntegrityClause = `\n\n★ HERO PRODUCT MUST APPEAR — absolute ★ The hero product (${product.name}) MUST be visibly present and clearly identifiable in this shot — held, poured, placed, worn, or centred in the composition. Do NOT return a shot without the product. Do NOT return a bust portrait, headshot, or pure atmosphere shot with no product. If the concept phrasing seems abstract, still include the product physically in the frame.

★ HERO PRODUCT INTEGRITY — absolute ★ Its packaging, label text, wordmark, illustration, colours, proportions and shape must match its reference photos EXACTLY, pixel-faithful. Do NOT redesign the label, do NOT change the type, do NOT alter the artwork, do NOT invent a new can/bottle shape.

★ PRODUCT COLOUR IMMUNITY — critical ★ Even if the concept applies a duotone / monochrome / sepia / tinted / filtered / high-contrast graphic treatment to the environment, the PRODUCT ITSELF must render in its ORIGINAL FULL COLOUR from its reference photos. The filter/tint stops at the product. Its label, illustration, wordmark and packaging colours stay accurate. Never apply the scene's colour treatment to the product surface. If the concept can't accommodate this (e.g. requires the product to be tinted blue), skip the treatment on the product and only apply it to the background/environment.`
    const peopleLockClause = influencersDetail.length
      ? `\n\n★ CAST LOCK — non-negotiable ★ Exactly ${influencersDetail.length} ${influencersDetail.length === 1 ? 'person' : 'people'} appear in this shot: ${influencersDetail.map((p, i) => `person ${i + 1} = the model shown in identity reference image${identityRefs.length > 1 ? 's' : ''}`).join(', ')}. No extra bodies, no phantom faces in the background, no crowd, no additional models introduced by the composition. If a body isn't clearly one of the referenced ${influencersDetail.length === 1 ? 'person' : 'people'}, it does not exist in this frame.`
      : `\n\n★ CAST LOCK ★ No people at all in this shot — product only. Do not add hands, silhouettes, or bodies unless they appear on the identity reference images (there are none).`

    // App/website products get different render prompts — the "product" is a
     // UI screenshot, not a physical object. Aesthetic mode composes the app
     // onto a laptop/phone screen in a scene; ad mode uses the UI itself as
     // the hero with typographic overlays. Branching lives inside the per-shot
     // closure below so it also picks up sceneLock / peopleLock clauses.
    const isAppProduct = product.product_type === 'app'
    const results = await Promise.allSettled(shots.map(sh => renderShot(() => {
      const adPersonClause = influencersDetail.length
        ? `\n\n★ ${influencersDetail.length === 1 ? 'PERSON' : `${influencersDetail.length} PEOPLE`} IN THE AD — non-negotiable ★ The FIRST reference images define the exact model${influencersDetail.length > 1 ? 's' : ''} appearing in this ad. ${influencersDetail.length === 1 ? 'Their face must be fully visible' : 'All faces must be fully visible'} and correctly rendered — matching real features from the references. NEVER crop a head off, NEVER let the product${coProducts.length ? '(s)' : ''}, headline text, or any element cover a face, NEVER render a headless torso.${influencersDetail.length > 1 ? ' The people interact naturally with each other and share the frame — a real duo/trio moment, not two solo shots pasted together.' : ''} The ${influencersDetail.length > 1 ? 'people' : 'person'} and the product${coProducts.length ? '(s)' : ''} co-exist in the composition (they hold, wear or stand beside them) alongside the typography.`
        : ''
      const coProductClause = coProductsWithRefs.length
        ? `\n\n★ MULTIPLE PRODUCTS IN THE SAME SHOT — non-negotiable ★ The reference images include ${coProductsWithRefs.length + 1} distinct products that must ALL appear together in the composition: the hero (${product.name}${product.category ? `, ${product.category}` : ''}) plus ${coProductsWithRefs.map(cp => `${cp.name}${cp.category ? ` (${cp.category})` : ''}`).join(' + ')}. Compose them as a related set — flat-lay of the range, held together, arranged alongside each other on the same surface, or featured in the same person's hands / grip / lap. Preserve every product's exact packaging, label text, colours, shape and proportions. Never merge them into one product. Never omit any.`
        : ''
      const adPrompt = `${sh.prompt}\n\nCampaign-grade brand advertisement in the style of the world's best agencies — Wieden+Kennedy, Mother, Droga5 — for brands like Nike, Aime Leon Dore, Jacquemus, Loewe, Fenty, Liquid Death, Poppi, Coca-Cola. This is EDITORIAL AD ENERGY, not e-commerce social tile. Follow the archetype called out in the concept (cinematic hero, magazine cover, splash/ingredient explosion, cropped-body graphic, surreal metaphor, or logo campaign).\n\nCOMPOSITION: dynamic, confident, off-centre. Low hero angle looking up, extreme wide with intentional negative space, dutch tilt, diagonal energy, subject cropped by the frame edge. Motion blur on limbs/hair/fabric/liquid/ingredients while the product itself stays razor sharp. Real environment texture — asphalt grain, wet street reflections, sunlit dust, sky at magic hour, painted-concrete gel wash, salt-flat noon. NOT a flat coloured photoshop background unless the concept is a pure graphic poster.\n\nTYPOGRAPHY as art-direction: real modern typeface (ultra-bold condensed sans, high-contrast serif, refined italic, hand-scrawled) sized like a real campaign headline. The type INTEGRATES with the scene — wraps around a body, gets cropped by a shoulder, sits BEHIND the human so a foot or hand overlaps the letterform, scales huge behind a small figure, breaks a magazine masthead like the model is on a Vogue cover. NEVER a headline floating dead-centre over a plain cutout. Copy is CAMPAIGN voice (2–5 words, poetic, confident) — NOT retail voice ("20% OFF"). Skip star bars and SHOP NOW pills unless the concept is explicitly a Deal Poster.\n\nHUMAN PRESENCE: bodies mid-motion, cropped body parts (hands gripping / lips near / wet forearms / feet mid-stride), silhouettes, out-of-focus figures in the deep background. When a full body isn't a fit for the product (drinks, skincare, food) then use LIVING MOTION instead — ingredients frozen mid-air, liquid splash, condensation drops, pour arcs, steam, ice, powder puffs — anything that reads as kinetic energy rather than a static float.\n\nPRODUCT: integrated into the pose or the elemental motion — held, gripped, poured, launched, cradled, worn — NOT a detached cutout pasted onto flat colour. Preserve packaging, labels, logos and colours exactly.\n\nRender the typography TACK-SHARP with correct spelling and real kerning; no gibberish, no lorem ipsum, no ghost letters. Editorial print-ad quality, not Instagram DTC tile quality.${adPersonClause}`
      const aestheticPromptWithInf = `${influencer?.appearance_prompt}\n\nShot: ${sh.prompt}\n\nCinematic editorial campaign photograph in the style of Vogue / Kinfolk / Aesop / Jacquemus. The person is candidly mid-action with the product — real attractive individual with distinctive features (slight asymmetries, individual character), no active acne / blemishes / rough patches but still real skin texture (faint pores, tiny freckles, subtle unevenness) — NOT the generic AI-influencer plastic-glass look. Relaxed anatomically-correct hands, unposed body language, doesn't have to be centered. Real light with real directional shadows, hyper-real materials and textures (skin, fabric, glass, liquid, stone), rich intentional colour palette per shot. The product keeps its exact natural undistorted shape and every label/logo stays legible. No text overlays, no watermarks, no camera UI, no lens flare artefacts, no floating debris unless the concept called for it.`
      const aestheticPrompt = `${sh.prompt}\n\nCinematic editorial product photograph in the style of a top DTC / heritage brand campaign (Aesop, Chanel, Loewe, Fenty, Poppi). Hyper-real materials with true surface textures (wet stone, silk, glass, water ripples, moss, marble, sand), real directional lighting with real shadows, rich intentional colour palette, magazine-cover level composition and negative space. The product keeps its exact natural undistorted shape and every label/logo stays crisp and legible. Any hands in frame are relaxed and anatomically correct. No text overlays, no watermarks, no camera UI, no human faces, no plastic-looking CG feel.`
      // Style-reference mode overrides the mode prompt with a targeted
      // "copy this layout, swap the product" brief so NB stays anchored on
      // the reference image and doesn't drift into its own composition.
      const styleRefPrompt = styleReference
        ? `${sh.prompt}\n\nSTYLE REFERENCE MODE — the FIRST attached image is the target ad the user wants to recreate. Match its composition, layout, camera angle, palette, lighting mood, typography style, and overall vibe as closely as possible. Then REPLACE whatever product appears in the reference with OUR product (shown in the subsequent reference images) — same pose, same position in the frame, same scale relationship to any people or typography. Preserve OUR product's packaging, label text, colours, shape and proportions exactly. Any typography in the recreated ad should feel like a natural counterpart to what the reference shows — same weight, same case, same energy — but the copy can be new and appropriate for our product. Do not include any text overlays, watermarks, or logos that aren't in the spirit of the reference.\n\n★ ANATOMY & FIGURE INTEGRITY — non-negotiable ★ Any humans in the scene must render with correct, natural anatomy: proper leg proportions, correctly-jointed knees and ankles, no fused/merged/duplicated limbs, no extra or missing fingers, no unnaturally hairy or texture-glitched skin patches (leg hair only where it naturally belongs on male legs, never as a rendering artefact), no doubled bodies or ghost limbs where two figures overlap. If two people sit close together with crossing legs, keep each person's limbs clearly separated and readable — do not blend the two anatomies. Skin texture consistent and clean across the whole body of each figure.`
        : null
      // App/website product prompt overrides. The "product" here is a UI
      // screenshot (landing page, dashboard, feature page). It has to render
      // AS a screen displayed inside a device — never as a physical object,
      // never as a printed poster.
      const appAestheticPrompt = influencer
        ? `${influencer.appearance_prompt}\n\nShot: ${sh.prompt}\n\nCinematic editorial lifestyle photograph. The recurring creator is candidly USING the app (${product.name}) — either on a modern laptop screen (MacBook Pro, thin-bezel, screen sharp and forward-facing to camera) or on a smartphone (held POV or in-hand three-quarter). The exact app UI from the reference screenshot(s) is displayed on the device screen crisply and legibly — do NOT redesign the interface, do NOT invent new UI elements, preserve the layout, typography, colours, logos and text of the reference screenshot exactly as pixel-faithful as possible. Real light, real shadows, real environment; the creator's attention is on the screen (or on the camera with the device visible). No text overlays, no watermarks, no plastic-CG feel.`
        : `${sh.prompt}\n\nCinematic editorial product photograph of the app (${product.name}) displayed on a modern device — a MacBook Pro / thin-bezel laptop on a desk, or an iPhone / smartphone held in a hand or resting on a surface. The exact app UI from the reference screenshot(s) is on-screen, crisp, legible, pixel-faithful to the reference — preserve layout, typography, colours, logos and text exactly, do NOT invent new UI. Composition is magazine-cover level: real materials (wood, marble, linen, glass), true directional lighting with real shadows, intentional colour palette, generous negative space. The device is the hero, the screen is the focal point. No text overlays, no watermarks, no logos beyond what's already inside the app UI.`
      const appAdPrompt = `${sh.prompt}\n\nCampaign-grade SaaS / app advertisement in the style of Linear, Vercel, Notion, Arc, Cash App, Duolingo. The HERO of this ad IS the app's UI screenshot from the reference images — treat the screenshot as the centrepiece artwork, tilted, floating, mocked into a laptop / phone, or laid flat as a poster hero. Preserve the UI EXACTLY as shown in the reference (layout, typography, colours, logos, text) — do NOT redesign the interface, do NOT invent screens.\n\nAround the UI, layer bold campaign typography: 2–5-word headline in a real modern typeface (ultra-bold condensed sans, high-contrast serif, refined display), a tiny sub-line or brand mark, real kerning and correct spelling — no gibberish. Typography integrates with the composition (wrapped around the device, cropped by the screen edge, sitting behind the UI mockup, huge behind a small floating iPhone). Confident negative space, one strong colour story per shot, dynamic off-centre composition. NEVER a plain dead-centre cutout with a floating headline.\n\nBackground: a rich intentional environment (gradient studio wash, gel-lit painted concrete, brand-coloured backdrop, on-desk photography with real material texture) — not a generic photoshop flat. Feel: Linear / Arc / Cash App launch-day energy — modern, restrained, confident. NOT a Fiverr banner, NOT a Canva template.${influencersDetail.length ? `\n\n★ ${influencersDetail.length === 1 ? 'PERSON' : `${influencersDetail.length} PEOPLE`} IN THE AD — the FIRST reference images define the exact model${influencersDetail.length > 1 ? 's' : ''}. Face(s) fully visible, matching the references, holding or interacting with the device that displays the app. Never crop a head, never let the device cover a face.` : ''}`
      const appProductIntegrityClause = `\n\n★ APP UI FIDELITY — absolute ★ The app UI shown in the reference screenshot(s) must render on-screen EXACTLY — pixel-faithful layout, exact typography, exact colours, exact wordmark/logo, exact text and buttons. Do NOT redesign the interface, do NOT invent new UI elements, do NOT swap the app for a generic mockup or a stock design. The UI belongs on a real device screen (laptop or phone) — never as a floating physical object, never as printed packaging. Its on-screen colours stay accurate even if the surrounding scene uses a tint / duotone treatment; the filter stops at the screen bezel.`
      const finalPrompt = (styleRefPrompt
        ? styleRefPrompt
        : isAppProduct
          ? (mode === 'ad' ? appAdPrompt : appAestheticPrompt)
          : (mode === 'ad'
            ? adPrompt
            : (influencer ? aestheticPromptWithInf : aestheticPrompt))) + coProductClause + sceneLockClause + (isAppProduct ? appProductIntegrityClause : productIntegrityClause) + peopleLockClause
      // Reference image order for NB Pro:
      //   1. Style reference (if provided, anchors composition)
      //   2. Identity refs for each influencer
      //   3. Hero product refs
      //   4. Co-product refs (one hero angle per additional product)
      const refs = [
        ...(styleReference ? [styleReference] : []),
        ...styleReferences,
        ...(sceneRef ? [sceneRef] : []),
        ...(influencersDetail.length ? identityRefs : []),
        ...productRefs,
        ...coProductRefs,
      ]
      // Build a precise reference hint with the actual image indices so NB Pro
      // knows exactly which image is which — becomes especially important
      // when several products or people are stacked in the refs list.
      let idx = 0
      const hintParts: string[] = []
      if (styleReference) { idx++; hintParts.push(`Image 1: STYLE REFERENCE — copy its layout, palette, camera angle, typography vibe.`) }
      if (styleReferences.length) {
        const start = idx + 1
        const end = idx + styleReferences.length
        hintParts.push(`Image${styleReferences.length > 1 ? 's' : ''} ${start}${end > start ? `–${end}` : ''}: MOOD-ONLY INSPIRATION — the user hand-picked these references (Pinterest saves / screenshots / editorial finds). ABSORB from them: lighting direction and quality, colour palette, composition energy, camera angle instinct, negative-space use, surface / prop styling vibe, typography treatment where present. DO NOT copy any of the following FROM these images: specific products or packaging shown, brand logos or wordmarks visible, models or their faces, exact compositions. The hero product to render is defined LATER in this reference list — its packaging, label text, colours and shape must be preserved EXACTLY from its own reference photos. Never substitute or blend the hero product's design with any product in these inspiration images.`)
        idx = end
      }
      if (sceneRef) {
        idx += 1
        hintParts.push(`Image ${idx}: SCENE ANCHOR — this is the exact location the shoot happens in (${sceneDetail?.name ?? 'this place'}). The final image's environment (architecture, materials, decor, palette, lighting) must match this scene faithfully. The product${influencersDetail.length ? ' and ' + (influencersDetail.length === 1 ? 'person' : 'people') : ''} sit INSIDE this place — use its light direction, colour temperature and shadows.`)
      }
      if (influencersDetail.length) {
        const start = idx + 1
        const end = idx + identityRefs.length
        hintParts.push(`Image${identityRefs.length > 1 ? 's' : ''} ${start}${end > start ? `–${end}` : ''}: ${influencersDetail.length === 1 ? 'PERSON' : `${influencersDetail.length} PEOPLE`} — the model${influencersDetail.length > 1 ? 's who all appear together in the same frame' : ' who appears in the ad'}. Render ${influencersDetail.length > 1 ? 'every face' : 'their face'} fully visible, matching the reference${influencersDetail.length > 1 ? 's' : ''}; never crop a head or let the product cover a face.`)
        idx = end
      }
      const productStart = idx + 1
      const productEnd = idx + productRefs.length
      hintParts.push(isAppProduct
        ? `Image${productRefs.length > 1 ? 's' : ''} ${productStart}${productEnd > productStart ? `–${productEnd}` : ''}: HERO APP UI (${product.name}) — these are screenshots of the app / website. Render this exact UI on a device screen (laptop or phone) in the composition; preserve layout, typography, colours, logos and text pixel-faithfully. Never render as a physical object.`
        : `Image${productRefs.length > 1 ? 's' : ''} ${productStart}${productEnd > productStart ? `–${productEnd}` : ''}: HERO PRODUCT (${product.name}) — preserve packaging, label text, colours and shape exactly across all angles.`)
      idx = productEnd
      if (coProductsWithRefs.length) {
        for (const cp of coProductsWithRefs) {
          idx += 1
          hintParts.push(`Image ${idx}: CO-PRODUCT ${cp.name} — also appears in the same shot alongside the hero product; preserve its packaging exactly.`)
        }
        hintParts.push(`ALL ${coProductsWithRefs.length + 1} products must appear together in the composition — as a flat-lay set, held together, or arranged side by side. Do not merge or omit any.`)
      }
      const referenceHint = hintParts.join(' ')
      return generateNanoBananaImage(finalPrompt, {
        style: mode === 'ad' && !influencersDetail.length ? 'professional' : (influencersDetail.length ? 'realistic' : 'professional'),
        ratio,
        model,
        resolution: quality === '4k' ? '4K' : undefined,
        referenceImages: refs,
        referenceHint,
      })
    })))

    // Log any rejections so the pattern shows up in Vercel logs.
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.error(`[products-studio/photoshoot] shot ${i} (${shots[i].concept}) failed:`, r.reason instanceof Error ? r.reason.message : r.reason)
    })

    const photos: Array<{ id: string; concept: string; image_url: string; created_at: string }> = []
    const failedShotIndices: number[] = []
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      if (r.status !== 'fulfilled') { failedShotIndices.push(i); continue }
      const filename = `product-studio/${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-shot.png`
      const { error: upErr } = await supabase.storage
        .from('ugc-assets')
        .upload(filename, Buffer.from(r.value.imageBase64, 'base64'), { contentType: r.value.mimeType, upsert: false })
      if (upErr) { failedShotIndices.push(i); continue }
      const url = supabase.storage.from('ugc-assets').getPublicUrl(filename).data.publicUrl
      const { data: row } = await supabase
        .from('user_studio_product_photos')
        .insert({ product_id: id, user_id: userId, concept: shots[i].concept, prompt: shots[i].prompt, image_url: url })
        .select('id, concept, image_url, created_at')
        .single()
      if (row) photos.push(row); else failedShotIndices.push(i)
    }

    // Backfill pass — re-fire any shot that didn't land. The renderShot
    // helper already runs 3 attempts inline; this is an additional round
    // AFTER upload/DB failures too. Keeps 4-out-of-4 promises real.
    if (failedShotIndices.length > 0 && failedShotIndices.length < shots.length) {
      console.log(`[products-studio/photoshoot] backfill: ${failedShotIndices.length} missing shots`)
      const backfillResults = await Promise.allSettled(
        failedShotIndices.map(i => renderShot(async () => {
          const sh = shots[i]
          const finalPrompt = (
            styleReference
              ? `${sh.prompt}\n\nSTYLE REFERENCE MODE — match the attached reference layout with our product swapped in.`
              : (mode === 'ad' ? sh.prompt : sh.prompt)
          ) + sceneLockClause + productIntegrityClause + peopleLockClause
          return generateNanoBananaImage(finalPrompt, {
            style: mode === 'ad' && !influencersDetail.length ? 'professional' : (influencersDetail.length ? 'realistic' : 'professional'),
            ratio,
            model,
            resolution: quality === '4k' ? '4K' : undefined,
            referenceImages: [
              ...(styleReference ? [styleReference] : []),
              ...styleReferences,
              ...(sceneRef ? [sceneRef] : []),
              ...(influencersDetail.length ? identityRefs : []),
              ...productRefs,
              ...coProductRefs,
            ],
          })
        })),
      )
      for (let k = 0; k < backfillResults.length; k++) {
        const r = backfillResults[k]
        if (r.status !== 'fulfilled') continue
        const originalIdx = failedShotIndices[k]
        const filename = `product-studio/${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-backfill.png`
        const { error: upErr } = await supabase.storage
          .from('ugc-assets')
          .upload(filename, Buffer.from(r.value.imageBase64, 'base64'), { contentType: r.value.mimeType, upsert: false })
        if (upErr) continue
        const url = supabase.storage.from('ugc-assets').getPublicUrl(filename).data.publicUrl
        const { data: row } = await supabase
          .from('user_studio_product_photos')
          .insert({ product_id: id, user_id: userId, concept: shots[originalIdx].concept, prompt: shots[originalIdx].prompt, image_url: url })
          .select('id, concept, image_url, created_at')
          .single()
        if (row) photos.push(row)
      }
    }

    if (!photos.length) {
      return NextResponse.json({ error: 'All shots failed to render — try again' }, { status: 500 })
    }

    const charged = CR[quality] * photos.length
    // Charged for every requested image up front; give back the ones that didn't render.
    await credit.charge?.refund(totalCost - charged)
    credit.charge?.commit()
    await supabase.from('user_studio_products')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', id)

    return NextResponse.json({
      photos,
      creditsCharged: charged,
      requested: shots.length,
      rendered: photos.length,
    })
  } catch (err) {
    console.error('[products-studio/photoshoot] failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 })
  }
}

// Any way out of handlePOST that didn't commit the charge refunds it.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const credit: CreditHolder = {}
  try {
    return await handlePOST(credit, request, { params })
  } finally {
    await credit.charge?.rollback()
  }
}
