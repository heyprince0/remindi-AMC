"use client"

// Popup that asks every signed-in user (admins, members and technicians) to turn
// on push notifications for the device they are using. The browser's own
// permission prompt only appears after they tap "Turn on", never on page load.

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { BellRing, Share, SquarePlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useAuth } from "@/lib/auth-context"
import { enablePush, getCurrentSubscription, getPermission, getPushSupport } from "@/lib/push/client"

const SNOOZE_PREFIX = "remindi:push-prompt-snooze:"
const NOT_NOW_DAYS = 3
const IOS_GOT_IT_DAYS = 7

/** Hide the popup for this user on this device for `days` days. */
export function snoozePushPrompt(userId: string, days: number) {
  try {
    localStorage.setItem(SNOOZE_PREFIX + userId, String(Date.now() + days * 86_400_000))
  } catch {
    // Private mode or storage disabled: the popup simply shows again next time.
  }
}

function isSnoozed(userId: string): boolean {
  try {
    const until = Number(localStorage.getItem(SNOOZE_PREFIX + userId) || 0)
    return until > Date.now()
  } catch {
    return false
  }
}

type Mode = "enable" | "ios-install"

export function EnableNotificationsPrompt() {
  const { user, role } = useAuth()
  const pathname = usePathname()
  const [mode, setMode] = useState<Mode | null>(null)
  const [busy, setBusy] = useState(false)

  const userId = user?.id
  // The Notifications page has its own controls; don't stack a popup on it.
  const onNotificationsPage = pathname?.startsWith("/notifications")

  useEffect(() => {
    if (!userId || onNotificationsPage) return
    let cancelled = false

    // Wait a moment so the popup doesn't land on top of the page while it loads.
    const timer = setTimeout(async () => {
      if (isSnoozed(userId)) return
      const support = getPushSupport()
      if (support === "unsupported") return
      if (support === "ios-needs-install") {
        if (!cancelled) setMode("ios-install")
        return
      }
      const permission = getPermission()
      if (permission === "denied" || permission === "unsupported") return
      if (permission === "granted") {
        // Allowed before but this device has no subscription (e.g. after a reset).
        const sub = await getCurrentSubscription().catch(() => null)
        if (sub) return
      }
      if (!cancelled) setMode("enable")
    }, 1500)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [userId, onNotificationsPage])

  if (!userId || !mode) return null

  const isTechnician = role === "technician"
  const benefits = isTechnician
    ? "Get an alert on this phone when a service or complaint is assigned to you, when a visit is rescheduled or cancelled, and each morning for today's visits."
    : "Get alerts for services due today and tomorrow, overdue services, contracts about to end and new complaints, even when Remindi is closed."

  const close = (snoozeDays: number) => {
    snoozePushPrompt(userId, snoozeDays)
    setMode(null)
  }

  const handleEnable = async () => {
    setBusy(true)
    const res = await enablePush()
    setBusy(false)
    if (res.ok) {
      toast.success("Notifications are on for this device")
      setMode(null)
      return
    }
    toast.error(res.error)
    // Blocked in the browser: asking again won't help until they change the setting.
    close(getPermission() === "denied" ? 30 : NOT_NOW_DAYS)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close(mode === "ios-install" ? IOS_GOT_IT_DAYS : NOT_NOW_DAYS)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="items-center text-center sm:items-center sm:text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <BellRing className="h-6 w-6" />
          </div>
          <DialogTitle>Turn on notifications</DialogTitle>
          <DialogDescription>{benefits}</DialogDescription>
        </DialogHeader>

        {mode === "ios-install" ? (
          <>
            <ol className="space-y-3 text-sm">
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">1</span>
                <span>
                  In Safari, tap <Share className="inline h-4 w-4 align-text-bottom" aria-label="Share" /> Share.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">2</span>
                <span>
                  Choose <SquarePlus className="inline h-4 w-4 align-text-bottom" aria-hidden /> <strong>Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">3</span>
                <span>Open Remindi from your Home Screen. You&apos;ll be asked to turn on notifications there.</span>
              </li>
            </ol>
            <DialogFooter>
              <Button className="w-full" onClick={() => close(IOS_GOT_IT_DAYS)}>
                Got it
              </Button>
            </DialogFooter>
          </>
        ) : (
          <DialogFooter className="gap-2 sm:flex-col sm:space-x-0">
            <Button className="w-full" onClick={handleEnable} disabled={busy}>
              {busy ? "Turning on…" : "Turn on notifications"}
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => close(NOT_NOW_DAYS)} disabled={busy}>
              Not now
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
