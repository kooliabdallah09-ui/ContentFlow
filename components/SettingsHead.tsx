'use client'

// One header for every settings page: title, one line of help, and the
// settings tabs. Keeps all five pages looking the same.

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const TABS = [
  { href: '/settings/account', label: 'Account' },
  { href: '/settings/billing', label: 'Plan and credits' },
  { href: '/settings/brand', label: 'Brand kit' },
  { href: '/settings/integrations', label: 'Connections' },
  { href: '/settings/api-keys', label: 'API keys' },
]

export function SettingsHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  const path = usePathname() ?? ''
  return (
    <header className="sh">
      <div className="sh-top">
        <div>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        {children}
      </div>
      <nav className="sh-tabs" aria-label="Settings">
        {TABS.map(t => (
          <Link key={t.href} href={t.href} className={path.startsWith(t.href) ? 'on' : ''} aria-current={path.startsWith(t.href) ? 'page' : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
    </header>
  )
}
