// The words an ad must say, taken from its script.
//
// Scripts come in two shapes: tagged ones ([HOOK …], a (stage direction), then
// the line in quotes) and plain text that is all speech. The video prompt is
// checked against these lines so the actor never says anything else.

const QUOTE = /["“”„«»]/

export function spokenLines(script: string): string[] {
  const tagged = /^\s*\[[A-Z0-9]/m.test(script)
  const rows = script.split('\n')
    .map(l => l.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim())
    // "INTERVIEWER: …" — who says it, not part of what is said.
    .map(l => l.replace(/^(?:PERSON [AB]|[A-Z][A-Z0-9 ]{1,24}(?=\s*:\s*["“«]))\s*:\s*/, '').trim())
    .filter(Boolean)
  const quoted = rows.filter(l => QUOTE.test(l[0]))
  return (tagged && quoted.length ? quoted : rows)
    .map(l => l.replace(/^["“”„«»\s]+|["“”„«»\s]+$/g, '').trim())
    .filter(l => /[\p{L}\p{N}]/u.test(l))
}

const bare = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')

const DIALOGUE = /^([ \t*]*Dialogue\b[^:\n]*:)(.*)$/gim

/** True when the prompt's dialogue is the script: every word, in order, and nothing more. */
export function saysTheScript(prompt: string, lines: string[]): boolean {
  const said = [...prompt.matchAll(DIALOGUE)]
    .flatMap(m => [...m[2].matchAll(/["“]([^"”]*)["”]/g)].map(q => q[1].replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')))
  return bare(said.join(' ')) === bare(lines.join(' '))
}

/** Puts the script's own words in the prompt's scenes, spread in order. */
export function withScriptLines(prompt: string, lines: string[]): string {
  const said = (xs: string[]) => `"${xs.join(' ').replace(/["“”]/g, "'")}"`
  const slots = [...prompt.matchAll(DIALOGUE)].length
  if (!slots) return `${prompt.trim()}\n\nDialogue: ${said(lines)}`
  // One line per scene when they match; otherwise share the sentences out.
  const pieces = lines.length >= slots ? lines : lines.flatMap(l => l.match(/[^.!?…]+[.!?…]*\s*/g)?.map(s => s.trim()).filter(Boolean) ?? [l])
  let i = 0
  return prompt.replace(DIALOGUE, (_, label: string) => {
    const mine = pieces.slice(Math.round((i * pieces.length) / slots), Math.round(((i + 1) * pieces.length) / slots))
    i++
    return mine.length ? `${label} ${said(mine)}` : `${label} none, natural sound only`
  })
}

/** Shortens descriptions, never the spoken lines, until the prompt fits. */
export function fitPrompt(prompt: string, max: number): string {
  const rows = prompt.split('\n')
  let total = prompt.length
  while (total > max) {
    let at = -1
    rows.forEach((r, i) => { if (!/^[ \t*]*Dialogue\b/i.test(r) && r.length > 60 && (at < 0 || r.length > rows[at].length)) at = i })
    if (at < 0) break
    const cut = rows[at].slice(0, Math.max(50, rows[at].length - Math.max(20, Math.min(total - max, Math.ceil(rows[at].length * 0.2))))).replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '') + '.'
    if (cut.length >= rows[at].length) break
    total -= rows[at].length - cut.length
    rows[at] = cut
  }
  return rows.join('\n')
}
