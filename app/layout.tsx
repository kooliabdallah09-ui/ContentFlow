'use client'

import { useEffect, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { getSupabase } from '@/lib/auth'
import { Sidebar } from '@/components/Sidebar'
import { TopBar } from '@/components/TopBar'
import ToastContainer from '@/components/ToastContainer'
import AppAssistant from '@/components/AppAssistant'
import OnboardingTour from '@/components/OnboardingTour'
import { CreditsProvider } from '@/lib/CreditsContext'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { VisitTracker } from '@/components/VisitTracker'
import { RenderWatcher } from '@/components/RenderWatcher'
import { MobileHeader } from '@/components/mobile/MobileHeader'
import { BottomNav } from '@/components/mobile/BottomNav'
import { AllTools } from '@/components/AllTools'
import { useIsMobile } from '@/hooks/useIsMobile'
import { resolveMobileVariant, resolveMobileTitle } from '@/lib/page-meta'
import "./globals.css";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [user, setUser] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [isDark, setIsDark] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  useEffect(() => {
    if (localStorage.getItem('cf-sidebar-collapsed') === '1') setSidebarCollapsed(true)
  }, [])

  const toggleSidebar = () => {
    setSidebarCollapsed(c => {
      const next = !c
      localStorage.setItem('cf-sidebar-collapsed', next ? '1' : '0')
      return next
    })
  }
  const router = useRouter()
  const pathname = usePathname()

  // Restore saved theme preference on first mount
  useEffect(() => {
    const saved = localStorage.getItem('cf-theme')
    if (saved === 'dark') {
      setIsDark(true)
      document.documentElement.setAttribute('data-theme', 'dark')
    }
  }, [])

  // The You tab changes the theme itself and announces it here.
  useEffect(() => {
    const onTheme = (e: Event) => setIsDark(!!(e as CustomEvent).detail)
    window.addEventListener('cf-theme-change', onTheme)
    return () => window.removeEventListener('cf-theme-change', onTheme)
  }, [])

  useEffect(() => {
    const titles: Record<string, string> = {
      '/': 'Imalaya — AI ads for online stores',
      '/dashboard': 'Home — Imalaya',
      '/you': 'You — Imalaya',
      '/campaigns': 'Campaigns — Imalaya',
      '/library': 'Library — Imalaya',
      '/watchlist': 'Spy — Imalaya',
      '/analytics': 'Results — Imalaya',
      '/generate/blog': 'Blog Post — Imalaya',
      '/generate/social': 'Social Post — Imalaya',
      '/generate/email': 'Email — Imalaya',
      '/generate/image': 'Image — Imalaya',
      '/generate/voice': 'Voiceover — Imalaya',
      '/generate/video': 'Video — Imalaya',
      '/ask': 'Chat — Imalaya',
      '/generate/ugc': 'UGC Package — Imalaya',
      '/generate/business-card': 'Business Card — Imalaya',
      '/editor': 'Video Editor — Imalaya',
      '/settings': 'Settings — Imalaya',
      '/settings/brand': 'Brand Settings — Imalaya',
      '/settings/account': 'Account — Imalaya',
      '/settings/billing': 'Billing — Imalaya',
      '/settings/integrations': 'Integrations — Imalaya',
      '/onboarding': 'Get Started — Imalaya',
      '/onboarding/brand': 'Brand Setup — Imalaya',
      '/onboarding/plan': 'Content Plan — Imalaya',
      '/auth/login': 'Log In — Imalaya',
      '/auth/signup': 'Sign Up — Imalaya',
      '/pricing': 'Pricing — Imalaya',
      '/privacy': 'Privacy Policy — Imalaya',
      '/help': 'Help — Imalaya',
      '/teardown': 'Free Ad Teardown — Imalaya',
      '/generate/teardown': 'Ad Teardown — Imalaya',
    }
    document.title = titles[pathname] ?? 'Imalaya'
  }, [pathname])

  const toggleTheme = () => {
    const next = !isDark
    setIsDark(next)
    if (next) {
      document.documentElement.setAttribute('data-theme', 'dark')
      localStorage.setItem('cf-theme', 'dark')
    } else {
      document.documentElement.removeAttribute('data-theme')
      localStorage.setItem('cf-theme', 'light')
    }
  }

  useEffect(() => {
    setMobileMenuOpen(false)
  }, [pathname])

  // Lock body scroll while the mobile sidebar drawer is open.
  useEffect(() => {
    if (typeof document === 'undefined') return
    document.body.style.overflow = mobileMenuOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [mobileMenuOpen])

  useEffect(() => {
    const supabase = getSupabase()
    if (!supabase) { setLoading(false); return }

    const timeout = setTimeout(() => setLoading(false), 3000)

    const { data } = supabase.auth.onAuthStateChange((event: any, session: any) => {
      clearTimeout(timeout)
      setUser(session?.user)

      const publicPages = ['/', '/privacy', '/terms', '/refunds', '/cookies', '/about', '/blog', '/contact', '/help', '/pricing', '/auth', '/presentation', '/landing', '/try', '/vs', '/teardown']
      const isPublicPage = publicPages.some(page => pathname === page || pathname.startsWith(page + '/'))

      if (!session?.user && !isPublicPage) router.push('/auth/login')
      setLoading(false)
    })

    return () => { clearTimeout(timeout); data?.subscription?.unsubscribe() }
  }, [pathname, router])

  const isAuthPage = pathname.includes('/auth')
  const isLandingPage = pathname === '/landing' || pathname === '/'
  const isOnboarding = pathname.includes('/onboarding')
  const isPresentationPage = pathname === '/presentation'
  // Marketing / legal pages render bare — no app sidebar even when signed in.
  // `/teardown` is the public, shareable version of the Ad Teardown tool — it
  // keeps the marketing chrome even for signed-in users. The in-app version
  // with the sidebar lives at /generate/teardown.
  const isStandalonePage = ['/privacy', '/terms', '/refunds', '/cookies', '/about', '/blog', '/contact', '/help', '/pricing', '/teardown'].some(p => pathname === p || pathname.startsWith(p + '/'))
  // The landing page and the public marketing pages keep the original look.
  // Everything else (the app, auth, onboarding) uses the Press Proof design,
  // which is scoped under html[data-ui="press"] in globals.css.
  const keepsLegacyUi = isLandingPage || isStandalonePage || isPresentationPage
    || ['/try', '/vs'].some(p => pathname === p || pathname.startsWith(p + '/'))
  const uiAttr = keepsLegacyUi ? undefined : 'press'
  const showLayout = user && !isAuthPage && !isLandingPage && !isOnboarding && !isPresentationPage && !isStandalonePage

  if (loading) {
    return (
      <html lang="en" data-ui={uiAttr}>
        <body style={{ background: 'var(--bg)', color: 'var(--ink)' }}>
          <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ marginBottom: '1rem', display: 'flex', justifyContent: 'center' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '50%', border: '4px solid var(--accent)', borderTopColor: 'transparent', animation: 'spin 1s linear infinite' }} />
              </div>
              <p style={{ color: 'var(--ink-mute)' }}>Loading…</p>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
            </div>
          </div>
        </body>
      </html>
    )
  }

  return (
    <html lang="en" data-ui={uiAttr}>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <meta name="theme-color" content="#FAFAFA" />

        {/* Fonts — Geist (sans), Geist Mono (numbers/labels), Instrument
           Serif italic (display). Used by the mobile-native shell. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=Archivo:wdth,wght@100..125,400..900&family=Instrument+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap"
        />

        {/* Primary meta */}
        <meta name="description" content="Turn one product photo into UGC ads, editorial product shots, social captions, blog posts and emails — all from one brand profile. No creator needed." />
        <meta name="keywords" content="AI UGC ads, AI influencer for brands, product studio AI, Higgsfield alternative, Arcads alternative, HeyGen alternative, AI content creation, talking head video, social copy generator, DTC content" />

        {/* Open Graph */}
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Imalaya" />
        <meta property="og:title" content="Imalaya — AI ads for online stores" />
        <meta property="og:description" content="Turn one product photo into UGC ads, product shots, captions, blog posts and emails — all from one brand profile. No creator needed." />
        <meta property="og:image" content="https://contentflow-web.com/og-image.png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:url" content="https://contentflow-web.com" />

        {/* Twitter / X */}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="Imalaya — AI ads for online stores" />
        <meta name="twitter:description" content="Turn one product photo into UGC ads, product shots, captions, blog posts and emails — all from one brand profile. No creator needed." />
        <meta name="twitter:image" content="https://contentflow-web.com/og-image.png" />
      </head>
      <body>
        <CreditsProvider>
          <AppFrame
            pathname={pathname}
            user={user}
            isDark={isDark}
            toggleTheme={toggleTheme}
            mobileMenuOpen={mobileMenuOpen}
            setMobileMenuOpen={setMobileMenuOpen}
            sidebarCollapsed={sidebarCollapsed}
            toggleSidebar={toggleSidebar}
            showLayout={!!showLayout}
          >
            {children}
          </AppFrame>
        </CreditsProvider>
        <ToastContainer />
        {!pathname.startsWith('/studio') && <AppAssistant />}
        <Analytics />
        <SpeedInsights />
        <VisitTracker />
      </body>
    </html>
  )
}

