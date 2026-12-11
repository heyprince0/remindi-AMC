-- Complaint edits are recorded in the history as kind 'edited'.
alter table public.complaint_followups drop constraint complaint_followups_kind_check;
alter table public.complaint_followups add constraint complaint_followups_kind_check
  check (kind in ('call', 'whatsapp', 'visit', 'note', 'created', 'assigned', 'started', 'resolved', 'reopened', 'edited'));
