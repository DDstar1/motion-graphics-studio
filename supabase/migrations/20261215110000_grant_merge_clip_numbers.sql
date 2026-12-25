-- 20261214090000 added merge_clip_numbers without letting signed-in customers
-- update it. Postgres then refused every project save that turned clip numbers
-- off, which the app reported as an expired session and a failed merge.
-- Row-level security still limits updates to the customer's own projects.
grant update (merge_clip_numbers) on public."comfyTR_projects" to authenticated;
