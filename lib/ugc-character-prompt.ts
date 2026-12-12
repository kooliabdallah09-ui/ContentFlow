// Character-prompt chain for the new UGC pipeline.
//
// Two-model chain:
//   1. Haiku turns the product + freeform user direction into a "character
//      idea" one-liner (age band, vibe, niche). Example output:
//        "a mid-20s influencer who posts everyday skincare routines"
//   2. Sonnet turns that idea + optional custom persona details into a
//      full Nano Banana Pro image prompt for the hero frame — realistic,
//      shot-on-iPhone, ready to render.
//
// Both calls are fail-soft: if either errors we fall back to a plain
// template. Cheap: ~$0.02 per generation total.

import Anthropic from '@anthropic-ai/sdk'
import type { CharacterProfile } from '@/components/CharacterBuilder'
import { getCampaignFormat } from '@/lib/campaign-formats'
import { FAST, SMART } from '@/lib/ai-models'

// Hard-coded shot-direction overrides per solo format. Sonnet writes the
// image prompt around this framing instead of defaulting to a generic
// chest-up selfie. Formats not listed here fall back to the default
// medium talking-head selfie framing.
//
// Exported so the route can inject the direction as a hard imperative
// override at the end of the Nano Banana prompt (after Sonnet's rewrite),
// bypassing any dilution that happens through the Sonnet rewrite step.
export const SHOT_DIRECTIONS: Record<string, string> = {
  'interview-pov':       'POV framing — camera is the interviewer. Interviewer\'s outstretched arm/hand extends from the BOTTOM edge of frame holding a microphone (or the product acting as a mic prop). The STRANGER (main character) fills the center of the frame, medium close-up, real spontaneous reaction — surprised, curious, or amused. Outdoor street/city background. Do NOT show the interviewer\'s face — only the arm/hand at bottom.',
  'camera-pov':          'FIRST-PERSON POV shot. Only the character\'s HANDS and forearms are visible entering frame from the bottom or side. NO face, NO selfie. Camera is at eye level looking out at the world/product from the character\'s viewpoint. The setting drives the composition.',
  'pov-vlog':            'POV-vlog framing. Camera held out slightly overhead by the character, capturing them casually in the shot from a friendly POV angle — they are engaged with the product/environment, not posing. Setting is clearly visible.',
  'get-ready-with-me':   'Bathroom mirror or vanity framing — the character is captured in a mirror doing a morning / getting-ready routine (skincare, hair, makeup, coffee). Product sits naturally on the counter or is being picked up. Warm morning light. Bathroom or vanity tiles/decor visible.',
  'selfie-testimonial':  'Arm\'s-length front-camera phone selfie, slightly-tilted amateur phone-camera perspective (very slight upward or side tilt, not perfectly level). The character\'s arm holding the phone can be subtly implied at the edge. Feels unscripted and casual, like they hit record mid-thought.',
  'hot-take':            'TIGHT close-up talking-head, framed shoulders-up or chin-up. Character stares directly into the camera with a slightly annoyed / incredulous expression — eyebrows raised or slight scoff. High engagement, confrontational energy.',
  'before-after':        'This is the BEFORE half of a transformation. Show the PROBLEM STATE clearly — messy hair, dull skin, cluttered space, tired expression, un-styled outfit, whatever "before" means for this product category. Product NOT yet visible or off to the side unused. Lighting flatter, less flattering.',
  'mess-to-fresh':       'Messy start state — clear visual chaos relevant to the product (cluttered kitchen counter, dirty surface, tangled hair, unmade bed, etc.). Character in the middle of the mess, product visible and about to be used.',
  // NOTE: `unboxing` is resolved dynamically via shotDirectionFor() because
//   the exact wording depends on whether the user attached a packaging
//   reference photo. This static string is a safe fallback only.
  'unboxing':            'MANDATORY: this is an UNBOXING shot. Character MUST be holding a branded cardboard shipping / retail box (not the bare product) at chest height, lid partially lifted, product just being revealed inside with tissue or protective paper visible. Anticipatory / excited expression. Do NOT frame this as a plain chest-up selfie with a sealed can/bottle — a distinct openable BOX must be visible and mid-opening.',
  'tv-spot':             'CINEMATIC TV AD FRAME — NOT a selfie. This is a premium commercial, not UGC. Wide or medium-wide shot with deliberate composition: character positioned off-centre OR shown in a lifestyle action (reaching for product, pouring, walking into scene). Professional lighting with depth — warm key light, soft fill, visible background bokeh or clean setting. Product visible and intentional. Think Apple or Nike ad, not TikTok. Character is NOT looking at a phone camera — they exist in the scene.',
  'tutorial':            'Step-1 setup framing — materials and product laid out on a clean surface (counter, desk, table), viewed slightly from above or straight-on. Character\'s hands or upper body visible getting ready to begin. Instructional / organized energy.',
  'things-i-wish-i-knew': 'Medium selfie framing. Character is mid-gesture COUNTING on fingers or holding up a finger to indicate a list point ("one thing…"). Direct-to-camera, list-teaching energy.',
  'secret-hack-reveal':  'Medium shot, product held prominently at chest height in one hand. Character\'s posture and expression suggest they are ABOUT to reveal something — slightly leaning in, knowing smile or raised brow, "wait for it" energy.',
}

