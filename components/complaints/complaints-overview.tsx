"use client"

// Complaints overview: the same Daily / Weekly / Monthly period switch as the
// Technicians page, with totals, a per-technician split, sources and the
// customers who complained more than once in the period.
// Works on the complaints the page already loaded (no extra requests).

import { useMemo, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  OverviewPeriodBar, PERIOD_WORD, StatTile, getRange, rangeLabel, toKey,
  type OverviewPeriod,
} from "@/components/technicians-overview"
import {
  COMPLAINT_CHANNEL_LABELS, complaintDisplayStatus, followupDueState, toLocalDateKey,
  type Complaint, type ComplaintChannel,
} from "@/lib/complaints"
import { normalizeName } from "@/lib/complaint-import"
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Inbox, Timer } from "lucide-react"

type TechnicianOption = { id: string; name: string }

function daysBetween(fromKey: string, toKeyStr: string): number {
  const [y1, m1, d1] = fromKey.split("-").map(Number)
  const [y2, m2, d2] = toKeyStr.split("-").map(Number)
  return Math.max(0, Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000))
}

export function useComplaintOverview(complaints: Complaint[]) {
  const [period, setPeriodState] = useState<OverviewPeriod>("month")
  const [offset, setOffset] = useState(0)

  const { start, end } = useMemo(() => getRange(period, offset), [period, offset])
  const startKey = toKey(start)
  const endKey = toKey(end)

  const stats = useMemo(() => {
    const inRange = (k: string | null) => !!k && k >= startKey && k <= endKey
    const received: Complaint[] = []
    const resolved: Complaint[] = []
    let openNow = 0
    let notAssignedNow = 0
    let followupsDue = 0
    const todayKey = toLocalDateKey(new Date())
    const resolveDays: number[] = []
    const byTech = new Map<string, { open: number; resolved: number }>()
    const byChannel = new Map<ComplaintChannel | "none", number>()
    const byCustomer = new Map<string, { name: string; count: number }>()

    for (const c of complaints) {
      const status = complaintDisplayStatus(c)
      const resolvedKey = c.resolved_at ? toLocalDateKey(new Date(c.resolved_at)) : null

      if (status !== "resolved") openNow++
      if (status === "not_assigned") notAssignedNow++
      const due = followupDueState(c, todayKey)
      if (due === "late" || due === "today") followupsDue++
      if (c.technician_id && status !== "resolved") {
        const t = byTech.get(c.technician_id) || { open: 0, resolved: 0 }
        t.open++
        byTech.set(c.technician_id, t)
      }

      if (inRange(c.complaint_date)) {
        received.push(c)
        const ch = c.channel ?? "none"
        byChannel.set(ch, (byChannel.get(ch) ?? 0) + 1)
        const ck = c.customer_id ?? `n:${normalizeName(c.customer_name)}`
        const e = byCustomer.get(ck) || { name: c.customer_name, count: 0 }
        e.count++
        byCustomer.set(ck, e)
      }

      if (status === "resolved" && inRange(resolvedKey)) {
        resolved.push(c)
        resolveDays.push(daysBetween(c.complaint_date, resolvedKey!))
        if (c.technician_id) {
          const t = byTech.get(c.technician_id) || { open: 0, resolved: 0 }
          t.resolved++
          byTech.set(c.technician_id, t)
        }
      }
    }

    const avgDays = resolveDays.length
      ? Math.round((resolveDays.reduce((a, b) => a + b, 0) / resolveDays.length) * 10) / 10
      : null
    const repeatCustomers = [...byCustomer.values()].filter((c) => c.count >= 2).sort((a, b) => b.count - a.count).slice(0, 5)
    return { received: received.length, resolved: resolved.length, openNow, notAssignedNow, followupsDue, avgDays, byTech, byChannel, repeatCustomers }
  }, [complaints, startKey, endKey])

  return {
    period,
    setPeriod: (p: OverviewPeriod) => {
      setPeriodState(p)
      setOffset(0)
    },
    offset,
    setOffset,
    label: rangeLabel(period, offset, start, end),
    periodWord: offset === 0 ? PERIOD_WORD[period] : "in this period",
    stats,
  }
}

