// Which picture stands for a saved creator when an image or a video is made:
// their character sheet, and only that. The portrait is the preview shown in
// the app. Sending both makes the model blend them, so the portrait is used
// only when there is no sheet, or it can't be loaded.

export type CreatorRow = { character_sheet_url?: string | null; portrait_url?: string | null }
export type ImageRef = { base64: string; mimeType: string }

const usable = (u: unknown): u is string => typeof u === 'string' && u.startsWith('http')

export function creatorRefUrl(row: CreatorRow | null | undefined): string | null {
  return [row?.character_sheet_url, row?.portrait_url].find(usable) ?? null
}

export async function loadCreatorRef(row: CreatorRow | null | undefined): Promise<ImageRef | null> {
  for (const url of [row?.character_sheet_url, row?.portrait_url].filter(usable)) {
    try {
      const r = await fetch(url)
      if (!r.ok) continue
      return {
        base64: Buffer.from(await r.arrayBuffer()).toString('base64'),
        mimeType: r.headers.get('content-type') || 'image/png',
      }
    } catch { /* try the next one */ }
  }
  return null
}

// Goes with every prompt that gets a sheet.
export const SHEET_NOTE = 'A person reference with several panels is a character sheet: every panel shows the same one person. Show that person once, in one single photo. Never copy its panels, its plain backdrop or its poses.'
