"use client"

// Contracts overview: the same Daily / Weekly / Monthly period switch as the
// Complaints and Technicians pages. Works on the contracts the page already
// loaded (no extra requests).

import { useMemo, useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  OverviewPeriodBar, PERIOD_WORD, StatTile, getRange, rangeLabel, toKey,
  type OverviewPeriod,
} from "@/components/technicians-overview"
import { AlertTriangle, CalendarClock, CalendarX, FilePlus, FileCheck, IndianRupee } from "lucide-react"

export type OverviewContract = {
  created_at: string
  next_service_date: string
  endDate: string | null
  contracts_price?: number | null
}

export function ContractsOverview({
  contracts,
  loading,
}: {
  contracts: OverviewContract[]
  loading: boolean
}) {
  const [period, setPeriodState] = useState<OverviewPeriod>("month")
  const [offset, setOffset] = useState(0)

  const { start, end } = useMemo(() => getRange(period, offset), [period, offset])
  const startKey = toKey(start)
  const endKey = toKey(end)

  const stats = useMemo(() => {
    const inRange = (k: string | null | undefined) => !!k && k >= startKey && k <= endKey
    const todayKey = toKey(new Date())
    let added = 0
    let addedValue = 0
    let servicesDue = 0
    let ending = 0
    let running = 0
    let overdueNow = 0

    for (const c of contracts) {
      const createdKey = c.created_at ? toKey(new Date(c.created_at)) : null
      if (inRange(createdKey)) {
        added++
        if (c.contracts_price != null) addedValue += Number(c.contracts_price) || 0
      }
      if (inRange(c.next_service_date)) servicesDue++
      if (inRange(c.endDate)) ending++
      if (!c.endDate || c.endDate >= todayKey) running++
      if (c.next_service_date && c.next_service_date < todayKey) overdueNow++
    }
    return { added, addedValue, servicesDue, ending, running, overdueNow }
  }, [contracts, startKey, endKey])

  const overview = {
    period,
    setPeriod: (p: OverviewPeriod) => {
      setPeriodState(p)
      setOffset(0)
    },
    offset,
    setOffset,
    label: rangeLabel(period, offset, start, end),
  }
  const periodWord = offset === 0 ? PERIOD_WORD[period] : "in this period"

  return (
    <div className="flex flex-col gap-4">
      <OverviewPeriodBar overview={overview} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile icon={<FilePlus className="size-4" />} label="New contracts" value={stats.added} hint={`Added ${periodWord}`} loading={loading} />
        <StatTile icon={<CalendarClock className="size-4" />} label="Services due" value={stats.servicesDue} hint={`Next service ${periodWord}`} tone="warning" loading={loading} />
        <StatTile icon={<CalendarX className="size-4" />} label="Ending" value={stats.ending} hint={`Contract ends ${periodWord}, renew`} tone="danger" loading={loading} />
        <StatTile icon={<FileCheck className="size-4" />} label="Running now" value={stats.running} hint="Not ended yet, any date" tone="success" loading={loading} />
        <StatTile icon={<AlertTriangle className="size-4" />} label="Overdue now" value={stats.overdueNow} hint="Service date has passed" tone="danger" loading={loading} />
        <Card className="py-0">
          <CardContent className="flex flex-col gap-1 p-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <IndianRupee className="size-4" />
              Value added
            </div>
            {loading ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <div className="text-2xl font-bold tabular-nums">₹{stats.addedValue.toLocaleString("en-IN")}</div>
            )}
            <div className="text-xs text-muted-foreground">Price of contracts added {periodWord}</div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
