"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardLayout } from "@/components/dashboard-layout"
import { StatCard } from "@/components/stat-card"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { supabase, type Contract, type Customer, type Technician, getDaysUntilService } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import {
  FileText,
  Users,
  Wrench,
  CalendarClock,
  CalendarCheck,
  Plus,
  ArrowRight,
  Clock,
  Package,
  AlertTriangle,
  DollarSign,
  TrendingUp,
  ScanBarcode,
  CalendarDays,
} from "lucide-react"
import { AddContractModal } from "@/components/add-contract-modal"
import { subscribeToNotifications } from "@/lib/push-notifications"
import { toast } from "sonner"
import LimitReachedModal, { LimitModalType } from "@/components/billing/limit-reached-modal"
import PlanSelectionModal from "@/components/billing/PlanSelectionModal"
import ScanBarcodeDialog from "@/app/(dashboard)/stocks/components/ScanBarcodeDialog"

interface UpcomingService {
  id: string
  customer: string
  service: string
  date: string
  time: string
  technician: string | null
  status: "expired" | "today-servicing" | "expiring-soon"
}

interface InventoryMetrics {
  totalItems: number
  lowStockCount: number
  outOfStockCount: number
  totalInventoryValue: number
  partsUsedThisMonth: number
}

function getStatusBadge(status: string) {
  switch (status) {
    case "today-servicing":
      return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Today Servicing</Badge>
    case "expiring-soon":
      return <Badge className="bg-alert-upcoming/10 text-alert-upcoming border-alert-upcoming/20">Upcoming Service</Badge>
    case "expired":
      return <Badge className="bg-alert-overdue/10 text-alert-overdue border-alert-overdue/20">Overdue</Badge>
    default:
      return null
  }
}

