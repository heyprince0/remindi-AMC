"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { supabase, type Technician, type TechnicianJob } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import { usePlanLimits } from "@/lib/hooks/use-plan-limits"
import LimitReachedModal from "@/components/billing/limit-reached-modal"
import {
  Plus,
  Search,
  MoreHorizontal,
  Edit,
  Phone,
  Briefcase,
  Trash2,
  ArrowUpRight,
  CalendarDays,
} from "lucide-react"
import { toast } from "sonner"
import { AddTechnicianModal } from "@/components/add-technician-modal"
import { AddTechnicianJobModal } from "@/components/add-technician-job-modal"
import {
  useTechnicianOverview,
  OverviewPeriodBar,
  OverviewTotals,
  TechnicianCardStats,
} from "@/components/technicians-overview"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

type CardSort = 'overdue' | 'due' | 'completed' | 'name'

function parseSpecializations(raw: unknown): string[] {
  let current: unknown = raw
  for (let i = 0; i < 10; i++) {
    if (typeof current === 'string') {
      try { current = JSON.parse(current); continue } catch { return [current] }
    }
    if (Array.isArray(current)) {
      return current.flatMap(item => parseSpecializations(item)).filter(Boolean)
    }
    break
  }
  return typeof current === 'string' && current ? [current] : []
}

function getStatusBadge(status: string) {
  switch (status) {
    case "available":
      return <Badge className="bg-alert-success/10 text-alert-success border-alert-success/20">Available</Badge>
    case "busy":
      return <Badge className="bg-alert-due-today/10 text-alert-due-today border-alert-due-today/20">Busy</Badge>
    case "on-leave":
      return <Badge className="bg-muted text-muted-foreground border-muted">On Leave</Badge>
    default:
      return null
  }
}

interface TechnicianWithJobs extends Technician {
  jobCount: number
}