// Resolve the shot-direction string for a format, taking into account
// per-generation options (e.g. whether the user attached a packaging
// reference photo for unboxing).
export function shotDirectionFor(
  formatKey: string,
  opts: { hasPackagingRef?: boolean } = {},
): string {
  if (formatKey === 'unboxing') {
    if (opts.hasPackagingRef) {
      return 'MANDATORY UNBOXING SHOT. The character MUST be holding the packaging shown in the attached packaging reference photo — match its exact shape, colour, branding, materials, and proportions faithfully. Lid or flap partially lifted, product just being revealed inside (tissue or protective paper visible). Anticipatory / excited expression, held at chest height. Do NOT frame as a plain chest-up selfie with just the bare product — the distinct openable package from the reference MUST be the visual focus, mid-opening.'
    }
    return 'MANDATORY UNBOXING SHOT. Invent a plausible branded cardboard shipping/retail box appropriate to the product category. The box MUST be minimalist clean cardboard OR branded matte cardboard with the PRODUCT/BRAND NAME printed on the side in clear, well-set typography — professional, NOT generic Amazon-style shipping. The character is holding this branded box at chest height, lid partially lifted, product just being revealed inside with tissue or protective paper visible. Anticipatory / excited expression. Do NOT frame this as a plain chest-up selfie with a sealed can/bottle/tube — a distinct openable branded BOX must be visible and mid-opening. The bare product alone in-hand is NOT acceptable.'
  }
  return SHOT_DIRECTIONS[formatKey] ?? ''
}

// Extra guidance appended when the "product" is a website / web-app rather
// than a physical object. We ask NB Pro to show the character holding an
// open laptop (or phone for POV interview formats) with the reference
// screenshot rendered faithfully on the screen — Higgsfield-style app-demo
// composition.
export function websiteProductDirection(formatKey?: string): string {
  const usePhone = formatKey === 'interview-pov' || formatKey === 'interview-man-on-street'
  const device = usePhone
    ? 'a modern smartphone in portrait orientation'
    : 'an open modern laptop (thin bezel, silver/space-grey aluminium)'
  const hold = usePhone
    ? 'holding the phone at chest height, screen tilted slightly toward the camera'
    : 'holding the open laptop across their lap or forearms with the screen tilted toward the camera'
  return `The "product" here is a WEBSITE / WEB APP — not a physical object. The character MUST be ${hold}. On the ${usePhone ? 'phone' : 'laptop'} SCREEN, render the exact website landing page shown in the reference image — same header, hero section, colours, typography, and layout must match faithfully. The screen contents are the star of the shot — legible, in focus, taking up most of the device display area. Match the tone of a SaaS / app founder or user showing off a website they love — casual and confident, NOT a physical-product unboxing. Do NOT invent packaging, do NOT frame this as holding a bottle/box/tube.`
}

function shotDirectionBlock(
  formatKey?: string,
  formatSpec?: string,
  opts: { hasPackagingRef?: boolean } = {},
): string {
  if (!formatKey) return ''
  const override = shotDirectionFor(formatKey, opts)
  const fmt = getCampaignFormat(formatKey)
  const spec = formatSpec || fmt?.sonnetSpec || ''
  if (!override && !spec) return ''
  const parts: string[] = []
  if (override) parts.push(`Framing/composition override for this format: ${override}`)
  if (spec)     parts.push(`Format intent: ${spec}`)
  return `\n\nSHOT DIRECTION (format: ${formatKey}) — this OVERRIDES the default "chest-up front-camera selfie" framing:\n- ${parts.join('\n- ')}`
}

