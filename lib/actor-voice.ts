// The optional ElevenLabs voice for MAGI-2 ads: ElevenLabs reads the script,
// MAGI-2 gets the recording and moves the actor's lips to it.
//
// MAGI-2 refuses a first frame next to an audio file (platform.sand.ai/docs/
// ark-generations), so with a voice the picture travels as a reference:
// Image 1 = the picked frame, Image 2 = the product photo, Audio 1 = the voice.

import { ELEVENLABS_VOICES } from '@/lib/elevenlabs'

export const isActorVoice = (id: unknown): id is string =>
  typeof id === 'string' && ELEVENLABS_VOICES.some(v => v.id === id)

const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]

/** Length of an MP3 in seconds. ElevenLabs sends one fixed bitrate, so size tells. */
export function mp3Seconds(buf: Uint8Array): number | null {
  // Skip an ID3 tag, whose size is stored 7 bits per byte.
  let at = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33
    ? 10 + ((buf[6] & 127) << 21 | (buf[7] & 127) << 14 | (buf[8] & 127) << 7 | (buf[9] & 127))
    : 0
  for (; at + 3 < buf.length; at++) {
    // MPEG-1 Layer III frame header.
    if (buf[at] !== 0xff || (buf[at + 1] & 0xfe) !== 0xfa) continue
    const kbps = BITRATES[buf[at + 2] >> 4]
    if (kbps) return (buf.length - at) * 8 / (kbps * 1000)
  }
  return null
}

/** What to tell the user when the voice can't fit the video, or null when it does. */
export function voiceTooLong(spoken: number | null, seconds: number): string | null {
  if (spoken == null || spoken <= seconds) return null
  return `This voice needs ${Math.ceil(spoken)} seconds to say the script, and the ad is ${seconds} seconds. Shorten the script or pick a longer ad. Nothing was charged.`
}

/** The video prompt, rewritten for references instead of a first frame.
 *  `products` are the names of Image 2, 3... in order. */
export function referencePrompt(prompt: string, products: string[], hasVoice: boolean): string {
  const things = products.length === 1
    ? '\nImage 2 is the product: keep its shape, colours, print and lettering exactly, at its true size.'
    : products.map((name, i) => `\nImage ${i + 2} is the product "${name}".`).join('')
      + (products.length ? '\nThese are different products. Each keeps its own shape, colours, print and lettering exactly, at its true size. Never mix them or turn one into another on screen: change between them with a cut.' : '')
  return `REFERENCES:
Image 1 is the opening shot: keep the same person, face, hair, ${products.length > 1 ? '' : 'clothes, '}place, light and framing.${things}${hasVoice ? '\nAudio 1 is the recorded voice of the person on camera. They speak exactly the words of Audio 1, in its voice, pace and intonation, with their lips in sync with it. Nobody else speaks, and nothing is said after it ends.' : ''}

${prompt.replace(/the person in the first frame/gi, 'the person in Image 1').replace(/\b(the )?first frame\b/gi, 'Image 1').trim()}${hasVoice ? '\n\nAudio: the voice from Audio 1, with quiet natural sounds of the place under it. No music, no subtitles.' : ''}`
}
