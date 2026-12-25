begin;

-- The fixed rate is not sensitive. Authenticated render and admin requests need
-- to read it; only Supabase operators/service_role can change it.
create policy "Authenticated users can read the fixed render price"
on public."comfyTR_pricing_settings"
for select
to authenticated
using (true);

commit;