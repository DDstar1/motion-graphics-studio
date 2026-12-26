"use client";

import { ChevronRight, CreditCard, Menu } from "lucide-react";
import type { Project } from "@/lib/studio-model";
import { studioUrl, type StudioRoute } from "@/lib/studio-route";
import { useStudioStore } from "@/lib/studio-store";

export function WorkspaceHeader({
  project,
  userLabel,
  saveError,
  navigate,
}: {
  project: Project | undefined;
  userLabel: string;
  saveError: string;
  navigate: (route: StudioRoute) => void;
}) {
  const route = useStudioStore((s) => s.route);
  const user = useStudioStore((s) => s.user);
  const wallet = useStudioStore((s) => s.wallet);
  const setDialog = useStudioStore((s) => s.setDialog);
  const setMobileNav = useStudioStore((s) => s.setMobileNav);

  const parentRoute: StudioRoute = { view: "projects" };
  const parentLabel = "Motion Studio";

  function handleNav(target: StudioRoute) {
    return (event: React.MouseEvent) => {
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        !event.altKey
      ) {
        event.preventDefault();
        navigate(target);
      }
    };
  }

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
        <a
          href={studioUrl({ view: "projects" })}
          onClick={handleNav({ view: "projects" })}
        >
          Workspace
        </a>
        <ChevronRight size={14} />
        <a href={studioUrl(parentRoute)} onClick={handleNav(parentRoute)}>
          {parentLabel}
        </a>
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
            : user
              ? "Changes sync automatically"
              : "Sign in to save your work"}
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
