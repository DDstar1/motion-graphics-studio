"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Grid2X2,
  List,
  LoaderCircle,
  Monitor,
  Plus,
  Search,
  Settings2,
  Smartphone,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { studioUrl } from "@/lib/studio-route";
import { type ReferenceImage } from "@/lib/studio-model";
import type { ProjectSummary } from "@/lib/project-store";
import { useStudioStore } from "@/lib/studio-store";
import { ProjectCardCover } from "./project-card-cover";

function CollectionLoading({ kind }: { kind: "projects" | "references" }) {
  return (
    <div className="collection-loading">
      <LoaderCircle size={22} className="spin" aria-hidden="true" />
      Loading your {kind}…
    </div>
  );
}

function formatProjectDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

export function ProjectsView({
  userId,
  projectSummaries,
  references,
  storyProjectId,
  storyRun,
  storyRunStarting,
  openingSettingsProjectId,
  renderStateFor,
  isRendering,
  openProject,
  openQuickSettings,
  createProject,
}: {
  userId: string | null;
  projectSummaries: ProjectSummary[];
  references: ReferenceImage[];
  storyProjectId: string | undefined;
  storyRun: { status: string } | null;
  storyRunStarting: boolean;
  openingSettingsProjectId: string | null;
  renderStateFor: (clipId: string) => { status: string } | undefined;
  isRendering: (clipId: string) => boolean;
  openProject: (p: ProjectSummary) => void;
  openQuickSettings: (p: ProjectSummary) => void;
  createProject: () => void;
}) {
  const ready = useStudioStore((s) => s.ready);
  const wallet = useStudioStore((s) => s.wallet);
  const projects = useStudioStore((s) => s.projects);
  const setDialog = useStudioStore((s) => s.setDialog);
  const reduceMotion = useReducedMotion();

  const [listView, setListView] = useState(false);
  const [filter, setFilter] = useState("Your projects");
  const [query, setQuery] = useState("");

  const projectList = projectSummaries.filter(
    (p) =>
      !p.draftOnly &&
      p.kind !== "ai_edit" &&
      p.kind !== "video_enhance" &&
      p.kind !== "describe" &&
      p.title.toLowerCase().includes(query.toLowerCase()) &&
      (filter === "Examples"
        ? p.sample || p.example
        : !(p.sample || p.example)),
  );

  const projectCardImage = (summary: ProjectSummary) =>
    summary.image ||
    references.find(
      (reference) =>
        Boolean(reference.url) && summary.referenceIds.includes(reference.id),
    )?.url ||
    "";

  const cardGridMotion = reduceMotion
    ? {}
    : {
        initial: { scale: 0.96, opacity: 0 },
        animate: { scale: 1, opacity: 1 },
        exit: { scale: 0.96, opacity: 0 },
        transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const },
      };

  return (
    <>
      <div className="create-banner">
        <div>
          <span className="eyebrow">YOUR CREATIVE WORKSPACE</span>
          <h2>Your next idea. In motion.</h2>
          <p>
            Start with a brief. Add your references, review the scenes, and
            render a video that feels like your brand.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button className="button primary" onClick={createProject}>
              Create a new project <ArrowRight size={16} />
            </button>
          </div>
        </div>
        <div className="banner-art studio-banner-art" aria-hidden="true">
          <span>YOUR IDEA, AMPLIFIED.</span>
          <strong>
            <span>MAKE</span>
            <span>IT MOVE</span>
            <Sparkles size={30} />
          </strong>
          <small>BRIEF → PLAN → VIDEO</small>
        </div>
      </div>
      <div className="section-heading projects-list-heading">
        <div>
          <h2>
            Your projects{" "}
            <span className="count-inline">
              {ready ? projectList.length : "…"}
            </span>
          </h2>
          <p>Pick up where your imagination left off.</p>
        </div>
        <div className="view-switch">
          <button
            className={!listView ? "active" : ""}
            aria-label="Grid view"
            aria-pressed={!listView}
            onClick={() => setListView(false)}
          >
            <Grid2X2 size={17} />
          </button>
          <button
            className={listView ? "active" : ""}
            aria-label="List view"
            aria-pressed={listView}
            onClick={() => setListView(true)}
          >
            <List size={18} />
          </button>
        </div>
      </div>
      <div className="filter-toolbar">
        <div className="filter-chips surface-tabs project-filter-tabs">
          {["Your projects", "Examples"].map((f) => (
            <button
              key={f}
              className={filter === f ? "active" : ""}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="Search projects"
            placeholder="Search your projects…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery("")}>
              <X size={14} />
            </button>
          )}
        </label>
      </div>
      {userId && !ready ? (
        <CollectionLoading kind="projects" />
      ) : (
        <motion.div
          className={`project-grid ${listView ? "list-view" : ""}`}
          layout={!reduceMotion}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <AnimatePresence initial={false} mode="popLayout">
            {projectList.map((p) => {
              const cover = projectCardImage(p);
              const projectClips =
                projects.find((project) => project.id === p.id)?.clips ?? [];
              const activelyGenerating =
                p.activelyGenerating ||
                projectClips.some(
                  (clip) => renderStateFor(clip.id)?.status === "running",
                ) ||
                (p.id === storyProjectId &&
                  storyRun?.status === "running" &&
                  !storyRunStarting);
              const pendingGeneration =
                !activelyGenerating &&
                (p.generating ||
                  projectClips.some((clip) => isRendering(clip.id)) ||
                  (p.id === storyProjectId && storyRunStarting));
              const generating = activelyGenerating || pendingGeneration;
              return (
                <motion.div
                  className="project-card-wrap"
                  key={p.id}
                  layout={!reduceMotion}
                  {...cardGridMotion}
                >
                  <a
                    className="project-card"
                    href={studioUrl({
                      view: "studio",
                      projectId: p.id,
                    })}
                    onClick={(e) => {
                      if (
                        !e.ctrlKey &&
                        !e.metaKey &&
                        !e.shiftKey &&
                        !e.altKey
                      ) {
                        e.preventDefault();
                        openProject(p);
                      }
                    }}
                  >
                    <div className="project-card-image">
                      <ProjectCardCover
                        image={cover}
                        video={p.coverVideoUrl}
                        title={p.title}
                      />
                      <span
                        className={`image-badge${activelyGenerating ? " generating" : pendingGeneration ? " pending" : p.example && wallet.is_admin ? (p.examplePublished ? " published" : " unpublished") : ""}${!generating && p.allClipsGenerated && !(p.sample || p.example) ? " finished" : ""}`}
                        role={generating ? "status" : undefined}
                      >
                        {activelyGenerating ? (
                          <>
                            <LoaderCircle
                              size={12}
                              className="spin"
                              aria-hidden="true"
                            />{" "}
                            Generating
                          </>
                        ) : pendingGeneration ? (
                          <>
                            <LoaderCircle
                              size={12}
                              className="spin"
                              aria-hidden="true"
                            />{" "}
                            Pending
                          </>
                        ) : p.example && wallet.is_admin ? (
                          p.examplePublished ? (
                            "Published"
                          ) : (
                            "Unpublished"
                          )
                        ) : p.sample || p.example ? (
                          "Example project"
                        ) : p.allClipsGenerated ? (
                          "Finished"
                        ) : (
                          "Draft"
                        )}
                      </span>
                    </div>
                    <div className="project-card-info">
                      <h3>{p.title}</h3>
                      <div className="project-card-meta">
                        <span
                          className="project-card-ratio-icon"
                          title={p.ratio}
                        >
                          {p.ratio === "9:16" ? (
                            <Smartphone size={13} />
                          ) : p.ratio === "1:1" ? (
                            <Square size={13} />
                          ) : (
                            <Monitor size={13} />
                          )}
                        </span>
                        {p.clipCount ? (
                          <span className="project-card-duration">
                            {p.clipCount} {p.clipCount === 1 ? "clip" : "clips"}{" "}
                            · {formatProjectDuration(p.totalDuration ?? 0)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </a>
                  <button
                    className="project-card-settings"
                    aria-label={
                      openingSettingsProjectId === p.id
                        ? `Opening project settings for ${p.title}`
                        : `Project settings for ${p.title}`
                    }
                    title={
                      openingSettingsProjectId === p.id
                        ? "Opening project settings…"
                        : "Project settings"
                    }
                    disabled={openingSettingsProjectId !== null}
                    onClick={() => void openQuickSettings(p)}
                  >
                    {openingSettingsProjectId === p.id ? (
                      <LoaderCircle
                        size={16}
                        className="spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Settings2 size={16} />
                    )}
                  </button>
                </motion.div>
              );
            })}
            {wallet.is_admin && (
              <motion.button
                key="new-example-project"
                layout={!reduceMotion}
                {...cardGridMotion}
                className="new-project-card new-example-project-card"
                onClick={() => setDialog("new-example")}
              >
                <span>
                  <Sparkles size={26} />
                </span>
                <strong>Add example project.</strong>
                <p>Create a project you can publish to the site.</p>
              </motion.button>
            )}
            <motion.button
              key="new-project"
              layout={!reduceMotion}
              {...cardGridMotion}
              className="new-project-card"
              onClick={createProject}
            >
              <span>
                <Plus size={26} />
              </span>
              <strong>A blank canvas.</strong>
              <p>Start a motion graphics video.</p>
            </motion.button>
          </AnimatePresence>
        </motion.div>
      )}
      {ready && !projectList.length && (
        <p className="search-empty">
          {query.trim()
            ? "No projects match this search. Try another name or clear your search."
            : filter === "Examples"
              ? "No example projects are available yet. Start a new project to explore your own idea."
              : !userId
                ? "Sign in to create your first project and keep your work saved in your account."
                : "Your studio is ready. Create a new project to start with your first brief."}
        </p>
      )}
    </>
  );
}