export function ComplaintsOverview({
  complaints,
  technicians,
  loading,
}: {
  complaints: Complaint[]
  technicians: TechnicianOption[]
  loading: boolean
}) {
  const overview = useComplaintOverview(complaints)
  const { stats, periodWord } = overview

  const techRows = technicians
    .map((t) => ({ ...t, ...(stats.byTech.get(t.id) || { open: 0, resolved: 0 }) }))
    .filter((t) => t.open > 0 || t.resolved > 0)
    .sort((a, b) => b.open - a.open || b.resolved - a.resolved)

  const channelRows = [...stats.byChannel.entries()].sort((a, b) => b[1] - a[1])
  const channelTotal = channelRows.reduce((a, [, n]) => a + n, 0)

  return (
    <div className="flex flex-col gap-4">
      <OverviewPeriodBar overview={overview} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile icon={<Inbox className="size-4" />} label="Received" value={stats.received} hint={`New complaints ${periodWord}`} loading={loading} />
        <StatTile icon={<CheckCircle2 className="size-4" />} label="Resolved" value={stats.resolved} hint={`Closed ${periodWord}`} tone="success" loading={loading} />
        <StatTile icon={<Clock className="size-4" />} label="Open now" value={stats.openNow} hint="Not resolved yet, any date" tone="warning" loading={loading} />
        <StatTile icon={<AlertTriangle className="size-4" />} label="Not assigned" value={stats.notAssignedNow} hint="Waiting for a technician" tone="danger" loading={loading} />
        <StatTile icon={<CalendarClock className="size-4" />} label="Follow-ups due" value={stats.followupsDue} hint="Due today or late" tone="warning" loading={loading} />
        <Card className="py-0">
          <CardContent className="flex flex-col gap-1 p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Timer className="size-4" />
              Avg. time to resolve
            </div>
            {loading ? (
              <Skeleton className="h-8 w-16" />
            ) : (
              <div className="text-2xl font-bold tabular-nums">
                {stats.avgDays === null ? "—" : `${stats.avgDays} day${stats.avgDays === 1 ? "" : "s"}`}
              </div>
            )}
            <div className="text-xs text-muted-foreground">For complaints resolved {periodWord}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Card className="gap-2 py-4">
          <CardHeader className="px-4"><CardTitle className="text-sm">By technician</CardTitle></CardHeader>
          <CardContent className="px-4">
            {loading ? <Skeleton className="h-16 w-full" /> : techRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No assigned complaints</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th className="pb-1 font-normal">Technician</th><th className="pb-1 text-right font-normal">Open now</th><th className="pb-1 text-right font-normal">Resolved</th></tr>
                </thead>
                <tbody>
                  {techRows.map((t) => (
                    <tr key={t.id} className="border-t">
                      <td className="py-1.5">{t.name}</td>
                      <td className={`py-1.5 text-right tabular-nums ${t.open > 0 ? "font-semibold text-alert-due-today" : "text-muted-foreground"}`}>{t.open}</td>
                      <td className={`py-1.5 text-right tabular-nums ${t.resolved > 0 ? "font-semibold text-alert-success" : "text-muted-foreground"}`}>{t.resolved}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card className="gap-2 py-4">
          <CardHeader className="px-4"><CardTitle className="text-sm">Source ({periodWord})</CardTitle></CardHeader>
          <CardContent className="space-y-2 px-4">
            {loading ? <Skeleton className="h-16 w-full" /> : channelTotal === 0 ? (
              <p className="text-sm text-muted-foreground">No complaints {periodWord}</p>
            ) : (
              channelRows.map(([ch, n]) => (
                <div key={ch} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span>{ch === "none" ? "Not given" : COMPLAINT_CHANNEL_LABELS[ch]}</span>
                    <span className="tabular-nums text-muted-foreground">{n}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((n / channelTotal) * 100)}%` }} />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="gap-2 py-4">
          <CardHeader className="px-4"><CardTitle className="text-sm">Repeat complaints ({periodWord})</CardTitle></CardHeader>
          <CardContent className="px-4">
            {loading ? <Skeleton className="h-16 w-full" /> : stats.repeatCustomers.length === 0 ? (
              <p className="text-sm text-muted-foreground">No customer complained more than once</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {stats.repeatCustomers.map((c) => (
                  <li key={c.name} className="flex justify-between gap-2">
                    <span className="truncate">{c.name}</span>
                    <span className="shrink-0 font-semibold tabular-nums text-alert-overdue">{c.count}×</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
