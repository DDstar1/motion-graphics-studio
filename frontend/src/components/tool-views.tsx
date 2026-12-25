"use client";

import { forwardRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from "framer-motion";
import {
  ArrowRight,
  FileText,
  Grid2X2,
  List,
  LoaderCircle,
  Scissors,
  Sparkles,
} from "lucide-react";
import { studioUrl } from "@/lib/studio-route";
import type { ProjectSummary } from "@/lib/project-store";
import type { ReferenceImage } from "@/lib/studio-model";
import { useStudioStore } from "@/lib/studio-store";
import { ProjectCardCover } from "./project-card-cover";
import { ToolVideoList, type ToolVideoListHandle } from "./tool-video-list";

function CollectionLoading({ kind }: { kind: string }) {
  return (
    <div className="collection-loading">
      <LoaderCircle size={22} className="spin" aria-hidden="true" />
      Loading your {kind}…
    </div>
  );
}

export function AiEditsView({
  userId,
  aiEditList,
  references,
  openProject,
}: {
  userId: string | null;
  aiEditList: ProjectSummary[];
  references: ReferenceImage[];
  openProject: (p: ProjectSummary) => void;
}) {
  const ready = useStudioStore((s) => s.ready);
  const setDialog = useStudioStore((s) => s.setDialog);
  const user = useStudioStore((s) => s.user);
  const reduceMotion = useReducedMotion();

  const [listView, setListView] = useState(false);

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
      <div className="create-banner ai-edit-banner">
        <div>
          <span className="eyebrow">AI VIDEO EDITING</span>
          <h2>Transform any moment.</h2>
          <p>
            Upload a video, mark the sections you want to change, and
            describe what they should become.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              className="button primary"
              onClick={() => {
                if (!user) { setDialog("auth"); return; }
                setDialog("ai-edit");
              }}
            >
              <Scissors size={16} /> New AI Edit <ArrowRight size={16} />
            </button>
          </div>
        </div>
        <div className="banner-art ai-edit-art" aria-hidden="true">
          <div className="ai-edit-icon-stack">
            <Scissors size={48} />
          </div>
        </div>
      </div>
      <div className="section-heading projects-list-heading">
        <div>
          <h2>
            Your AI Edits{" "}
            <span className="count-inline">
              {ready ? aiEditList.length : "…"}
            </span>
          </h2>
        </div>
        <div className="view-switch">
          <button
            className={!listView ? "active" : ""}
            aria-label="Grid view"
            aria-pressed={!listView}
            onClick={() => setListView(false)}
          >
            <Grid2X2 size={16} />
          </button>
          <button
            className={listView ? "active" : ""}
            aria-label="List view"
            aria-pressed={listView}
            onClick={() => setListView(true)}
          >
            <List size={16} />
          </button>
        </div>
      </div>
      {userId && !ready ? (
        <CollectionLoading kind="projects" />
      ) : aiEditList.length ? (
        <motion.div
          className={`project-grid ${listView ? "list-view" : ""}`}
          layout={!reduceMotion}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <AnimatePresence initial={false} mode="popLayout">
            {aiEditList.map((p) => {
              const cover = projectCardImage(p);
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
                      {cover || p.coverVideoUrl ? (
                        <ProjectCardCover
                          image={cover}
                          video={p.coverVideoUrl}
                          title={p.title}
                        />
                      ) : (
                        <div className="ai-edit-card-empty">
                          <Scissors size={28} />
                          <span>No video uploaded</span>
                        </div>
                      )}
                    </div>
                    <div className="project-card-info">
                      <h3>{p.title}</h3>
                      <span className="ai-edit-card-meta">
                        {new Date(p.updatedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </a>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </motion.div>
      ) : (
        <p className="ai-edits-empty">
          No AI Edit projects yet. Upload a video to get started.
        </p>
      )}
    </>
  );
}

export const EnhanceView = forwardRef<ToolVideoListHandle>(
  function EnhanceView(_props, ref) {
    const user = useStudioStore((s) => s.user);
    const userId = useStudioStore((s) => s.userId);
    const ready = useStudioStore((s) => s.ready);
    const setDialog = useStudioStore((s) => s.setDialog);

    return (
      <>
        <div className="create-banner enhance-banner">
          <div>
            <span className="eyebrow">ENHANCE</span>
            <h2>Sharpen your footage.</h2>
            <p>
              Upload a video and get a higher-resolution version —
              clearer, sharper, same style.
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                className="button primary"
                onClick={() => {
                  if (!user) { setDialog("auth"); return; }
                  (ref as React.RefObject<ToolVideoListHandle | null>)?.current?.triggerUpload();
                }}
              >
                <Sparkles size={16} /> Upload Video <ArrowRight size={16} />
              </button>
            </div>
          </div>
          <div className="banner-art enhance-art" aria-hidden="true">
            <div className="enhance-icon-stack">
              <Sparkles size={48} />
            </div>
          </div>
        </div>
        <div className="section-heading projects-list-heading">
          <div>
            <h2>Your Enhancements</h2>
          </div>
        </div>
        <ToolVideoList ref={ref} kind="video_enhance" userId={userId} ready={ready} />
      </>
    );
  },
);

export const DescribeView = forwardRef<ToolVideoListHandle>(
  function DescribeView(_props, ref) {
    const user = useStudioStore((s) => s.user);
    const userId = useStudioStore((s) => s.userId);
    const ready = useStudioStore((s) => s.ready);
    const setDialog = useStudioStore((s) => s.setDialog);

    return (
      <>
        <div className="create-banner describe-banner">
          <div>
            <span className="eyebrow">DESCRIBE</span>
            <h2>Understand what's in your video.</h2>
            <p>
              Upload a clip and get a detailed description plus a
              transcript of everything spoken.
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                className="button primary"
                onClick={() => {
                  if (!user) { setDialog("auth"); return; }
                  (ref as React.RefObject<ToolVideoListHandle | null>)?.current?.triggerUpload();
                }}
              >
                <FileText size={16} /> Upload Video <ArrowRight size={16} />
              </button>
            </div>
          </div>
          <div className="banner-art describe-art" aria-hidden="true">
            <div className="describe-icon-stack">
              <FileText size={48} />
            </div>
          </div>
        </div>
        <div className="section-heading projects-list-heading">
          <div>
            <h2>Your Descriptions</h2>
          </div>
        </div>
        <ToolVideoList ref={ref} kind="describe" userId={userId} ready={ready} />
      </>
    );
  },
);
