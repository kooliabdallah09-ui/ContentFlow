import { describe, expect, it } from 'vitest'
import { isOwnSheet, ps2Shots, ps2VideoPrompt } from '@/lib/ps2'
import { saysTheScript, spokenLines } from '@/lib/spoken-lines'

const script = `[0-3s]
(He leans on a bollard (slowly), arms crossed)
"People ask me if I ever miss a ferry."

[3-7s]
(He turns around to show his back)
"I tell them: the last one left in 1974."

[7-10s]
(Points at the lens)
"Get the tee. Link in bio."`

describe('PS2 look', () => {
  it('reads the card script into shots', () => {
    const shots = ps2Shots(script)
    expect(shots).toHaveLength(3)
    expect(shots[0]).toEqual({ time: '0-3s', action: 'He leans on a bollard (slowly), arms crossed', line: 'People ask me if I ever miss a ferry.' })
  })

  it('says exactly the script and numbers the references in order', () => {
    const p = ps2VideoPrompt({ script, scene: 'a port', products: ['DÉPART Tee', 'CITRON Tee'], worn: true, durationSeconds: 10, hasVoice: false, language: 'English' })
    expect(saysTheScript(p, spokenLines(script))).toBe(true)
    expect(p).toContain('Image 3 is the product "DÉPART Tee", worn by the character')
    expect(p).toContain('Image 4 is the product "CITRON Tee":')
    expect(p).not.toContain('Audio 1')
  })

  it('only accepts this account’s own sheets', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'
    const base = 'https://x.supabase.co/storage/v1/object/public/ugc-assets/ps2/'
    expect(isOwnSheet(`${base}me-abc.jpg`, 'me')).toBe(true)
    expect(isOwnSheet(`${base}you-abc.jpg`, 'me')).toBe(false)
    expect(isOwnSheet('https://evil.com/me-abc.jpg', 'me')).toBe(false)
  })
})
