'use client'

import { useEffect } from 'react'
import { useAuth } from '@/lib/auth-context'
import { ServiceTypeProvider } from '@/lib/service-type-context'   // ⬅ ADD
import { EnableNotificationsPrompt } from '@/components/notifications/enable-notifications-prompt'

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const { user, loading } = useAuth()

  useEffect(() => {
    if (!loading && !user) {
      window.location.href = '/landing.html'
    }
  }, [user, loading])

  // No user yet = still loading or about to redirect: show the same spinner
  // instead of a blank white page.
  if (loading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-gray-200 border-t-blue-500 rounded-full animate-spin" />
      </div>
    )
  }

  // ⬇ Only wrap the authenticated tree — early returns above don't need it
  return (
    <ServiceTypeProvider>
      {children}
      <EnableNotificationsPrompt />
    </ServiceTypeProvider>
  )
}
