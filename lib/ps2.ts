// The "PS2 game" look: an ad that plays like a cutscene from an early-2000s
// console game. Built in steps, each picture feeding the next:
//   1. the creator as a game character, on a reference sheet (made once, kept)
//   2. the place, empty
//   3. one "shot board": the same moment full body, waist-up and close-up
//   4. the video, with sheet + board + products as references (never as a
//      first frame) and hard cuts between the board's three framings.
// Short prompts on purpose: long style descriptions drift to realistic, plastic
// or blocky pictures.

import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { generateNanoBananaImage } from '@/lib/nanobanana'
import type { ImageRef } from '@/lib/creator-refs'

const BUCKET = 'ugc-assets'
const FOLDER = 'ps2'

// Two halves that must not blend: the people are game models, the world is
// filmed like a movie. Making everything equally blocky looks cheap.
const PEOPLE = `- Hair: low-polygon. Big flat planes with a blurry low-resolution hair texture, a hard angular outline with straight edges and sharp corners, ending in cut-out spikes with pixelated edges. No fine strands, no flyaway hairs.
- Face: smooth low-detail head, soft blurry texture with brows and make-up painted in, no pores, no fine wrinkles. Cheekbones, jaw, chin and nose show a few soft flat planes.
- Pixel stair-steps at the hairline and along the neckline. Clothes and bodies are built from few polygons: visibly angular shoulders, sleeves, elbows and trouser legs, straight-edged outlines, simple blocky hands, folds painted into a blurry texture instead of modelled.
It must be obvious at first glance that this is a game model and not a photo of a real person, and it is not a cute animated-film character either.`
const WORLD = `The place is a set from the same game under cinematic light (warm low sun, unless the place asks for another), gentle glow, film-like colours, soft textures, background strongly out of focus.`
const CLEAN = 'No game interface, no captions, no logos or text except what is printed on the products.'

export const PS2_VIDEO_STYLE = `${PEOPLE} ${WORLD} The faces never turn into real human faces, and the hair keeps its hard angular outline, in every shot.`

async function asRef(url: string): Promise<ImageRef> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Picture could not be loaded (${r.status})`)
  return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mimeType: r.headers.get('content-type') || 'image/jpeg' }
}

// Words alone drift to an animated-film look, so every people picture starts
// from our own two style pictures (original characters, made for this). They go
// first: behind a creator's photo, the photo wins and people come out real.
// SHEET is part of the saved sheets' names: change it with the look, so
// everyone gets new sheets.
const STYLE = 'v2'
const SHEET = 'v3'
const GAME = 'Images 1 and 2 are screenshots from one 3D video game. They only show how the game renders people: do not copy their people, clothes or places.'
const LOOK = `Rendered identically to images 1 and 2:\n${PEOPLE}`
let styleRefs: Promise<ImageRef[]> | null = null
function loadStyle(): Promise<ImageRef[]> {
  styleRefs ??= Promise.all([1, 2].map(n => asRef(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${FOLDER}/style-${STYLE}-${n}.jpg`))).catch(e => { styleRefs = null; throw e })
  return styleRefs
}

/** One picture, waiting a little when Google is too busy (several are made in a row). */
async function draw(prompt: string, referenceImages: ImageRef[]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await generateNanoBananaImage(prompt, { raw: true, ratio: '16:9', resolution: '2K', referenceImages: referenceImages.length ? referenceImages : undefined })
    } catch (e) {
      if (attempt >= 2 || !String(e).includes('429')) throw e
      await new Promise(r => setTimeout(r, 12000 * (attempt + 1)))
    }
  }
}

const jpeg = (base64: string) => sharp(Buffer.from(base64, 'base64')).jpeg({ quality: 92 }).toBuffer()

async function store(supabase: SupabaseClient, file: string, data: Buffer): Promise<string> {
  const { error } = await supabase.storage.from(BUCKET).upload(file, data, { contentType: 'image/jpeg', upsert: true })
  if (error) throw new Error(`Upload failed: ${error.message}`)
  return supabase.storage.from(BUCKET).getPublicUrl(file).data.publicUrl
}

/** True for a sheet this account made: the only address the video step accepts. */
export function isOwnSheet(url: unknown, userId: string): url is string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  return typeof url === 'string' && !!base && !url.includes('..')
    && url.startsWith(`${base}/storage/v1/object/public/${BUCKET}/${FOLDER}/${userId}-`)
}

