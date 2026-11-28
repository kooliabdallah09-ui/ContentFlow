// Single source of truth for UGC package pricing.
// Shared between UGCPackageBuilder (client) and the animate API route (server).
//
// Pricing: 1.4× markup on (Seedance raw $/s × duration) + NB Pro + Claude overhead.
// 1 credit = $0.025 USD.
//
// Seedance 2.0 BytePlus unit prices (confirmed from BytePlus calculator):
//   720p $7.00/M · 1080p $7.70/M · 4K $4.00/M · 480p est.$5.50/M
//
// Seedance Mini BytePlus unit price (confirmed from BytePlus calculator):
//   $3.50/M tokens for all resolutions (480p and 720p only — 1080p+ unsupported)
//   480p portrait 9:16 → 496×864 px (100,440 tokens/10s → $0.03515/s)
//   720p portrait 9:16 → 720×1280 px (216,000 tokens/10s → $0.0756/s)

export type UGCResolution = '480p' | '720p' | '1080p' | '4k'
export type UGCEngine = 'seedance-2' | 'seedance-2-5' | 'seedance-mini' | 'omni-flash'

const MARKUP    = 1.4
const NB_PRO    = 0.134  // one Nano Banana Pro frame at 1K/2K (Google list price, checked 2026-11-27)
const CLAUDE    = 0.010  // script + prompt calls
const CR_VALUE  = 0.025  // 1 credit = $0.025 USD

// The frame endpoints don't render one frame — they fan out four in parallel so
// the user gets a picker (hero-frames, motion-broll-frames and two-person-frames
// all do this). Pricing counted a single frame, leaving roughly $0.22 of real
// spend per generation unbilled.
// Starting frames: full-quality ads generate and bill 2 candidates (was 4);
// the draft tier generates and bills a single frame (no picker).
export const HERO_FRAME_COUNT = 2
export const DRAFT_FRAME_COUNT = 1
// Draft ads (any Seedance Mini render, 720p by default) are a deliberately
// thin-margin entry price: about 10% over cost instead of the usual 40% on video.
const MARKUP_DRAFT = 1.1

// Nano Banana Pro bills 1K and 2K identically; 4K is $0.24.
const NB_PRO_4K_MULT = 0.24 / NB_PRO

// Raw Seedance 2.0 cost per second at portrait 9:16 (actual BytePlus rates)
const SEEDANCE_RAW_PER_S: Record<UGCResolution, number> = {
  '480p':  (496  * 864   * 24) / 1024 / 1_000_000 * 7.0,  //  $0.0703/s (official: 864x496 at $7.00/M)
  '720p':  (720  * 1280  * 24) / 1024 / 1_000_000 * 7.0,  //  $0.1512/s ($7.00/M)
  '1080p': (1080 * 1920  * 24) / 1024 / 1_000_000 * 7.7,  //  $0.3742/s ($7.70/M)
  '4k':    (2160 * 3840  * 24) / 1024 / 1_000_000 * 4.0,  //  $0.7776/s ($4.00/M)
}

// Seedance 2.5 BytePlus unit prices (confirmed from BytePlus calculator):
//   480p / 720p $10.70/M · 1080p $11.70/M
//   Confirmed 10s samples: 480p 9:16 → $1.03; 720p 9:16 → $2.31; 1080p 9:16 → $5.69.
//   2.5 caps at 1080p — 4K is not supported (calls at 4K fall back to 1080p).
const SEEDANCE_2_5_RAW_PER_S: Record<'480p' | '720p' | '1080p', number> = {
  '480p':  (480  * 854   * 24) / 1024 / 1_000_000 * 10.70, // ~$0.1028/s
  '720p':  (720  * 1280  * 24) / 1024 / 1_000_000 * 10.70, // ~$0.2311/s
  '1080p': (1080 * 1920  * 24) / 1024 / 1_000_000 * 11.70, // ~$0.5686/s
}

// Seedance Mini: $3.50/M tokens, capped at 720p (1080p+ unsupported).
// BytePlus confirmed: 480p uses 496×864 px, 720p uses 720×1280 px.
const SEEDANCE_MINI_RAW_PER_S: Record<'480p' | '720p', number> = {
  '480p': (496  * 864  * 24) / 1024 / 1_000_000 * 3.5,  // $0.03515/s
  '720p': (720  * 1280 * 24) / 1024 / 1_000_000 * 3.5,  // $0.0756/s
}

// Veo 3.1 Fast with audio on Vertex — admin-only. Google list price (checked 2026-11-27).
const OMNI_FLASH_RAW_PER_S: Record<'720p' | '1080p', number> = {
  '720p':  0.10,
  '1080p': 0.12,
}

