// Sicnorp, Imalaya's marketing expert: a small coral peak with a snowy top.
// Drawn as 12×11 pixels. `mood` drives the animation (see chat.css):
//   idle  = blinks now and then
//   think = gentle bob while a reply is coming
//   work  = little hops while something renders
//   happy = one small jump, eyes squint (render finished)

const PAL: Record<string, string> = { s: '#FFFFFF', o: '#2A2A33', p: '#E8735A', d: '#C95A44', c: '#F4A28F' }
const GRID = [
  '.....oo.....',
  '....osso....',
  '...osssso...',
  '..ossspsso..',
  '..opsppspo..',
  '.oppppppppo.',
  '.opkppppkpo.',
  'oppppccppppo',
  'opdpppppppdo',
  'oddddddddddo',
  '.oo.o..o.oo.',
]

export type SicnorpMood = 'idle' | 'think' | 'work' | 'happy'

export function SicnorpMark({ size = 30, mood = 'idle' }: { size?: number; mood?: SicnorpMood }) {
  return (
    <svg className={`sx-mark sx-${mood}`} width={size} height={size * 11.6 / 12} viewBox="0 0 12 11.6" aria-hidden shapeRendering="crispEdges">
      {GRID.flatMap((row, y) => [...row].map((ch, x) => {
        if (ch === '.') return null
        if (ch === 'k') return <rect key={`${x}-${y}`} className="sx-eye" x={x} y={y} width={1} height={1.6} fill="#18181B" />
        return <rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} fill={PAL[ch]} />
      }))}
    </svg>
  )
}
