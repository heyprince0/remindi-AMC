-- Who resolved a complaint (name at the time), shown in the details popup
-- and exported/imported as "Resolved By".
alter table public.complaints add column resolved_by_name text;

-- Resolved complaints: take the name from their latest "resolved" history entry
update public.complaints c
set resolved_by_name = f.created_by_name
from (
  select distinct on (complaint_id) complaint_id, created_by_name
  from public.complaint_followups
  where kind = 'resolved'
  order by complaint_id, created_at desc
) f
where f.complaint_id = c.id and c.status = 'resolved';
