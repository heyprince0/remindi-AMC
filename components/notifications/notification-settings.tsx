"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { formatDistanceToNow } from "date-fns"
import {
  BellRing, BellOff, CheckCircle2, AlertCircle, Smartphone, Monitor, Loader2,
  Send, Share, PlusSquare, Trash2, Info,
} from "lucide-react"
import { toast } from "sonner"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { snoozePushPrompt } from "@/components/notifications/enable-notifications-prompt"
import {
  disablePush, enablePush, getCurrentSubscription, getPermission, getPushSupport,
  removeDevice, sendTestNotification, type PushSupport,
} from "@/lib/push/client"
import { NOTIFICATION_TYPES } from "@/lib/push/types"
import { cn } from "@/lib/utils"

interface Device {
  id: string
  endpoint: string
  device_label: string | null
  created_at: string
  last_success_at: string | null
  last_error: string | null
}

interface Prefs {
  disabled_types: string[]
  business_opt_in: boolean
}

export function NotificationSettings() {
  const { user, role } = useAuth()

  const [support, setSupport] = useState<PushSupport>("supported")
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default")
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null)
  const [devices, setDevices] = useState<Device[]>([])
  const [prefs, setPrefs] = useState<Prefs>({ disabled_types: [], business_opt_in: false })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<null | "enable" | "disable" | "test">(null)

  const isTechnician = role === "technician"
  const isMember = role === "member"

  const refresh = useCallback(async () => {
    if (!user) return
    setSupport(getPushSupport())
    setPermission(getPermission())
    const sub = await getCurrentSubscription().catch(() => null)
    setThisEndpoint(sub?.endpoint ?? null)

    const [{ data: devs }, { data: pref }] = await Promise.all([
      supabase
        .from("push_subscriptions")
        .select("id, endpoint, device_label, created_at, last_success_at, last_error")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("notification_preferences")
        .select("disabled_types, business_opt_in")
        .eq("user_id", user.id)
        .maybeSingle(),
    ])
    setDevices((devs as Device[]) || [])
    if (pref) setPrefs(pref as Prefs)
    setLoading(false)
  }, [user])

  useEffect(() => {
    refresh()
  }, [refresh])

  const thisDeviceOn = !!thisEndpoint && devices.some((d) => d.endpoint === thisEndpoint)

  const handleEnable = async () => {
    setBusy("enable")
    const res = await enablePush()
    setBusy(null)
    if (res.ok) toast.success("Notifications turned on for this device")
    else toast.error(res.error)
    refresh()
  }

  const handleDisable = async () => {
    setBusy("disable")
    const res = await disablePush()
    setBusy(null)
    // They chose to turn it off here: don't bring the dashboard popup back soon.
    if (res.ok && user) snoozePushPrompt(user.id, 30)
    if (res.ok) toast.success("Notifications turned off for this device")
    else toast.error(res.error)
    refresh()
  }

  const handleTest = async () => {
    setBusy("test")
    const res = await sendTestNotification()
    setBusy(null)
    if (res.ok) toast.success(res.message)
    else toast.error(res.message)
    refresh()
  }

  const handleRemoveDevice = async (id: string) => {
    if (await removeDevice(id)) {
      toast.success("Device removed")
      refresh()
    } else {
      toast.error("Could not remove the device")
    }
  }

  const savePrefs = async (next: Prefs) => {
    if (!user) return
    const previous = prefs
    setPrefs(next)
    const { error } = await supabase.from("notification_preferences").upsert({
      user_id: user.id,
      disabled_types: next.disabled_types,
      business_opt_in: next.business_opt_in,
      updated_at: new Date().toISOString(),
    })
    if (error) {
      setPrefs(previous)
      toast.error("Could not save your preference")
    }
  }

  const toggleType = (type: string, on: boolean) => {
    const set = new Set(prefs.disabled_types)
    if (on) set.delete(type)
    else set.add(type)
    savePrefs({ ...prefs, disabled_types: [...set] })
  }

  const visibleTypes = useMemo(
    () => NOTIFICATION_TYPES.filter((t) => t.audience === (isTechnician ? "technician" : "business")),
    [isTechnician]
  )
  const businessTypesActive = !isMember || prefs.business_opt_in
  const planTypes = useMemo(() => NOTIFICATION_TYPES.filter((t) => t.audience === "plan"), [])

  const renderTypeRow = (t: (typeof NOTIFICATION_TYPES)[number]) => {
    const on = !prefs.disabled_types.includes(t.type)
    return (
      <li key={t.type} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
        <div className="min-w-0">
          <Label htmlFor={`pref-${t.type}`} className="text-sm font-medium">{t.label}</Label>
          <p className="text-xs text-muted-foreground">{t.description}</p>
        </div>
        <Switch id={`pref-${t.type}`} checked={on} onCheckedChange={(v) => toggleType(t.type, v)} />
      </li>
    )
  }

  // ── Permission status line ──
  const status: { label: string; tone: "ok" | "warn" | "off" | "bad"; text: string } = (() => {
    if (support === "ios-needs-install")
      return { label: "Install needed", tone: "warn", text: "On iPhone and iPad, notifications work only in the installed app." }
    if (support === "unsupported" || permission === "unsupported")
      return { label: "Not supported", tone: "bad", text: "This browser cannot receive push notifications. Try Chrome on Android, or Safari on iPhone (installed app)." }
    if (permission === "denied")
      return { label: "Blocked", tone: "bad", text: "Notifications are blocked for Remindi in this browser. Allow them in the browser's site settings, then come back." }
    if (permission === "granted" && thisDeviceOn)
      return { label: "On for this device", tone: "ok", text: "This device will receive Remindi notifications, even when the app is closed." }
    if (permission === "granted")
      return { label: "Allowed, not turned on", tone: "warn", text: "Permission is granted, but this device is not registered. Turn notifications on below." }
    return { label: "Off", tone: "off", text: "You have not turned on notifications on this device yet." }
  })()

  const toneClass = {
    ok: "bg-green-100 text-green-700 border-green-200 dark:bg-green-900/30 dark:text-green-400 dark:border-green-900",
    warn: "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-900",
    off: "bg-muted text-muted-foreground border-border",
    bad: "bg-red-100 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-400 dark:border-red-900",
  }[status.tone]

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* ── This device ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <BellRing className="size-4" />
            Push notifications on this device
          </CardTitle>
          <CardDescription className="text-xs">
            {isTechnician
              ? "Get notified about services assigned to you, schedule changes and today's visits."
              : "Get notified about due and overdue services, contracts ending and new complaints."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-3 rounded-lg border p-3">
            {status.tone === "ok" ? (
              <CheckCircle2 className="size-5 shrink-0 text-green-600 mt-0.5" />
            ) : (
              <AlertCircle className={cn("size-5 shrink-0 mt-0.5", status.tone === "bad" ? "text-red-600" : "text-amber-600")} />
            )}
            <div className="space-y-1 min-w-0">
              <Badge variant="outline" className={cn("font-medium", toneClass)}>
                {status.label}
              </Badge>
              <p className="text-sm text-muted-foreground">{status.text}</p>
            </div>
          </div>

          {support === "ios-needs-install" && (
            <div className="rounded-lg bg-muted/50 p-4 text-sm space-y-2">
              <p className="font-medium text-foreground">Add Remindi to your Home Screen (iOS 16.4 or later):</p>
              <ol className="space-y-2 text-muted-foreground">
                <li className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">1</span>
                  In Safari, tap <Share className="inline size-4 text-foreground" /> <strong className="text-foreground">Share</strong>
                </li>
                <li className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">2</span>
                  Tap <PlusSquare className="inline size-4 text-foreground" /> <strong className="text-foreground">Add to Home Screen</strong>
                </li>
                <li className="flex items-center gap-2">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">3</span>
                  Open Remindi from the Home Screen and come back to this page
                </li>
              </ol>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {thisDeviceOn ? (
              <Button variant="outline" onClick={handleDisable} disabled={busy !== null}>
                {busy === "disable" ? <Loader2 className="size-4 animate-spin" /> : <BellOff className="size-4" />}
                Turn off on this device
              </Button>
            ) : (
              <Button
                onClick={handleEnable}
                disabled={busy !== null || support !== "supported" || permission === "denied"}
              >
                {busy === "enable" ? <Loader2 className="size-4 animate-spin" /> : <BellRing className="size-4" />}
                Enable notifications
              </Button>
            )}
            <Button variant="secondary" onClick={handleTest} disabled={busy !== null || devices.length === 0}>
              {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              Send test notification
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ── Devices ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Your devices</CardTitle>
          <CardDescription className="text-xs">
            Notifications go to every device listed here. Turn them on separately on each phone or computer.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {devices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No devices yet.</p>
          ) : (
            <ul className="divide-y">
              {devices.map((d) => {
                const label = d.device_label || "Browser"
                const isPhone = /Android|iPhone|iPad/.test(label)
                const isThis = d.endpoint === thisEndpoint
                return (
                  <li key={d.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                      {isPhone ? <Smartphone className="size-4" /> : <Monitor className="size-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">
                        {label}
                        {isThis && <span className="ml-2 text-xs font-normal text-primary">This device</span>}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        Added {formatDistanceToNow(new Date(d.created_at), { addSuffix: true })}
                        {d.last_success_at && ` · last delivered ${formatDistanceToNow(new Date(d.last_success_at), { addSuffix: true })}`}
                        {d.last_error && !d.last_success_at && " · last delivery failed"}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${label}`}
                      onClick={() => (isThis ? handleDisable() : handleRemoveDevice(d.id))}
                    >
                      <Trash2 className="size-4 text-muted-foreground" />
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Preferences ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">What to notify me about</CardTitle>
          <CardDescription className="text-xs">
            Applies to all your devices. Daily reminders arrive at 8:00 AM.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isMember && (
            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-0.5">
                <Label htmlFor="business-opt-in" className="text-sm font-medium">Business notifications</Label>
                <p className="text-xs text-muted-foreground">
                  Owners and admins get these automatically. Turn on to receive them too.
                </p>
              </div>
              <Switch
                id="business-opt-in"
                checked={prefs.business_opt_in}
                onCheckedChange={(v) => savePrefs({ ...prefs, business_opt_in: v })}
              />
            </div>
          )}

          <ul className={cn("divide-y", !businessTypesActive && "opacity-50 pointer-events-none")}>
            {visibleTypes.map(renderTypeRow)}
          </ul>

          {/* Plan and billing: owner, admins and every member, no opt-in needed. */}
          {!isTechnician && (
            <div className="space-y-2 border-t pt-4">
              <div>
                <p className="text-sm font-medium">Plan and billing</p>
                <p className="text-xs text-muted-foreground">
                  Before and after your plan or trial ends, and when a payment is received.
                </p>
              </div>
              <ul className="divide-y">{planTypes.map(renderTypeRow)}</ul>
            </div>
          )}

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="size-3.5 shrink-0 mt-0.5" />
            Notifications you turn off here are not created at all. Everything that is sent is listed under History.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
