// Credit prices for single images, shared by the routes that charge them and the
// screens that show them. 1 credit = $0.025 nominal; the cheapest credit we
// sell (Agency yearly) earns about $0.019.
//
// Provider list prices checked 2026-11-27:
//   Nano Banana Pro (gemini-3-pro-image)  $0.134 at 1K/2K, $0.24 at 4K
//   NB2 setting (gemini-2.5-flash-image)  $0.039

// One Nano Banana Pro image at 1K/2K: carousel slide, assistant and MCP chat
// image, scene, business card.
export const NB_PRO_IMAGE_CR = 8

export const CAROUSEL_SLIDE_CR = NB_PRO_IMAGE_CR
export const CAROUSEL_SLIDE_NB2_CR = 3

export const SCENE_CREATE_CR = NB_PRO_IMAGE_CR
export const SCENE_CREATE_NB2_CR = 4
