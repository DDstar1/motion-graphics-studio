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
          aria-label="Return to the ClipWeave landing page"
        >
          <Image
            className="brand-mark"
            src="/brand/clipweave-mark.png"
            alt=""
            width={32}
            height={35}
            priority
          />
          <span>
            Clip<span className="brand-tr">Weave</span>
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
        <span className="nav-caption">VIDEO TOOLS</span>
        <nav aria-label="Main navigation">
          <a
            href={studioUrl({ view: "projects" })}
            className={`nav-item nav-primary ${route.view === "projects" || (route.view === "studio" && (!project || (project.kind !== "video_enhance" && project.kind !== "ai_edit" && project.kind !== "describe"))) ? "active" : ""}`}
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
            <span>Create Stories</span>
            {!ready ? (
              <span
                className="nav-loading"
                role="status"
                aria-label="Loading projects"
              >
                <LoaderCircle size={15} className="spin" aria-hidden="true" />
              </span>
            ) : (
              <span className="nav-count">{projectSummaries.filter((p) => p.kind !== "ai_edit" && p.kind !== "video_enhance" && p.kind !== "describe").length}</span>
            )}
          </a>
          <a
            href={studioUrl({ view: "video-enhance" })}
            className={`nav-item ${route.view === "video-enhance" || (route.view === "studio" && project?.kind === "video_enhance") ? "active" : ""}`}
            onClick={(event) => {
              if (
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate({ view: "video-enhance" });
              }
            }}
          >
            <Sparkles size={19} />
            <span>Enhance Videos</span>
            {ready && (
              <span className="nav-count">{projectSummaries.filter((p) => p.kind === "video_enhance").length}</span>
            )}
          </a>
          <a
            href={studioUrl({ view: "describe" })}
            className={`nav-item ${route.view === "describe" || (route.view === "studio" && project?.kind === "describe") ? "active" : ""}`}
            onClick={(event) => {
              if (
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate({ view: "describe" });
              }
            }}
          >
            <FileText size={19} />
            <span>Describe Videos</span>
            {ready && (
              <span className="nav-count">{projectSummaries.filter((p) => p.kind === "describe").length}</span>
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
          <a
            href={studioUrl({ view: "voices" })}
            className={`nav-item ${route.view === "voices" ? "active" : ""}`}
            onClick={(event) => {
              if (
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate({ view: "voices" });
              }
            }}
          >
            <AudioLines size={19} />
            <span>Voices</span>
          </a>
          <a
            href={studioUrl({ view: "background-sounds" })}
            className={`nav-item ${route.view === "background-sounds" ? "active" : ""}`}
            onClick={(event) => {
              if (
                !event.ctrlKey &&
                !event.metaKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate({ view: "background-sounds" });
              }
            }}
          >
            <Music2 size={19} />
            <span>Background sounds</span>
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
            <strong>Big stories start small.</strong>
            <p>
              A scene, a sentence, a spark.
              <br />
              Let's see where yours goes.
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
