import { describe, expect, it } from 'vitest'
import { fitPrompt, saysTheScript, spokenLines, withScriptLines } from '@/lib/spoken-lines'
import { cleanPrompt } from '@/lib/ugc-seedance-prompt'
import { isActorVoice, mp3Seconds, referencePrompt, voiceTooLong } from '@/lib/actor-voice'

const SCRIPT = `[BACKGROUND: Alpine Meadow Dusk — a hillside.]

[HOOK — 0:00 to 0:03]
(standing very still)
"Eleven people have asked where this ferry is."

[BODY — 0:03 to 0:13]
(slow turn)
"There is no ferry. I'm on a hill."

[CTA — 0:13 to 0:15]
"It's the DÉPART tee."`
const LINES = ['Eleven people have asked where this ferry is.', "There is no ferry. I'm on a hill.", "It's the DÉPART tee."]
const scene = (...said: string[]) => said.map((s, i) => `SCENE ${i + 1}\nVisual: the hill.\nDialogue: ${s}`).join('\n\n')

describe('the words an ad must say', () => {
  it('keeps only what is spoken', () => {
    expect(spokenLines(SCRIPT)).toEqual(LINES)
    expect(spokenLines('[HOOK] "Wait — (sips) what is this."\n[SUPER]\nShop now')).toEqual(['Wait — what is this.'])
    expect(spokenLines('[HOOK — 0:00]\nPERSON A (friend, holding mic): "Tried this?"\nPERSON B: "No."')).toEqual(['Tried this?', 'No.'])
    expect(spokenLines('Just plain words. All of them.')).toEqual(['Just plain words. All of them.'])
  })
  it('notices invented, missing or extra words', () => {
    expect(saysTheScript(scene(...LINES.map(l => `"${l}"`)), LINES)).toBe(true)
    expect(saysTheScript(scene('"I used to jump between six tabs."', '"Now it\'s all in ContentFlow."'), LINES)).toBe(false)
    expect(saysTheScript(scene(...LINES.map(l => `"${l}"`), '"Shop now!"'), LINES)).toBe(false)
  })
  it('puts the script back, whatever the number of scenes', () => {
    for (const n of [1, 2, 3, 4, 6]) {
      const wrong = scene(...Array.from({ length: n }, () => '"Something invented."'))
      expect(saysTheScript(withScriptLines(wrong, LINES), LINES), `${n} scenes`).toBe(true)
    }
    expect(saysTheScript(withScriptLines('A hill, no scenes.', LINES), LINES)).toBe(true)
  })
  it('never shortens or censors the spoken words', () => {
    const lines = ['Any young girl would wear this.']
    const long = `Visual: ${'a very long view of the hill '.repeat(300)}\nDialogue: "${lines[0]}"`
    const out = cleanPrompt(long)
    expect(out.length).toBeLessThanOrEqual(4000)
    expect(saysTheScript(out, lines)).toBe(true)
    expect(fitPrompt('short', 100)).toBe('short')
  })
})

describe('the optional ElevenLabs voice', () => {
  it('measures the recording and refuses one that does not fit', () => {
    const mp3 = new Uint8Array(160_000); mp3.set([0xff, 0xfb, 0x90, 0x00])
    expect(mp3Seconds(mp3)).toBeCloseTo(10, 1)
    expect(mp3Seconds(new Uint8Array(50))).toBeNull()
    expect(voiceTooLong(9.8, 10)).toBeNull()
    expect(voiceTooLong(12.2, 10)).toContain('13 seconds')
  })
  it('only takes voices from our list, and talks about references', () => {
    expect(isActorVoice('Rachel')).toBe(false)
    expect(isActorVoice('s3TPKV1kjDlVtZbl4Ksh')).toBe(true)
    const p = referencePrompt('Opens on the first frame. CHARACTER: the person in the first frame.', ['Tee'], true)
    expect(p).toContain('Audio 1')
    expect(p).toContain('Image 2')
    expect(p).not.toContain('first frame')
  })
})
