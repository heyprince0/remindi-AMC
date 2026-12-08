"use client"

import { useCallback, useEffect, useState } from "react"
import { LOCKED_HREFS } from "./sidebar-nav"

const EVENT = "sidebar-prefs-changed"
const storageKey = (userId: string) => `sidebar_hidden_${userId}`

function sanitize(hidden: unknown): string[] {
  if (!Array.isArray(hidden)) return []
  return [...new Set(hidden.filter((h): h is string => typeof h === "string"))]
    .filter((h) => !LOCKED_HREFS.has(h))
}

export function getHiddenNavItems(userId?: string | null): string[] {
  if (!userId || typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(storageKey(userId))
    return raw ? sanitize(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

export function setHiddenNavItems(userId: string, hidden: string[]) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(sanitize(hidden)))
  } catch {
    // quota / private mode — ignore, prefs just won't persist
  }
  window.dispatchEvent(new Event(EVENT))
}

export function useSidebarPrefs(userId?: string | null) {
  const [hidden, setHidden] = useState<string[]>(() => getHiddenNavItems(userId))

  useEffect(() => { setHidden(getHiddenNavItems(userId)) }, [userId])

  useEffect(() => {
    if (typeof window === "undefined") return
    const sync = () => setHidden(getHiddenNavItems(userId))
    window.addEventListener(EVENT, sync)
    window.addEventListener("storage", sync) // other tabs
    return () => {
      window.removeEventListener(EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [userId])

  const setVisible = useCallback((href: string, visible: boolean) => {
    if (!userId || LOCKED_HREFS.has(href)) return
    setHiddenNavItems(userId, visible ? hidden.filter((h) => h !== href) : [...hidden, href])
  }, [hidden, userId])

  const toggle = useCallback((href: string) => {
    if (LOCKED_HREFS.has(href)) return
    setVisible(href, hidden.includes(href))
  }, [hidden, setVisible])

  const reset = useCallback(() => {
    if (userId) setHiddenNavItems(userId, [])
  }, [userId])

  const isHidden = useCallback(
    (href: string) => !LOCKED_HREFS.has(href) && hidden.includes(href),
    [hidden]
  )

  return { hidden, isHidden, setVisible, toggle, reset }
}
