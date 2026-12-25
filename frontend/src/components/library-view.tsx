"use client";

import { ImageIcon, LoaderCircle, Plus } from "lucide-react";
import type { Project } from "@/lib/studio-model";
import type { StudioRoute } from "@/lib/studio-route";
import { useStudioStore } from "@/lib/studio-store";

export function LibraryView({
  project,
  libraryPending,
  navigate,
  renderLibraryControls,
  renderReferenceGrid,
}: {
  project: Project | null;
  libraryPending: boolean;
  navigate: (route: StudioRoute) => void;
  renderLibraryControls: () => React.ReactNode;
  renderReferenceGrid: (selection: boolean) => React.ReactNode;
}) {
  const user = useStudioStore((s) => s.user);
  const references = useStudioStore((s) => s.references);
  const setDialog = useStudioStore((s) => s.setDialog);

  return (
    <>
      <div className="library-heading">
        <div>
          <span className="eyebrow">
            THE BUILDING BLOCKS OF YOUR WORLD
          </span>
          <h1>Your reference library.</h1>
          <p>
            Familiar faces. Faraway places. A collection of things that
            make your stories yours.
          </p>
        </div>
        <button
          className="button primary"
          onClick={() => setDialog(user ? "upload" : "auth")}
        >
          <Plus size={17} /> Upload image
        </button>
      </div>
      <div className="library-info">
        <span className="library-info-icon">
          <ImageIcon size={22} />
        </span>
        <div>
          <strong>Collect once. Create again and again.</strong>
          <p>
            Your uploaded references live in your account and can be
            used across projects. Images are public by link.
          </p>
        </div>
        <span className="badge neutral">
          {libraryPending
            ? "Loading references"
            : `${references.filter((r) => !r.sample).length} account references`}
        </span>
      </div>
      {renderLibraryControls()}
      {project && (
        <div className="library-project-selection" role="status">
          <span>Adding references to</span>
          <strong>{project.title}</strong>
          <button
            className="text-button"
            onClick={() =>
              navigate({
                view: "studio",
                projectId: project.id,
                tab: "clips",
              })
            }
          >
            Done
          </button>
        </div>
      )}
      {libraryPending ? (
        <div className="collection-loading">
          <LoaderCircle size={22} className="spin" aria-hidden="true" />
          Loading your references…
        </div>
      ) : (
        renderReferenceGrid(Boolean(project))
      )}
    </>
  );
}
