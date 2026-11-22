import type { Metadata } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { AuthProvider } from '@/lib/auth-context'
import { ServiceTypeProvider } from '@/lib/service-type-context'   // ⬅ ADD
import { Toaster } from 'sonner'
import Script from 'next/script'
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
    apple: '/remindi-logo.png',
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
        <Script
          src="https://checkout.razorpay.com/v1/checkout.js"
          strategy="lazyOnload"
        />
      </head>
      <body className="font-sans antialiased">
        <AuthProvider>
          <ServiceTypeProvider>        {/* ⬅ ADD — inside AuthProvider */}
            {children}
            <Toaster />
          </ServiceTypeProvider>
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  )
}
