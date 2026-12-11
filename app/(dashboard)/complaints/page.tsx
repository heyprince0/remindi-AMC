"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { CustomerLookup, type CustomerLookupRecord } from "@/components/customer-lookup"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import {
  COMPLAINT_CARD_BORDER, COMPLAINT_CHANNEL_LABELS, COMPLAINT_ROLE_LABELS, COMPLAINT_STATUS_CLASSES, COMPLAINT_STATUS_LABELS,
  FOLLOWUP_DUE_CLASSES,
  complaintDisplayStatus, followupDueLabel, followupDueState, formatComplaintDate, toLocalDateKey, whatsappLink,
  type Complaint, type ComplaintChannel, type ComplaintRaisedByRole, type ComplaintStatus, type FollowupKind,
} from "@/lib/complaints"
import { exportComplaintsXlsx } from "@/lib/complaint-import"
import { ImportComplaintsDialog } from "@/components/complaints/import-complaints-dialog"
import { ComplaintsOverview } from "@/components/complaints/complaints-overview"
import { ComplaintDetailsDialog, type NewFollowup } from "@/components/complaints/complaint-details-dialog"
import {
  ArrowUpRight, CalendarClock, CheckCircle2, Download, Eye, Loader2, MessageSquare, MessageSquareWarning,
  MoreHorizontal, Pencil, Phone, Play, Plus, RotateCcw, Search, Trash2, Upload, UserCheck, Wrench,
} from "lucide-react"
import { toast } from "sonner"

type TechnicianOption = { id: string; name: string }
/** "followup_due": open complaints whose next follow-up is today or late. */
type StatusFilter = "all" | ComplaintStatus | "followup_due"

const UNASSIGNED = "__none__"
const NO_CHANNEL = "__none__"

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
}