export default function DashboardPage() {
  const { user, loading: authLoading, role, orgId, technicianId } = useAuth()
  const router = useRouter()
  const [stats, setStats] = useState({
    contracts: 0,
    todayServicing: 0,
    monthServicing: 0,
    expiringSoon: 0,
    expired: 0,
    customers: 0,
    technicians: 0,
  })
  const [upcomingServices, setUpcomingServices] = useState<UpcomingService[]>([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [notificationLoading, setNotificationLoading] = useState(false)

  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)

  const [subscription, setSubscription] = useState<any>(null)
  const [plan, setPlan] = useState<any>(null)
  const [contractCount, setContractCount] = useState(0)
  const [showLimitModal, setShowLimitModal] = useState(false)
  const [limitModalType, setLimitModalType] = useState<LimitModalType>("expired")
  const [limitModalCustom, setLimitModalCustom] = useState<{ title?: string; description?: string }>({})
  const [limitValue, setLimitValue] = useState(0)

  const [showPlanModal, setShowPlanModal] = useState(false)
  const [dataReady, setDataReady] = useState(false)
  const [autoShown, setAutoShown] = useState(false)

  const [inventoryMetrics, setInventoryMetrics] = useState<InventoryMetrics | null>(null)
  const [inventoryLoading, setInventoryLoading] = useState(true)

  const [scanDialogOpen, setScanDialogOpen] = useState(false)
  const [categories, setCategories] = useState<any[]>([])

  const loadCategories = async () => {
    if (!currentOrgId) return
    try {
      const { data, error } = await supabase.from("inventory_categories").select("*").eq("org_id", currentOrgId)
      if (error) throw error
      setCategories(data || [])
    } catch (error) {
      console.error("Error loading categories:", error)
    }
  }

  const [isRedirecting, setIsRedirecting] = useState(true)
  const [orgCheckDone, setOrgCheckDone] = useState(false)

  // ── Load current org ─────────────────────────────────────────────
  useEffect(() => {
    if (user?.id) {
      supabase
        .from("memberships")
        .select("org_id")
        .eq("user_id", user.id)
        .maybeSingle()
        .then(({ data, error }) => {
          if (error) {
            console.error("Failed to fetch organization:", error)
            toast.error("Could not determine your organization")
          } else if (data?.org_id) {
            setCurrentOrgId(data.org_id)
          } else {
            toast.info("You are not part of any organization yet. Please complete your profile setup or contact your admin.", {
              duration: 5000,
            })
          }
        })
        .finally(() => {
          setOrgCheckDone(true)
        })
    }
  }, [user?.id])

  // ── Load subscription + plan ─────────────────────────────────────
  useEffect(() => {
    const fetchSubscription = async () => {
      if (!currentOrgId) return
      try {
        const { data: subData, error } = await supabase
          .from("subscriptions")
          .select("*, plan:plan_id(*)")
          .eq("org_id", currentOrgId)
          .maybeSingle()
        if (error) throw error
        if (subData) {
          setSubscription(subData)
          setPlan(subData.plan)
        } else {
          const { data: freePlan } = await supabase
            .from("subscription_plans")
            .select("*")
            .eq("id", "free")
            .single()
          setPlan(freePlan)
        }
      } catch (error) {
        console.error("Error fetching subscription:", error)
      }
    }
    fetchSubscription()
  }, [currentOrgId])

  const fetchContractCount = async () => {
    if (!currentOrgId) return
    try {
      const { count, error } = await supabase
        .from("contracts")
        .select("*", { count: "exact", head: true })
        .eq("org_id", currentOrgId)
      if (error) throw error
      setContractCount(count || 0)
    } catch (error) {
      console.error("Error fetching contract count:", error)
    }
  }

  const loadInventoryMetrics = async () => {
    if (!currentOrgId) return
    setInventoryLoading(true)
    try {
      const { data: itemsData, error: itemsError } = await supabase
        .from("inventory_items")
        .select("id, current_stock, min_stock_level, purchase_price")
        .eq("org_id", currentOrgId)
        .eq("is_active", true)
      if (itemsError) throw itemsError

      const items = itemsData || []
      const totalItems = items.length
      const lowStockCount = items.filter(
        (item) => item.current_stock <= item.min_stock_level && item.current_stock > 0
      ).length
      const outOfStockCount = items.filter((item) => item.current_stock <= 0).length
      const totalInventoryValue = items.reduce((sum, item) => {
        return sum + item.current_stock * (item.purchase_price || 0)
      }, 0)

      const now = new Date()
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0]
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().split("T")[0]

      const { data: partsData, error: partsError } = await supabase
        .from("service_parts_used")
        .select("quantity")
        .eq("org_id", currentOrgId)
        .gte("created_at", monthStart)
        .lte("created_at", monthEnd)
      if (partsError) throw partsError

      const { data: usedMovementsData, error: usedMovementsError } = await supabase
        .from("inventory_stock_movements")
        .select("quantity")
        .eq("org_id", currentOrgId)
        .eq("movement_type", "out")
        .eq("reason", "Used")
        .gte("created_at", monthStart)
        .lte("created_at", monthEnd)
      if (usedMovementsError) throw usedMovementsError

      const partsUsedThisMonth =
        (partsData || []).reduce((sum, part) => sum + (part.quantity || 0), 0) +
        (usedMovementsData || []).reduce((sum, movement) => sum + (movement.quantity || 0), 0)

      setInventoryMetrics({ totalItems, lowStockCount, outOfStockCount, totalInventoryValue, partsUsedThisMonth })
    } catch (error) {
      console.error("Error loading inventory metrics:", error)
      toast.error("Failed to load inventory metrics")
    } finally {
      setInventoryLoading(false)
    }
  }

  const loadData = async () => {
    try {
      if (!user?.id || !currentOrgId) {
        setDataReady(true)
        return
      }

      const { data: contractsData, error: contractsError } = await supabase
        .from("contracts")
        .select("*")
        .eq("org_id", currentOrgId)
      if (contractsError) throw contractsError

      const { data: customersData, error: customersError } = await supabase
        .from("customers")
        .select("*")
        .eq("org_id", currentOrgId)
      if (customersError) throw customersError

      const { data: techniciansData, error: techniciansError } = await supabase
        .from("technicians")
        .select("*")
        .eq("org_id", currentOrgId)
      if (techniciansError) throw techniciansError

      const activeContracts = (contractsData as Contract[]).filter((c) => c.status === "active").length
      let todayServicing = 0
      let monthServicing = 0
      let expiringSoon = 0
      let expired = 0
      const services: UpcomingService[] = []
      const now = new Date()

      for (const contract of (contractsData as Contract[]) || []) {
        const customer = (customersData as Customer[])?.find((c) => c.id === contract.customer_id)
        const days = getDaysUntilService(contract.next_service_date)

        if (contract.next_service_date) {
          const svcDate = new Date(contract.next_service_date)
          if (svcDate.getFullYear() === now.getFullYear() && svcDate.getMonth() === now.getMonth()) {
            monthServicing++
          }
        }

        if (days < 0) {
          expired++
          services.push({
            id: contract.id,
            customer: customer?.name || "Unknown",
            service: contract.contract_name,
            date: "Expired",
            time: "",
            technician: null,
            status: "expired",
          })
        } else if (days === 0) {
          todayServicing++
          services.push({
            id: contract.id,
            customer: customer?.name || "Unknown",
            service: contract.contract_name,
            date: "Today",
            time: "",
            technician: null,
            status: "today-servicing",
          })
        } else if (days <= 3) {
          expiringSoon++
          services.push({
            id: contract.id,
            customer: customer?.name || "Unknown",
            service: contract.contract_name,
            date: new Date(contract.next_service_date).toLocaleDateString(),
            time: "",
            technician: null,
            status: "expiring-soon",
          })
        }
      }

      setStats({
        contracts: activeContracts,
        todayServicing,
        monthServicing,
        expiringSoon,
        expired,
        customers: (customersData as Customer[])?.length || 0,
        technicians: (techniciansData as Technician[])?.length || 0,
      })

      setUpcomingServices(services.slice(0, 4))
      await fetchContractCount()
      await loadInventoryMetrics()
      await loadCategories()
      setDataReady(true)
    } catch (error) {
      console.error("Error loading dashboard data:", error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (user?.id && currentOrgId) {
      loadData()
    } else if (user?.id && !currentOrgId) {
      setDataReady(true)
      setLoading(false)
    }
  }, [user?.id, currentOrgId])

  // ── FIX Bug 3: require `max_contracts > 0` before firing the modal,
  //    so a brand-new org on a "free" plan with max_contracts=0 doesn't
  //    immediately see "contracts-limit" on first login.
  const checkAndShowLimitModal = (showOnLoad = false) => {
    if (showOnLoad && autoShown) return

    let isExpired = false
    if (subscription) {
      if (subscription.status === "expired") {
        isExpired = true
      } else if (subscription.trial_end_date) {
        const trialEnd = new Date(subscription.trial_end_date)
        const today = new Date()
        if (trialEnd < today && subscription.status !== "active") {
          isExpired = true
        }
      }
    }

    if (isExpired) {
      setLimitModalType("expired")
      setLimitModalCustom({
        title: `Your ${plan?.name || "current"} plan has expired`,
        description: `Renew your ${plan?.name || "current"} plan to keep using all features.`,
      })
      setShowLimitModal(true)
      if (showOnLoad) setAutoShown(true)
      return true
    }

    const maxContracts: number | null | undefined = plan?.max_contracts
    // FIX: only enforce when the plan actually declares a positive limit
    if (maxContracts != null && maxContracts > 0 && contractCount >= maxContracts) {
      setLimitModalType("contracts-limit")
      setLimitModalCustom({})
      setLimitValue(maxContracts)
      setShowLimitModal(true)
      if (showOnLoad) setAutoShown(true)
      return true
    }

    return false
  }

  // FIX Bug 3 (cont.): don't auto-show until subscription & plan have resolved,
  // otherwise a null/free-plan race can flag a fresh org as "at limit".
  useEffect(() => {
    if (!dataReady || autoShown) return
    if (subscription === null && plan === null) return // still loading subscription/plan
    checkAndShowLimitModal(true)
  }, [dataReady, autoShown, subscription, plan, contractCount])

  // ── Realtime subscriptions ───────────────────────────────────────
  useEffect(() => {
    if (!user?.id || !currentOrgId) return

    const contractsSubscription = supabase
      .channel("contracts_changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "contracts", filter: `org_id=eq.${currentOrgId}` },
        () => loadData()
      )
      .subscribe()

    const customersSubscription = supabase
      .channel("customers_changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "customers", filter: `org_id=eq.${currentOrgId}` },
        () => loadData()
      )
      .subscribe()

    const techniciansSubscription = supabase
      .channel("technicians_changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "technicians", filter: `org_id=eq.${currentOrgId}` },
        () => loadData()
      )
      .subscribe()

    return () => {
      contractsSubscription.unsubscribe()
      customersSubscription.unsubscribe()
      techniciansSubscription.unsubscribe()
    }
  }, [user?.id, currentOrgId])

  const handleEnableNotifications = async () => {
    if (!user?.id) {
      toast.error("User not found")
      return
    }
    setNotificationLoading(true)
    const result = await subscribeToNotifications(user.id)
    if (result.success) {
      toast.success("Notifications enabled successfully!")
    } else {
      toast.error(result.error || "Failed to enable notifications")
    }
    setNotificationLoading(false)
  }

  const handleAddClick = () => {
    const blocked = checkAndShowLimitModal(false)
    if (blocked) return
    setModalOpen(true)
  }

  const handleViewPlans = () => {
    setShowLimitModal(false)
    setShowPlanModal(true)
  }

  // FIX Bug 2: actually do something when a plan is selected.
  // Adjust the endpoint / payload to match your checkout API.
  const handleSelectPlan = async (selectedPlan: any, billingCycle: any) => {
    if (!currentOrgId) {
      toast.error("No organization found")
      setShowPlanModal(false)
      return
    }
    try {
      const res = await fetch("/api/subscriptions/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgId: currentOrgId,
          planId: selectedPlan.id,
          billingCycle,
        }),
      })
      if (!res.ok) throw new Error(await res.text())
      const data = await res.json()
      if (data?.url) {
        window.location.href = data.url // redirect to Stripe / Razorpay checkout
        return
      }
      window.location.reload()
    } catch (error) {
      console.error("Checkout failed:", error)
      toast.error("Could not start checkout. Please try again.")
    } finally {
      setShowPlanModal(false)
    }
  }

  const handleModalSuccess = () => {
    loadData()
  }

  // ── FIX Bug 1: role redirect. A new user with role===null was stuck
  //    in the skeleton forever because the old code returned early on
  //    `!role` and never set `isRedirecting(false)`. Now we only bail
  //    for authLoading, redirect technicians, and let everyone else through.
  useEffect(() => {
    if (authLoading) return
    if (!user) return // the anonymous-redirect effect below handles this

    if (role === "technician") {
      router.push(technicianId ? `/technicians/${technicianId}` : "/technicians")
      return
    }

    // Any non-technician role (including `null` for brand-new users) → render dashboard
    setIsRedirecting(false)
  }, [authLoading, user, role, technicianId, router])

  // FIX Bug 1 (cont.): safety net — if for any reason `isRedirecting`
  // is still true after 5s, force-render so users never see an endless skeleton.
  useEffect(() => {
    if (!isRedirecting) return
    const t = setTimeout(() => setIsRedirecting(false), 5000)
    return () => clearTimeout(t)
  }, [isRedirecting])

  // ── Anonymous redirect ──────────────────────────────────────────
  useEffect(() => {
    if (!authLoading && !user) {
      window.location.href = "/landing.html"
    }
  }, [user, authLoading])

  // ── Auth not yet resolved OR no user (useEffect will redirect to landing.html)
  //    Never render DashboardLayout here — it triggers the subscription check
  //    which shows SubscriptionLockScreen to unauthenticated visitors.
  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-gray-200 border-t-blue-500 rounded-full animate-spin" />
      </div>
    )
  }

  // ── User is confirmed — safe to render DashboardLayout now ──────
  if (isRedirecting || !orgCheckDone) {
    return (
      <DashboardLayout>
        <div className="flex flex-col gap-6 animate-pulse">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="h-7 w-40 rounded-md bg-muted" />
              <div className="mt-2 h-4 w-64 rounded-md bg-muted" />
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="h-9 w-32 rounded-md bg-muted" />
              <div className="h-9 w-32 rounded-md bg-muted" />
              <div className="h-9 w-32 rounded-md bg-muted" />
              <div className="h-9 w-32 rounded-md bg-muted" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="rounded-lg border border-border p-4">
                <div className="h-4 w-20 rounded-md bg-muted" />
                <div className="mt-3 h-7 w-12 rounded-md bg-muted" />
                <div className="mt-2 h-3 w-16 rounded-md bg-muted" />
              </div>
            ))}
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-border p-4">
              <div className="h-5 w-40 rounded-md bg-muted" />
              <div className="mt-1 h-3 w-56 rounded-md bg-muted" />
              <div className="mt-4 flex flex-col gap-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="h-16 rounded-lg bg-muted" />
                ))}
              </div>
            </div>
            <div className="rounded-lg border border-border p-4">
              <div className="h-5 w-40 rounded-md bg-muted" />
              <div className="mt-1 h-3 w-56 rounded-md bg-muted" />
              <div className="mt-4 grid grid-cols-2 gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-10 rounded-md bg-muted" />
                ))}
              </div>
            </div>
          </div>
        </div>
      </DashboardLayout>
    )
  }

  if (!currentOrgId) {
    return (
      <DashboardLayout>
        <div className="flex flex-col items-center justify-center py-12">
          <div className="max-w-md text-center">
            <p className="text-muted-foreground">You are not part of any organization yet.</p>
            <p className="text-sm text-muted-foreground mt-2">
              Please complete your profile setup or contact your administrator.
            </p>
          </div>
        </div>
      </DashboardLayout>
    )
  }

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6 pb-20 md:pb-0">
        {/* ── MOBILE header ── */}
        <div className="flex items-center justify-between md:hidden">
          <div>
            <h1 className="text-xl font-bold text-foreground">Dashboard</h1>
            <p className="text-xs text-muted-foreground">Service overview</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="icon" variant="outline" onClick={() => setScanDialogOpen(true)} title="Scan Barcode">
              <ScanBarcode className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => router.push("/technicians/attendance")}
              className="gap-1.5 px-2.5"
              title="Attendance"
            >
              <CalendarDays className="size-4" />
              <span className="text-xs font-medium">Attendance</span>
            </Button>
            <Button size="icon" onClick={handleAddClick} title="Add Contract">
              <Plus className="size-4" />
            </Button>
          </div>
        </div>

        {/* ── DESKTOP header ── */}
        <div className="hidden md:flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
            <p className="text-muted-foreground">Welcome back! Here{"'"}s your service overview.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setScanDialogOpen(true)}>
              <ScanBarcode className="mr-2 size-4" />
              Scan Barcode
            </Button>
            <Button size="sm" variant="outline" onClick={() => router.push("/technicians/attendance")}>
              <CalendarDays className="mr-2 size-4" />
              Attendance
            </Button>
            <Button size="sm" onClick={handleAddClick}>
              <Plus className="mr-2 size-4" />
              Add Contract
            </Button>
          </div>
        </div>

        {/* ── MOBILE: 2-row stat grid ── */}
        <div className="md:hidden flex flex-col gap-2">
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={() => router.push("/alerts")}
              className="flex flex-col gap-1.5 rounded-xl border border-alert-due-today/30 bg-alert-due-today/5 p-3 text-left active:scale-95 transition-all"
            >
              <CalendarCheck className="size-4 text-alert-due-today" />
              <p className="text-[22px] font-bold leading-none text-alert-due-today">
                {loading ? "—" : stats.todayServicing}
              </p>
              <p className="text-[10px] text-muted-foreground leading-tight">Due Today</p>
            </button>

            <button
              onClick={() => router.push("/alerts")}
              className="flex flex-col gap-1.5 rounded-xl border border-amber-200 bg-amber-50/50 dark:border-amber-900/30 dark:bg-amber-900/10 p-3 text-left active:scale-95 transition-all"
            >
              <CalendarClock className="size-4 text-amber-500" />
              <p className="text-[22px] font-bold leading-none text-amber-600">
                {loading ? "—" : stats.expiringSoon}
              </p>
              <p className="text-[10px] text-muted-foreground leading-tight">Upcoming</p>
            </button>

            <button
              onClick={() => router.push("/contracts")}
              className="flex flex-col gap-1.5 rounded-xl border border-red-200 bg-red-50/50 dark:border-red-900/30 dark:bg-red-900/10 p-3 text-left active:scale-95 transition-all"
            >
              <Clock className="size-4 text-red-500" />
              <p className="text-[22px] font-bold leading-none text-red-600">{loading ? "—" : stats.expired}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">Overdue</p>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={() => router.push("/contracts")}
              className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-left active:scale-95 transition-all"
            >
              <FileText className="size-4 text-muted-foreground" />
              <p className="text-[22px] font-bold leading-none">{loading ? "—" : stats.contracts}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">Active</p>
            </button>

            <button
              onClick={() => router.push("/customers")}
              className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-left active:scale-95 transition-all"
            >
              <Users className="size-4 text-muted-foreground" />
              <p className="text-[22px] font-bold leading-none">{loading ? "—" : stats.customers}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">Customers</p>
            </button>

            <button
              onClick={() => router.push("/contracts")}
              className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-left active:scale-95 transition-all"
            >
              <CalendarClock className="size-4 text-blue-500" />
              <p className="text-[22px] font-bold leading-none">{loading ? "—" : stats.monthServicing}</p>
              <p className="text-[10px] text-muted-foreground leading-tight">This Month</p>
            </button>
          </div>
        </div>

        {/* ── DESKTOP: 6 StatCards grid ── */}
        <div className="hidden md:grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <StatCard title="Active Contracts" value={stats.contracts} icon={FileText} description="Total" />
          <StatCard
            title="This Month Servicing"
            value={stats.monthServicing}
            icon={CalendarClock}
            description="This month"
            iconClassName="bg-alert-due-today/10"
          />
          <StatCard title="Upcoming" value={stats.expiringSoon} icon={CalendarCheck} description="In next 3 days" />
          <StatCard
            title="Overdue"
            value={stats.expired}
            icon={Clock}
            description="Overdue contracts"
            iconClassName="bg-alert-overdue/10"
          />
          <StatCard title="Total Customers" value={stats.customers} icon={Users} description="All customers" />
          <StatCard title="Technicians" value={stats.technicians} icon={Wrench} description="Available" />
        </div>

        {/* ── Attendance quick access ── */}
        <button
          type="button"
          onClick={() => router.push("/technicians/attendance")}
          className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-left transition-all hover:bg-secondary/50 active:scale-[0.99]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
              <CalendarDays className="size-5 text-primary" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Staff Attendance</p>
              <p className="text-xs text-muted-foreground truncate">
                View today{"'"}s check-ins and monthly logs
              </p>
            </div>
          </div>
          <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
        </button>

        {/* ── Two-column section ── */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* ── Upcoming Services ── */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 px-4 pt-4">
              <div>
                <CardTitle className="text-base md:text-lg">Upcoming Services</CardTitle>
                <CardDescription className="text-xs md:text-sm">Next few days</CardDescription>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-primary h-8 px-2 gap-1 text-xs shrink-0"
                onClick={() => router.push("/alerts")}
              >
                View All <ArrowRight className="size-3" />
              </Button>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="flex flex-col gap-2.5">
                {loading ? (
                  [1, 2, 3].map((i) => <div key={i} className="h-[68px] rounded-lg bg-muted animate-pulse" />)
                ) : upcomingServices.length > 0 ? (
                  upcomingServices.map((service) => (
                    <button
                      key={service.id}
                      onClick={() => router.push(`/contracts/${service.id}`)}
                      className="flex items-center justify-between rounded-lg border border-border bg-secondary/30 p-3 w-full text-left active:scale-[0.99] active:bg-secondary/50 transition-all"
                    >
                      <div className="flex flex-col gap-0.5 min-w-0 flex-1 mr-3">
                        <span className="font-medium text-sm text-card-foreground truncate">{service.customer}</span>
                        <span className="text-xs text-muted-foreground truncate">{service.service}</span>
                        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5">
                          <Clock className="size-3 shrink-0" />
                          <span>{service.date}</span>
                        </div>
                      </div>
                      {getStatusBadge(service.status)}
                    </button>
                  ))
                ) : (
                  <div className="flex flex-col items-center justify-center py-8 gap-2 text-center">
                    <CalendarCheck className="size-8 text-muted-foreground/40" />
                    <p className="text-sm text-muted-foreground">No upcoming services</p>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* ── Inventory Overview ── */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2 px-4 pt-4">
              <div>
                <CardTitle className="text-base md:text-lg">Inventory</CardTitle>
                <CardDescription className="text-xs md:text-sm">Stock & usage summary</CardDescription>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-primary h-8 px-2 gap-1 text-xs shrink-0"
                onClick={() => router.push("/stocks")}
              >
                View All <ArrowRight className="size-3" />
              </Button>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              {inventoryLoading ? (
                <div className="grid grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-14 rounded-lg bg-muted animate-pulse" />
                  ))}
                </div>
              ) : inventoryMetrics ? (
                <div className="grid grid-cols-2 gap-3">
                  <div
                    className="flex items-center gap-2.5 rounded-lg border bg-secondary/20 p-3 cursor-pointer active:scale-95 transition-all"
                    onClick={() => router.push("/stocks")}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Package className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-muted-foreground leading-tight">Total Items</p>
                      <p className="text-lg font-bold leading-tight">{inventoryMetrics.totalItems}</p>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2.5 rounded-lg border border-yellow-200 bg-yellow-50/50 dark:border-yellow-900/30 dark:bg-yellow-900/10 p-3 cursor-pointer active:scale-95 transition-all"
                    onClick={() => router.push("/stocks")}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-yellow-500/10 text-yellow-600">
                      <AlertTriangle className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-muted-foreground leading-tight">Low Stock</p>
                      <p className="text-lg font-bold leading-tight text-yellow-600">
                        {inventoryMetrics.lowStockCount}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2.5 rounded-lg border border-red-200 bg-red-50/50 dark:border-red-900/30 dark:bg-red-900/10 p-3 cursor-pointer active:scale-95 transition-all"
                    onClick={() => router.push("/stocks")}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-600">
                      <AlertTriangle className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-muted-foreground leading-tight">Out of Stock</p>
                      <p className="text-lg font-bold leading-tight text-red-600">
                        {inventoryMetrics.outOfStockCount}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2.5 rounded-lg border bg-secondary/20 p-3 cursor-pointer active:scale-95 transition-all"
                    onClick={() => router.push("/stocks")}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-green-500/10 text-green-600">
                      <DollarSign className="size-4" />
                    </div>
                    <div className="min-w-0 overflow-hidden">
                      <p className="text-[10px] text-muted-foreground leading-tight">Total Value</p>
                      <p className="text-lg font-bold leading-tight truncate">
                        ₹{inventoryMetrics.totalInventoryValue.toLocaleString("en-IN")}
                      </p>
                    </div>
                  </div>

                  <div
                    className="col-span-2 flex items-center gap-2.5 rounded-lg border bg-secondary/20 p-3 cursor-pointer active:scale-95 transition-all"
                    onClick={() => router.push("/stocks")}
                  >
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600">
                      <TrendingUp className="size-4" />
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground leading-tight">Parts Used This Month</p>
                      <p className="text-lg font-bold leading-tight">{inventoryMetrics.partsUsedThisMonth}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-8 gap-2 text-center">
                  <Package className="size-8 text-muted-foreground/40" />
                  <p className="text-sm text-muted-foreground">No inventory data</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {user && currentOrgId && (
          <AddContractModal
            open={modalOpen}
            onOpenChange={setModalOpen}
            onSuccess={handleModalSuccess}
            editingContract={null}
            userId={user.id}
            orgId={currentOrgId}
          />
        )}

        <LimitReachedModal
          isOpen={showLimitModal}
          onClose={() => setShowLimitModal(false)}
          type={limitModalType}
          onUpgrade={handleViewPlans}
          limitValue={limitValue}
          customTitle={limitModalCustom.title}
          customDescription={limitModalCustom.description}
        />

        <PlanSelectionModal
          isOpen={showPlanModal}
          onClose={() => setShowPlanModal(false)}
          onSelectPlan={handleSelectPlan}
        />

        {currentOrgId && (
          <ScanBarcodeDialog
            open={scanDialogOpen}
            onOpenChange={setScanDialogOpen}
            orgId={currentOrgId}
            categories={categories}
            onRefresh={loadInventoryMetrics}
          />
        )}
      </div>
    </DashboardLayout>
  )
}
