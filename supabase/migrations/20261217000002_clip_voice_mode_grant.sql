-- Browser saves persist the derived voice mode alongside the compiled prompt.
-- The trigger still owns the value; this grant only lets an authenticated
-- owner include the column in the same clip update without a 42501 failure.
grant update (voice_mode) on public."comfyTR_clips" to authenticated;
