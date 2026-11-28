import { supabase } from '@/lib/supabase'

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'one_time'
export type Priority = 'low' | 'medium' | 'high'
export type Task = {
  id: string; org_id: string; user_id: string; title: string; description: string | null
  frequency: Frequency; week_day: number | null; month_day: number | null; priority: Priority
  color: string; icon: string; target_streak: number; is_active: boolean
  created_at: string; current_streak: number; best_streak: number; total_completions: number
  last_completed_date: string | null
}
export type Completion = { id: string; task_id: string; period_date: string; completed_at: string; notes: string | null }

export const todayString = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function periodDate(frequency: Frequency, date = new Date()) {
  const local = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  if (frequency === 'weekly') { const offset = (local.getDay() + 6) % 7; local.setDate(local.getDate() - offset) }
  if (frequency === 'monthly') local.setDate(1)
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`
}
export function previousPeriod(frequency: Frequency, key: string) {
  const d = new Date(`${key}T12:00:00`)
  d.setDate(d.getDate() - (frequency === 'weekly' ? 7 : frequency === 'monthly' ? 28 : 1))
  if (frequency === 'monthly') d.setDate(1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const dateLabel = (value: string, options?: Intl.DateTimeFormatOptions) => new Date(`${value}T12:00:00`).toLocaleDateString(undefined, options ?? { month: 'short', day: 'numeric', year: 'numeric' })

export async function completeTask(task: Task) {
  const key = periodDate(task.frequency)
  const existingQuery = supabase.from('my_task_completions').select('id').eq('task_id', task.id)
  const { data: existing, error: checkError } = task.frequency === 'one_time' ? await existingQuery.limit(1).maybeSingle() : await existingQuery.eq('period_date', key).maybeSingle()
  if (checkError) throw checkError
  if (existing) return { alreadyDone: true }
  const { error: insertError } = await supabase.from('my_task_completions').insert({ task_id: task.id, org_id: task.org_id, user_id: task.user_id, period_date: key, xp_earned: 0 })
  if (insertError) throw insertError
  const { data: old, error: streakError } = await supabase.from('my_task_streaks').select('current_streak,best_streak,total_completions,last_completed_date').eq('task_id', task.id).maybeSingle()
  if (streakError) throw streakError
  const current = old?.last_completed_date === previousPeriod(task.frequency, key) ? (old.current_streak ?? 0) + 1 : 1
  const total = (old?.total_completions ?? 0) + 1
  const { error: upsertError } = await supabase.from('my_task_streaks').upsert({ task_id: task.id, user_id: task.user_id, org_id: task.org_id, current_streak: current, best_streak: Math.max(old?.best_streak ?? 0, current), total_completions: total, total_xp: 0, last_completed_date: key, updated_at: new Date().toISOString() }, { onConflict: 'task_id' })
  if (upsertError) throw upsertError
  return { alreadyDone: false }
}
