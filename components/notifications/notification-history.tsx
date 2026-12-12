"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { format, isToday, isYesterday } from "date-fns"
import {
  Bell, CalendarClock, AlertTriangle, FileWarning, MessageSquarePlus, UserPlus,
  CalendarSync, XCircle, CalendarDays, Clock, Send, CheckCheck, Loader2, Inbox,
  Hourglass, CircleAlert, CreditCard,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { NOTIFICATION_TYPES, NOTIFICATION_TYPE_MAP, STATUS_LABELS, type NotificationRow } from "@/lib/push/types"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 30

const TYPE_ICONS: Record<string, LucideIcon> = {
  service_due_tomorrow: CalendarClock,
  service_due_today: CalendarClock,
  service_overdue: AlertTriangle,
  contract_expiring_7d: FileWarning,
  contract_expiring_1d: FileWarning,
  booking_new: MessageSquarePlus,
  job_assigned: UserPlus,
  booking_assigned: UserPlus,
  schedule_today: CalendarDays,
  job_upcoming: Clock,
  job_rescheduled: CalendarSync,
  job_cancelled: XCircle,
  plan_trial_ending: Hourglass,
  plan_expiring: Hourglass,
  plan_expired: CircleAlert,
  plan_renewed: CreditCard,
  test: Send,
}

const STATUS_TONE: Record<string, string> = {
  sent: "bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-900",
  partial: "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-900",
  pending: "bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-900",
  sending: "bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-900",
  failed: "bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-900",
  no_device: "bg-muted text-muted-foreground border-border",
  expired: "bg-muted text-muted-foreground border-border",
}

function formatWhen(iso: string): string {
  const d = new Date(iso)
  if (isToday(d)) return `Today, ${format(d, "h:mm a")}`
  if (isYesterday(d)) return `Yesterday, ${format(d, "h:mm a")}`
  return format(d, "d MMM yyyy, h:mm a")
}

/** Tells the header bell (and anyone else listening) that unread counts changed. */
export function announceUnreadChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("remindi:notifications-changed"))
}

export function NotificationHistory() {
  const router = useRouter()
  const { user, role } = useAuth()
  const [rows, setRows] = useState<NotificationRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [filter, setFilter] = useState<"all" | "unread">("all")
  const [type, setType] = useState<string>("all")

  const typeOptions = NOTIFICATION_TYPES.filter(
    (t) =>
      t.audience === "any" ||
      (role === "technician" ? t.audience === "technician" : t.audience === "business" || t.audience === "plan")
  )

  const load = useCallback(
    async (offset = 0) => {
      if (!user) return
      let q = supabase
        .from("notifications")
        .select("id, type, audience, title, body, url, status, last_error, devices_sent, devices_failed, sent_at, read_at, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1)
      if (filter === "unread") q = q.is("read_at", null)
      if (type !== "all") q = q.eq("type", type)
      const { data, error } = await q
      if (error) {
        toast.error("Could not load notifications")
        return
      }
      const page = (data as NotificationRow[]) || []
      setRows((prev) => (offset === 0 ? page : [...prev, ...page]))
      setHasMore(page.length === PAGE_SIZE)
    },
    [user, filter, type]
  )

  useEffect(() => {
    setLoading(true)
    load(0).finally(() => setLoading(false))
  }, [load])

  const unreadCount = rows.filter((r) => !r.read_at).length

  const open = async (n: NotificationRow) => {
    if (!n.read_at) {
      const now = new Date().toISOString()
      setRows((prev) => prev.map((r) => (r.id === n.id ? { ...r, read_at: now } : r)))
      await supabase.from("notifications").update({ read_at: now }).eq("id", n.id)
      announceUnreadChanged()
    }
    if (n.url && n.url.startsWith("/")) router.push(n.url)
  }

  const markAllRead = async () => {
    if (!user) return
    const now = new Date().toISOString()
    const { error } = await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("user_id", user.id)
      .is("read_at", null)
    if (error) {
      toast.error("Could not mark notifications as read")
      return
    }
    setRows((prev) => prev.map((r) => (r.read_at ? r : { ...r, read_at: now })))
    announceUnreadChanged()
    if (filter === "unread") load(0)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border p-0.5" role="radiogroup" aria-label="Show">
          {(["all", "unread"] as const).map((f) => (
            <button
              key={f}
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                filter === f ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {f === "all" ? "All" : "Unread"}
            </button>
          ))}
        </div>

        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-[200px]" aria-label="Notification type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {typeOptions.map((t) => (
              <SelectItem key={t.type} value={t.type}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button variant="ghost" size="sm" className="ml-auto" onClick={markAllRead} disabled={unreadCount === 0}>
          <CheckCheck className="size-4" />
          Mark all read
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="size-6 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-center">
            <Inbox className="size-8 text-muted-foreground" />
            <p className="font-medium">{filter === "unread" ? "No unread notifications" : "No notifications yet"}</p>
            <p className="text-sm text-muted-foreground max-w-sm">
              {filter === "unread"
                ? "You're all caught up."
                : "Reminders and assignment updates will appear here. Turn on notifications under Settings to get them on your phone too."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0 overflow-hidden">
          <ul className="divide-y">
            {rows.map((n) => {
              const Icon = TYPE_ICONS[n.type] || Bell
              const unread = !n.read_at
              return (
                <li key={n.id}>
                  <button
                    onClick={() => open(n)}
                    className={cn(
                      "flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:bg-muted/50",
                      unread && "bg-primary/[0.03]"
                    )}
                  >
                    <div
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-full",
                        unread ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"
                      )}
                    >
                      <Icon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start gap-2">
                        <p className={cn("text-sm flex-1 min-w-0", unread ? "font-semibold" : "font-medium")}>{n.title}</p>
                        {unread && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                      </div>
                      <p className="text-sm text-muted-foreground break-words">{n.body}</p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <span>{formatWhen(n.created_at)}</span>
                        <span aria-hidden>·</span>
                        <span>{NOTIFICATION_TYPE_MAP[n.type]?.label ?? n.type}</span>
                        <Badge
                          variant="outline"
                          className={cn("h-5 px-1.5 text-[10px] font-medium", STATUS_TONE[n.status])}
                          title={n.last_error ?? undefined}
                        >
                          {STATUS_LABELS[n.status] ?? n.status}
                          {n.status === "sent" && n.devices_sent > 1 ? ` · ${n.devices_sent} devices` : ""}
                        </Badge>
                      </div>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      {hasMore && !loading && (
        <Button
          variant="outline"
          className="self-center"
          disabled={loadingMore}
          onClick={async () => {
            setLoadingMore(true)
            await load(rows.length)
            setLoadingMore(false)
          }}
        >
          {loadingMore && <Loader2 className="size-4 animate-spin" />}
          Load more
        </Button>
      )}
    </div>
  )
}