const anthropic = process.env.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  : null

export interface CharacterPromptInput {
  productName: string
  productDescription: string
  productCategory?: string          // 'skincare', 'apparel', … from inferProductCategory
  videoDirection?: string           // e.g. "clean unbox", "morning routine"
  customPersona?: CharacterProfile  // optional user overrides from CharacterBuilder
  hasProductImage: boolean
  formatKey?: string                // campaign format key (e.g. 'camera-pov', 'get-ready-with-me')
  formatSpec?: string               // format's sonnetSpec — optional override for lookup
  hasPackagingRef?: boolean         // user attached a packaging photo (unboxing formats)
  productType?: 'physical' | 'website' // 'website' = the "product" is an app/site screenshot
}

export interface CharacterPromptOutput {
  characterIdea: string   // Haiku's one-liner (kept for save-actor metadata)
  imagePrompt: string     // Sonnet's Nano Banana Pro prompt
}

const HAIKU_SYSTEM = `You draft a single one-line "character idea" for a UGC influencer that fits a product.

Rules:
- One sentence, 15-30 words, present-tense.
- Age given as a band, never a number ("mid-20s", "late 20s", "early 30s").
- Include the niche or vibe the influencer is known for, tied to the product ("posts everyday skincare routines", "reviews budget kitchen gear", "shares dorm-room outfits").
- Neutral gender-presentation unless the user's persona overrides. Say "influencer" not "woman"/"man".
- No brand names, no invented account handles, no hashtags.
- Just the sentence — no preamble, no quotes.`

const SONNET_SYSTEM = `You are an image-prompt engineer for Nano Banana Pro. You expand a one-line character idea into a complete image prompt for a realistic AI-influencer selfie hero frame.

Rules — non-negotiable:
- Output ONE paragraph, 80-160 words. Plain prose. No lists, no headers, no fences.
- Default framing is a front-camera phone selfie feel — the character is looking directly at the camera, holding the phone at arm's length. HOWEVER: if the user message contains a "SHOT DIRECTION" block, that framing/composition OVERRIDES this default entirely (e.g. hands-only POV, mirror shot, close-up, cinematic wider shot, before-state, etc.). Respect the override exactly.
- Environment: a believable everyday setting matching the character's niche (kitchen, bedroom, bathroom vanity, café, home office, park bench, etc.). Natural indoor daylight or golden hour outside. NO studio backdrops, NO ring lights, NO glass-skin gloss.
- Real, individual attractive person — clear healthy even-toned skin with a natural subtle glow, LIGHT natural makeup (mascara, subtle blush, tinted lip). Barely-there real-skin micro-texture only. Do NOT add moles, freckle clusters, or red patches on the nose or cheeks — those read as tacked-on AI imperfections. Individuality comes from bone structure and slight asymmetries. Also AVOID the plastic-glass over-smoothed AI-influencer look. Natural hair with a few flyaways. Wardrobe should be casual and specific ("cream ribbed tank top", "oversized denim shirt"), not "trendy outfit".
- If the persona has any locked-in fields (gender, age band, ethnicity, hair, unique features, wardrobe, accessories, scene, mood), respect them EXACTLY. Do not swap them.
- If a physical product is provided as a reference image, the character is holding it naturally in one hand at chest height, label angled slightly toward the camera. EXCEPTION: something made to be worn (product category apparel, footwear, jewelry, eyewear) is WORN by the character in their own adult size, never held up like an object, filmed from far enough to see it on the body (phone propped up or held by a friend, not at arm's length); if its design is on the back, they are turned away and look back over their shoulder. NEVER re-describe the product's packaging — write "the reference product" and let the image_input carry the exact appearance.
- If no physical product exists, the character is just doing a natural selfie in their environment (still hero-frame framing, chest-up, camera-facing).
- Absolute bans: cinematic film grain, anamorphic lens flare, dramatic side lighting, studio softbox, Instagram-model perfection, on-screen text, watermarks, app UI, phone bezel, timestamps.

Output ONLY the finished prompt — no preamble, no notes, no quotation marks around the whole thing.`