// Decides which chrome surrounds the page: the desktop sidebar + topbar, or
// the mobile header + bottom nav (variant per route from lib/page-meta).
//
// The page itself ({children}) always sits at the same place in ONE element
// tree (outer div > inner div > children); only the chrome around it
// changes. Rendering a different tree per layout used to remount the page,
// wiping its state, whenever the 900px breakpoint was crossed (rotating a
// tablet, split-screen, resizing a window), and on every page load on a
// phone, since the first render is desktop until useIsMobile has measured.
// Wrappers that shouldn't affect layout use display: contents.
interface AppFrameProps {
  pathname: string
  user: unknown
  isDark: boolean
  toggleTheme: () => void
  mobileMenuOpen: boolean
  setMobileMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void
  sidebarCollapsed: boolean
  toggleSidebar: () => void
  showLayout: boolean
  children: React.ReactNode
}

const CONTENTS: React.CSSProperties = { display: 'contents' }

function AppFrame({
  pathname, isDark, toggleTheme,
  mobileMenuOpen, setMobileMenuOpen,
  sidebarCollapsed, toggleSidebar,
  showLayout, children,
}: AppFrameProps) {
  const isMobile = useIsMobile()
  const variant = resolveMobileVariant(pathname)

  // Mobile: 'app' = header + bottom nav, 'canvas' = header only, 'flow' =
  // neither (auth / onboarding), 'public' = no chrome at all.
  const mobileChrome = isMobile && variant !== 'public'
  const desktopChrome = !isMobile && showLayout
  const showHeader = mobileChrome && variant !== 'flow'
  const showBottomNav = mobileChrome && variant === 'app'

  const outer: { className?: string; style?: React.CSSProperties } = desktopChrome
    ? { className: 'app' }
    : mobileChrome
      ? {
          className: 'mobile-shell',
          style: {
            display: 'flex', flexDirection: 'column', minHeight: '100vh',
            // Room for the fixed bottom nav (74px + safe area).
            paddingBottom: showBottomNav ? 'calc(74px + env(safe-area-inset-bottom, 0))' : 0,
            background: 'var(--m-bg)',
          },
        }
      : { style: CONTENTS }
  const inner: { className?: string; style?: React.CSSProperties } = desktopChrome
    ? { className: 'main' }
    : mobileChrome
      ? { style: { flex: 1, minHeight: 0 } }
      : { style: CONTENTS }

  return (
    <div {...outer}>
      {desktopChrome && mobileMenuOpen ? (
        <div className="rail-overlay active" onClick={() => setMobileMenuOpen(false)} />
      ) : null}
      {desktopChrome ? (
        <Sidebar
          currentPath={pathname}
          mobileOpen={mobileMenuOpen}
          onMobileClose={() => setMobileMenuOpen(false)}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
        />
      ) : showHeader ? (
        <MobileHeader
          title={resolveMobileTitle(pathname)}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          hideCredits={variant !== 'app'}
        />
      ) : null}
      <div {...inner}>
        {desktopChrome ? (
          <TopBar
            currentPath={pathname}
            onMenuToggle={() => setMobileMenuOpen(o => !o)}
            isDark={isDark}
            onToggleTheme={toggleTheme}
          />
        ) : null}
        {children}
      </div>
      {showBottomNav ? <BottomNav /> : null}
      <AllTools />
      {showLayout ? <OnboardingTour /> : null}
      {showLayout ? <RenderWatcher /> : null}
    </div>
  )
}
