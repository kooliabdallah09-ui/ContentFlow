// Carousel slides travel inside the JSON reply, and the host refuses replies
// over 4.5 MB. Raw PNGs pass that after two or three slides, so each slide
// becomes a JPEG sized to its share of the reply.

import sharp from 'sharp'

const REPLY_CHARS = 4_000_000

export async function fitSlide<T extends { imageBase64: string; mimeType: string }>(image: T, slideCount = 1): Promise<T> {
  const budget = REPLY_CHARS / Math.max(1, slideCount)
  const src = Buffer.from(image.imageBase64, 'base64')
  let out = image
  // Slides are drawn at 1080 px wide, so there is no point going above 2048 high.
  for (const [edge, quality] of [[2048, 90], [1600, 86], [1350, 82], [1350, 70], [1080, 62]]) {
    const buf = await sharp(src).resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer()
    out = { ...image, imageBase64: buf.toString('base64'), mimeType: 'image/jpeg' }
    if (out.imageBase64.length <= budget) break
  }
  return out
}
