"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { supabase, type Technician } from "@/lib/supabase"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Users,
} from "lucide-react"
import { toast } from "sonner"

// Work overview for the Technicians page: a period filter (daily / weekly /
// monthly), team totals, and per-technician numbers shown on each card.

export type OverviewPeriod = "day" | "week" | "month"

type JobRow = {
  id: string
  technician_id: string | null
  status: string | null
  assigned_date: string | null
  due_date: string | null
  completed_at: string | null
  created_at: string
}

export type TechStats = {
  /** Jobs assigned in the period. */
  assigned: number
  /** Jobs completed in the period. */
  completed: number
  /** Pending jobs due in the period, today or later. */
  due: number
  /** All pending jobs past their due date, whatever the period. */
  overdue: number
  /** Pending jobs whose due date falls in the period (overdue ones included). */
  notDone: number
}

export const emptyStats = (): TechStats => ({ assigned: 0, completed: 0, due: 0, overdue: 0, notDone: 0 })

// ── Date helpers (all in the browser's local time) ──────────────────────────

export function toKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

export function addDays(d: Date, n: number): Date {
  const r = new Date(d)
  r.setDate(r.getDate() + n)
  return r
}

export function getRange(period: OverviewPeriod, offset: number): { start: Date; end: Date } {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  if (period === "day") {
    const start = addDays(today, offset)
    return { start, end: start }
  }
  if (period === "week") {
    // Weeks start on Monday
    const monday = addDays(today, -((today.getDay() + 6) % 7) + offset * 7)
    return { start: monday, end: addDays(monday, 6) }
  }
  const start = new Date(today.getFullYear(), today.getMonth() + offset, 1)
  const end = new Date(today.getFullYear(), today.getMonth() + offset + 1, 0)
  return { start, end }
}

export function rangeLabel(period: OverviewPeriod, offset: number, start: Date, end: Date): string {
  if (period === "day") {
    if (offset === 0) return "Today"
    if (offset === -1) return "Yesterday"
    if (offset === 1) return "Tomorrow"
    return start.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })
  }
  if (period === "week") {
    const prefix = offset === 0 ? "This week · " : offset === -1 ? "Last week · " : ""
    const sameMonth = start.getMonth() === end.getMonth()
    const s = start.toLocaleDateString(undefined, sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })
    const e = end.toLocaleDateString(undefined, { day: "numeric", month: "short" })
    return `${prefix}${s} – ${e}`
  }
  const label = start.toLocaleDateString(undefined, { month: "long", year: "numeric" })
  return offset === 0 ? `This month · ${label}` : label
}

export const PERIOD_WORD: Record<OverviewPeriod, string> = { day: "today", week: "this week", month: "this month" }

// ── Hook: loads jobs for the chosen period and counts them per technician ──