// Derived cr/s table (for display in the resolution picker)
export const SEEDANCE_CR_PER_SECOND: Record<UGCResolution, number> = {
  '480p':  Math.ceil(SEEDANCE_RAW_PER_S['480p']  * MARKUP / CR_VALUE),  // ~4 cr/s
  '720p':  Math.ceil(SEEDANCE_RAW_PER_S['720p']  * MARKUP / CR_VALUE),  // ~9 cr/s
  '1080p': Math.ceil(SEEDANCE_RAW_PER_S['1080p'] * MARKUP / CR_VALUE),  // ~21 cr/s
  '4k':    Math.ceil(SEEDANCE_RAW_PER_S['4k']    * MARKUP / CR_VALUE),  // ~44 cr/s
}

export const SEEDANCE_MINI_CR_PER_SECOND: Record<'480p' | '720p', number> = {
  '480p': Math.ceil(SEEDANCE_MINI_RAW_PER_S['480p'] * MARKUP / CR_VALUE),  // ~2 cr/s
  '720p': Math.ceil(SEEDANCE_MINI_RAW_PER_S['720p'] * MARKUP / CR_VALUE),  // ~5 cr/s
}

// Seedance 2.5 cr/s — premium engine, ~1.5× 2.0's cost. Caps at 1080p.
export const SEEDANCE_2_5_CR_PER_SECOND: Record<'480p' | '720p' | '1080p', number> = {
  '480p':  Math.ceil(SEEDANCE_2_5_RAW_PER_S['480p']  * MARKUP / CR_VALUE),  // ~6 cr/s
  '720p':  Math.ceil(SEEDANCE_2_5_RAW_PER_S['720p']  * MARKUP / CR_VALUE),  // ~13 cr/s
  '1080p': Math.ceil(SEEDANCE_2_5_RAW_PER_S['1080p'] * MARKUP / CR_VALUE),  // ~32 cr/s
}

// The draft tier: any Seedance Mini render (720p by default, 480p allowed).
// Mini's $3.50/M tokens is confirmed against the official BytePlus calculator
// (5s: $0.378 at 720p, $0.1758 at 480p).
export function isDraft(engine: UGCEngine): boolean {
  return engine === 'seedance-mini'
}

// How many starting frames a render generates (and is billed for).
export function heroFrameCount(engine: UGCEngine = 'seedance-2'): number {
  return isDraft(engine) ? DRAFT_FRAME_COUNT : HERO_FRAME_COUNT
}

export function ugcPackageCost(
  durationSeconds: number,
  resolution: UGCResolution,
  engine: UGCEngine = 'seedance-2',
  // How many starting frames this render actually pays for. Defaults to what
  // the render generates (see heroFrameCount); multishot renders one frame per
  // shot and already sums this per shot, so it passes 1.
  frameCount: number = heroFrameCount(engine),
): number {
  let rawPerS: number
  // What the video actually renders at, after per-engine caps. Frame cost keys
  // off this rather than the requested resolution so a 4K request on an engine
  // that caps lower isn't billed for 4K frames.
  let effectiveResolution: UGCResolution = resolution

  if (engine === 'seedance-mini') {
    const res = resolution === '480p' ? '480p' : '720p'
    effectiveResolution = res
    rawPerS = SEEDANCE_MINI_RAW_PER_S[res]
  } else if (engine === 'omni-flash') {
    const res = resolution === '1080p' ? '1080p' : '720p'
    effectiveResolution = res
    rawPerS = OMNI_FLASH_RAW_PER_S[res]
  } else if (engine === 'seedance-2-5') {
    // 2.5 caps at 1080p — 4K requests get billed at 1080p (the render also
    // downgrades server-side in the animate route).
    const res: '480p' | '720p' | '1080p' = resolution === '4k' ? '1080p' : resolution
    effectiveResolution = res
    rawPerS = SEEDANCE_2_5_RAW_PER_S[res]
  } else {
    rawPerS = SEEDANCE_RAW_PER_S[resolution] ?? SEEDANCE_RAW_PER_S['1080p']
  }

  // Starting frames are passed through at cost — no markup — so the margin on
  // an ad comes from the video and script work, not from the picker.
  const framesUSD = NB_PRO * Math.max(0, frameCount)
    * (effectiveResolution === '4k' ? NB_PRO_4K_MULT : 1)

  const markup = isDraft(engine) ? MARKUP_DRAFT : MARKUP
  const totalUSD = (rawPerS * durationSeconds + CLAUDE) * markup + framesUSD
  return Math.ceil(totalUSD / CR_VALUE)
}

// The least a UGC video can cost: used to refuse uncharged starting frames to
// accounts that couldn't afford any video made from them.
export const CHEAPEST_AD_CR = ugcPackageCost(5, '480p', 'seedance-mini')
