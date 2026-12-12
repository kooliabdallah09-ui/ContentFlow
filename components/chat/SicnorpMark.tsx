// Sicnorp, Imalaya's marketing expert: a coral shopping bag with a snow cap.
// `mood` drives the animation (see sicnorp.css):
//   idle  = blinks now and then
//   think = sways a little, eyes up, while a reply is coming
//   work  = hops while something renders
//   happy = wiggles, eyes squint (render finished)
//
// The soft body is a self-contained picture (data URI): its blurs are drawn
// once, and its gradient ids can't clash when he's on the page many times.
// Only the handle and the face are live, because they move.

import './sicnorp.css'

const BAG = 'M33 36H87C94 36 98.5 40 99.5 47L105 93C106.5 104 100 110 90 110H30C20 110 13.5 104 15 93L20.5 47C21.5 40 26 36 33 36Z'
const SNOW = 'M0 0H120V58C111 68 103 62 95 58 87 54 82 64 73 67 64 70 60 58 51 56 42 54 37 66 27 63 17 60 8 60 0 56Z'
const HANDLE = 'M43 42V30C43 7 77 7 77 30V42'
const BODY = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 120 120"><defs>` +
  `<linearGradient id="g" x1=".28" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#FFAA90"/><stop offset=".5" stop-color="#F58062"/><stop offset="1" stop-color="#DB5E48"/></linearGradient>` +
  `<linearGradient id="n" x1=".3" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="#F8FAFF"/><stop offset="1" stop-color="#C3D2EC"/></linearGradient>` +
  `<clipPath id="c"><path d="${BAG}"/></clipPath>` +
  `<filter id="b" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="6"/></filter></defs>` +
  `<path d="${BAG}" fill="url(#g)"/><g clip-path="url(#c)">` +
  `<path d="${BAG}" fill="none" stroke="#DB5E48" stroke-width="13" opacity=".42" filter="url(#b)" transform="translate(3 5)"/>` +
  `<ellipse cx="34" cy="78" rx="14" ry="10" fill="#FFC3AE" opacity=".55" filter="url(#b)"/>` +
  `<path d="${SNOW}" transform="translate(0 4)" fill="#8E3326" opacity=".3" filter="url(#b)"/><path d="${SNOW}" fill="url(#n)"/>` +
  `<ellipse cx="38" cy="88" rx="4.8" ry="2.9" fill="#FFC2B0" opacity=".7"/><ellipse cx="82" cy="88" rx="4.8" ry="2.9" fill="#FFC2B0" opacity=".7"/></g></svg>`,
)}`

export type SicnorpMood = 'idle' | 'think' | 'work' | 'happy'

/** `size` is his width; he is a little taller than wide. */
export function SicnorpMark({ size = 30, mood = 'idle' }: { size?: number; mood?: SicnorpMood }) {
  return (
    <svg className={`sx-mark sx-${mood}`} width={size} height={size * 102 / 94} viewBox="13 8.5 94 102" aria-hidden>
      <g className="sx-handle" fill="none" strokeLinecap="round">
        <path d={HANDLE} stroke="#E0674F" strokeWidth="7.5" />
        <path d={HANDLE} stroke="#FF9C80" strokeWidth="3.2" transform="translate(-1.2 -1.2)" opacity=".85" />
      </g>
      <image href={BODY} width="120" height="120" />
      <g className="sx-eye" fill="#3A1820">
        <ellipse cx="46" cy="81" rx="3.1" ry="4.5" />
        <ellipse cx="74" cy="81" rx="3.1" ry="4.5" />
      </g>
      <path className="sx-mouth" d="M55 86.5Q60 91.8 65 86.5" fill="none" stroke="#3A1820" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  )
}
