-- "Technicians can update own linked_user_id" was USING (true) WITH CHECK (true):
-- any signed-in user could update any technician row in any organisation.
drop policy if exists "Technicians can update own linked_user_id" on public.technicians;

-- Self-linking stays possible, but only to an unlinked technician in an
-- organisation the user already belongs to (the invite flow creates the
-- membership first, then links).
drop policy if exists "Technicians can link their own profile" on public.technicians;
create policy "Technicians can link their own profile" on public.technicians
  for update
  using (
    (linked_user_id = auth.uid() or linked_user_id is null)
    and org_id in (select public.get_user_org_ids())
  )
  with check (
    linked_user_id = auth.uid()
    and org_id in (select public.get_user_org_ids())
  );
