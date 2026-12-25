import { supabase } from "@/lib/supabase";

// Fired after a successful join so the waitlist card can show the place.
export const WAITLIST_JOINED_EVENT = "weavemotion:waitlist-joined";

export type WaitlistPlace = { queue_position: number; masked_email: string };

// Adds the signed-in account's email to the waitlist (every Weavemotion account
// is on it; joining again is harmless). Returns the place, or null when there
// is no session or the request failed.
export async function joinWaitlistNow(): Promise<WaitlistPlace | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("comfyTR_join_waitlist_account");
  const place = Array.isArray(data) ? data[0] : null;
  if (error || !place) return null;
  const result = { queue_position: Number(place.queue_position), masked_email: String(place.masked_email) };
  window.dispatchEvent(new CustomEvent<WaitlistPlace>(WAITLIST_JOINED_EVENT, { detail: result }));
  return result;
}
