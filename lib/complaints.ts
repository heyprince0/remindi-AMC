// Shared types and helpers for customer complaints (table `complaints`).
// Used by the Complaints page and by the customer, service and technician
// history lists that show complaints next to service records.

export type ComplaintStatus = 'not_assigned' | 'assigned' | 'in_progress' | 'resolved'

export type ComplaintRaisedByRole = 'owner' | 'admin' | 'member' | 'technician'

export type Complaint = {
  id: string
  org_id: string
  customer_id: string | null
  customer_name: string
  customer_phone: string | null
  problem_note: string
  status: ComplaintStatus
  technician_id: string | null
  assigned_at: string | null
  resolved_at: string | null
  resolution_note: string | null
  created_by: string | null
  created_by_name: string
  created_by_role: ComplaintRaisedByRole
  raised_by_technician_id: string | null
  created_at: string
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

/** Date a complaint sits at in history lists: resolved date, else the day it was raised (YYYY-MM-DD). */
export function complaintHistoryDate(c: Pick<Complaint, 'resolved_at' | 'created_at'>): string {
  return (c.resolved_at || c.created_at).split('T')[0]
}

/** Short title for history lists. */
export function complaintHistoryTitle(c: Pick<Complaint, 'problem_note'>): string {
  const note = c.problem_note.trim().replace(/\s+/g, ' ')
  return `Complaint: ${note.length > 60 ? `${note.slice(0, 57)}…` : note}`
}

/** Notes text for history lists: problem, who raised it, and the resolution if any. */
export function complaintHistoryNotes(c: Complaint): string {
  const raisedBy = `${c.created_by_name} (${COMPLAINT_ROLE_LABELS[c.created_by_role] ?? c.created_by_role})`
  const parts = [
    `Problem: ${c.problem_note}`,
    `Raised by ${raisedBy}`,
    `Status: ${COMPLAINT_STATUS_LABELS[complaintDisplayStatus(c)]}`,
  ]
  if (c.resolution_note) parts.push(`Resolution: ${c.resolution_note}`)
  return parts.join('\n')
}