export default function TechniciansPage() {
  const router = useRouter()
  const { user, role, loading: authLoading } = useAuth()
  const [technicians, setTechnicians] = useState<TechnicianWithJobs[]>([])
  const [filteredTechnicians, setFilteredTechnicians] = useState<TechnicianWithJobs[]>([])
  const [loading, setLoading] = useState(true)
  const [searchTerm, setSearchTerm] = useState("")
  const [modalOpen, setModalOpen] = useState(false)
  const [editingTechnician, setEditingTechnician] = useState<Technician | null>(null)
  const [currentOrgId, setCurrentOrgId] = useState<string | null>(null)
  const [isChecking, setIsChecking] = useState(true)
  const [sortBy, setSortBy] = useState<CardSort>('overdue')

  // Work numbers for the chosen period (daily / weekly / monthly)
  const overview = useTechnicianOverview(currentOrgId)

  const sortedTechnicians = [...filteredTechnicians].sort((a, b) => {
    if (sortBy === 'name') return a.name.localeCompare(b.name)
    const sa = overview.statsFor(a.id)
    const sb = overview.statsFor(b.id)
    const diff = sb[sortBy] - sa[sortBy]
    if (diff !== 0) return diff
    if (sb.overdue !== sa.overdue) return sb.overdue - sa.overdue
    return a.name.localeCompare(b.name)
  })

  const { maxTechnicians, currentTechnicianCount, status, planName, isLoading: limitsLoading } = usePlanLimits(currentOrgId)

  const [showLimitModal, setShowLimitModal] = useState(false)
  const [limitModalType, setLimitModalType] = useState<'expired' | 'resource-limit'>('expired')
  const [limitModalCustom, setLimitModalCustom] = useState<{ title?: string; description?: string }>({})

  // --- Redirect technician to own profile with loading ---
  useEffect(() => {
    if (!authLoading && user?.id && role === 'technician') {
      setIsChecking(true)
      const checkLink = async () => {
        const { data, error } = await supabase
          .from('technicians')
          .select('id')
          .eq('linked_user_id', user.id)
          .maybeSingle()

        if (!error && data?.id) {
          router.push(`/technicians/${data.id}`)
        } else {
          setIsChecking(false)
        }
      }
      checkLink()
    } else {
      setIsChecking(false)
    }
  }, [authLoading, user?.id, role, router])

  useEffect(() => {
    if (user?.id) {
      supabase
        .from("memberships")
        .select("org_id")
        .eq("user_id", user.id)
        .single()
        .then(({ data, error }) => {
          if (error) {
            console.error("Failed to fetch organization:", error)
            toast.error("Could not determine your organization")
          } else if (data?.org_id) {
            setCurrentOrgId(data.org_id)
          }
        })
    }
  }, [user?.id])

  useEffect(() => {
    if (currentOrgId) {
      loadTechnicians()
    }
  }, [currentOrgId])

  const loadTechnicians = async () => {
    try {
      if (!currentOrgId) return

      const { data: techniciansData, error: techniciansError } = await supabase
        .from('technicians')
        .select('*')
        .eq('org_id', currentOrgId)

      if (techniciansError) throw techniciansError

      const { data: assignedJobs, error: jobsError } = await supabase
        .from('technician_jobs')
        .select('technician_id')
        .eq('org_id', currentOrgId)
        .neq('status', 'completed')

      if (jobsError) throw jobsError

      const jobCounts: Record<string, number> = {}
      ;(assignedJobs as TechnicianJob[]).forEach(job => {
        if (job.technician_id) {
          jobCounts[job.technician_id] = (jobCounts[job.technician_id] || 0) + 1
        }
      })

      const techniciansWithJobs = (techniciansData as Technician[]).map(tech => ({
        ...tech,
        jobCount: jobCounts[tech.id] || 0
      }))

      setTechnicians(techniciansWithJobs)
      setFilteredTechnicians(techniciansWithJobs)
    } catch (error) {
      console.error('Error loading technicians:', error)
      toast.error('Failed to load technicians')
    } finally {
      setLoading(false)
    }
  }

  const handleSearch = (term: string) => {
    setSearchTerm(term)
    const filtered = technicians.filter(t => {
      const specializations = parseSpecializations(t.specialization)
      return (
        t.name.toLowerCase().includes(term.toLowerCase()) ||
        t.phone.includes(term) ||
        specializations.some(s => s.toLowerCase().includes(term.toLowerCase()))
      )
    })
    setFilteredTechnicians(filtered)
  }

  const handleDelete = async (id: string) => {
    if (!currentOrgId) return
    if (confirm('Are you sure you want to delete this technician?')) {
      try {
        const { error } = await supabase
          .from('technicians')
          .delete()
          .eq('id', id)
          .eq('org_id', currentOrgId)
        if (error) throw error
        setTechnicians(technicians.filter(t => t.id !== id))
        setFilteredTechnicians(filteredTechnicians.filter(t => t.id !== id))
        toast.success('Technician deleted successfully')
      } catch (error) {
        console.error('Error deleting technician:', error)
        toast.error('Failed to delete technician')
      }
    }
  }

  const handleAddClick = () => {
    if (limitsLoading) {
      toast.error("Checking your plan status, please try again in a moment...")
      return
    }
    if (status === 'expired' || status === 'cancelled') {
      setLimitModalType('expired')
      setLimitModalCustom({
        title: `Your ${planName || 'current'} plan has expired`,
        description: `Renew your ${planName || 'current'} plan to continue adding technicians.`,
      })
      setShowLimitModal(true)
      return
    }
    if (maxTechnicians > 0 && currentTechnicianCount >= maxTechnicians) {
      setLimitModalType('resource-limit')
      setLimitModalCustom({
        title: "You've reached your technician limit",
        description: `Your current plan allows a maximum of ${maxTechnicians} technicians. You have already added ${currentTechnicianCount}. Upgrade to add more technicians.`,
      })
      setShowLimitModal(true)
      return
    }
    setEditingTechnician(null)
    setModalOpen(true)
  }

  const handleEditClick = (technician: TechnicianWithJobs) => {
    setEditingTechnician(technician)
    setModalOpen(true)
  }

  const handleModalSuccess = () => {
    loadTechnicians()
    overview.reload()
  }

  // "Add job" straight from a technician card (same form as the job section on the technician page)
  const [jobModalOpen, setJobModalOpen] = useState(false)
  const [jobTechnician, setJobTechnician] = useState<{ id: string; name: string } | null>(null)

  const handleAddJobClick = (tech: TechnicianWithJobs) => {
    setJobTechnician({ id: tech.id, name: tech.name })
    setJobModalOpen(true)
  }

  const handleUpgrade = () => {
    window.location.href = '/billing'
  }

  // Show loading screen while checking for link
  if (isChecking) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <div className="w-8 h-8 border-4 border-gray-200 border-t-blue-500 rounded-full animate-spin mx-auto mb-2" />
            <p className="text-muted-foreground">Loading your profile...</p>
          </div>
        </div>
      </DashboardLayout>
    )
  }

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6">
        {/* Page Header */}
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Technicians</h1>
            <p className="text-muted-foreground">Manage your service technicians and their assignments</p>
          </div>
          <div className="flex items-center gap-2">
            {/* Owners / managers only: quick jump to Attendance */}
            {role === 'admin' && (
              <Button
                variant="outline"
                onClick={() => router.push('/attendance')}
              >
                <CalendarDays className="mr-2 size-4" />
                Attendance
              </Button>
            )}
            <Button onClick={handleAddClick} disabled={limitsLoading}>
              <Plus className="mr-2 size-4" />
              Add Technician
            </Button>
          </div>
        </div>

        {/* ── Work overview: period filter + team totals ── */}
        <OverviewPeriodBar overview={overview} />
        <OverviewTotals overview={overview} technicians={filteredTechnicians} />

        {/* ── Search + sort ── */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search technicians by name or phone..."
              className="pl-10"
              value={searchTerm}
              onChange={(e) => handleSearch(e.target.value)}
            />
          </div>
          <Select value={sortBy} onValueChange={(v) => setSortBy(v as CardSort)}>
            <SelectTrigger className="w-full sm:w-52" aria-label="Sort technicians">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="overdue">Most overdue first</SelectItem>
              <SelectItem value="due">Most due first</SelectItem>
              <SelectItem value="completed">Most completed first</SelectItem>
              <SelectItem value="name">Name (A–Z)</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Technicians Grid (clickable cards) */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {loading ? (
            <div className="text-center py-8 col-span-full text-muted-foreground">Loading technicians...</div>
          ) : filteredTechnicians.length === 0 ? (
            <div className="text-center py-8 col-span-full text-muted-foreground">
              {searchTerm ? 'No technicians found matching your search' : 'No technicians yet'}
            </div>
          ) : (
            sortedTechnicians.map((tech) => (
              <Card
                key={tech.id}
                className="cursor-pointer transition-shadow hover:shadow-md"
                onClick={() => router.push(`/technicians/${tech.id}`)}
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <span className="text-sm font-semibold">
                          {tech.name.split(" ").map((n) => n[0]).join("")}
                        </span>
                      </div>
                      <div>
                        <CardTitle className="text-base">{tech.name}</CardTitle>
                        <CardDescription className="text-xs">
                          {parseSpecializations(tech.specialization)[0] || 'No specialization'}
                        </CardDescription>
                      </div>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <MoreHorizontal className="size-4" />
                          <span className="sr-only">Actions</span>
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation()
                            handleEditClick(tech)
                          }}
                        >
                          <Edit className="mr-2 size-4" />
                          Edit Details
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDelete(tech.id)
                          }}
                          className="text-red-600"
                        >
                          <Trash2 className="mr-2 size-4" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Phone className="size-4" />
                    <span>{tech.phone}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {parseSpecializations(tech.specialization).length > 0 ? (
                      parseSpecializations(tech.specialization).map((spec) => (
                        <Badge key={spec} variant="outline" className="text-xs font-normal">
                          {spec}
                        </Badge>
                      ))
                    ) : (
                      <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
                        No specialization
                      </Badge>
                    )}
                  </div>
                  <TechnicianCardStats
                    stats={overview.statsFor(tech.id)}
                    loading={overview.loading}
                    periodWord={overview.periodWord}
                  />
                  <div className="flex items-center justify-between pt-2 border-t border-border">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-2 text-sm">
                        <Briefcase className="size-4 text-muted-foreground" />
                        <span className="text-foreground font-medium">{tech.jobCount}</span>
                        <span className="text-muted-foreground">open jobs in total</span>
                      </div>
                      {getStatusBadge(tech.status)}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleAddJobClick(tech)
                        }}
                      >
                        <Plus className="size-3.5" />
                        Add Job
                      </Button>
                      <ArrowUpRight className="size-4 text-muted-foreground" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
        {!loading && filteredTechnicians.length > 0 && (
          <p className="text-xs text-muted-foreground">
            <strong>Due</strong> = pending jobs due in the chosen period (today or later).{" "}
            <strong>Overdue</strong> = every pending job past its due date, whatever the period.
          </p>
        )}

        {/* Add/Edit Technician Modal */}
        {user && currentOrgId && (
          <AddTechnicianModal
            open={modalOpen}
            onOpenChange={setModalOpen}
            onSuccess={handleModalSuccess}
            editingTechnician={editingTechnician}
            userId={user.id}
            orgId={currentOrgId}
          />
        )}

        {/* Add Job Modal (opened from a technician card) */}
        {user && currentOrgId && jobTechnician && (
          <AddTechnicianJobModal
            open={jobModalOpen}
            onOpenChange={setJobModalOpen}
            onSuccess={handleModalSuccess}
            technicianId={jobTechnician.id}
            technicianName={jobTechnician.name}
            orgId={currentOrgId}
            userId={user.id}
          />
        )}

        {/* Limit Reached Modal */}
        <LimitReachedModal
          isOpen={showLimitModal}
          onClose={() => setShowLimitModal(false)}
          type={limitModalType}
          onUpgrade={handleUpgrade}
          customTitle={limitModalCustom.title}
          customDescription={limitModalCustom.description}
        />
      </div>
    </DashboardLayout>
  )
}
