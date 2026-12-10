'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

// Settings opens on Account; the tabs in SettingsHead reach the rest.
export default function SettingsPage() {
  const router = useRouter()
  useEffect(() => { router.replace('/settings/account') }, [router])
  return null
}
