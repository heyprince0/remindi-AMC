import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'My Tasks | Remindi',
  description: 'Build reliable routines, track task streaks, and celebrate your progress in Remindi.',
}

export default function MyTasksLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children
}