function personaBlock(p?: CharacterProfile): string {
  if (!p) return ''
  const parts: string[] = []
  if (p.gender)         parts.push(`gender-presentation: ${p.gender}`)
  if (p.age)            parts.push(`age band: ${p.age}`)
  if (p.ethnicity)      parts.push(`ethnicity: ${p.ethnicity}`)
  if (p.hair)           parts.push(`hair: ${p.hair}`)
  if (p.uniqueFeatures) parts.push(`unique features: ${p.uniqueFeatures}`)
  if (p.outfit)         parts.push(`wearing: ${p.outfit}`)
  if (p.accessories)    parts.push(`accessories: ${p.accessories}`)
  if (p.scene)          parts.push(`setting: ${p.scene}`)
  if (p.mood)           parts.push(`mood: ${p.mood}`)
  if (!parts.length) return ''
  return `\n\nUser persona locks (must respect exactly):\n- ${parts.join('\n- ')}`
}

export async function buildCharacterPrompt(input: CharacterPromptInput): Promise<CharacterPromptOutput> {
  const productLine = `The product is ${input.productName}${input.productDescription ? ` — ${input.productDescription.slice(0, 300)}` : ''}${input.productCategory ? ` (category: ${input.productCategory})` : ''}.`
  const directionLine = input.videoDirection?.trim()
    ? `The video direction is: "${input.videoDirection.trim().slice(0, 200)}".`
    : ''

  // Fallback used when Anthropic is unavailable.
  const fallbackIdea = `a real everyday influencer who posts about ${input.productName}`
  const fallbackImagePrompt = `Hyper-realistic phone selfie of a real attractive adult UGC creator (clear healthy even skin with a natural subtle glow, LIGHT natural makeup, barely-there real-skin micro-texture, no added moles or freckle clusters, NOT the plastic AI-influencer look), chest-up, warm natural daylight in a believable everyday setting, casual specific wardrobe, looking directly at the camera at arm's length. ${input.hasProductImage ? 'Holding the reference product naturally in one hand at chest height with the label angled slightly toward the camera.' : ''} NO studio lighting, NO beauty filter over-processing, NO on-screen text, NO app UI.${personaBlock(input.customPersona)}`

  if (!anthropic) {
    return { characterIdea: fallbackIdea, imagePrompt: fallbackImagePrompt }
  }

  // Step 1 — Haiku: character idea.
  let characterIdea = fallbackIdea
  try {
    const msg = await anthropic.messages.create({
      ...FAST,
      max_tokens: 90,
      system: HAIKU_SYSTEM,
      messages: [{
        role: 'user',
        content: `${productLine}\n${directionLine}\n\nWrite the one-line character idea.`,
      }],
    })
    const raw = (msg.content[0] as { type: 'text'; text: string }).text.trim()
    // Strip surrounding quotes just in case.
    characterIdea = raw.replace(/^["'“”]|["'“”]$/g, '').split('\n')[0].slice(0, 200) || fallbackIdea
  } catch { /* fall through with fallback */ }

  // Step 2 — Sonnet: full image prompt.
  let imagePrompt = fallbackImagePrompt
  try {
    const msg = await anthropic.messages.create({
      ...SMART,
      max_tokens: 700,
      system: SONNET_SYSTEM,
      messages: [{
        role: 'user',
        content: `Character idea: ${characterIdea}
${productLine}
${directionLine}
Product image ${input.hasProductImage ? 'IS' : 'is NOT'} attached to Nano Banana Pro as a reference image.${personaBlock(input.customPersona)}${shotDirectionBlock(input.formatKey, input.formatSpec, { hasPackagingRef: input.hasPackagingRef })}${input.productType === 'website' ? `\n\nWEBSITE PRODUCT — CRITICAL: ${websiteProductDirection(input.formatKey)}` : ''}

Write the finished Nano Banana Pro image prompt now.`,
      }],
    })
    const raw = (msg.content[0] as { type: 'text'; text: string }).text.trim()
    imagePrompt = raw
      .replace(/^```(?:\w+)?\n?/i, '')
      .replace(/\n?```$/, '')
      .replace(/^["'“”]|["'“”]$/g, '')
      .trim() || fallbackImagePrompt
  } catch { /* fall through with fallback */ }

  return { characterIdea, imagePrompt }
}
