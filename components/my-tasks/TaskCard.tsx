'use client'

import { useRouter } from 'next/navigation'
import { Flame, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Task, dateLabel } from './task-utils'
import { DoneButton } from './DoneButton'

export function TaskCard({ task, done, onComplete, onEdit, onDelete }: { task: Task; done: boolean; onComplete: () => void; onEdit: (task: Task) => void; onDelete: (task: Task) => void }) {
  const router = useRouter()
  const priority = { low: 'bg-emerald-500', medium: 'bg-amber-500', high: 'bg-rose-500' }[task.priority]
  return <article onClick={() => router.push(`/dashboard/my-tasks/${task.id}`)} className={`group flex cursor-pointer items-center gap-3 rounded-xl border bg-card p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:gap-4 ${done ? 'border-emerald-200 bg-emerald-50/50' : 'border-border'}`} style={{ borderLeft: `4px solid ${task.color}` }}>
    <div className="grid size-12 shrink-0 place-items-center rounded-xl text-2xl" style={{ backgroundColor: `${task.color}18` }} aria-hidden="true">{task.icon}</div>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2"><h3 className={`truncate font-semibold ${done ? 'text-emerald-800' : ''}`}>{task.title}</h3><Badge variant="secondary" className="capitalize">{task.frequency.replace('_', ' ')}</Badge><span className={`size-2 rounded-full ${priority}`} title={`${task.priority} priority`} /></div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {task.current_streak > 0 && <span className="inline-flex items-center gap-1"><Flame className="size-3.5 text-orange-500" />{task.current_streak} period streak</span>}
        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">+{task.xp_per_completion} XP</span>
        {task.frequency === 'weekly' && task.week_day !== null && <span>{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][task.week_day]}</span>}
        {task.frequency === 'monthly' && task.month_day && <span>Day {task.month_day}</span>}
      </div>
    </div>
    <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Options for ${task.title}`} onClick={e => e.stopPropagation()}><MoreHorizontal /></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onClick={e => { e.stopPropagation(); onEdit(task) }}><Pencil className="mr-2 size-4" />Edit task</DropdownMenuItem><DropdownMenuItem className="text-destructive" onClick={e => { e.stopPropagation(); onDelete(task) }}><Trash2 className="mr-2 size-4" />Delete task</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
    <div onClick={e => e.stopPropagation()}><DoneButton task={task} done={done} onComplete={onComplete} /></div>
  </article>
}