export function useTechnicianOverview(orgId: string | null) {
  const [period, setPeriodState] = useState<OverviewPeriod>("week")
  const [offset, setOffset] = useState(0)
  const [jobs, setJobs] = useState<JobRow[]>([])
  const [loading, setLoading] = useState(true)
  const [reloadKey, setReloadKey] = useState(0)

  const { start, end } = useMemo(() => getRange(period, offset), [period, offset])
  const startKey = toKey(start)
  const endKey = toKey(end)
  const todayKey = toKey(new Date())

  // Fetch only what this period needs: every open job (for due/overdue),
  // plus jobs completed or assigned inside the period.
  useEffect(() => {
    if (!orgId) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      const startIso = start.toISOString()
      const endIso = addDays(end, 1).toISOString()
      const { data, error } = await supabase
        .from("technician_jobs")
        .select("id, technician_id, status, assigned_date, due_date, completed_at, created_at")
        .eq("org_id", orgId)
        .or(
          [
            "status.eq.pending",
            `and(completed_at.gte.${startIso},completed_at.lt.${endIso})`,
            `and(assigned_date.gte.${startKey},assigned_date.lte.${endKey})`,
            `and(assigned_date.is.null,created_at.gte.${startIso},created_at.lt.${endIso})`,
          ].join(",")
        )
      if (cancelled) return
      if (error) {
        console.error("Error loading technician overview:", error)
        toast.error("Failed to load technician work overview")
        setJobs([])
      } else {
        setJobs((data as JobRow[]) || [])
      }
      setLoading(false)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [orgId, start, end, startKey, endKey, reloadKey])

  const statsByTech = useMemo(() => {
    const map: Record<string, TechStats> = {}
    const inRange = (k: string | null) => !!k && k >= startKey && k <= endKey
    for (const job of jobs) {
      if (!job.technician_id) continue
      const s = (map[job.technician_id] ||= emptyStats())
      const assignedKey = job.assigned_date || toKey(new Date(job.created_at))
      if (inRange(assignedKey)) s.assigned++

      if (job.status === "completed") {
        const completedKey = job.completed_at ? toKey(new Date(job.completed_at)) : null
        if (inRange(completedKey)) s.completed++
      } else {
        const dueKey = job.due_date
        if (dueKey && dueKey < todayKey) s.overdue++
        if (dueKey && inRange(dueKey)) {
          s.notDone++
          if (dueKey >= todayKey) s.due++
        }
      }
    }
    return map
  }, [jobs, startKey, endKey, todayKey])

  return {
    period,
    setPeriod: (p: OverviewPeriod) => {
      setPeriodState(p)
      setOffset(0)
    },
    offset,
    setOffset,
    label: rangeLabel(period, offset, start, end),
    /** "today" / "this week" / "this month", or "in this period" when browsing other periods. */
    periodWord: offset === 0 ? PERIOD_WORD[period] : "in this period",
    isPast: endKey < todayKey,
    loading,
    statsFor: (technicianId: string): TechStats => statsByTech[technicianId] || emptyStats(),
    reload: () => setReloadKey((k) => k + 1),
  }
}

export type TechnicianOverview = ReturnType<typeof useTechnicianOverview>

// ── Period filter ───────────────────────────────────────────────────────────

export function OverviewPeriodBar({
  overview,
}: {
  overview: Pick<TechnicianOverview, "period" | "setPeriod" | "offset" | "setOffset" | "label">
}) {
  const { period, setPeriod, offset, setOffset, label } = overview
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <ToggleGroup
        type="single"
        variant="outline"
        value={period}
        onValueChange={(v) => v && setPeriod(v as OverviewPeriod)}
        aria-label="Period"
      >
        <ToggleGroupItem value="day" className="px-4">Daily</ToggleGroupItem>
        <ToggleGroupItem value="week" className="px-4">Weekly</ToggleGroupItem>
        <ToggleGroupItem value="month" className="px-4">Monthly</ToggleGroupItem>
      </ToggleGroup>
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" className="size-8" onClick={() => setOffset(offset - 1)} aria-label="Previous period">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="min-w-44 text-center text-sm font-medium text-foreground">{label}</span>
        <Button variant="ghost" size="icon" className="size-8" onClick={() => setOffset(offset + 1)} aria-label="Next period">
          <ChevronRight className="size-4" />
        </Button>
        {offset !== 0 && (
          <Button variant="link" size="sm" className="h-8 px-2" onClick={() => setOffset(0)}>
            Back to {PERIOD_WORD[period]}
          </Button>
        )}
      </div>
    </div>
  )
}

// ── Team totals ─────────────────────────────────────────────────────────────

