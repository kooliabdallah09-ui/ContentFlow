// Credit prices for single images, shared by the routes that charge them and the
// screens that show them. 1 credit = $0.025 nominal; the cheapest credit we
// sell (Agency yearly) earns about $0.019.
//
// Provider list prices checked 2026-11-27:
//   Nano Banana Pro (gemini-3-pro-image)  $0.134 at 1K/2K, $0.24 at 4K
//   NB2 setting (gemini-2.5-flash-image)  $0.039

//   Nano Banana 3 (gemini-nano-banana-3)  $0.0504 at 2K, $0.113 at 4K (checked 2026-12-11)
// The premium image calls now run on Nano Banana 3 (lib/nanobanana.ts).

// One premium image at 1K/2K: photo, carousel slide, assistant and MCP chat
// image, scene, business card. 6 cr from the pricing calculator (2026-12-11).
export const NB_PRO_IMAGE_CR = 6
// The same at 4K: Nano Banana 3 4K is about 2.25x the 2K cost.
export const NB_PRO_IMAGE_4K_CR = 14

export const CAROUSEL_SLIDE_CR = NB_PRO_IMAGE_CR
export const CAROUSEL_SLIDE_NB2_CR = 3

export const SCENE_CREATE_CR = NB_PRO_IMAGE_CR
export const SCENE_CREATE_NB2_CR = 4
