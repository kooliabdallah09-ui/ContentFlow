import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import Anthropic from '@anthropic-ai/sdk'
import { FAST } from '@/lib/ai-models'

export async function POST(request: NextRequest) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json({ error: 'Server not configured' }, { status: 500 })
    }

    const authHeader = request.headers.get('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const supabase = createClient(supabaseUrl, supabaseKey)
    const { data: userData, error: userError } = await supabase.auth.getUser(authHeader.slice(7))
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const instruction: string = typeof body.instruction === 'string' ? body.instruction.slice(0, 1000) : ''

    if (!body.summary || !instruction.trim()) {
      return NextResponse.json({ error: 'Missing summary or instruction' }, { status: 400 })
    }
    const project = JSON.stringify(body.summary)
    if (project.length > 30_000) {
      return NextResponse.json({ error: 'This edit is too long for the AI editor' }, { status: 400 })
    }

    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

    const msg = await client.messages.create({
      ...FAST,
      max_tokens: 4000,
      messages: [{
        role: 'user',
        content: `You edit short videos. This is the current edit (times in seconds on the timeline):

${project}

Allowed values:
${JSON.stringify(body.options ?? {}).slice(0, 3000)}

The user wants this change: "${instruction}"

Reply with ONLY a JSON object, no explanation and no code fences. Include only what must change:
{
  "aspect": "9:16" | "1:1" | "16:9",
  "removeClips": [clip id],
  "clips": [{ "id": clip id, "speed": 0.25-4, "volume": 0-200, "look": look, "motion": motion, "fadeIn": boolean, "fadeOut": boolean,
              "transition": transition id (how this clip leads into the next), "cutStart": seconds to cut off its start, "cutEnd": seconds to cut off its end }],
  "texts": [{ "id": existing id (omit for new text), "text": string, "start": seconds, "length": seconds, "style": text style, "size": 24-90, "y": 5-95 (% from top), "anim": text animation }],
  "music": null (remove music) | { "name": music name, "volume": 0-200 }
}

Rules:
- Use clip and text ids exactly as given.
- "texts", when present, replaces ALL text: repeat the ones to keep, with their ids.
- Never invent product claims, prices or offers in new text.
- If the request can't be done with these fields, reply {}.`,
      }],
    })

    const raw = msg.content.map(block => (block.type === 'text' ? block.text : '')).join('').trim()
    // Strip any accidental markdown code fences
    const text = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim()
    try {
      // The browser validates every field before applying it (lib/editor/ai.ts).
      return NextResponse.json({ plan: JSON.parse(text) })
    } catch {
      console.error('[ai-edit] Invalid JSON from Claude:', raw)
      return NextResponse.json({ error: 'The AI reply couldn’t be read. Try rephrasing.' }, { status: 500 })
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
