'use client'

import { useMemo } from 'react'
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Task } from './task-utils'

export type DailyPoint = { date: string; score: number }
export function OverviewCard({ tasks, todayDone, points, range, onRangeChange, monthChange, monthlyXp }: { tasks: Task[]; todayDone: Set<string>; points: DailyPoint[]; range: string; onRangeChange: (v: string) => void; monthChange: number; monthlyXp: number }) {
  const active = tasks.filter(t => t.is_active && t.frequency === 'daily')
  const score = active.length ? Math.round(active.filter(t => todayDone.has(t.id)).length / active.length * 100) : 0
  const longest = Math.max(0, ...tasks.map(t => t.current_streak || 0))
  const stats = useMemo(() => [{ label: 'Today score', value: `${score}%` }, { label: 'Month', value: `${monthChange >= 0 ? '+' : ''}${monthChange}%` }, { label: 'Best streak', value: `${longest} days` }, { label: 'XP this month', value: monthlyXp.toLocaleString() }], [score, monthChange, longest, monthlyXp])
  return <section className="rounded-2xl bg-[#0f172a] p-5 text-white shadow-lg sm:p-6" aria-label="Task progress overview">
    <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
      <div className="flex items-center gap-5">
        <div className="relative grid size-28 shrink-0 place-items-center">
          <svg viewBox="0 0 120 120" className="size-28 -rotate-90" aria-hidden="true"><circle cx="60" cy="60" r="49" fill="none" stroke="#263349" strokeWidth="9"/><circle cx="60" cy="60" r="49" fill="none" stroke="#818cf8" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${score * 3.079} 308`} className="transition-all duration-700"/></svg>
          <div className="absolute text-center"><strong className="block text-2xl font-bold">{score}%</strong><span className="text-xs text-slate-400">today</span></div>
        </div>
        <div className="grid flex-1 grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
          {stats.map(stat => <div key={stat.label}><p className="text-xs font-medium text-slate-400">{stat.label}</p><p className="mt-1 text-xl font-bold">{stat.value}</p></div>)}
        </div>
      </div>
      <div className="min-w-0 flex-1 rounded-xl bg-slate-800/70 p-3 sm:p-4"><div className="mb-3 flex items-center justify-between"><div><p className="font-semibold">Your momentum</p><p className="text-xs text-slate-400">Daily completion rate</p></div><Select value={range} onValueChange={onRangeChange}><SelectTrigger className="h-8 w-28 border-slate-600 bg-slate-900 text-xs text-white"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="day">Day</SelectItem><SelectItem value="week">Week</SelectItem><SelectItem value="month">Month</SelectItem></SelectContent></Select></div>
        <div className="h-28"><ResponsiveContainer width="100%" height="100%"><LineChart data={points}><XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={v => new Date(`${v}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}/><YAxis domain={[0,100]} hide/><Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, color: 'white' }} formatter={(v) => [`${v}%`, 'Done']}/><Line type="monotone" dataKey="score" stroke="#c7d2fe" strokeWidth={2} strokeDasharray="5 5" dot={{ fill: 'white', stroke: '#818cf8', strokeWidth: 2, r: 3 }} activeDot={{ r: 5 }}/></LineChart></ResponsiveContainer></div>
      </div>
    </div>
  </section>
}
