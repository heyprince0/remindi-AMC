// Shared types and helpers for customer complaints (table `complaints`).
// Used by the Complaints page and by the customer, service and technician
// history lists that show complaints next to service records.

export type ComplaintStatus = 'not_assigned' | 'assigned' | 'in_progress' | 'resolved'

export type ComplaintRaisedByRole = 'owner' | 'admin' | 'member' | 'technician'

export type ComplaintChannel = 'whatsapp' | 'call' | 'mail' | 'in_person' | 'other'

export type Complaint = {
  id: string
  org_id: string
  customer_id: string | null
  customer_name: string
  customer_phone: string | null
  /** Person who reported it (e.g. "HR", "Rahul sinde"); the customer is the company/site. */
  contact_name: string | null
  /** Day the customer complained (YYYY-MM-DD). */
  complaint_date: string
  channel: ComplaintChannel | null
  problem_note: string
  /** Free follow-up notes. */
  remarks: string | null
  import_batch_id: string | null
  status: ComplaintStatus
  technician_id: string | null
  assigned_at: string | null
  resolved_at: string | null
  /** Name of whoever marked it resolved (or "Resolved By" from an import). */
  resolved_by_name: string | null
  resolution_note: string | null
  created_by: string | null
  created_by_name: string
  created_by_role: ComplaintRaisedByRole
  raised_by_technician_id: string | null
  created_at: string
  /** Next planned follow-up (YYYY-MM-DD); cleared when resolved. */
  next_followup_date: string | null
}

/** Entries staff add by hand. */
export type FollowupManualKind = 'call' | 'whatsapp' | 'visit' | 'note'
/** Steps the app records by itself. */
export type FollowupAutoKind = 'created' | 'assigned' | 'started' | 'resolved' | 'reopened' | 'edited'
export type FollowupKind = FollowupManualKind | FollowupAutoKind

/** One line of a complaint's history (table `complaint_followups`). Never edited. */
export type ComplaintFollowup = {
  id: string
  org_id: string
  complaint_id: string
  kind: FollowupKind
  note: string | null
  next_followup_date: string | null
  created_by: string | null
  created_by_name: string
  created_at: string
}

export const FOLLOWUP_MANUAL_KINDS: FollowupManualKind[] = ['call', 'whatsapp', 'visit', 'note']

export const FOLLOWUP_KIND_LABELS: Record<FollowupKind, string> = {
  call: 'Called',
  whatsapp: 'WhatsApp',
  visit: 'Site visit',
  note: 'Note',
  created: 'Complaint added',
  assigned: 'Assigned',
  started: 'Work started',
  resolved: 'Resolved',
  reopened: 'Reopened',
  edited: 'Edited',
}

export type FollowupDueState = 'late' | 'today' | 'upcoming'

/** Where an open complaint's next follow-up stands; null when resolved or none planned. */
export function followupDueState(
  c: Pick<Complaint, 'status' | 'next_followup_date'>,
  todayKey: string = toLocalDateKey(new Date())
): FollowupDueState | null {
  if (c.status === 'resolved' || !c.next_followup_date) return null
  if (c.next_followup_date < todayKey) return 'late'
  if (c.next_followup_date === todayKey) return 'today'
  return 'upcoming'
}

/** Whole days from one YYYY-MM-DD key to another (negative when `to` is earlier). */
export function daysBetweenKeys(fromKey: string, toKey: string): number {
  const [y1, m1, d1] = fromKey.split('-').map(Number)
  const [y2, m2, d2] = toKey.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000)
}

/** "Follow-up due today", "Follow-up late by 3 days", "Next follow-up 14 Dec 2026". */
export function followupDueLabel(c: Pick<Complaint, 'status' | 'next_followup_date'>, todayKey = toLocalDateKey(new Date())): string | null {
  const state = followupDueState(c, todayKey)
  if (!state) return null
  if (state === 'today') return 'Follow-up due today'
  if (state === 'late') {
    const days = daysBetweenKeys(c.next_followup_date!, todayKey)
    return `Follow-up late by ${days} day${days === 1 ? '' : 's'}`
  }
  return `Next follow-up ${formatComplaintDate(c.next_followup_date)}`
}

