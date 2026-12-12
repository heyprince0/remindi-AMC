-- Plan notifications are only sent before and after the plan ends.
-- Remove the "payment received / plan active" notification.
-- (Reverted straight away by 20261212122428_restore_plan_renewed_notification.)
drop trigger if exists notif_subscription_changed on public.subscriptions;
drop function if exists public.notif_on_subscription();

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'service_due_tomorrow', 'service_due_today', 'service_overdue',
  'contract_expiring_7d', 'contract_expiring_1d', 'booking_new',
  'job_assigned', 'job_upcoming', 'schedule_today', 'job_rescheduled',
  'job_cancelled', 'booking_assigned',
  'plan_trial_ending', 'plan_expiring', 'plan_expired',
  'test'
));
