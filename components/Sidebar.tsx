'use client'

import { useEffect, useState } from 'react'
import { Icon } from '@/components/Icons'
import Link from 'next/link'
import { useCredits } from '@/lib/CreditsContext'
import { useRouter } from 'next/navigation'
import { getSupabase } from '@/lib/auth'
import { canAccessStudio } from '@/lib/pov-access'
import { ImalayaMark } from '@/components/ImalayaMark'
import { openAllTools } from '@/lib/tools'
import { listChats, CHATS_CHANGED } from '@/lib/conversations-client'
import type { ConversationSummary } from '@/lib/sicnorp'

interface SidebarProps {
  currentPath: string
  mobileOpen?: boolean
  onMobileClose?: () => void
  collapsed?: boolean
  onToggleCollapse?: () => void
}

// Small inline icons for the few nav items the shared icon set doesn't cover.
const PlusIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14"/></svg>
)
const SpyIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>
)
const MemoryIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M6 4h12a1 1 0 0 1 1 1v15l-7-4-7 4V5a1 1 0 0 1 1-1z"/></svg>
)
const GridIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
)

export function Sidebar({ currentPath, mobileOpen, onMobileClose, collapsed, onToggleCollapse }: SidebarProps) {
  const isActive = (path: string) => currentPath === path || currentPath.startsWith(path + '/')
  const handleNavClick = () => onMobileClose?.()
  const router = useRouter()
  const { balance: creditBalance, plan: creditPlan } = useCredits()
  const displayBalance = creditBalance ?? 0
  const planLabel = creditPlan ? creditPlan.charAt(0).toUpperCase() + creditPlan.slice(1) + ' plan' : 'Free plan'
  const isPaidPlan = creditPlan && creditPlan !== 'free'

  const [studioAccess, setStudioAccess] = useState(false)
  const [screenshotMode, setScreenshotMode] = useState(false)
  const [userName, setUserName] = useState('')
  const [chats, setChats] = useState<ConversationSummary[]>([])

  // Recent chats with Sicnorp. Refreshed when a chat is created, renamed or
  // deleted, and when the page changes.
  useEffect(() => {
    let alive = true
    const load = () => { listChats().then(c => { if (alive) setChats(c.slice(0, 12)) }).catch(() => {}) }
    load()
    window.addEventListener(CHATS_CHANGED, load)
    return () => { alive = false; window.removeEventListener(CHATS_CHANGED, load) }
  }, [currentPath])


  useEffect(() => {
    (async () => {
      const supabase = getSupabase()
      if (!supabase) return
      const { data: sess } = await supabase.auth.getSession()
      const user = sess?.session?.user
      const email = user?.email
      const full = (user?.user_metadata as { full_name?: string } | undefined)?.full_name
      setUserName(full || email?.split('@')[0] || '')
      setStudioAccess(canAccessStudio(email))
    })()
  }, [])

  // N opens a new ad from anywhere (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== 'n') return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      e.preventDefault()
      router.push('/dashboard')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [router])

  const toggleScreenshotMode = () => {
    const next = !screenshotMode
    setScreenshotMode(next)
    if (next) document.documentElement.setAttribute('data-screenshot', 'true')
    else document.documentElement.removeAttribute('data-screenshot')
  }


  const link = (href: string, label: string, icon: React.ReactNode, active: boolean) => (
    <Link href={href} className={`nav-item ${active ? 'active' : ''}`} onClick={handleNavClick} title={collapsed ? label : undefined}>
      {icon}
      <span style={{ flex: 1 }}>{label}</span>
    </Link>
  )

  return (
    <aside className={`rail${mobileOpen ? ' mobile-open' : ''}${collapsed ? ' rail-collapsed' : ''}`}>
      {collapsed ? (
        <div style={{ width: 56, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '12px 0 6px', gap: 4 }}>
          <Link href="/" style={{ width: 56, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <span className="brand-mark" style={{ width: 22, height: 22, flexShrink: 0 }}><ImalayaMark size={22} /></span>
          </Link>
          {!mobileOpen && (
            <button
              onClick={onToggleCollapse}
              title="Expand sidebar"
              style={{ width: 32, height: 18, borderRadius: 5, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-dim)' }}
            >
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', padding: '16px 14px 12px', gap: 10 }}>
          <Link href="/" className="brand" style={{ padding: 0, flex: 1, gap: 9 }}>
            <span className="brand-mark" style={{ width: 20, height: 20 }}><ImalayaMark size={20} /></span>
            <div className="brand-name">Imalaya</div>
          </Link>
          {!mobileOpen && (
            <button
              onClick={onToggleCollapse}
              title="Collapse sidebar"
              style={{ flexShrink: 0, width: 24, height: 24, borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-dim)' }}
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
          )}
        </div>
      )}

      <div className="rail-section" style={{ paddingTop: 2 }}>
        <Link href="/dashboard" className="new-ad" onClick={handleNavClick} title="New ad (N)">
          <PlusIcon />
          <span style={{ flex: 1 }}>New ad</span>
          <span className="kbd">N</span>
        </Link>
      </div>

      <nav className="rail-section" style={{ marginTop: 10 }}>
        {link('/dashboard', 'Home', <Icon.Dashboard />, isActive('/dashboard'))}
        {link('/watchlist', 'Spy', <SpyIcon />, isActive('/watchlist'))}
        {link('/library', 'Library', <Icon.Library />, isActive('/library'))}
        {link('/analytics', 'Results', <Icon.TrendUp />, isActive('/analytics'))}
        {link('/memory', 'Memory', <MemoryIcon />, isActive('/memory'))}
        <button type="button" className="nav-item" onClick={() => { handleNavClick(); openAllTools() }} title={collapsed ? 'All tools' : undefined}>
          <GridIcon />
          <span style={{ flex: 1, textAlign: 'left' }}>All tools</span>
        </button>
      </nav>

      {!collapsed && chats.length ? (
        <div className="rail-section rail-recent">
          <div className="rail-recent-h">Recent</div>
          {chats.map(c => (
            <Link key={c.id} href={`/chat/${c.id}`} onClick={handleNavClick}
              className={`rail-chat${currentPath === `/chat/${c.id}` ? ' active' : ''}`} title={c.title}>
              {c.title}
            </Link>
          ))}
        </div>
      ) : null}

      <div className="rail-footer">
        <div className="rail-credits" onClick={() => router.push('/settings/billing')} role="link" tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter') router.push('/settings/billing') }}>
          <div className="rail-credits-row"><span>Credits</span><b>{displayBalance.toLocaleString()}</b></div>
          <div className="rail-credits-row">
            <span>{planLabel}</span>
            {!isPaidPlan && <span className="rail-upgrade">Upgrade</span>}
          </div>
        </div>
        <Link href="/settings/account" className="rail-user" onClick={handleNavClick}>
          <span className="rail-avatar">{(userName || 'A').charAt(0).toUpperCase()}</span>
          <span className="rail-user-name">{userName ? userName.charAt(0).toUpperCase() + userName.slice(1) : 'Account'}</span>
        </Link>
        {studioAccess && (
          <button
            onClick={toggleScreenshotMode}
            title={screenshotMode ? 'Exit screenshot mode' : 'Screenshot mode: hides admin labels'}
            className="rail-ghost"
            style={screenshotMode ? { color: 'var(--danger)' } : undefined}
          >
            {screenshotMode ? 'Exit screenshot mode' : 'Screenshot mode'}
          </button>
        )}
      </div>
    </aside>
  )
}
