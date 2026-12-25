"use client";

import Link from "next/link";
import { ChevronRight, CreditCard, Menu } from "lucide-react";
import type { Project } from "@/lib/studio-model";
import { useStudioStore } from "@/lib/studio-store";

export function WorkspaceHeader({
  project,
  userLabel,
  saveError,
}: {
  project: Project | undefined;
  userLabel: string;
  saveError: string;
}) {
  const route = useStudioStore((s) => s.route);
  const user = useStudioStore((s) => s.user);
  const wallet = useStudioStore((s) => s.wallet);
  const setDialog = useStudioStore((s) => s.setDialog);
  const setMobileNav = useStudioStore((s) => s.setMobileNav);

  return (
    <header className="topbar">
      <div className="breadcrumb">
        <button
          className="icon-button mobile-menu"
          aria-label="Open navigation"
          onClick={() => setMobileNav(true)}
        >
          <Menu size={20} />
        </button>
        <Link href="/studio">Workspace</Link>
        <ChevronRight size={14} />
        <Link
          href={
            route.view === "library"
              ? "/studio/library"
              : route.view === "voices"
                ? "/studio/voices"
                : route.view === "background-sounds"
                  ? "/studio/background-sounds"
                  : route.view === "ai-edits" || (route.view === "studio" && project?.kind === "ai_edit")
                    ? "/studio/ai-edits"
                    : route.view === "video-enhance" || (route.view === "studio" && project?.kind === "video_enhance")
                      ? "/studio/video-enhance"
                      : route.view === "describe" || (route.view === "studio" && project?.kind === "describe")
                        ? "/studio/describe"
                        : "/studio"
          }
        >
          {route.view === "library"
            ? "Reference library"
            : route.view === "voices"
              ? "Voices"
              : route.view === "background-sounds"
                ? "Background sounds"
                : route.view === "ai-edits" || (route.view === "studio" && project?.kind === "ai_edit")
                  ? "Edit Videos"
                  : route.view === "video-enhance" || (route.view === "studio" && project?.kind === "video_enhance")
                    ? "Enhance Videos"
                    : route.view === "describe" || (route.view === "studio" && project?.kind === "describe")
                      ? "Describe Videos"
                      : "Create Stories"}
        </Link>
        {project && (
          <>
            <ChevronRight size={14} />
            <strong>{project.title}</strong>
          </>
        )}
      </div>
      <div className="topbar-actions">
        <span className="save-indicator">
          <span />
          {saveError
            ? "Save needs attention"
            : "Projects saved to Supabase"}
        </span>
        {user && (
          <button
            className="top-wallet"
            type="button"
            onClick={() => setDialog("wallet")}
            aria-label={`Open wallet. Balance $${(wallet.balance_cents / 100).toFixed(2)}`}
          >
            <CreditCard size={14} aria-hidden="true" />
            <span>Balance ${(wallet.balance_cents / 100).toFixed(2)}</span>
          </button>
        )}
        <button
          className="top-avatar"
          onClick={() => setDialog(user ? "account" : "auth")}
          aria-label={user ? "Account settings" : "Sign in"}
        >
          {userLabel[0].toUpperCase()}
        </button>
      </div>
    </header>
  );
}
