"use client"

// Browser side of push: support checks, permission, subscribe / unsubscribe.
// Permission is only ever requested from a user's click (enablePush).

import { supabase } from "@/lib/supabase"

export type PushSupport =
  | "supported"
  | "unsupported" // browser has no Push API
  | "ios-needs-install" // iPhone/iPad Safari: works only after Add to Home Screen

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // iPadOS reports itself as a Mac
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  )
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as any).standalone === true
  )
}

export function getPushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported"
  const hasApi = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window
  if (isIos() && !isStandalone()) return "ios-needs-install"
  return hasApi ? "supported" : "unsupported"
}

export function getPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported"
  return Notification.permission
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"))
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/")
  if (!existing) await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
  return navigator.serviceWorker.ready
}

/** This browser's current push subscription, if any. */
export async function getCurrentSubscription(): Promise<PushSubscription | null> {
  if (getPushSupport() !== "supported") return null
  const reg = await navigator.serviceWorker.getRegistration("/")
  return (await reg?.pushManager.getSubscription()) ?? null
}

async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error("You are signed out. Sign in again and retry.")
  return { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
}

function vapidPublicKey(): string {
  return (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim().replace(/^["']|["']$/g, "").trim()
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options?.applicationServerKey
  if (!current) return false
  const bytes = new Uint8Array(current)
  return bytes.length === key.length && bytes.every((b, i) => b === key[i])
}

/** Subscribe with `key`, replacing a subscription made with another key. */
async function subscribeWithKey(reg: ServiceWorkerRegistration, key: Uint8Array): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription()
  if (existing && sameKey(existing, key)) return existing
  if (existing) await existing.unsubscribe()
  const options = { userVisibleOnly: true, applicationServerKey: key as BufferSource }
  try {
    return await reg.pushManager.subscribe(options)
  } catch (err) {
    // Chrome sometimes fails once with "Registration failed - push service error"
    // after a key change or a stale registration. Clear it and try once more.
    if (!(err instanceof DOMException && err.name === "AbortError")) throw err
    await (await reg.pushManager.getSubscription())?.unsubscribe()
    await new Promise((r) => setTimeout(r, 1000))
    return await reg.pushManager.subscribe(options)
  }
}

async function saveOnServer(sub: PushSubscription): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify({ subscription: sub.toJSON() }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    return { ok: false, error: data.error || "Could not save this device." }
  }
  return { ok: true }
}

/**
 * On page load: if this device subscribed with an older VAPID key (keys were
 * rotated), quietly re-subscribe with the current one. Never asks permission.
 */
export async function syncPushSubscription(): Promise<void> {
  try {
    const key = vapidPublicKey()
    if (!key || getPushSupport() !== "supported" || Notification.permission !== "granted") return
    const reg = await navigator.serviceWorker.getRegistration("/")
    const existing = await reg?.pushManager.getSubscription()
    if (!reg || !existing) return
    const keyBytes = urlBase64ToUint8Array(key)
    if (sameKey(existing, keyBytes)) return
    const { data } = await supabase.auth.getSession()
    if (!data.session) return
    await saveOnServer(await subscribeWithKey(reg, keyBytes))
  } catch (err) {
    console.warn("[push] could not refresh subscription:", err)
  }
}

/** Ask permission (must run from a click), subscribe this device and save it. */
export async function enablePush(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const support = getPushSupport()
    if (support === "ios-needs-install") {
      return { ok: false, error: "On iPhone/iPad, first add Remindi to your Home Screen, then open it from there." }
    }
    if (support !== "supported") return { ok: false, error: "This browser does not support push notifications." }

    const vapidKey = vapidPublicKey()
    if (!vapidKey) return { ok: false, error: "Push notifications are not configured on the server yet." }

    const permission = await Notification.requestPermission()
    if (permission !== "granted") {
      return {
        ok: false,
        error:
          permission === "denied"
            ? "Notifications are blocked. Allow them for this site in your browser settings."
            : "Permission was not granted.",
      }
    }

    const reg = await getRegistration()
    const sub = await subscribeWithKey(reg, urlBase64ToUint8Array(vapidKey))
    return await saveOnServer(sub)
  } catch (err) {
    console.error("[push] enable failed:", err)
    if (err instanceof DOMException && err.name === "AbortError") {
      return {
        ok: false,
        error:
          "This browser's push service refused to register. Check your internet connection and try again. " +
          "In Brave, turn on \"Use Google services for push messaging\" in settings; otherwise try Chrome, Edge or Firefox.",
      }
    }
    return { ok: false, error: err instanceof Error ? err.message : "Could not turn on notifications." }
  }
}

/** Turn off push on this device. */
export async function disablePush(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const sub = await getCurrentSubscription()
    if (sub) {
      await fetch("/api/push/subscribe", {
        method: "DELETE",
        headers: await authHeaders(),
        body: JSON.stringify({ endpoint: sub.endpoint }),
      })
      await sub.unsubscribe()
    }
    return { ok: true }
  } catch (err) {
    console.error("[push] disable failed:", err)
    return { ok: false, error: err instanceof Error ? err.message : "Could not turn off notifications." }
  }
}

/** Remove another of the user's devices. */
export async function removeDevice(id: string): Promise<boolean> {
  const res = await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: await authHeaders(),
    body: JSON.stringify({ id }),
  })
  return res.ok
}

export async function sendTestNotification(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch("/api/push/test", { method: "POST", headers: await authHeaders() })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, message: data.error || "Could not send the test notification." }
    const n = data.notification
    if (n?.status === "sent") return { ok: true, message: `Sent to ${n.devices_sent} device${n.devices_sent === 1 ? "" : "s"}.` }
    if (n?.status === "partial") return { ok: true, message: `Sent to ${n.devices_sent} device(s); ${n.devices_failed} failed.` }
    if (n?.status === "no_device") return { ok: false, message: "No device has notifications turned on." }
    return { ok: false, message: n?.last_error || "Sending failed." }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not send the test notification." }
  }
}