export default function ComplaintsPage() {
  const { user, role, orgId, loading: authLoading } = useAuth()
  const isTechnician = role === "technician"
  const isStaff = role === "admin" || role === "member"

  // Who is using the page: name/role saved on new complaints, linked technician id
  const [me, setMe] = useState<{ name: string; role: ComplaintRaisedByRole; technicianId: string | null } | null>(null)

  const [complaints, setComplaints] = useState<Complaint[]>([])
  const [technicians, setTechnicians] = useState<TechnicianOption[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  /** "mine": only the complaints the signed-in person added. */
  const [addedByFilter, setAddedByFilter] = useState<"anyone" | "mine">("anyone")
  const [searchTerm, setSearchTerm] = useState("")

  // Add complaint
  const [addOpen, setAddOpen] = useState(false)
  const [customerName, setCustomerName] = useState("")
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerLookupRecord | null>(null)
  const [customerPhone, setCustomerPhone] = useState("")
  const [contactName, setContactName] = useState("")
  const [complaintDate, setComplaintDate] = useState(() => toLocalDateKey(new Date()))
  const [channel, setChannel] = useState<string>(NO_CHANNEL)
  const [problemNote, setProblemNote] = useState("")
  const [newTechnicianId, setNewTechnicianId] = useState<string>(UNASSIGNED)
  const [saving, setSaving] = useState(false)
  // Edit complaint: the same form, filled from this complaint
  const [editTarget, setEditTarget] = useState<Complaint | null>(null)
  const [remarksText, setRemarksText] = useState("")
  const [resolutionText, setResolutionText] = useState("")

  // Import / details popup
  const [importOpen, setImportOpen] = useState(false)
  const [detailsId, setDetailsId] = useState<string | null>(null)
  const [historyVersion, setHistoryVersion] = useState(0)

  // Assign / resolve / delete
  const [assignTarget, setAssignTarget] = useState<Complaint | null>(null)
  const [assignTechnicianId, setAssignTechnicianId] = useState<string>("")
  const [resolveTarget, setResolveTarget] = useState<Complaint | null>(null)
  const [resolutionNote, setResolutionNote] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<Complaint | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // ── Resolve who the user is ────────────────────────────────────────────────
  useEffect(() => {
    if (!user?.id || !orgId || !role) return
    let cancelled = false

    const resolveMe = async () => {
      if (role === "technician") {
        const { data } = await supabase
          .from("technicians")
          .select("id, name")
          .eq("linked_user_id", user.id)
          .eq("org_id", orgId)
          .maybeSingle()
        if (cancelled) return
        setMe({ name: data?.name || user.email || "Technician", role: "technician", technicianId: data?.id ?? null })
        return
      }

      const [{ data: membership }, { data: profile }, { data: org }] = await Promise.all([
        supabase.from("memberships").select("display_name").eq("user_id", user.id).eq("org_id", orgId).maybeSingle(),
        supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
        supabase.from("organizations").select("owner_id").eq("id", orgId).maybeSingle(),
      ])
      if (cancelled) return
      const name = membership?.display_name || profile?.full_name || user.email || "Team member"
      const myRole: ComplaintRaisedByRole =
        org?.owner_id === user.id ? "owner" : role === "admin" ? "admin" : "member"
      setMe({ name, role: myRole, technicianId: null })
    }

    resolveMe()
    return () => { cancelled = true }
  }, [user?.id, user?.email, orgId, role])

  // ── Load complaints + technicians ─────────────────────────────────────────
  const load = useCallback(async () => {
    if (!orgId || !me) return
    setLoading(true)
    setLoadError(false)
    try {
      let query = supabase
        .from("complaints")
        .select("*")
        .eq("org_id", orgId)
        .order("complaint_date", { ascending: false })
        .order("created_at", { ascending: false })

      // Technicians see the complaints assigned to them or raised by them
      if (me.role === "technician") {
        if (!me.technicianId) {
          setComplaints([])
          setLoading(false)
          return
        }
        query = query.or(`technician_id.eq.${me.technicianId},raised_by_technician_id.eq.${me.technicianId}`)
      }

      const [complaintsResult, techniciansResult] = await Promise.all([
        query,
        supabase.from("technicians").select("id, name").eq("org_id", orgId).order("name", { ascending: true }),
      ])
      if (complaintsResult.error) throw complaintsResult.error
      if (techniciansResult.error) throw techniciansResult.error

      setComplaints((complaintsResult.data as Complaint[]) ?? [])
      setTechnicians((techniciansResult.data as TechnicianOption[]) ?? [])
    } catch (error) {
      console.error("Error loading complaints:", error)
      setLoadError(true)
      toast.error("Failed to load complaints")
    } finally {
      setLoading(false)
    }
  }, [orgId, me])

  useEffect(() => { load() }, [load])

  const technicianName = useCallback(
    (id: string | null) => (id ? technicians.find((t) => t.id === id)?.name ?? "Unknown technician" : null),
    [technicians]
  )

  // ── Derived list ──────────────────────────────────────────────────────────
  const todayKey = toLocalDateKey(new Date())
  const isFollowupDue = useCallback((c: Complaint) => {
    const state = followupDueState(c, todayKey)
    return state === "late" || state === "today"
  }, [todayKey])

  // Added by me: saved under this login (imports included), or raised by my technician profile
  const isAddedByMe = useCallback(
    (c: Complaint) =>
      (!!user?.id && c.created_by === user.id) ||
      (!!me?.technicianId && c.raised_by_technician_id === me.technicianId),
    [user?.id, me?.technicianId]
  )
  const myCount = useMemo(() => complaints.filter(isAddedByMe).length, [complaints, isAddedByMe])

  // The status counts follow the "Added by" choice, so they match the list
  const baseComplaints = useMemo(
    () => (addedByFilter === "mine" ? complaints.filter(isAddedByMe) : complaints),
    [complaints, addedByFilter, isAddedByMe]
  )

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = {
      all: baseComplaints.length, not_assigned: 0, assigned: 0, in_progress: 0, resolved: 0, followup_due: 0,
    }
    for (const complaint of baseComplaints) {
      c[complaintDisplayStatus(complaint)]++
      if (isFollowupDue(complaint)) c.followup_due++
    }
    return c
  }, [baseComplaints, isFollowupDue])

  const visibleComplaints = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    const list = baseComplaints.filter((c) => {
      if (statusFilter === "followup_due") {
        if (!isFollowupDue(c)) return false
      } else if (statusFilter !== "all" && complaintDisplayStatus(c) !== statusFilter) return false
      if (!term) return true
      return [c.customer_name, c.customer_phone, c.contact_name, c.problem_note, c.remarks, c.created_by_name, technicianName(c.technician_id)]
        .some((v) => v?.toLowerCase().includes(term))
    })
    // The call list: most overdue first
    if (statusFilter === "followup_due") {
      list.sort((a, b) => (a.next_followup_date ?? "").localeCompare(b.next_followup_date ?? ""))
    }
    return list
  }, [baseComplaints, statusFilter, searchTerm, technicianName, isFollowupDue])

  const detailsComplaint = useMemo(
    () => (detailsId ? complaints.find((c) => c.id === detailsId) ?? null : null),
    [complaints, detailsId]
  )

  // ── History ───────────────────────────────────────────────────────────────
  // Every step lands in complaint_followups. A failed log does not undo the
  // change itself; it is only reported in the console.
  const logSteps = useCallback(
    async (complaintId: string, steps: { kind: FollowupKind; note?: string | null; nextDate?: string | null }[]) => {
      if (!orgId || !me || steps.length === 0) return true
      const base = Date.now()
      const { error } = await supabase.from("complaint_followups").insert(
        steps.map((s, i) => ({
          org_id: orgId,
          complaint_id: complaintId,
          kind: s.kind,
          note: s.note?.trim() || null,
          next_followup_date: s.nextDate ?? null,
          created_by_name: me.name,
          // Keeps steps saved together in order
          created_at: new Date(base + i).toISOString(),
        }))
      )
      if (error) console.error("Error saving complaint history:", error)
      setHistoryVersion((v) => v + 1)
      return !error
    },
    [orgId, me]
  )

  // ── Add complaint ─────────────────────────────────────────────────────────
  const resetAddForm = () => {
    setCustomerName("")
    setSelectedCustomer(null)
    setCustomerPhone("")
    setContactName("")
    setComplaintDate(toLocalDateKey(new Date()))
    setChannel(NO_CHANNEL)
    setProblemNote("")
    setNewTechnicianId(UNASSIGNED)
    setRemarksText("")
    setResolutionText("")
  }

  const openAdd = () => {
    setEditTarget(null)
    resetAddForm()
    setAddOpen(true)
  }

  const openEdit = (c: Complaint) => {
    setEditTarget(c)
    setCustomerName(c.customer_name)
    setSelectedCustomer(
      c.customer_id ? { id: c.customer_id, name: c.customer_name, phone: c.customer_phone, address: null } : null
    )
    setCustomerPhone(c.customer_phone ?? "")
    setContactName(c.contact_name ?? "")
    setComplaintDate(c.complaint_date)
    setChannel(c.channel ?? NO_CHANNEL)
    setProblemNote(c.problem_note)
    setNewTechnicianId(UNASSIGNED)
    setRemarksText(c.remarks ?? "")
    setResolutionText(c.resolution_note ?? "")
    setAddOpen(true)
  }

  // Staff edit any complaint; technicians the ones they added
  const canEdit = (c: Complaint) => isStaff || isAddedByMe(c)

  const handleCustomerSelect = (customer: CustomerLookupRecord) => {
    setSelectedCustomer(customer)
    setCustomerName(customer.name)
    setCustomerPhone(customer.phone ?? "")
  }

  const handleCustomerClear = () => {
    setSelectedCustomer(null)
    setCustomerName("")
    setCustomerPhone("")
  }

  // Saves only the fields that changed and records them in the history
  const handleEdit = async (target: Complaint) => {
    // An imported complaint may not be linked to a saved customer: keeping its
    // name unchanged is fine; a different name must be picked from the list.
    const keepUnlinked = !selectedCustomer && !target.customer_id && customerName.trim() === target.customer_name
    if (!selectedCustomer && !keepUnlinked) {
      toast.error("Pick a customer from the list, or add them as a new customer")
      return
    }
    if (!problemNote.trim()) {
      toast.error("Describe the problem")
      return
    }

    const next: Partial<Complaint> = {
      customer_id: selectedCustomer ? selectedCustomer.id : target.customer_id,
      customer_name: selectedCustomer ? selectedCustomer.name : target.customer_name,
      customer_phone: customerPhone.trim() || null,
      contact_name: contactName.trim() || null,
      complaint_date: complaintDate || target.complaint_date,
      channel: channel === NO_CHANNEL ? null : (channel as ComplaintChannel),
      problem_note: problemNote.trim(),
      remarks: remarksText.trim() || null,
      ...(target.status === "resolved" ? { resolution_note: resolutionText.trim() || null } : {}),
    }
    const labels: Partial<Record<keyof Complaint, string>> = {
      customer_phone: "phone",
      contact_name: "contact person",
      complaint_date: "complaint date",
      channel: "source",
      problem_note: "problem",
      remarks: "notes",
      resolution_note: "what was done",
    }

    const changes: Partial<Complaint> = {}
    const changed: string[] = []
    if (next.customer_id !== target.customer_id || next.customer_name !== target.customer_name) {
      Object.assign(changes, { customer_id: next.customer_id, customer_name: next.customer_name })
      changed.push(`customer (${target.customer_name} → ${next.customer_name})`)
    }
    for (const key of Object.keys(labels) as (keyof Complaint)[]) {
      if (!(key in next)) continue
      if ((next[key] ?? null) !== (target[key] ?? null)) {
        Object.assign(changes, { [key]: next[key] })
        changed.push(labels[key]!)
      }
    }

    if (changed.length === 0) {
      toast.info("Nothing changed")
      setAddOpen(false)
      return
    }

    setSaving(true)
    const ok = await updateComplaint(target, changes, "Complaint updated", {
      kind: "edited",
      note: `Changed ${changed.join(", ")}`,
    })
    setSaving(false)
    if (ok) setAddOpen(false)
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!orgId || !me) return
    if (editTarget) {
      await handleEdit(editTarget)
      return
    }
    if (!selectedCustomer) {
      toast.error("Pick a customer from the list, or add them as a new customer")
      return
    }
    if (!problemNote.trim()) {
      toast.error("Describe the problem")
      return
    }

    const assignNow = isStaff && newTechnicianId !== UNASSIGNED
    setSaving(true)
    try {
      const { data: created, error } = await supabase.from("complaints").insert({
        org_id: orgId,
        customer_id: selectedCustomer.id,
        customer_name: selectedCustomer.name,
        customer_phone: customerPhone.trim() || null,
        contact_name: contactName.trim() || null,
        complaint_date: complaintDate || toLocalDateKey(new Date()),
        channel: channel === NO_CHANNEL ? null : channel,
        problem_note: problemNote.trim(),
        status: assignNow ? "assigned" : "not_assigned",
        technician_id: assignNow ? newTechnicianId : null,
        assigned_at: assignNow ? new Date().toISOString() : null,
        created_by_name: me.name,
        created_by_role: me.role,
        raised_by_technician_id: me.role === "technician" ? me.technicianId : null,
      }).select("id").single()
      if (error) throw error
      await logSteps(created.id, [
        { kind: "created", note: channel !== NO_CHANNEL ? `Received via ${COMPLAINT_CHANNEL_LABELS[channel as ComplaintChannel]}` : null },
        ...(assignNow ? [{ kind: "assigned" as const, note: `Assigned to ${technicianName(newTechnicianId)}` }] : []),
      ])
      toast.success("Complaint added")
      setAddOpen(false)
      resetAddForm()
      load()
    } catch (error) {
      console.error("Error adding complaint:", error)
      toast.error("Failed to add complaint")
    } finally {
      setSaving(false)
    }
  }

  // ── Status changes ────────────────────────────────────────────────────────
  const updateComplaint = async (
    complaint: Complaint,
    changes: Partial<Complaint>,
    successMessage: string,
    step?: { kind: FollowupKind; note?: string | null; nextDate?: string | null }
  ) => {
    if (!orgId) return false
    setBusyId(complaint.id)
    try {
      const { error } = await supabase
        .from("complaints")
        .update(changes)
        .eq("id", complaint.id)
        .eq("org_id", orgId)
      if (error) throw error
      setComplaints((prev) => prev.map((c) => (c.id === complaint.id ? { ...c, ...changes } : c)))
      if (step) await logSteps(complaint.id, [step])
      toast.success(successMessage)
      return true
    } catch (error) {
      console.error("Error updating complaint:", error)
      toast.error("Failed to update complaint")
      return false
    } finally {
      setBusyId(null)
    }
  }

  const openAssign = (complaint: Complaint) => {
    setAssignTarget(complaint)
    setAssignTechnicianId(complaint.technician_id ?? "")
  }

  const handleAssign = async () => {
    if (!assignTarget || !assignTechnicianId) return
    const newName = technicianName(assignTechnicianId)
    const oldName = technicianName(assignTarget.technician_id)
    const ok = await updateComplaint(
      assignTarget,
      {
        technician_id: assignTechnicianId,
        // The (new) technician has not started yet
        status: "assigned",
        assigned_at: new Date().toISOString(),
      },
      `Assigned to ${newName}`,
      { kind: "assigned", note: oldName ? `Reassigned from ${oldName} to ${newName}` : `Assigned to ${newName}` }
    )
    if (ok) setAssignTarget(null)
  }

  const handleStart = (complaint: Complaint) =>
    updateComplaint(complaint, { status: "in_progress" }, "Marked in progress", { kind: "started" })

  const openResolve = (complaint: Complaint) => {
    setResolveTarget(complaint)
    setResolutionNote("")
  }

  const handleResolve = async () => {
    if (!resolveTarget) return
    const ok = await updateComplaint(
      resolveTarget,
      {
        status: "resolved",
        resolved_at: new Date().toISOString(),
        resolved_by_name: me?.name ?? null,
        resolution_note: resolutionNote.trim() || null,
        // Nothing left to follow up
        next_followup_date: null,
      },
      "Complaint resolved",
      { kind: "resolved", note: resolutionNote }
    )
    if (ok) setResolveTarget(null)
  }

  const handleReopen = (complaint: Complaint) =>
    updateComplaint(
      complaint,
      { status: complaint.technician_id ? "assigned" : "not_assigned", resolved_at: null, resolved_by_name: null, resolution_note: null },
      "Complaint reopened",
      // Keep what was done before in the history
      { kind: "reopened", note: complaint.resolution_note ? `Earlier resolution: ${complaint.resolution_note}` : null }
    )

  const handleDelete = async () => {
    if (!deleteTarget || !orgId) return
    setBusyId(deleteTarget.id)
    try {
      const { error } = await supabase
        .from("complaints")
        .delete()
        .eq("id", deleteTarget.id)
        .eq("org_id", orgId)
      if (error) throw error
      setComplaints((prev) => prev.filter((c) => c.id !== deleteTarget.id))
      toast.success("Complaint deleted")
    } catch (error) {
      console.error("Error deleting complaint:", error)
      toast.error("Failed to delete complaint")
    } finally {
      setBusyId(null)
      setDeleteTarget(null)
    }
  }

  // A follow-up goes into the history; its next date (or none) becomes the
  // complaint's planned follow-up.
  const handleAddFollowup = async (complaint: Complaint, entry: NewFollowup) => {
    if (!orgId || !me) return false
    setBusyId(complaint.id)
    try {
      const nextDate = complaint.status === "resolved" ? null : entry.nextDate
      const { error } = await supabase.from("complaint_followups").insert({
        org_id: orgId,
        complaint_id: complaint.id,
        kind: entry.kind,
        note: entry.note,
        next_followup_date: nextDate,
        created_by_name: me.name,
      })
      if (error) throw error
      if (complaint.status !== "resolved" && complaint.next_followup_date !== nextDate) {
        const { error: updateError } = await supabase
          .from("complaints")
          .update({ next_followup_date: nextDate })
          .eq("id", complaint.id)
          .eq("org_id", orgId)
        if (updateError) throw updateError
        setComplaints((prev) => prev.map((c) => (c.id === complaint.id ? { ...c, next_followup_date: nextDate } : c)))
      }
      setHistoryVersion((v) => v + 1)
      toast.success("Follow-up saved")
      return true
    } catch (error) {
      console.error("Error saving follow-up:", error)
      toast.error("Failed to save follow-up")
      return false
    } finally {
      setBusyId(null)
    }
  }

  // Click anywhere on a card (except its buttons and links) to open it
  const openDetailsFromCard = (e: React.MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest("a, button, [role='menuitem']")) return
    setDetailsId(id)
  }

  const handleExport = () => {
    if (visibleComplaints.length === 0) {
      toast.error("No complaints to export")
      return
    }
    try {
      exportComplaintsXlsx(visibleComplaints, technicianName)
      toast.success("Excel exported")
    } catch (error) {
      console.error("Error exporting complaints:", error)
      toast.error("Failed to export Excel")
    }
  }

  // Technicians may move forward only the complaints assigned to them
  const canProgress = (c: Complaint) =>
    isStaff || (isTechnician && !!me?.technicianId && c.technician_id === me.technicianId)

  const pageLoading = authLoading || loading || !me
  const technicianNotLinked = !!me && me.role === "technician" && !me.technicianId

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <DashboardLayout>
      <div className="flex min-w-0 flex-col gap-6 overflow-x-hidden">
        {/* ── MOBILE Header ── */}
        <div className="flex items-center justify-between gap-2 md:hidden">
          <div className="min-w-0">
            <h1 className="text-xl font-bold leading-tight text-foreground">Complaints</h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {isTechnician ? "Assigned to you or raised by you" : "Add, assign and track complaints"}
            </p>
          </div>
          {isStaff && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="size-9 shrink-0">
                  <MoreHorizontal className="size-4" />
                  <span className="sr-only">More actions</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setImportOpen(true)} disabled={!me || !orgId}>
                  <Upload className="mr-2 size-4" />
                  Import Excel
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleExport} disabled={pageLoading}>
                  <Download className="mr-2 size-4" />
                  Export Excel
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* ── DESKTOP Header ── */}
        <div className="hidden md:flex md:flex-row md:items-center md:justify-between md:gap-2">
          <div>
            <h1 className="text-2xl font-bold text-foreground">Complaints</h1>
            <p className="text-muted-foreground">
              {isTechnician
                ? "Complaints assigned to you or raised by you"
                : "Every customer complaint in one place: add, assign and track it to resolution"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isStaff && (
              <>
                <Button variant="outline" onClick={() => setImportOpen(true)} disabled={!me || !orgId}>
                  <Upload className="mr-2 size-4" />
                  Import
                </Button>
                <Button variant="outline" onClick={handleExport} disabled={pageLoading}>
                  <Download className="mr-2 size-4" />
                  Export
                </Button>
              </>
            )}
            <Button onClick={openAdd} disabled={!me || technicianNotLinked}>
              <Plus className="mr-2 size-4" />
              Add Complaint
            </Button>
          </div>
        </div>

        {/* Overview (office staff, desktop only, like Contracts) */}
        {isStaff && (
          <div className="hidden md:block">
            <ComplaintsOverview complaints={complaints} technicians={technicians} loading={pageLoading} />
          </div>
        )}

        {/* ── MOBILE Filter Bar ── */}
        <div className="flex flex-col gap-2 md:hidden">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search complaints..."
              className="h-10 w-full pl-10"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          {/* Horizontal scrollable filter pills */}
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" style={{ scrollbarWidth: "none" }}>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
              <SelectTrigger
                aria-label="Filter by status"
                className={cn(
                  "h-8 shrink-0 gap-1 rounded-full border px-3 text-xs",
                  statusFilter !== "all" && "border-primary bg-primary/5 font-medium text-primary"
                )}
              >
                <span className="max-w-[140px] truncate">
                  {statusFilter === "all"
                    ? "Status"
                    : statusFilter === "followup_due"
                      ? `Follow-up due (${counts.followup_due})`
                      : `${COMPLAINT_STATUS_LABELS[statusFilter]} (${counts[statusFilter]})`}
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses ({counts.all})</SelectItem>
                <SelectItem value="followup_due">Follow-up due ({counts.followup_due})</SelectItem>
                {(Object.keys(COMPLAINT_STATUS_LABELS) as ComplaintStatus[]).map((s) => (
                  <SelectItem key={s} value={s}>
                    {COMPLAINT_STATUS_LABELS[s]} ({counts[s]})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={addedByFilter} onValueChange={(v) => setAddedByFilter(v as "anyone" | "mine")}>
              <SelectTrigger
                aria-label="Filter by who added the complaint"
                className={cn(
                  "h-8 shrink-0 gap-1 rounded-full border px-3 text-xs",
                  addedByFilter !== "anyone" && "border-primary bg-primary/5 font-medium text-primary"
                )}
              >
                <span className="truncate">{addedByFilter === "mine" ? `Added by me (${myCount})` : "Added by"}</span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="anyone">Added by anyone ({complaints.length})</SelectItem>
                <SelectItem value="mine">Added by me ({myCount})</SelectItem>
              </SelectContent>
            </Select>
            {/* One-tap call list */}
            {counts.followup_due > 0 && statusFilter !== "followup_due" && (
              <button
                type="button"
                onClick={() => setStatusFilter("followup_due")}
                className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-alert-due-today/40 bg-alert-due-today/10 px-3 text-xs font-medium text-alert-due-today"
              >
                <CalendarClock className="size-3.5" />
                {counts.followup_due} follow-up{counts.followup_due === 1 ? "" : "s"} due
              </button>
            )}
          </div>
        </div>

        {/* ── DESKTOP Filter Bar ── */}
        <div className="hidden md:flex md:flex-row md:items-center md:gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search by customer, phone, problem or person..."
              className="pl-10"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <Select value={addedByFilter} onValueChange={(v) => setAddedByFilter(v as "anyone" | "mine")}>
            <SelectTrigger className="w-48" aria-label="Filter by who added the complaint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="anyone">Added by anyone ({complaints.length})</SelectItem>
              <SelectItem value="mine">Added by me ({myCount})</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
            <SelectTrigger className="w-56" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses ({counts.all})</SelectItem>
              <SelectItem value="followup_due">Follow-up due ({counts.followup_due})</SelectItem>
              {(Object.keys(COMPLAINT_STATUS_LABELS) as ComplaintStatus[]).map((s) => (
                <SelectItem key={s} value={s}>
                  {COMPLAINT_STATUS_LABELS[s]} ({counts[s]})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* List */}
        {technicianNotLinked ? (
          <Card>
            <CardContent className="p-6 text-center text-muted-foreground">
              Your login is not linked to a technician profile yet. Ask your admin to link it.
            </CardContent>
          </Card>
        ) : pageLoading ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 3 }, (_, i) => (
              <Card key={i}>
                <CardContent className="space-y-3 p-4">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : loadError ? (
          <Card>
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <p>We couldn&apos;t load complaints.</p>
              <Button variant="outline" onClick={load}>
                <RotateCcw className="mr-2 size-4" /> Retry
              </Button>
            </CardContent>
          </Card>
        ) : visibleComplaints.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
              <MessageSquareWarning className="size-10 text-muted-foreground" />
              <p className="font-medium">
                {complaints.length === 0
                  ? "No complaints yet"
                  : addedByFilter === "mine" && myCount === 0
                    ? "You haven't added any complaints yet"
                  : statusFilter === "followup_due" && !searchTerm.trim()
                    ? "No follow-ups due today"
                    : "No complaints match your filters"}
              </p>
              {complaints.length === 0 && (
                <Button onClick={openAdd}>
                  <Plus className="mr-2 size-4" /> Add Complaint
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
          {/* ── MOBILE Cards ── */}
          <div className="flex flex-col gap-3 pb-44 md:hidden">
            <p className="px-0.5 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{visibleComplaints.length}</span>{" "}
              complaint{visibleComplaints.length !== 1 ? "s" : ""}{" "}
              {statusFilter !== "all" || addedByFilter !== "anyone" || searchTerm.trim() ? "found" : "total"}
            </p>
            {visibleComplaints.map((c) => {
              const status = complaintDisplayStatus(c)
              const busy = busyId === c.id
              const techName = technicianName(c.technician_id)
              const dueState = followupDueState(c, todayKey)
              const dueLabel = followupDueLabel(c, todayKey)
              const border =
                dueState === "late" ? "border-l-[3px] border-l-alert-overdue"
                : dueState === "today" ? "border-l-[3px] border-l-alert-due-today"
                : COMPLAINT_CARD_BORDER[status]
              // The one next step that fits this complaint, as a button on the card
              const nextAction =
                isStaff && c.status !== "resolved" && !c.technician_id
                  ? { label: "Assign", icon: UserCheck, run: () => openAssign(c) }
                  : canProgress(c) && status === "assigned"
                    ? { label: "Start", icon: Play, run: () => handleStart(c) }
                    : canProgress(c) && status === "in_progress"
                      ? { label: "Resolve", icon: CheckCircle2, run: () => openResolve(c) }
                      : null
              return (
                <Card
                  key={c.id}
                  className={cn(
                    "relative cursor-pointer gap-0 overflow-hidden py-0 transition-all hover:shadow-md active:scale-[0.99] active:shadow-none",
                    border
                  )}
                  onClick={() => setDetailsId(c.id)}
                >
                  <div className="px-4 pt-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                          <span className="text-sm font-semibold text-primary">
                            {c.customer_name.charAt(0).toUpperCase()}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold leading-tight text-foreground">{c.customer_name}</p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {[c.contact_name, c.customer_phone].filter(Boolean).join(" · ") || "No contact details"}
                          </p>
                        </div>
                      </div>
                      <Badge variant="outline" className={cn("shrink-0 text-[10px]", COMPLAINT_STATUS_CLASSES[status])}>
                        {COMPLAINT_STATUS_LABELS[status]}
                      </Badge>
                    </div>

                    <p className="mt-3 line-clamp-3 whitespace-pre-wrap text-sm">{c.problem_note}</p>

                    {dueState && dueLabel && dueState !== "upcoming" && (
                      <p className={cn("mt-2 flex items-center gap-1.5 text-xs font-semibold", FOLLOWUP_DUE_CLASSES[dueState])}>
                        <CalendarClock className="size-3.5" />
                        {dueLabel}
                      </p>
                    )}

                    <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                      <div className="min-w-0">
                        <p className="mb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">Date</p>
                        <p className="text-sm font-medium">
                          {formatComplaintDate(c.complaint_date)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="mb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">Technician</p>
                        <p className={cn("truncate text-sm font-medium", !techName && "text-muted-foreground")}>
                          {techName ?? "Not assigned"}
                        </p>
                      </div>
                      {status === "resolved" ? (
                        <div className="col-span-2 min-w-0">
                          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">Resolved</p>
                          <p className="truncate text-sm font-medium">
                            {c.resolved_at ? formatDate(c.resolved_at) : "—"}
                            {c.resolved_by_name ? ` by ${c.resolved_by_name}` : ""}
                          </p>
                        </div>
                      ) : dueState === "upcoming" ? (
                        <div className="col-span-2 min-w-0">
                          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">Next follow-up</p>
                          <p className="text-sm font-medium">{formatComplaintDate(c.next_followup_date)}</p>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div
                    className="mt-3 flex items-center justify-between gap-2 border-t border-border px-4 py-2.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <p className="mr-1 min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {c.channel ? `via ${COMPLAINT_CHANNEL_LABELS[c.channel]}` : `By ${c.created_by_name}`}
                    </p>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {c.customer_phone && (
                        <>
                          <Button asChild variant="ghost" size="icon" className="size-9 text-primary hover:bg-primary/10 hover:text-primary">
                            <a href={`tel:${c.customer_phone}`} title="Call" aria-label={`Call ${c.customer_name}`}>
                              <Phone className="size-4" />
                            </a>
                          </Button>
                          <Button asChild variant="ghost" size="icon" className="size-9 text-green-600 hover:bg-green-50 hover:text-green-600">
                            <a
                              href={whatsappLink(c.customer_phone)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="WhatsApp"
                              aria-label={`WhatsApp ${c.customer_name}`}
                            >
                              <MessageSquare className="size-4" />
                            </a>
                          </Button>
                        </>
                      )}
                      {canEdit(c) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-9 text-muted-foreground hover:text-foreground"
                          disabled={busy}
                          onClick={() => openEdit(c)}
                          title="Edit"
                          aria-label="Edit complaint"
                        >
                          <Pencil className="size-4" />
                        </Button>
                      )}
                      {isStaff && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-9 text-muted-foreground hover:text-destructive"
                          disabled={busy}
                          onClick={() => setDeleteTarget(c)}
                          title="Delete"
                          aria-label="Delete complaint"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                      {nextAction ? (
                        <Button size="sm" className="ml-1 h-9 px-3" disabled={busy} onClick={nextAction.run}>
                          {busy ? <Loader2 className="mr-1 size-4 animate-spin" /> : <nextAction.icon className="mr-1 size-4" />}
                          {nextAction.label}
                        </Button>
                      ) : (
                        <ArrowUpRight className="ml-1 size-4 text-muted-foreground" />
                      )}
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>

          {/* ── DESKTOP Cards ── */}
          <div className="hidden md:flex md:flex-col md:gap-3">
            {visibleComplaints.map((c) => {
              const status = complaintDisplayStatus(c)
              const busy = busyId === c.id
              const techName = technicianName(c.technician_id)
              const dueState = followupDueState(c, todayKey)
              const dueLabel = followupDueLabel(c, todayKey)
              return (
                <Card
                  key={c.id}
                  className="cursor-pointer transition-colors hover:border-primary/40"
                  onClick={(e) => openDetailsFromCard(e, c.id)}
                >
                  <CardContent className="flex flex-col gap-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        {isStaff && c.customer_id ? (
                          <Link href={`/customers/${c.customer_id}`} className="font-semibold hover:underline">
                            {c.customer_name}
                          </Link>
                        ) : (
                          <p className="font-semibold">{c.customer_name}</p>
                        )}
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
                          {c.contact_name && <span>{c.contact_name}</span>}
                          {c.customer_phone && (
                            <a href={`tel:${c.customer_phone}`} className="flex items-center gap-1 hover:text-foreground">
                              <Phone className="size-3.5" /> {c.customer_phone}
                            </a>
                          )}
                        </div>
                      </div>
                      <Badge variant="outline" className={COMPLAINT_STATUS_CLASSES[status]}>
                        {COMPLAINT_STATUS_LABELS[status]}
                      </Badge>
                    </div>

                    <p className="whitespace-pre-wrap text-sm">{c.problem_note}</p>

                    {c.status === "resolved" && c.resolution_note && (
                      <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm">
                        <span className="font-medium">Resolution: </span>{c.resolution_note}
                      </p>
                    )}

                    {c.remarks && (
                      <p className="line-clamp-2 whitespace-pre-wrap border-l-2 pl-3 text-sm text-muted-foreground">{c.remarks}</p>
                    )}

                    {dueState && dueLabel && (
                      <p className={`flex items-center gap-1.5 text-sm font-medium ${FOLLOWUP_DUE_CLASSES[dueState]}`}>
                        <CalendarClock className="size-4" />
                        {dueLabel}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{formatComplaintDate(c.complaint_date)}</span>
                      {c.channel && <span>via {COMPLAINT_CHANNEL_LABELS[c.channel]}</span>}
                      <span>
                        Added by {c.created_by_name} ({COMPLAINT_ROLE_LABELS[c.created_by_role] ?? c.created_by_role})
                        {c.import_batch_id ? " · imported" : ""}
                      </span>
                      <span className="flex items-center gap-1">
                        <Wrench className="size-3" />
                        {techName ?? "No technician"}
                      </span>
                      {c.status === "resolved" && (c.resolved_at || c.resolved_by_name) && (
                        <span>
                          Resolved{c.resolved_at ? ` ${formatDate(c.resolved_at)}` : ""}{c.resolved_by_name ? ` by ${c.resolved_by_name}` : ""}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {isStaff && c.status !== "resolved" && (
                        <Button size="sm" variant={c.technician_id ? "outline" : "default"} disabled={busy} onClick={() => openAssign(c)}>
                          <UserCheck className="mr-1.5 size-4" />
                          {c.technician_id ? "Reassign" : "Assign"}
                        </Button>
                      )}
                      {canProgress(c) && status === "assigned" && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleStart(c)}>
                          {busy ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Play className="mr-1.5 size-4" />}
                          Start work
                        </Button>
                      )}
                      {canProgress(c) && (status === "assigned" || status === "in_progress") && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => openResolve(c)}>
                          <CheckCircle2 className="mr-1.5 size-4" />
                          Resolve
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setDetailsId(c.id)}>
                        <Eye className="mr-1.5 size-4" />
                        {isStaff || canProgress(c) ? "Details & follow-up" : "Details"}
                      </Button>
                      {canEdit(c) && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => openEdit(c)}>
                          <Pencil className="mr-1.5 size-4" />
                          Edit
                        </Button>
                      )}
                      {isStaff && c.status === "resolved" && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleReopen(c)}>
                          <RotateCcw className="mr-1.5 size-4" />
                          Reopen
                        </Button>
                      )}
                      {isStaff && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={() => setDeleteTarget(c)}
                          aria-label="Delete complaint"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
          </>
        )}

        {/* ── MOBILE FAB — Add Complaint ── */}
        {!technicianNotLinked && (
          <button
            className="fixed bottom-[80px] right-4 z-50 flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-medium text-primary-foreground shadow-lg transition-all hover:shadow-xl active:scale-95 disabled:opacity-60 md:hidden"
            onClick={openAdd}
            disabled={!me}
            aria-label="Add Complaint"
          >
            <Plus className="size-4" />
            Add Complaint
          </button>
        )}
      </div>

      {/* Add complaint */}
      <Dialog open={addOpen} onOpenChange={(open) => { if (!saving) setAddOpen(open) }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editTarget ? "Edit complaint" : "Add Complaint"}</DialogTitle>
            <DialogDescription>
              {editTarget
                ? "Change any detail. What you change is recorded in the complaint's history."
                : "Search the customer, or add them if they are new."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAdd} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="complaint-customer">
                Customer <span className="text-red-500">*</span>
              </Label>
              <CustomerLookup
                id="complaint-customer"
                value={customerName}
                onChange={(name) => {
                  setCustomerName(name)
                  // Typing again means a different customer
                  if (selectedCustomer && name !== selectedCustomer.name) setSelectedCustomer(null)
                }}
                onSelect={handleCustomerSelect}
                onClear={handleCustomerClear}
                orgId={orgId}
                selectedId={selectedCustomer?.id ?? null}
              />
              {selectedCustomer ? (
                <p className="text-xs font-medium text-emerald-600">✓ Customer selected</p>
              ) : editTarget && !editTarget.customer_id && customerName.trim() === editTarget.customer_name ? (
                <p className="text-xs text-muted-foreground">
                  Not linked to a saved customer (imported). Pick one from the list to link it, or leave it as is.
                </p>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="complaint-phone">Customer phone</Label>
              <Input
                id="complaint-phone"
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Phone number for this complaint"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="complaint-contact">Contact person</Label>
                <Input
                  id="complaint-contact"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Who reported it, e.g. HR"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="complaint-date">Complaint date</Label>
                <Input
                  id="complaint-date"
                  type="date"
                  value={complaintDate}
                  max={toLocalDateKey(new Date())}
                  onChange={(e) => setComplaintDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="complaint-channel">Received via</Label>
              <Select value={channel} onValueChange={setChannel}>
                <SelectTrigger id="complaint-channel">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_CHANNEL}>Not specified</SelectItem>
                  {(Object.keys(COMPLAINT_CHANNEL_LABELS) as ComplaintChannel[]).map((ch) => (
                    <SelectItem key={ch} value={ch}>{COMPLAINT_CHANNEL_LABELS[ch]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="complaint-note">
                Problem <span className="text-red-500">*</span>
              </Label>
              <Textarea
                id="complaint-note"
                value={problemNote}
                onChange={(e) => setProblemNote(e.target.value)}
                placeholder="What is the customer's problem?"
                rows={4}
              />
            </div>

            {editTarget && (
              <div className="space-y-2">
                <Label htmlFor="complaint-remarks">Notes</Label>
                <Textarea
                  id="complaint-remarks"
                  value={remarksText}
                  onChange={(e) => setRemarksText(e.target.value)}
                  placeholder="Earlier notes, e.g. from the spreadsheet"
                  rows={3}
                />
              </div>
            )}

            {editTarget?.status === "resolved" && (
              <div className="space-y-2">
                <Label htmlFor="complaint-resolution">What was done</Label>
                <Textarea
                  id="complaint-resolution"
                  value={resolutionText}
                  onChange={(e) => setResolutionText(e.target.value)}
                  rows={2}
                />
              </div>
            )}

            {/* Technician and status change with their own buttons */}
            {isStaff && !editTarget && (
              <div className="space-y-2">
                <Label htmlFor="complaint-technician">Assign technician (optional)</Label>
                <Select value={newTechnicianId} onValueChange={setNewTechnicianId}>
                  <SelectTrigger id="complaint-technician">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={UNASSIGNED}>Assign later</SelectItem>
                    {technicians.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
                {editTarget ? "Save changes" : "Add Complaint"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Assign technician */}
      <Dialog open={!!assignTarget} onOpenChange={(open) => { if (!open && !busyId) setAssignTarget(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{assignTarget?.technician_id ? "Reassign technician" : "Assign technician"}</DialogTitle>
            <DialogDescription>{assignTarget?.customer_name}: {assignTarget?.problem_note}</DialogDescription>
          </DialogHeader>
          {technicians.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No technicians yet. Add one on the <Link href="/technicians" className="underline">Technicians</Link> page.
            </p>
          ) : (
            <Select value={assignTechnicianId} onValueChange={setAssignTechnicianId}>
              <SelectTrigger aria-label="Technician">
                <SelectValue placeholder="Choose a technician" />
              </SelectTrigger>
              <SelectContent>
                {technicians.map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignTarget(null)} disabled={!!busyId}>Cancel</Button>
            <Button
              onClick={handleAssign}
              disabled={!assignTechnicianId || assignTechnicianId === assignTarget?.technician_id || !!busyId}
            >
              {busyId && <Loader2 className="mr-2 size-4 animate-spin" />}
              Assign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Resolve */}
      <Dialog open={!!resolveTarget} onOpenChange={(open) => { if (!open && !busyId) setResolveTarget(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Resolve complaint</DialogTitle>
            <DialogDescription>{resolveTarget?.customer_name}: {resolveTarget?.problem_note}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="resolution-note">What was done? (optional)</Label>
            <Textarea
              id="resolution-note"
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResolveTarget(null)} disabled={!!busyId}>Cancel</Button>
            <Button onClick={handleResolve} disabled={!!busyId}>
              {busyId && <Loader2 className="mr-2 size-4 animate-spin" />}
              Mark resolved
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complaint details + follow-ups */}
      <ComplaintDetailsDialog
        complaint={detailsComplaint}
        onOpenChange={(open) => { if (!open) setDetailsId(null) }}
        historyVersion={historyVersion}
        technicianName={technicianName}
        isStaff={isStaff}
        canProgress={detailsComplaint ? canProgress(detailsComplaint) : false}
        busy={!!detailsComplaint && busyId === detailsComplaint.id}
        onAssign={openAssign}
        onStart={handleStart}
        onResolve={openResolve}
        onReopen={handleReopen}
        canEdit={detailsComplaint ? canEdit(detailsComplaint) : false}
        onEdit={openEdit}
        onAddFollowup={handleAddFollowup}
      />

      {/* Import */}
      {isStaff && orgId && me && (
        <ImportComplaintsDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          orgId={orgId}
          technicians={technicians}
          existingComplaints={complaints}
          importer={{ name: me.name, role: me.role }}
          onImported={load}
        />
      )}

      {/* Delete */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this complaint?</AlertDialogTitle>
            <AlertDialogDescription>
              The complaint from {deleteTarget?.customer_name} is removed for good, including from the customer&apos;s history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Delete complaint</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  )
}