export const FOLLOWUP_DUE_CLASSES: Record<FollowupDueState, string> = {
  late: 'text-red-600 dark:text-red-400',
  today: 'text-amber-600 dark:text-amber-400',
  upcoming: 'text-muted-foreground',
}

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  not_assigned: 'Not assigned yet',
  assigned: 'Assigned',
  in_progress: 'In progress',
  resolved: 'Resolved',
}

export const COMPLAINT_STATUS_CLASSES: Record<ComplaintStatus, string> = {
  not_assigned: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900',
  assigned: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-200 dark:border-blue-900',
  in_progress: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/40 dark:text-violet-200 dark:border-violet-900',
  resolved: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-900',
}

export const COMPLAINT_CHANNEL_LABELS: Record<ComplaintChannel, string> = {
  whatsapp: 'WhatsApp',
  call: 'Call',
  mail: 'Mail',
  in_person: 'In person',
  other: 'Other',
}

export const COMPLAINT_ROLE_LABELS: Record<ComplaintRaisedByRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  technician: 'Technician',
}

/**
 * The status to show. An open complaint whose technician was removed reads
 * "Not assigned yet" again, whatever its stored status says.
 */
export function complaintDisplayStatus(c: Pick<Complaint, 'status' | 'technician_id'>): ComplaintStatus {
  if (c.status !== 'resolved' && !c.technician_id) return 'not_assigned'
  return c.status
}

/** Date a complaint sits at in history lists: resolved date, else the day the customer complained (YYYY-MM-DD). */
export function complaintHistoryDate(c: Pick<Complaint, 'resolved_at' | 'complaint_date'>): string {
  return c.resolved_at ? toLocalDateKey(new Date(c.resolved_at)) : c.complaint_date
}

/** YYYY-MM-DD in the browser's local time. */
export function toLocalDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "05 Dec 2026" from a YYYY-MM-DD key (no time-zone shift). */
export function formatComplaintDate(key: string | null | undefined): string {
  if (!key) return '—'
  const [y, m, d] = key.split('T')[0].split('-').map(Number)
  if (!y || !m || !d) return key
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Short title for history lists. */
export function complaintHistoryTitle(c: Pick<Complaint, 'problem_note'>): string {
  const note = c.problem_note.trim().replace(/\s+/g, ' ')
  return `Complaint: ${note.length > 60 ? `${note.slice(0, 57)}…` : note}`
}

/** Notes text for history lists: problem, who raised it, and the resolution if any. */
export function complaintHistoryNotes(c: Complaint): string {
  const raisedBy = `${c.created_by_name} (${COMPLAINT_ROLE_LABELS[c.created_by_role] ?? c.created_by_role})`
  const parts = [`Problem: ${c.problem_note}`]
  if (c.contact_name) parts.push(`Contact: ${c.contact_name}`)
  parts.push(`Raised by ${raisedBy}${c.channel ? ` via ${COMPLAINT_CHANNEL_LABELS[c.channel]}` : ''}`)
  parts.push(`Status: ${COMPLAINT_STATUS_LABELS[complaintDisplayStatus(c)]}`)
  if (c.resolved_by_name) parts.push(`Resolved by ${c.resolved_by_name}`)
  if (c.resolution_note) parts.push(`Resolution: ${c.resolution_note}`)
  if (c.remarks) parts.push(`Remarks: ${c.remarks}`)
  return parts.join('\n')
}

/** wa.me link; wa.me needs the country code, so 10-digit numbers are taken as Indian. */
export function whatsappLink(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const full = digits.length === 10 ? `91${digits}` : digits
  return `https://wa.me/${full}`
}

/** Left border colour of a complaint card on phones: a late or due follow-up wins over the status. */
export const COMPLAINT_CARD_BORDER: Record<ComplaintStatus, string> = {
  not_assigned: 'border-l-[3px] border-l-amber-500',
  assigned: 'border-l-[3px] border-l-blue-500',
  in_progress: 'border-l-[3px] border-l-violet-500',
  resolved: 'border-l-[3px] border-l-alert-success',
}
