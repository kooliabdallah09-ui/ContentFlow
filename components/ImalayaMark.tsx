// Imalaya logo mark: a mountain peak with a smaller second summit.
// Drawn in currentColor, so it follows light and dark mode with no image swap.
// The old ContentFlow logo (components/Logo.tsx) is still used by the public
// marketing and auth pages until they are renamed.

interface ImalayaMarkProps {
  size?: number
  title?: string
  style?: React.CSSProperties
}

export function ImalayaMark({ size = 20, title = 'Imalaya', style }: ImalayaMarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" role="img" aria-label={title} style={{ display: 'block', flexShrink: 0, ...style }}>
      <path d="M1.5 17 L8.2 4 L11.6 10.4 L13.4 7.6 L18.5 17 Z" fill="currentColor" />
    </svg>
  )
}
