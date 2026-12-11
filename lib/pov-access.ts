// Feature gates for beta / testing-only surfaces. Each list is separate so we
// can enable features independently (POV first, then scheduling, then chat).

// Admin list is driven by the ADMIN_EMAILS env var (comma-separated).
// Fallback is the one real admin account. Never list an address that has no
// account: signups are auto-confirmed, so a stranger could register it.
const ADMIN_EMAILS = new Set<string>(
  (process.env.ADMIN_EMAILS ?? process.env.NEXT_PUBLIC_ADMIN_EMAILS ?? 'abdallah.kooli@icloud.com')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean),
)

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

export const POV_STUDIO_ALLOWED_EMAILS = ADMIN_EMAILS

export function canAccessPovStudio(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

export function canAccessMultiAgentChat(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// The Reel Analyzer became the public Ad Teardown tool at /teardown — no gate.
// Signed-out visitors get a rate-limited breakdown; an account adds
// transcription and the recreate handoff.

export function canAccessFormats(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Public since launch — any signed-in user.
export function canAccessInfluencerStudio(email: string | null | undefined): boolean {
  return !!email
}

// Admin-only scroll-stop hook v1 (short attention-grabbing clip stitched
// before the main UGC talking-head). Reuses the ADMIN_EMAILS set.
export function canAccessScrollStopHook(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Temporary admin-only alternative video engine (Gemini Omni Flash on Vertex)
// while BytePlus direct-Seedance access is still being provisioned. Remove
// this gate once BytePlus is live and we standardise on Seedance-direct.
export function canAccessOmniFlashVideo(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// MAGI-2 (Sand AI) video engine. Admin-only until Sand confirms commercial
// use and no training on our inputs in writing; then set
// NEXT_PUBLIC_MAGI_PUBLIC=1 to open it to everyone. The server also needs
// SANDAI_API_KEY (checked in the animate route).
export function canAccessMagi(email: string | null | undefined): boolean {
  if (process.env.NEXT_PUBLIC_MAGI_PUBLIC === '1') return true
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Vox Studio: admin-only narrated explainer video pipeline (v1 alpha).
// Scene-by-scene editorial video with voiceover, no talking head.
export function canAccessVoxStudio(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Brand Launch: admin-only AI brand builder (v1 alpha).
export function canAccessBrandLaunch(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Studio: admin-only unified creative workspace (v1 alpha).
export function canAccessStudio(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Secondary formats pulled from the public product while we focus on the core
// ad-generation flow. Kept reachable for admins only. Remove a gate here (and
// re-list it in the sidebar / command palette / assistant) to relaunch it.
export function canAccessBusinessCard(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

export function canAccessBlogWriter(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

export function canAccessEmailWriter(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

export function canAccessScreenDemo(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}

// Motion ads (AI-written animated story ads): admin-only while it's new.
// Each ad is a real Opus call (~$0.45); the /api/motion routes check this too.
export function canAccessMotionAds(email: string | null | undefined): boolean {
  if (!email) return false
  return ADMIN_EMAILS.has(email.toLowerCase())
}