export function OverviewTotals({
  overview,
  technicians,
}: {
  overview: TechnicianOverview
  /** The technicians currently shown (so totals follow the page search). */
  technicians: Technician[]
}) {
  const { loading, periodWord, isPast, statsFor } = overview

  const totals = emptyStats()
  const team = { available: 0, busy: 0, onLeave: 0 }
  for (const t of technicians) {
    const s = statsFor(t.id)
    totals.assigned += s.assigned
    totals.completed += s.completed
    totals.due += s.due
    totals.overdue += s.overdue
    if (t.status === "available") team.available++
    else if (t.status === "busy") team.busy++
    else if (t.status === "on-leave") team.onLeave++
  }

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatTile icon={<ClipboardList className="size-4" />} label="Assigned" value={totals.assigned} hint={`New jobs given ${periodWord}`} loading={loading} />
      <StatTile icon={<CheckCircle2 className="size-4" />} label="Completed" value={totals.completed} hint={`Finished ${periodWord}`} tone="success" loading={loading} />
      <StatTile icon={<Clock className="size-4" />} label="Due" value={totals.due} hint={isPast ? "Nothing still upcoming" : `Pending, due ${periodWord}`} tone="warning" loading={loading} />
      <StatTile icon={<AlertTriangle className="size-4" />} label="Overdue" value={totals.overdue} hint="Past due date, not done yet" tone="danger" loading={loading} />
      <Card className="col-span-2 py-0 lg:col-span-1">
        <CardContent className="flex h-full flex-col justify-center gap-1.5 p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Users className="size-4" />
            Team right now
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            <span><span className="font-semibold text-alert-success">{team.available}</span> available</span>
            <span><span className="font-semibold text-alert-due-today">{team.busy}</span> busy</span>
            <span><span className="font-semibold text-muted-foreground">{team.onLeave}</span> on leave</span>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ── Numbers on each technician card ─────────────────────────────────────────

export function TechnicianCardStats({ stats, loading, periodWord }: { stats: TechStats; loading: boolean; periodWord: string }) {
  const workload = stats.completed + stats.notDone
  const progress = workload > 0 ? Math.round((stats.completed / workload) * 100) : null

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-4 gap-1 text-center">
        <MiniStat label="Assigned" value={stats.assigned} loading={loading} />
        <MiniStat label="Done" value={stats.completed} loading={loading} tone="success" />
        <MiniStat label="Due" value={stats.due} loading={loading} tone="warning" />
        <MiniStat label="Overdue" value={stats.overdue} loading={loading} tone="danger" />
      </div>
      {loading ? (
        <Skeleton className="h-2 w-full" />
      ) : progress === null ? (
        <p className="text-xs text-muted-foreground">No work {periodWord}</p>
      ) : (
        <div className="flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className={
                "h-full rounded-full " +
                (progress >= 80 ? "bg-alert-success" : progress >= 50 ? "bg-alert-due-today" : "bg-alert-overdue")
              }
              style={{ width: `${progress}%` }}
            />
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {stats.completed}/{workload} done
          </span>
        </div>
      )}
    </div>
  )
}

// ── Small pieces ────────────────────────────────────────────────────────────

const TONE_TEXT = {
  default: "text-foreground",
  success: "text-alert-success",
  warning: "text-alert-due-today",
  danger: "text-alert-overdue",
} as const

export type Tone = keyof typeof TONE_TEXT

function MiniStat({ label, value, loading, tone = "default" }: { label: string; value: number; loading: boolean; tone?: Tone }) {
  return (
    <div className={`rounded-md py-1.5 ${tone === "danger" && value > 0 && !loading ? "bg-alert-overdue/10" : "bg-muted/50"}`}>
      {loading ? (
        <Skeleton className="mx-auto h-5 w-5" />
      ) : (
        <div className={`text-base font-semibold tabular-nums ${value > 0 ? TONE_TEXT[tone] : "text-muted-foreground/60"}`}>{value}</div>
      )}
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  )
}

export function StatTile({
  icon,
  label,
  value,
  hint,
  tone = "default",
  loading,
}: {
  icon: ReactNode
  label: string
  value: number
  hint: string
  tone?: Tone
  loading: boolean
}) {
  return (
    <Card className="py-0">
      <CardContent className="flex flex-col gap-1 p-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span className={TONE_TEXT[tone]}>{icon}</span>
          {label}
        </div>
        {loading ? (
          <Skeleton className="h-8 w-12" />
        ) : (
          <div className={`text-2xl font-bold tabular-nums ${value > 0 ? TONE_TEXT[tone] : "text-foreground"}`}>{value}</div>
        )}
        <div className="text-xs text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  )
}
