import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { SpeedInsights } from '@vercel/speed-insights/next'
import { AuthProvider } from '@/lib/auth-context'
import { Toaster } from 'sonner'
import { ServiceWorkerRegister } from '@/components/service-worker-register'
import Script from 'next/script'   // ✅ added
import './globals.css'

const _geist = Geist({ subsets: ["latin"] });
const _geistMono = Geist_Mono({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: 'Remindi - AMC Management',
  description: 'Manage your Annual Maintenance Contracts, customers, technicians, and service schedules efficiently',
  generator: 'v0.app',
  manifest: '/manifest.json',
  icons: {
    icon: '/remindi-logo.png',
    apple: '/icons/apple-touch-icon.png',
  },
  // iOS: needed for "Add to Home Screen" to open as an app, which is also
  // what makes Web Push available on iPhone (iOS 16.4+).
  appleWebApp: {
    capable: true,
    title: 'Remindi',
    statusBarStyle: 'default',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <head>
        <meta name="theme-color" content="#ffffff" />
        {/* ✅ Razorpay checkout script */}
        <Script
          src="https://checkout.razorpay.com/v1/checkout.js"
          strategy="lazyOnload"
        />
      </head>
      <body className="font-sans antialiased">
        <AuthProvider>
          {children}
          <Toaster />
        </AuthProvider>
        <ServiceWorkerRegister />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  )
}
