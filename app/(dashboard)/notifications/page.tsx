"use client"

import { useEffect, useState } from "react"
import { History, Settings2 } from "lucide-react"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { NotificationHistory } from "@/components/notifications/notification-history"
import { NotificationSettings } from "@/components/notifications/notification-settings"

type Tab = "history" | "settings"

export default function NotificationsPage() {
  const [tab, setTab] = useState<Tab>("history")

  // ?tab=settings opens the settings tab (linked from the header bell).
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab")
    if (t === "settings") setTab("settings")
  }, [])

  const changeTab = (value: string) => {
    const next = value as Tab
    setTab(next)
    const url = new URL(window.location.href)
    if (next === "settings") url.searchParams.set("tab", "settings")
    else url.searchParams.delete("tab")
    window.history.replaceState(null, "", url)
  }

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-4 md:gap-6 max-w-3xl">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-foreground">Notifications</h1>
          <p className="text-xs md:text-base text-muted-foreground">
            Your reminders and updates, and how you receive them
          </p>
        </div>

        <Tabs value={tab} onValueChange={changeTab} className="w-full">
          <TabsList className="grid w-full grid-cols-2 sm:w-[360px]">
            <TabsTrigger value="history" className="flex items-center gap-1.5">
              <History className="size-4" />
              History
            </TabsTrigger>
            <TabsTrigger value="settings" className="flex items-center gap-1.5">
              <Settings2 className="size-4" />
              Settings
            </TabsTrigger>
          </TabsList>
          <TabsContent value="history" className="mt-4">
            <NotificationHistory />
          </TabsContent>
          <TabsContent value="settings" className="mt-4">
            <NotificationSettings />
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  )
}
