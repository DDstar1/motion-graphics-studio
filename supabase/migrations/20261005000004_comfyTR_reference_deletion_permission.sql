-- Account owners already have an RLS delete policy for their library records.
-- Grant the table-level delete privilege so that policy can take effect.
begin;
grant delete on public."comfyTR_reference_images" to authenticated;
commit;