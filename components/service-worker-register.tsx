"use client"

import { useEffect } from "react"
import { syncPushSubscription } from "@/lib/push/client"

/** Registers /sw.js once per page load (PWA install, offline page, push). */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(() => syncPushSubscription())
      .catch((err) => console.error("[sw] registration failed:", err))
  }, [])
  return null
}
