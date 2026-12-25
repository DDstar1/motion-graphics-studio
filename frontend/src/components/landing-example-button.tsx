"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AuthForm } from "./studio-forms";

type ExampleSlug = string;

export default function LandingExampleButton({
  slug,
  className,
  children,
}: {
  slug: ExampleSlug;
  className?: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (active) setUser(data.user);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setUser(session?.user ?? null);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  async function openExample() {
    if (!supabase) {
      setError("Account connection is not configured for this deployment.");
      return;
    }
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) {
      setOpen(true);
      return;
    }
    setOpening(true);
    setError("");
    try {
      const response = await fetch("/api/showcase/open", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ slug }),
      });
      const result = await response.json() as { projectId?: string; error?: string };
      if (!response.ok || !result.projectId) throw new Error(result.error ?? "This example could not be opened.");
      router.push(`/studio/projects/${result.projectId}?tab=clips`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "This example could not be opened.");
      setOpening(false);
    }
  }

  return (
    <>
      <button type="button" data-loading-feedback="off" className={className} onClick={() => { if (user) void openExample(); else setOpen(true); }} disabled={opening}>
        {opening ? <><LoaderCircle size={16} className="spin" /> Opening example</> : children ?? <>Open studio <ArrowRight size={16} /></>}
      </button>
      {error && <p className="landing-example-error" role="alert">{error}</p>}
      {open && <AuthForm defaultMode="signup" onClose={() => setOpen(false)} onSuccess={() => { setOpen(false); void openExample(); }} />}
    </>
  );
}
