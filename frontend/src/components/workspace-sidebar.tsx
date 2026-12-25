"use client";

import Link from "next/link";
import Image from "next/image";
import {
  ArrowUpRight,
  AudioLines,
  ChevronDown,
  CircleHelp,
  FileText,
  Film,
  ImageIcon,
  Leaf,
  LoaderCircle,
  Music2,
  Settings2,
  Sparkles,
} from "lucide-react";
import { studioUrl } from "@/lib/studio-route";
import type { StudioRoute } from "@/lib/studio-route";
import type { Project } from "@/lib/studio-model";
import type { ProjectSummary } from "@/lib/project-store";
import { useStudioStore } from "@/lib/studio-store";

export function WorkspaceSidebar({
  navRef,
  isMobile,
  userLabel,
  project,
  projectSummaries,
  navigate,
  openProject,
  createProject,
}: {
  navRef: React.RefObject<HTMLElement | null>;
  isMobile: boolean;
  userLabel: string;
  project: Project | undefined;
  projectSummaries: ProjectSummary[];
  navigate: (route: StudioRoute) => void;
  openProject: (p: ProjectSummary) => void;
  createProject: () => void;
}) {
  const mobileNav = useStudioStore((s) => s.mobileNav);
  const setMobileNav = useStudioStore((s) => s.setMobileNav);
  const route = useStudioStore((s) => s.route);
  const ready = useStudioStore((s) => s.ready);
  const user = useStudioStore((s) => s.user);
  const setDialog = useStudioStore((s) => s.setDialog);

  return (
    <>
      {mobileNav && (
        <button
          className="nav-scrim"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        ref={navRef}
        className={`sidebar ${mobileNav ? "open" : ""}`}
        inert={isMobile && !mobileNav}
        role={isMobile && mobileNav ? "dialog" : undefined}
        aria-modal={isMobile && mobileNav ? true : undefined}
        aria-label="Workspace navigation"
      >
        <Link
          className="brand"
          href="/"
          aria-label="Return to the Weavemotion landing page"
        >
          <Image
            className="brand-mark"
            src="/brand/weavemotion-mark.png"
            alt=""
            width={32}
            height={35}
            priority
          />
          <span>
            Weave<span className="brand-tr">motion</span>
          </span>
        </Link>

        <div className="workspace-switch">
          <span className="workspace-avatar">{userLabel[0].toUpperCase()}</span>
          <div>
            <strong>{userLabel}</strong>
            <span>Personal studio</span>
          </div>
          <ChevronDown size={14} aria-hidden="true" />
        </div>
        <span className="nav-caption">MOTION STUDIO</span>
        <nav aria-label="Main navigation">
          <a
            href={studioUrl({ view: "projects" })}
            className={`nav-item nav-primary ${route.view === "projects" || route.view === "studio" ? "active" : ""}`}
            onClick={(event) => {
              if (
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate({ view: "projects" });
              }
            }}
          >
            <Film size={21} />
            <span>Projects</span>
            {!ready ? (
              <span
                className="nav-loading"
                role="status"
                aria-label="Loading projects"
              >
                <LoaderCircle size={15} className="spin" aria-hidden="true" />
              </span>
            ) : (
              <span className="nav-count">{projectSummaries.length}</span>
            )}
          </a>
        </nav>
        <span className="nav-caption">RESOURCES</span>
        <nav aria-label="Resources">
          <a
            href={studioUrl({ view: "library" })}
            className={`nav-item ${route.view === "library" ? "active" : ""}`}
            onClick={(event) => {
              if (
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate({ view: "library" });
              }
            }}
          >
            <ImageIcon size={19} />
            <span>Reference library</span>
          </a>
        </nav>
        <div className="recent-nav">
          <span className="nav-caption">RECENT PROJECTS</span>
          {projectSummaries.slice(0, 4).map((p) => (
            <a
              key={p.id}
              href={studioUrl({ view: "studio", projectId: p.id })}
              title={p.title}
              className={`recent-item ${project?.id === p.id && route.view === "studio" ? "selected" : ""}`}
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  openProject(p);
                }
              }}
            >
              <span className="project-dot" />
              <span>{p.title}</span>
            </a>
          ))}
        </div>
        <div className="sidebar-bottom">
          <div className="inspiration-note">
            <Leaf size={21} strokeWidth={1.5} />
            <strong>Ideas deserve to move.</strong>
            <p>
              A brief, a render, a video.
              <br />
              Let&apos;s bring yours to life.
            </p>
            <button onClick={createProject}>
              Start something new <ArrowUpRight size={14} />
            </button>
          </div>
          <a className="nav-item" href="/guide" target="_blank" rel="noopener noreferrer">
            <CircleHelp size={18} />
            <span>A little guidance</span>
            <ArrowUpRight size={14} />
          </a>
          <button
            className="account-row"
            onClick={() => setDialog(user ? "account" : "auth")}
          >
            <span className="account-avatar">
              {user ? userLabel.slice(0, 2).toUpperCase() : "Y"}
            </span>
            <div>
              <strong>{user ? userLabel : "Make yourself at home"}</strong>
              <span>
                {user ? "Account settings" : "Sign in to your account"}
              </span>
            </div>
            <Settings2 size={17} />
          </button>
        </div>
      </aside>
    </>
  );
}
