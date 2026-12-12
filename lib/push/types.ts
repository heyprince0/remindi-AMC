// Notification types, shared by the settings UI, the history page and the server.
// Keep in step with the CHECK constraint on public.notifications.type.

// "plan" types are stored with audience 'business' but go to the owner, admins
// and every member (no opt-in needed), never to technicians.
export type NotificationAudience = "business" | "technician" | "plan" | "any"

export interface NotificationTypeInfo {
  type: string
  label: string
  description: string
  audience: NotificationAudience
}

export const NOTIFICATION_TYPES: NotificationTypeInfo[] = [
  // Business (owner, admins, members who opt in)
  { type: "service_due_tomorrow", audience: "business", label: "Service due tomorrow", description: "Contracts with a service visit tomorrow" },
  { type: "service_due_today", audience: "business", label: "Service due today", description: "Contracts with a service visit today" },
  { type: "service_overdue", audience: "business", label: "Overdue services", description: "1, 3 and 7 days after a missed service date" },
  { type: "contract_expiring_7d", audience: "business", label: "Contract ending in 7 days", description: "A week before a contract ends" },
  { type: "contract_expiring_1d", audience: "business", label: "Contract ending tomorrow", description: "The day before a contract ends" },
  { type: "booking_new", audience: "business", label: "New service bookings", description: "When someone else adds a complaint / booking" },
  // Plan and billing (owner, admins and members)
  { type: "plan_trial_ending", audience: "plan", label: "Free trial ending", description: "3 days and 1 day before your trial ends" },
  { type: "plan_expiring", audience: "plan", label: "Plan ending soon", description: "7, 3 and 1 day before your plan ends" },
  { type: "plan_expired", audience: "plan", label: "Plan expired", description: "The day after it ends, when it turns read-only, and when it locks" },
  { type: "plan_renewed", audience: "plan", label: "Payment received", description: "When your plan is activated, renewed or changed" },
  // Technician
  { type: "job_assigned", audience: "technician", label: "New service assigned", description: "When a service or job is assigned to you" },
  { type: "booking_assigned", audience: "technician", label: "New booking assigned", description: "When a customer booking is assigned to you" },
  { type: "schedule_today", audience: "technician", label: "Today's schedule", description: "Each morning, your visits for today" },
  { type: "job_upcoming", audience: "technician", label: "Upcoming service", description: "Each morning, your visits for tomorrow" },
  { type: "job_rescheduled", audience: "technician", label: "Service rescheduled", description: "When the date of your service changes" },
  { type: "job_cancelled", audience: "technician", label: "Service cancelled", description: "When your service is cancelled or reassigned" },
  // Both
  { type: "test", audience: "any", label: "Test notification", description: "Sent from Settings" },
]

export const NOTIFICATION_TYPE_MAP: Record<string, NotificationTypeInfo> = Object.fromEntries(
  NOTIFICATION_TYPES.map((t) => [t.type, t])
)

export type NotificationStatus =
  | "pending"
  | "sending"
  | "sent"
  | "partial"
  | "failed"
  | "no_device"
  | "expired"

export const STATUS_LABELS: Record<NotificationStatus, string> = {
  pending: "Queued",
  sending: "Sending",
  sent: "Delivered",
  partial: "Delivered to some devices",
  failed: "Failed",
  no_device: "No device turned on",
  expired: "Not sent (too late)",
}

export interface NotificationRow {
  id: string
  type: string
  audience: NotificationAudience
  title: string
  body: string
  url: string
  status: NotificationStatus
  last_error: string | null
  devices_sent: number
  devices_failed: number
  sent_at: string | null
  read_at: string | null
  created_at: string
}
