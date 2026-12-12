import { describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { claudeImage } from '@/lib/gridify'

describe('claudeImage', () => {
  it('brings a heavy PNG well under the 10 MB Claude limit', async () => {
    // Noise doesn't compress, so this is the worst case for a 2K frame.
    const png = await sharp(randomBytes(1536 * 2752 * 3), { raw: { width: 1536, height: 2752, channels: 3 } }).png().toBuffer()
    expect(png.toString('base64').length).toBeGreaterThan(10_485_760)
    const out = await claudeImage(png)
    expect(out.base64.length).toBeLessThan(5_000_000)
    const meta = await sharp(Buffer.from(out.base64, 'base64')).metadata()
    expect(meta.format).toBe('jpeg')
    expect(Math.max(meta.width!, meta.height!)).toBe(1568)
  })
})
