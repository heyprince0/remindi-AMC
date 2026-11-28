'use client'

import { Progress } from '@/components/ui/progress'
import { Task } from './task-utils'

export function StreakHeroCard({ task, completionRate }: { task: Task; completionRate: number }) {
  const progress = Math.min(100, Math.round(task.current_streak / Math.max(task.target_streak, 1) * 100))
  return <section className="rounded-2xl bg-[#0f172a] p-6 text-white shadow-lg sm:p-8">
    <div className="flex flex-col gap-6 sm:flex-row sm:items-center"><div className="min-w-44"><p className="text-sm text-slate-400">Current streak</p><p className="mt-1 text-5xl font-bold tracking-tight">{task.current_streak}<span className="ml-2 text-2xl">🔥</span></p><p className="mt-1 text-slate-300">period{task.current_streak === 1 ? '' : 's'} in a row</p></div><div className="grid flex-1 grid-cols-2 gap-4"><Stat label="Best streak" value={`${task.best_streak}`} suffix="periods"/><Stat label="Total done" value={`${task.total_completions}`}/><Stat label="Total XP" value={`${task.total_xp}`}/><Stat label="Completion rate" value={`${completionRate}%`}/></div></div>
    <div className="mt-7"><div className="mb-2 flex justify-between text-sm"><span className="font-medium">Target: {task.target_streak} periods</span><span className="text-slate-400">{progress}%</span></div><Progress value={progress} className="h-2 bg-slate-700 [&>div]:bg-indigo-400"/></div>
  </section>
}
function Stat({ label, value, suffix }: { label: string; value: string; suffix?: string }) { return <div className="rounded-xl bg-slate-800/70 p-3"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 text-xl font-bold">{value} <span className="text-xs font-normal text-slate-400">{suffix}</span></p></div> }
