import { supabase } from '@/lib/supabase'

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'one_time'
export type Priority = 'low' | 'medium' | 'high'
export type Task = {
  id: string; org_id: string; user_id: string; title: string; description: string | null
  frequency: Frequency; week_day: number | null; month_day: number | null; priority: Priority
  color: string; icon: string; xp_per_completion: number; target_streak: number; is_active: boolean
  created_at: string; current_streak: number; best_streak: number; total_completions: number
  total_xp: number; last_completed_date: string | null
}
export type Completion = { id: string; task_id: string; period_date: string; completed_at: string; notes: string | null; xp_earned: number }
export type BadgeRecord = { id: string; badge_type: string; badge_label: string; badge_icon: string; earned_at: string; task_id: string | null }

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

const BADGES: Record<string, { label: string; icon: string }> = {
  first_completion: { label: 'First Step', icon: '🎯' }, streak_3: { label: 'On Fire', icon: '🔥' }, streak_7: { label: 'Week Warrior', icon: '⚡' },
  streak_14: { label: 'Fortnight', icon: '🏆' }, streak_30: { label: 'Monthly Master', icon: '💎' }, century: { label: 'Century', icon: '💯' },
}
export async function awardTaskBadges(task: Task, streak: number, total: number) {
  const candidates: string[] = []
  if (total === 1) candidates.push('first_completion')
  if ([3, 7, 14, 30].includes(streak)) candidates.push(`streak_${streak}`)
  if (total >= 100) candidates.push('century')
  if (!candidates.length) return
  const { data: existing } = await supabase.from('my_task_badges').select('badge_type').eq('user_id', task.user_id).eq('task_id', task.id).in('badge_type', candidates)
  const known = new Set((existing ?? []).map((row: { badge_type: string }) => row.badge_type))
  const rows = candidates.filter(type => !known.has(type)).map(type => ({ user_id: task.user_id, org_id: task.org_id, task_id: task.id, badge_type: type, badge_label: BADGES[type].label, badge_icon: BADGES[type].icon }))
  if (rows.length) await supabase.from('my_task_badges').insert(rows)
}

export async function completeTask(task: Task) {
  const key = periodDate(task.frequency)
  const existingQuery = supabase.from('my_task_completions').select('id').eq('task_id', task.id)
  const { data: existing, error: checkError } = task.frequency === 'one_time' ? await existingQuery.limit(1).maybeSingle() : await existingQuery.eq('period_date', key).maybeSingle()
  if (checkError) throw checkError
  if (existing) return { alreadyDone: true, xp: task.xp_per_completion }
  const { error: insertError } = await supabase.from('my_task_completions').insert({ task_id: task.id, org_id: task.org_id, user_id: task.user_id, period_date: key, xp_earned: task.xp_per_completion })
  if (insertError) throw insertError
  const { data: old, error: streakError } = await supabase.from('my_task_streaks').select('current_streak,best_streak,total_completions,total_xp,last_completed_date').eq('task_id', task.id).maybeSingle()
  if (streakError) throw streakError
  const current = old?.last_completed_date === previousPeriod(task.frequency, key) ? (old.current_streak ?? 0) + 1 : 1
  const total = (old?.total_completions ?? 0) + 1
  const { error: upsertError } = await supabase.from('my_task_streaks').upsert({ task_id: task.id, user_id: task.user_id, org_id: task.org_id, current_streak: current, best_streak: Math.max(old?.best_streak ?? 0, current), total_completions: total, total_xp: (old?.total_xp ?? 0) + task.xp_per_completion, last_completed_date: key, updated_at: new Date().toISOString() }, { onConflict: 'task_id' })
  if (upsertError) throw upsertError
  await awardTaskBadges(task, current, total)
  return { alreadyDone: false, xp: task.xp_per_completion }
}

export async function maybeAwardGlobalBadges(userId: string, orgId: string, activeCount: number, perfectWeek: boolean) {
  const candidates = activeCount >= 10 ? [{ badge_type: 'task_master', badge_label: 'Task Master', badge_icon: '👑' }] : []
  if (perfectWeek) candidates.push({ badge_type: 'perfect_week', badge_label: 'Perfect Week', badge_icon: '🌟' })
  if (!candidates.length) return
  const { data } = await supabase.from('my_task_badges').select('badge_type').eq('user_id', userId).is('task_id', null).in('badge_type', candidates.map(x => x.badge_type))
  const known = new Set((data ?? []).map((row: { badge_type: string }) => row.badge_type))
  const rows = candidates.filter(x => !known.has(x.badge_type)).map(x => ({ ...x, user_id: userId, org_id: orgId, task_id: null }))
  if (rows.length) await supabase.from('my_task_badges').insert(rows)
}
