"use client"

// Details popup for one complaint: who, what, status, the follow-up summary
// (last / next), the full history (newest first) and a form to add a
// follow-up. Status buttons call back into the Complaints page, which also
// records those steps in the history.

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { supabase } from "@/lib/supabase"
import {
  COMPLAINT_CHANNEL_LABELS, COMPLAINT_ROLE_LABELS, COMPLAINT_STATUS_CLASSES, COMPLAINT_STATUS_LABELS,
  FOLLOWUP_DUE_CLASSES, FOLLOWUP_KIND_LABELS, FOLLOWUP_MANUAL_KINDS,
  complaintDisplayStatus, daysBetweenKeys, followupDueLabel, followupDueState, formatComplaintDate, toLocalDateKey,
  whatsappLink,
  type Complaint, type ComplaintFollowup, type FollowupKind, type FollowupManualKind,
} from "@/lib/complaints"
import {
  CalendarClock, CheckCircle2, Eye, Loader2, MessageCircle, MessageSquareText, Pencil, Phone, PhoneCall,
  Play, PlusCircle, RotateCcw, UserCheck, Wrench,
} from "lucide-react"

const KIND_ICONS: Record<FollowupKind, React.ComponentType<{ className?: string }>> = {
  call: PhoneCall,
  whatsapp: MessageCircle,
  visit: Wrench,
  note: MessageSquareText,
  created: PlusCircle,
  assigned: UserCheck,
  started: Play,
  resolved: CheckCircle2,
  reopened: RotateCcw,
  edited: Pencil,
}

const MANUAL = new Set<FollowupKind>(FOLLOWUP_MANUAL_KINDS)

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
  })
}

function agoLabel(iso: string, todayKey: string) {
  const days = daysBetweenKeys(toLocalDateKey(new Date(iso)), todayKey)
  if (days <= 0) return "today"
  if (days === 1) return "yesterday"
  return `${days} days ago`
}

export type NewFollowup = { kind: FollowupManualKind; note: string; nextDate: string | null }

