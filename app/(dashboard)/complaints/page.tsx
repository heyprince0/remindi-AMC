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
import { CustomerLookup, type CustomerLookupRecord } from "@/components/customer-lookup"
import { supabase } from "@/lib/supabase"
import { useAuth } from "@/lib/auth-context"
import {
  COMPLAINT_CHANNEL_LABELS, COMPLAINT_ROLE_LABELS, COMPLAINT_STATUS_CLASSES, COMPLAINT_STATUS_LABELS,
  complaintDisplayStatus, formatComplaintDate, toLocalDateKey,
  type Complaint, type ComplaintChannel, type ComplaintRaisedByRole, type ComplaintStatus,
} from "@/lib/complaints"
import { exportComplaintsXlsx } from "@/lib/complaint-import"
import { ImportComplaintsDialog } from "@/components/complaints/import-complaints-dialog"
import { ComplaintsOverview } from "@/components/complaints/complaints-overview"
import {
  CheckCircle2, Download, Loader2, MessageSquareWarning, Phone, Play, Plus, RotateCcw,
  Search, StickyNote, Trash2, Upload, UserCheck, Wrench,
} from "lucide-react"
import { toast } from "sonner"

type TechnicianOption = { id: string; name: string }
type StatusFilter = "all" | ComplaintStatus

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

  // Import / follow-up note
  const [importOpen, setImportOpen] = useState(false)
  const [noteTarget, setNoteTarget] = useState<Complaint | null>(null)
  const [noteText, setNoteText] = useState("")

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
  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: complaints.length, not_assigned: 0, assigned: 0, in_progress: 0, resolved: 0 }
    for (const complaint of complaints) c[complaintDisplayStatus(complaint)]++
    return c
  }, [complaints])

  const visibleComplaints = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    return complaints.filter((c) => {
      if (statusFilter !== "all" && complaintDisplayStatus(c) !== statusFilter) return false
      if (!term) return true
      return [c.customer_name, c.customer_phone, c.contact_name, c.problem_note, c.remarks, c.created_by_name, technicianName(c.technician_id)]
        .some((v) => v?.toLowerCase().includes(term))
    })
  }, [complaints, statusFilter, searchTerm, technicianName])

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
  }

  const openAdd = () => {
    resetAddForm()
    setAddOpen(true)
  }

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

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!orgId || !me) return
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
      const { error } = await supabase.from("complaints").insert({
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
      })
      if (error) throw error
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
  const updateComplaint = async (complaint: Complaint, changes: Partial<Complaint>, successMessage: string) => {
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
    const ok = await updateComplaint(
      assignTarget,
      {
        technician_id: assignTechnicianId,
        // The (new) technician has not started yet
        status: "assigned",
        assigned_at: new Date().toISOString(),
      },
      `Assigned to ${technicianName(assignTechnicianId)}`
    )
    if (ok) setAssignTarget(null)
  }

  const handleStart = (complaint: Complaint) =>
    updateComplaint(complaint, { status: "in_progress" }, "Marked in progress")

  const openResolve = (complaint: Complaint) => {
    setResolveTarget(complaint)
    setResolutionNote("")
  }

  const handleResolve = async () => {
    if (!resolveTarget) return
    const ok = await updateComplaint(
      resolveTarget,
      { status: "resolved", resolved_at: new Date().toISOString(), resolution_note: resolutionNote.trim() || null },
      "Complaint resolved"
    )
    if (ok) setResolveTarget(null)
  }

  const handleReopen = (complaint: Complaint) =>
    updateComplaint(
      complaint,
      { status: complaint.technician_id ? "assigned" : "not_assigned", resolved_at: null, resolution_note: null },
      "Complaint reopened"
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

  // Follow-up notes are added to the end of the remarks, dated
  const openNote = (complaint: Complaint) => {
    setNoteTarget(complaint)
    setNoteText("")
  }

  const handleAddNote = async () => {
    if (!noteTarget || !noteText.trim()) return
    const today = new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" })
    const line = `${today} (${me?.name ?? "—"}): ${noteText.trim()}`
    const ok = await updateComplaint(
      noteTarget,
      { remarks: noteTarget.remarks ? `${noteTarget.remarks}\n${line}` : line },
      "Note added"
    )
    if (ok) setNoteTarget(null)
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
      <div className="flex flex-col gap-6">
        {/* Page Header */}
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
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

        {/* Overview (office staff) */}
        {isStaff && (
          <ComplaintsOverview complaints={complaints} technicians={technicians} loading={pageLoading} />
        )}

        {/* Search + status filter */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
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
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
            <SelectTrigger className="w-full sm:w-56" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses ({counts.all})</SelectItem>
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
                {complaints.length === 0 ? "No complaints yet" : "No complaints match your filters"}
              </p>
              {complaints.length === 0 && (
                <Button onClick={openAdd}>
                  <Plus className="mr-2 size-4" /> Add Complaint
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {visibleComplaints.map((c) => {
              const status = complaintDisplayStatus(c)
              const busy = busyId === c.id
              const techName = technicianName(c.technician_id)
              return (
                <Card key={c.id}>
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
                      <p className="whitespace-pre-wrap border-l-2 pl-3 text-sm text-muted-foreground">{c.remarks}</p>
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
                      {c.resolved_at && <span>Resolved {formatDate(c.resolved_at)}</span>}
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
                      {(isStaff || canProgress(c)) && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => openNote(c)}>
                          <StickyNote className="mr-1.5 size-4" />
                          Add note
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
        )}
      </div>

      {/* Add complaint */}
      <Dialog open={addOpen} onOpenChange={(open) => { if (!saving) setAddOpen(open) }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Complaint</DialogTitle>
            <DialogDescription>Search the customer, or add them if they are new.</DialogDescription>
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
              {selectedCustomer && (
                <p className="text-xs font-medium text-emerald-600">✓ Customer selected</p>
              )}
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

            {isStaff && (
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
                Add Complaint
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

      {/* Follow-up note */}
      <Dialog open={!!noteTarget} onOpenChange={(open) => { if (!open && !busyId) setNoteTarget(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add follow-up note</DialogTitle>
            <DialogDescription>{noteTarget?.customer_name}: {noteTarget?.problem_note}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="followup-note">Note</Label>
            <Textarea
              id="followup-note"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="e.g. Called customer, visit fixed for tomorrow"
              rows={3}
            />
            <p className="text-xs text-muted-foreground">Saved with today’s date and your name.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoteTarget(null)} disabled={!!busyId}>Cancel</Button>
            <Button onClick={handleAddNote} disabled={!noteText.trim() || !!busyId}>
              {busyId && <Loader2 className="mr-2 size-4 animate-spin" />}
              Save note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
