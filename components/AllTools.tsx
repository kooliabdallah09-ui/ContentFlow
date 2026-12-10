'use client'

// All tools: a side panel listing every tool, grouped by job, with search.
// Opens from the sidebar's "All tools" button, the Home box ("See all tools"
// or "/"), or anything that calls openAllTools() from lib/tools.

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { createPortal } from 'react-dom'
import { getSupabase } from '@/lib/auth'
import { canAccessInfluencerStudio, canAccessStudio, canAccessMotionAds, canAccessBrandLaunch, canAccessBusinessCard } from '@/lib/pov-access'
import { TOOLS, TOOL_GROUPS, OPEN_TOOLS_EVENT, type Tool, type ToolAccess } from '@/lib/tools'

// Which tools this user can see (some are still invite-only).
export function useVisibleTools(): Tool[] {
  const [email, setEmail] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) return
    supabase.auth.getSession().then(({ data }: { data: { session: { user?: { email?: string } } | null } }) => setEmail(data.session?.user?.email ?? null))
  }, [])
  return useMemo(() => {
    const can: Record<ToolAccess, boolean> = {
      all: true,
      influencer: canAccessInfluencerStudio(email),
      studio: canAccessStudio(email),
      motion: canAccessMotionAds(email),
      brandLaunch: canAccessBrandLaunch(email),
      businessCard: canAccessBusinessCard(email),
    }
    return TOOLS.filter(t => can[t.access ?? 'all'])
  }, [email])
}

export function ToolIcon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  )
}

export function AllTools() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const tools = useVisibleTools()
  const [mounted, setMounted] = useState(false)
  useEffect(() => { const t = setTimeout(() => setMounted(true), 0); return () => clearTimeout(t) }, [])

  useEffect(() => {
    const onOpen = () => { setQ(''); setOpen(true) }
    window.addEventListener(OPEN_TOOLS_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_TOOLS_EVENT, onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => inputRef.current?.focus(), 60)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey) }
  }, [open])

  const term = q.trim().toLowerCase()
  const shown = term ? tools.filter(t => `${t.label} ${t.sub} ${t.id}`.toLowerCase().includes(term)) : tools

  if (!mounted) return null
  return createPortal(
    <>
      <div className={`at-scrim${open ? ' on' : ''}`} onClick={() => setOpen(false)} />
      <aside className={`at-panel${open ? ' on' : ''}`} aria-hidden={!open} aria-label="All tools">
        <div className="at-head">
          <input ref={inputRef} value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${tools.length} tools`} aria-label="Search tools" />
          <button className="at-x" onClick={() => setOpen(false)} aria-label="Close">
            <ToolIcon d="M18 6L6 18M6 6l12 12" />
          </button>
        </div>
        <div className="at-body">
          {TOOL_GROUPS.map(g => {
            const list = shown.filter(t => t.group === g.id)
            if (!list.length) return null
            return (
              <div key={g.id} className="at-group">
                <h3>{g.label}</h3>
                <div className="at-grid">
                  {list.map(t => (
                    <Link key={t.id} href={t.href} className="at-tool" onClick={() => setOpen(false)} tabIndex={open ? 0 : -1}>
                      <i><ToolIcon d={t.icon} /></i>
                      <span><b>{t.label}</b><small>{t.sub}</small></span>
                    </Link>
                  ))}
                </div>
              </div>
            )
          })}
          {!shown.length && <p className="at-none">No tool matches “{q}”.</p>}
        </div>
      </aside>
    </>,
    document.body,
  )
}