/** Step 1. `source` is the saved creator's character sheet; without one the
 *  character is invented from `persona`. A saved creator's sheet is reused, so
 *  they look the same in every episode. */
export async function ps2Sheet(supabase: SupabaseClient, userId: string, who: { sourceUrl: string; source: ImageRef } | { persona: string }): Promise<{ url: string; ref: ImageRef }> {
  const saved = 'sourceUrl' in who
  const key = saved ? createHash('sha256').update(`${SHEET}:${who.sourceUrl}`).digest('hex').slice(0, 24) : `new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const name = `${userId}-${key}.jpg`
  const file = `${FOLDER}/${name}`
  if (saved) {
    const { data } = await supabase.storage.from(BUCKET).list(FOLDER, { search: name })
    if (data?.some(f => f.name === name)) {
      const url = supabase.storage.from(BUCKET).getPublicUrl(file).data.publicUrl
      const ref = await asRef(url).catch(() => null)
      if (ref) return { url, ref }
    }
  }
  const prompt = `${GAME} Make the model sheet of a new character from that same game. ${saved
    ? 'The new character is modelled after the person in image 3 (possibly shown from several sides): same face shape, skin tone, hair colour, hairstyle and outfit, rebuilt as a game model. Image 3 says who it is, never how it is rendered.'
    : `The new character: ${who.persona}. A new face that looks like no real person and no existing game character.`}

Plain light grey background, four panels. Left half: the full body from the front and from the back. Right half: two very large face close-ups, one neutral, one shocked with open mouth. Same face, hair and outfit in every panel. No text.

${LOOK}`
  const img = await draw(prompt, [...await loadStyle(), ...(saved ? [who.source] : [])])
  const buf = await jpeg(img.imageBase64)
  return { url: await store(supabase, file, buf), ref: { base64: buf.toString('base64'), mimeType: 'image/jpeg' } }
}

/** Step 2. The place, with nobody in it. `photo` is a saved scene's picture. */
export async function ps2Place(scene: string, photo?: ImageRef | null): Promise<ImageRef> {
  const prompt = `${GAME} Make a screenshot of an empty place from that same game, with nobody in it: ${scene || 'a rooftop terrace with a wooden table, string lights and a city view at sunset'}.${photo ? ' Image 3 is the real place it is modelled after: same layout and colours, rebuilt for the game.' : ''}

Simple 3D shapes with soft, slightly blurry textures, plants and leaves as flat cut-outs, under cinematic light (warm low sun, unless the place asks for another), gentle glow, film-like colours. A few everyday objects in front, the distance strongly out of focus. Clearly a game set, not a photo. No people, no game interface, no text overlay.`
  const img = await draw(prompt, [...await loadStyle(), ...(photo ? [photo] : [])])
  return { base64: img.imageBase64, mimeType: img.mimeType }
}

export interface Ps2Product extends ImageRef { name: string }

/** Step 3. One wide picture with the three framings the video cuts between. */
export async function ps2Board(input: { sheet: ImageRef; place: ImageRef; products: Ps2Product[]; worn: boolean; scene: string; action: string }): Promise<{ base64: string; mimeType: string }> {
  const { products, worn } = input
  const things = products.map((p, i) => `Image ${i + 5} is ${products.length > 1 ? `the product "${p.name}"` : 'the product'}.`).join(' ')
  const use = !products.length ? ''
    : worn
      ? `The character wears ${products.length > 1 ? 'the first product, and the others are in plain sight beside them' : 'the product as their own clothes, in their own adult size, instead of the top on the sheet'}. If its picture shows a back print, the character is turned so that print is seen in the full body and waist-up panels, looking over their shoulder at us. In the close-up they have turned around and face us.`
      : `The character holds ${products.length > 1 ? 'the first product, and the others are in plain sight beside them' : 'the product'}, at its real size.`
  const prompt = `${GAME} Image 3 is a character from that game (a sheet: every panel is the same one person). Image 4 is the place. ${things}

Make new screenshots from that same game as one wide picture split into exactly three tall side-by-side panels, three camera framings of the same moment in the same place: LEFT full body from head to shoes, MIDDLE waist-up, RIGHT chest-up close-up.
${use}${products.length ? ' Each product keeps the shape, colours, print and lettering of its picture, spelled exactly and readable.' : ''}

The place: ${input.scene || 'as in image 4'}.
${input.action ? `The moment: ${input.action}` : ''}

In every panel: the same face, hair and outfit as image 3, face clearly visible, the character large in the frame, camera close and slightly low. One background character may be busy with something of their own, small, never looking at us.

${LOOK}
The hair is exactly the angular, spiky shape of image 3 in all three panels, also in the small full-body one, and the body is as angular as on the sheet.

${WORLD} The same warm light falls on the character and the place. ${CLEAN}`
  const img = await draw(prompt, [...await loadStyle(), input.sheet, input.place, ...products])
  return { base64: img.imageBase64, mimeType: img.mimeType }
}

/* ── Step 4: the video prompt ─────────────────────────────────────────── */

export interface Ps2Shot { time: string; action: string; line: string }

/** Reads the card's script: "[0-3s]\n(what happens)\n"what they say"", one per beat. */
export function ps2Shots(script: string): Ps2Shot[] {
  return script.split(/\n\s*\n/).map(block => ({
    time: block.match(/^\s*\[([^\]]+)\]/)?.[1].trim() ?? '',
    action: block.match(/^\s*\(([\s\S]*)\)\s*$/m)?.[1].replace(/\s+/g, ' ').trim() ?? '',
    line: block.replace(/^\s*\[[^\]]*\]/, '').replace(/^\s*\([\s\S]*?\)\s*$/m, '').replace(/\s+/g, ' ').trim().replace(/^["“”]+|["“”]+$/g, '').trim(),
  })).filter(s => s.line || s.action)
}

const FRAMING = ['MEDIUM, waist-up, like the middle panel', 'WIDE, full body, like the left panel', 'CLOSE-UP, chest-up, like the right panel']

/** References in order: Image 1 the sheet, Image 2 the board, then the products. */
export function ps2VideoPrompt(input: { script: string; scene: string; products: string[]; worn: boolean; durationSeconds: number; hasVoice: boolean; language: string }): string {
  const shots = ps2Shots(input.script)
  const { products } = input
  const cuts = shots.map((s, i) => `Shot ${i + 1}${s.time ? ` (${s.time})` : ''}. ${FRAMING[i % FRAMING.length]}. ${s.action || 'They talk to the camera.'}
Dialogue: ${s.line ? `"${s.line.replace(/["“”]/g, "'")}"` : 'none, natural sound only'}`).join('\n\n')
  return `REFERENCES (not first frames: they show how everything looks in every shot)
Image 1 is the character, seen from several sides: always the same one person, with this face and hair.
Image 2 shows the place, the light, the clothes and the three framings, side by side. The video is one full picture at a time, never split into panels.${products.map((name, i) => `\nImage ${i + 3} is the product "${name}"${i === 0 && input.worn ? ', worn by the character' : ''}: keep its shape, colours, print and lettering, in the game's style.`).join('')}${products.length > 1 ? '\nThese are different products: never mix them.' : ''}${input.hasVoice ? '\nAudio 1 is the recorded voice of the character. They speak exactly its words, in its voice and pace, lips in sync. Nobody else speaks, and nothing is said after it ends.' : ''}

STYLE: ${PS2_VIDEO_STYLE}

${shots.length} shots in ${input.durationSeconds} seconds, joined by hard cuts. No transitions, no zooms.

${cuts}

CAMERA: at eye level, calm, with only a faint handheld drift, shallow depth of field like a film. Each shot opens already on the character. Their whole head stays in the frame, and nothing covers their face.

BACKGROUND: alive the whole time. Small things move in the place (${input.scene || 'as in Image 2'}), and anyone behind the character goes on with their own business without ever looking at them or at the camera.

ACTING: like a sitcom scene in a game: big clear expressions that change with every line (wide eyes, raised brows, a smirk, a look of disbelief), quick head turns, hand gestures. They talk to us, looking into the camera.

AUDIO: ${input.hasVoice ? 'the voice from Audio 1' : `one voice, the character's, in ${input.language}, saying only the dialogue above, word for word`}, with the natural sounds of the place under it. No music, no subtitles, no text on screen, no game interface.`
}
