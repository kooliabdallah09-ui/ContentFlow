// Small shared pieces of the editor interface.

import { type ComponentType, type ReactNode } from 'react'

/** Class names inside the editor are prefixed so app styles can't leak in. */
export function c(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(' ').split(' ').filter(Boolean).map(n => `ve-${n}`).join(' ')
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}.${Math.floor((s % 1) * 10)}`

export type IconType = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

export function Icon({ icon: Svg }: { icon: IconType }) {
  return <Svg className="ve-i" aria-hidden />
}

export function IconButton({ icon, label, tip, on, className, ...props }: { icon: IconType; label: string; tip?: string; on?: boolean; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`${c('icon', on && 'on')} ${className ?? ''}`} aria-label={label} data-tip={tip} aria-pressed={on} {...props}>
      <Icon icon={icon} />
    </button>
  )
}

export function Slider({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  const fill = `${((value - min) / (max - min)) * 100}%`
  return (
    <label className={c('slider')}>
      <span>{label}</span>
      <output>{Math.round(value * 100) / 100}{unit}</output>
      <input className={c('range')} type="range" min={min} max={max} step={step} value={value} style={{ ['--p' as string]: fill }} onChange={e => onChange(Number(e.target.value))} />
    </label>
  )
}

export function Segmented<T extends string | number>({ options, value, onChange, format, label }: { options: readonly T[]; value: T; onChange: (v: T) => void; format?: (v: T) => string; label: string }) {
  return (
    <div className={c('seg')} role="group" aria-label={label}>
      {options.map(o => (
        <button type="button" key={String(o)} className={c(o === value && 'on')} aria-pressed={o === value} onClick={() => onChange(o)}>
          {format ? format(o) : String(o)}
        </button>
      ))}
    </div>
  )
}

export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={c('switch', on && 'on')} role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      {label}
      <i />
    </button>
  )
}

export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className={c('block-group')}>
      {title && <h3>{title}</h3>}
      {children}
    </div>
  )
}