export function ComplaintDetailsDialog({
  complaint,
  onOpenChange,
  historyVersion,
  technicianName,
  isStaff,
  canProgress,
  busy,
  onAssign,
  onStart,
  onResolve,
  onReopen,
  canEdit,
  onEdit,
  onAddFollowup,
}: {
  complaint: Complaint | null
  onOpenChange: (open: boolean) => void
  /** Bumped by the page after it records a step, so the history reloads. */
  historyVersion: number
  technicianName: (id: string | null) => string | null
  isStaff: boolean
  canProgress: boolean
  busy: boolean
  onAssign: (c: Complaint) => void
  onStart: (c: Complaint) => void
  onResolve: (c: Complaint) => void
  onReopen: (c: Complaint) => void
  canEdit: boolean
  onEdit: (c: Complaint) => void
  onAddFollowup: (c: Complaint, entry: NewFollowup) => Promise<boolean>
}) {
  const complaintId = complaint?.id ?? null
  const [history, setHistory] = useState<ComplaintFollowup[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState(false)

  const [kind, setKind] = useState<FollowupManualKind>("call")
  const [note, setNote] = useState("")
  const [nextDate, setNextDate] = useState("")
  const [saving, setSaving] = useState(false)

  const todayKey = toLocalDateKey(new Date())

  // Fresh form for each complaint
  useEffect(() => {
    setKind("call")
    setNote("")
    setNextDate("")
  }, [complaintId])

  useEffect(() => {
    if (!complaintId) return
    let cancelled = false
    setHistoryLoading(true)
    setHistoryError(false)
    supabase
      .from("complaint_followups")
      .select("*")
      .eq("complaint_id", complaintId)
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) {
          console.error("Error loading complaint history:", error)
          setHistoryError(true)
        } else {
          setHistory((data as ComplaintFollowup[]) ?? [])
        }
        setHistoryLoading(false)
      })
    return () => { cancelled = true }
  }, [complaintId, historyVersion])

  // Complaints added before the history existed (or imported) get their
  // "Complaint added" line from the complaint itself.
  const entries = useMemo(() => {
    if (!complaint) return []
    if (history.some((h) => h.kind === "created")) return history
    const synthetic: ComplaintFollowup = {
      id: `created-${complaint.id}`,
      org_id: complaint.org_id,
      complaint_id: complaint.id,
      kind: "created",
      note: complaint.import_batch_id ? "Imported from spreadsheet" : null,
      next_followup_date: null,
      created_by: complaint.created_by,
      created_by_name: complaint.created_by_name,
      created_at: complaint.created_at,
    }
    return [...history, synthetic]
  }, [history, complaint])

  const lastFollowup = useMemo(() => history.find((h) => MANUAL.has(h.kind)) ?? null, [history])

  if (!complaint) {
    return <Dialog open={false} onOpenChange={onOpenChange} />
  }

  const status = complaintDisplayStatus(complaint)
  const techName = technicianName(complaint.technician_id)
  const dueState = followupDueState(complaint, todayKey)
  const dueLabel = followupDueLabel(complaint, todayKey)
  const canFollowUp = isStaff || canProgress

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!note.trim()) return
    setSaving(true)
    const ok = await onAddFollowup(complaint, { kind, note: note.trim(), nextDate: nextDate || null })
    setSaving(false)
    if (ok) {
      setNote("")
      setNextDate("")
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
            <div className="min-w-0">
              <DialogTitle className="text-lg">
                {isStaff && complaint.customer_id ? (
                  <Link href={`/customers/${complaint.customer_id}`} className="hover:underline">
                    {complaint.customer_name}
                  </Link>
                ) : (
                  complaint.customer_name
                )}
              </DialogTitle>
              <DialogDescription>
                {[complaint.contact_name, `Complaint of ${formatComplaintDate(complaint.complaint_date)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </DialogDescription>
            </div>
            <Badge variant="outline" className={COMPLAINT_STATUS_CLASSES[status]}>
              {COMPLAINT_STATUS_LABELS[status]}
            </Badge>
          </div>
        </DialogHeader>

        {/* Contact */}
        {complaint.customer_phone && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{complaint.customer_phone}</span>
            <Button asChild size="sm" variant="outline">
              <a href={`tel:${complaint.customer_phone}`}>
                <Phone className="mr-1.5 size-4" /> Call
              </a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={whatsappLink(complaint.customer_phone)} target="_blank" rel="noopener noreferrer">
                <MessageCircle className="mr-1.5 size-4" /> WhatsApp
              </a>
            </Button>
          </div>
        )}

        {/* Details */}
        <div className="space-y-3 rounded-lg border p-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Problem</p>
            <p className="whitespace-pre-wrap text-sm">{complaint.problem_note}</p>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">Technician</dt>
              <dd>{techName ?? "Not assigned yet"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Received via</dt>
              <dd>{complaint.channel ? COMPLAINT_CHANNEL_LABELS[complaint.channel] : "Not given"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Added by</dt>
              <dd>
                {complaint.created_by_name} ({COMPLAINT_ROLE_LABELS[complaint.created_by_role] ?? complaint.created_by_role})
                {complaint.import_batch_id ? " · imported" : ""}
              </dd>
            </div>
            {complaint.status === "resolved" && (
              <>
                <div>
                  <dt className="text-xs text-muted-foreground">Resolved on</dt>
                  <dd>
                    {complaint.resolved_at ? formatComplaintDate(toLocalDateKey(new Date(complaint.resolved_at))) : "Not recorded"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Resolved by</dt>
                  <dd>{complaint.resolved_by_name || "Not recorded"}</dd>
                </div>
              </>
            )}
          </dl>
          {complaint.status === "resolved" && complaint.resolution_note && (
            <p className="whitespace-pre-wrap rounded-md bg-muted px-3 py-2 text-sm">
              <span className="font-medium">What was done: </span>{complaint.resolution_note}
            </p>
          )}
          {complaint.remarks && (
            <div>
              <p className="text-xs text-muted-foreground">Earlier notes</p>
              <p className="whitespace-pre-wrap border-l-2 pl-3 text-sm text-muted-foreground">{complaint.remarks}</p>
            </div>
          )}
        </div>

        {/* Status actions */}
        <div className="flex flex-wrap gap-2">
          {isStaff && complaint.status !== "resolved" && (
            <Button size="sm" variant={complaint.technician_id ? "outline" : "default"} disabled={busy} onClick={() => onAssign(complaint)}>
              <UserCheck className="mr-1.5 size-4" />
              {complaint.technician_id ? "Reassign" : "Assign"}
            </Button>
          )}
          {canProgress && status === "assigned" && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onStart(complaint)}>
              {busy ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <Play className="mr-1.5 size-4" />}
              Start work
            </Button>
          )}
          {canProgress && (status === "assigned" || status === "in_progress") && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onResolve(complaint)}>
              <CheckCircle2 className="mr-1.5 size-4" />
              Resolve
            </Button>
          )}
          {isStaff && complaint.status === "resolved" && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReopen(complaint)}>
              <RotateCcw className="mr-1.5 size-4" />
              Reopen
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(complaint)}>
              <Pencil className="mr-1.5 size-4" />
              Edit
            </Button>
          )}
        </div>

        {/* Follow-up summary */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">Last follow-up</p>
            {historyLoading ? (
              <Skeleton className="mt-1 h-5 w-32" />
            ) : lastFollowup ? (
              <p className="text-sm font-medium">
                {FOLLOWUP_KIND_LABELS[lastFollowup.kind]} {agoLabel(lastFollowup.created_at, todayKey)} by {lastFollowup.created_by_name}
              </p>
            ) : (
              <p className="text-sm font-medium text-muted-foreground">No follow-up yet</p>
            )}
          </div>
          <div className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">Next follow-up</p>
            {complaint.status === "resolved" ? (
              <p className="text-sm font-medium text-muted-foreground">Not needed (resolved)</p>
            ) : dueState ? (
              <p className={`flex items-center gap-1.5 text-sm font-medium ${FOLLOWUP_DUE_CLASSES[dueState]}`}>
                <CalendarClock className="size-4" />
                {dueState === "upcoming" ? formatComplaintDate(complaint.next_followup_date) : dueLabel}
              </p>
            ) : (
              <p className="text-sm font-medium text-muted-foreground">Not planned</p>
            )}
          </div>
        </div>

        {/* Add follow-up */}
        {canFollowUp && (
          <form onSubmit={submit} className="space-y-3 rounded-lg border bg-muted/30 p-4">
            <p className="text-sm font-medium">Add follow-up</p>
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
              <div className="space-y-1.5">
                <Label htmlFor="followup-kind">Type</Label>
                <Select value={kind} onValueChange={(v) => setKind(v as FollowupManualKind)}>
                  <SelectTrigger id="followup-kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FOLLOWUP_MANUAL_KINDS.map((k) => (
                      <SelectItem key={k} value={k}>{FOLLOWUP_KIND_LABELS[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="followup-note">
                  What happened? <span className="text-red-500">*</span>
                </Label>
                <Textarea
                  id="followup-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Customer says water is fine now; check TDS on next visit"
                  rows={2}
                />
              </div>
            </div>
            {complaint.status !== "resolved" && (
              <div className="space-y-1.5">
                <Label htmlFor="followup-next">Next follow-up on (optional)</Label>
                <Input
                  id="followup-next"
                  type="date"
                  className="sm:w-52"
                  value={nextDate}
                  min={todayKey}
                  onChange={(e) => setNextDate(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Leave empty when no further follow-up is needed
                  {complaint.next_followup_date ? "; the planned date is then cleared." : "."}
                </p>
              </div>
            )}
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={!note.trim() || saving}>
                {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
                Save follow-up
              </Button>
            </div>
          </form>
        )}

        {/* History */}
        <div className="space-y-2">
          <p className="text-sm font-medium">History</p>
          {historyLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : historyError ? (
            <p className="text-sm text-destructive">Couldn&apos;t load the history. Close and open the complaint to try again.</p>
          ) : (
            <ol className="relative space-y-4 border-l pl-5">
              {entries.map((h) => {
                const Icon = KIND_ICONS[h.kind] ?? Eye
                const manual = MANUAL.has(h.kind)
                return (
                  <li key={h.id} className="relative">
                    <span
                      className={`absolute -left-[1.95rem] top-0 flex size-6 items-center justify-center rounded-full border bg-background ${
                        manual ? "text-primary" : "text-muted-foreground"
                      }`}
                    >
                      <Icon className="size-3.5" />
                    </span>
                    <p className="text-sm">
                      <span className="font-medium">{FOLLOWUP_KIND_LABELS[h.kind]}</span>
                      {h.note && <span className="whitespace-pre-wrap">: {h.note}</span>}
                    </p>
                    {h.next_followup_date && (
                      <p className="text-xs text-muted-foreground">Next follow-up set for {formatComplaintDate(h.next_followup_date)}</p>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {h.created_by_name} · {formatDateTime(h.created_at)}
                    </p>
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
