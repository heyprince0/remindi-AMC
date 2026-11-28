'use client'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
export function XPProgressBar({ xp, onOpen }: { xp: number; onOpen: () => void }) {
  const level = Math.floor(xp / 100) + 1
  return <Button variant="outline" onClick={onOpen} className="h-auto w-full justify-start gap-4 rounded-xl border-indigo-200 bg-card p-4 text-left shadow-sm">
    <div className="grid size-11 shrink-0 place-items-center rounded-full bg-indigo-100 font-bold text-indigo-700">L{level}</div><div className="min-w-0 flex-1"><div className="mb-2 flex items-center justify-between gap-2"><span className="font-semibold">Level {level} · {xp.toLocaleString()} XP</span><span className="shrink-0 text-xs text-muted-foreground">Level {level + 1} at {level * 100} XP</span></div><Progress value={xp % 100} className="h-2"/></div>
  </Button>
}
