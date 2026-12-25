"use client";
import { rebindProjectReferences } from "@/lib/reference-linking";

import type { User } from "@supabase/supabase-js";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Check,
  CircleAlert,
  Clapperboard,
  Copy,
  CreditCard,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Play,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import type { Clip, Project, ReferenceImage } from "@/lib/studio-model";
import type { ReferenceSuggestion } from "@/lib/reference-suggestions";
import type { StudioRoute } from "@/lib/studio-route";
import { chainIndexes, newProject } from "@/lib/studio-model";
import { useStudioStore } from "@/lib/studio-store";
import { supabase } from "@/lib/supabase";
import {
  AuthForm,
  NewProjectForm,
  UploadForm,
  VoiceReferenceForm,
} from "./studio-forms";
import { AiEditUploadForm } from "./ai-edit-studio";
import { GpuRentalControl } from "./gpu-rental-control";
import { WalletDialog } from "./wallet-dialog";
import { Modal, Photo } from "./ui";
import type { directorOutputSchema } from "@/lib/director-contract";

function CollectionLoading({ kind }: { kind: "projects" | "references" }) {
  return (
    <div className="collection-loading">
      <LoaderCircle size={22} className="spin" aria-hidden="true" />
      Loading your {kind}…
    </div>
  );
}

export interface WorkspaceDialogsProps {
  project: Project | undefined;
  clip: Clip | undefined;
  settingsProject: Project | null;
  userLabel: string;
  libraryPending: boolean;

  narrationConsent: { characters: number; credits: number } | null;
  answerNarrationConsent: (approved: boolean) => void;
  coldStartNotice: boolean;
  closeColdStartNotice: () => void;

  deleteBusy: boolean;
  settingsAction: "duplicate" | "publish" | "delete" | null;
  setSettingsAction: (action: "duplicate" | "publish" | "delete" | null) => void;

  splitProposal: {
    project: Project;
    targetId: string;
    clips: ReturnType<typeof directorOutputSchema.parse>["clips"];
    responseId?: string;
  } | null;

  continuityChange: { clipId: string; continuesPrevious: boolean } | null;
  setContinuityChange: (v: { clipId: string; continuesPrevious: boolean } | null) => void;
  regenerating: boolean;

  referenceSuggestion: ReferenceSuggestion | undefined;
  setReferenceSuggestion: (v: ReferenceSuggestion | undefined) => void;
  referenceUploadProjectId: string | null;
  setReferenceUploadProjectId: (v: string | null) => void;

  voiceReference: ReferenceImage | null;
  setVoiceReference: (v: ReferenceImage | null) => void;

  referenceSettings: ReferenceImage | null;
  setReferenceSettings: (v: ReferenceImage | null) => void;
  referenceDeleteBlock: { referenceId: string; projects: { id: string; title: string }[] } | null;
  setReferenceDeleteBlock: (v: { referenceId: string; projects: { id: string; title: string }[] } | null) => void;
  referenceDeleteError: string;
  setReferenceDeleteError: (v: string) => void;
  deletingReferenceId: string | null;

  previewingReferenceVoiceId: string | null;
  loadingReferenceVoiceId: string | null;

  preview: ReferenceImage | null;
  setPreview: (v: ReferenceImage | null | ((prev: ReferenceImage | null) => ReferenceImage | null)) => void;
  previewExpanded: boolean;
  setPreviewExpanded: (v: boolean | ((prev: boolean) => boolean)) => void;

  fullStorySelection: string[];
  setFullStorySelection: (v: string[] | ((prev: string[]) => string[])) => void;
  storyRunStarting: boolean;
  fullStoryBlockReason: string | false | undefined;
  readyStoryClips: Clip[];
  readyStoryIds: Set<string>;

  quickSettingsProject: Project | null;
  setQuickSettingsProject: (v: Project | null) => void;
  accountNotificationTarget: HTMLDivElement | null;
  setAccountNotificationTarget: (el: HTMLDivElement | null) => void;

  navigate: (route: StudioRoute) => void;
  uploadProjectReference: () => void;
  renderLibraryControls: () => React.ReactNode;
  renderReferenceGrid: (selection: boolean) => React.ReactNode;
  deleteProject: () => Promise<void>;
  dismissSplitProposal: () => Promise<void>;
  applySplitProposal: () => Promise<void>;
  createProject: (p: Project) => void;
  createExampleProject: (p: Project) => void;
  openProjectReferences: () => void;
  resolveReference: (name: string, image?: ReferenceImage) => void;
  modifyProject: (patch: Partial<Project>) => void;
  loadLibrary: () => Promise<void>;
  changeReferenceCategory: (ref: ReferenceImage, category: ReferenceImage["category"]) => Promise<void>;
  removeReferenceVoice: (ref: ReferenceImage) => Promise<void>;
  previewReferenceVoice: (ref: ReferenceImage) => Promise<void>;
  projectsUsingReference: (referenceId: string) => { id: string; title: string }[];
  deleteReference: (ref: ReferenceImage) => Promise<void>;
  duplicateProject: (source?: Project, openAfter?: boolean) => void;
  publishExampleProject: () => Promise<void>;
  regenerateClip: (target: Clip, continuesPrevious?: boolean) => Promise<void>;
  toggleFullStoryClip: (target: Clip, selected: boolean) => void;
  startSelectedStoryRun: (rentalId?:string,limitCents?:number) => Promise<void>;
  refreshWallet: () => Promise<void>;
}

export function WorkspaceDialogs(props: WorkspaceDialogsProps) {
  const {
    project,
    clip,
    settingsProject,
    userLabel,
    libraryPending,
    narrationConsent,
    answerNarrationConsent,
    coldStartNotice,
    closeColdStartNotice,
    deleteBusy,
    settingsAction,
    setSettingsAction,
    splitProposal,
    continuityChange,
    setContinuityChange,
    regenerating,
    referenceSuggestion,
    setReferenceSuggestion,
    referenceUploadProjectId,
    setReferenceUploadProjectId,
    voiceReference,
    setVoiceReference,
    referenceSettings,
    setReferenceSettings,
    referenceDeleteBlock,
    setReferenceDeleteBlock,
    referenceDeleteError,
    setReferenceDeleteError,
    deletingReferenceId,
    previewingReferenceVoiceId,
    loadingReferenceVoiceId,
    preview,
    setPreview,
    previewExpanded,
    setPreviewExpanded,
    fullStorySelection,
    setFullStorySelection,
    storyRunStarting,
    fullStoryBlockReason,
    readyStoryClips,
    readyStoryIds,
    quickSettingsProject,
    setQuickSettingsProject,
    accountNotificationTarget,
    setAccountNotificationTarget,
    navigate,
    uploadProjectReference,
    renderLibraryControls,
    renderReferenceGrid,
    deleteProject,
    dismissSplitProposal,
    applySplitProposal,
    createProject,
    createExampleProject,
    openProjectReferences,
    resolveReference,
    modifyProject,
    loadLibrary,
    changeReferenceCategory,
    removeReferenceVoice,
    previewReferenceVoice,
    projectsUsingReference,
    deleteReference,
    duplicateProject,
    publishExampleProject,
    regenerateClip,
    toggleFullStoryClip,
    startSelectedStoryRun,
    refreshWallet,
  } = props;

  const dialog = useStudioStore((s) => s.dialog);
  const setDialog = useStudioStore((s) => s.setDialog);
  const wallet = useStudioStore((s) => s.wallet);
  const references = useStudioStore((s) => s.references);
  const setReferences = useStudioStore((s) => s.setReferences);
  const setProjects = useStudioStore((s) => s.setProjects);
  const route = useStudioStore((s) => s.route);
  const notify = useStudioStore((s) => s.notify);
  const user = useStudioStore((s) => s.user);

  return (
    <>
      {dialog === "project-references" && project && (
        <Modal
          title={`Add references to ${project.title}`}
          eyebrow="PROJECT REFERENCE LIBRARY"
          wide
          className="project-references-modal"
          onClose={() => setDialog(null)}
        >
          <p className="modal-intro">
            Choose the people, places, and objects that belong in this project.
            A checked image is already available when you write or compile a
            clip.
          </p>
          <div className="project-references-header">
            <button
              type="button"
              className="button secondary"
              onClick={uploadProjectReference}
            >
              <Upload size={16} /> Upload a new reference
            </button>
            {renderLibraryControls()}
          </div>
          <div className="project-references-body">
            <div className="project-references-modal-grid">
              {libraryPending ? (
                <CollectionLoading kind="references" />
              ) : (
                renderReferenceGrid(true)
              )}
            </div>
          </div>
          <div className="project-references-footer">
            <span className="small muted">
              {project.referenceIds.length} reference
              {project.referenceIds.length === 1 ? "" : "s"} added to this
              project
            </span>
            <button className="button primary" onClick={() => setDialog(null)}>
              Done <Check size={15} />
            </button>
          </div>
        </Modal>
      )}
      {coldStartNotice && (
        <Modal
          title="Your first render needs a GPU to start"
          eyebrow="APPROXIMATE WAIT"
          onClose={closeColdStartNotice}
        >
          <p className="modal-intro">
            Starting your GPU. Your first clip should be ready in about{" "}
            <strong>45–60 minutes</strong> total.
          </p>
          <p className="modal-intro">
            You’re queued. You can leave this page and come back to see
            progress. New clips start faster while your GPU is running.
          </p>
          <div className="modal-footer">
            <button className="button primary" onClick={closeColdStartNotice}>
              Got it
            </button>
          </div>
        </Modal>
      )}
      {narrationConsent && (
        <Modal
          title="Create the clip plan and narration?"
          eyebrow="ELEVENLABS CREDITS"
          onClose={() => answerNarrationConsent(false)}
        >
          <p className="modal-intro">
            The extracted narration is{" "}
            <strong>
              {narrationConsent.characters.toLocaleString()} characters
            </strong>
            . Estimated ceiling:{" "}
            <strong>
              {narrationConsent.credits.toLocaleString()} ElevenLabs credits
            </strong>
            , including delivery cues. Visual directions are excluded, and saved
            audio is reused when the words and voice are unchanged.
          </p>
          <div className="modal-footer">
            <button
              className="button secondary"
              onClick={() => answerNarrationConsent(false)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              onClick={() => answerNarrationConsent(true)}
            >
              Create plan + narration
            </button>
          </div>
        </Modal>
      )}
      {dialog === "delete" && settingsProject && (
        <Modal
          title="Delete this project?"
          eyebrow="PERMANENT ACTION"
          onClose={() => !deleteBusy && setDialog(null)}
        >
          <p className="modal-intro">
            This permanently removes <strong>{settingsProject.title}</strong>,
            its clips, generated videos, and matching motion cache. Your account
            reference images stay in your library.
          </p>
          <div className="modal-footer">
            <button
              className="button secondary"
              disabled={deleteBusy}
              onClick={() => setDialog(null)}
            >
              Keep project
            </button>
            <button
              className="button danger"
              disabled={deleteBusy}
              onClick={() => void deleteProject()}
            >
              <Trash2 size={16} />{" "}
              {deleteBusy ? "Deleting…" : "Delete permanently"}
            </button>
          </div>
        </Modal>
      )}{" "}
      {dialog === "split" && splitProposal && (
        <Modal
          title="Review the proposed clips"
          eyebrow="SEQUENCE SUGGESTION"
          onClose={() => void dismissSplitProposal()}
        >
          <p>
            The Director proposes {splitProposal.clips.length} clips for this
            moment. Review the framing and dialogue before applying the split.
          </p>
          <div className="sequence-suggestion-list">
            {splitProposal.clips.map((c, index) => (
              <article
                className="sequence-suggestion"
                key={`${c.title}-${index}`}
              >
                <span>CLIP {index + 1}</span>
                <strong>{c.title}</strong>
                <small>{c.duration} seconds</small>
                <p>{c.description}</p>
              </article>
            ))}
          </div>
          <p className="small muted">
            Later continued clips will remain in place and be marked for a
            continuity review. Their existing videos are kept.
          </p>
          <div className="modal-footer">
            <button
              className="button secondary"
              onClick={() => void dismissSplitProposal()}
            >
              Keep one clip
            </button>
            <button
              className="button primary"
              onClick={() => void applySplitProposal()}
            >
              Use {splitProposal.clips.length} clips
            </button>
          </div>
        </Modal>
      )}{" "}
      {dialog === "ai-edit" && (
        <AiEditUploadForm
          onClose={() => setDialog(null)}
          onCreate={(title) => {
            const p: Project = {
              ...newProject(title, "", { ratio: "16:9" }),
              kind: "ai_edit",
            };
            createProject(p);
          }}
        />
      )}
      {dialog === "new" && (
        <NewProjectForm
          adminRenderAccess={wallet.is_admin}
          onClose={() => setDialog(null)}
          onCreate={createProject}
        />
      )}
      {dialog === "new-example" && wallet.is_admin && (
        <NewProjectForm
          adminRenderAccess={wallet.is_admin}
          onClose={() => setDialog(null)}
          onCreate={createExampleProject}
        />
      )}
      {dialog === "auth" && (
        <AuthForm
          onClose={() => setDialog(null)}
          onSuccess={() => {
            setDialog(null);
            notify("You're signed in. Your account library is ready.");
          }}
        />
      )}
      {dialog === "upload" && user && (
        <UploadForm
          userId={user.id}
          suggestion={referenceSuggestion}
          existingNames={references.map((reference) => reference.name)}
          onClose={() => {
            const returnToProject = referenceUploadProjectId === project?.id;
            setReferenceUploadProjectId(null);
            setReferenceSuggestion(undefined);
            if (returnToProject) openProjectReferences();
            else setDialog(null);
          }}
          onUploaded={(image, warning) => {
            setReferences((prev) => [
              image,
              ...prev.filter((reference) => reference.id !== image.id),
            ]);
            if (project && referenceSuggestion) {
              resolveReference(referenceSuggestion.name, image);
            } else if (
              project &&
              route.view === "studio" &&
              (!referenceUploadProjectId ||
                referenceUploadProjectId === project.id)
            )
              modifyProject(rebindProjectReferences({ ...project,
                referenceIds: [...new Set([...project.referenceIds, image.id])],
                ...(!project.image ? { image: image.url } : {}),
              }, [image, ...references.filter(ref => ref.id !== image.id)]));
            const returnToProject = referenceUploadProjectId === project?.id;
            setReferenceUploadProjectId(null);
            if (returnToProject) openProjectReferences();
            else {
              setDialog(null);
              void loadLibrary();
            }
            setReferenceSuggestion(undefined);
            notify(warning ?? "Image uploaded to your public account library.");
          }}
        />
      )}
      {dialog === "voice" && user && voiceReference && (
        <VoiceReferenceForm
          userId={user.id}
          reference={voiceReference}
          onClose={() => {
            setDialog(null);
            setVoiceReference(null);
          }}
          onBack={() => {
            setDialog("reference-settings");
            setVoiceReference(null);
          }}
          onUploaded={(voice) => {
            setReferences((current) =>
              current.map((reference) =>
                reference.id === voiceReference.id
                  ? { ...reference, ...voice }
                  : reference,
              ),
            );
            setPreview((p) =>
              p && p.id === voiceReference.id ? { ...p, ...voice } : p,
            );
            setDialog(null);
            setVoiceReference(null);
            notify(
              `MiniMax will use ${voiceReference.name}'s voice reference when they speak.`,
            );
          }}
          onRemoved={() => {
            const cleared = { voiceStoragePath: undefined, platformVoiceId: undefined, platformVoiceName: undefined,
              userVoiceId: undefined, userVoiceName: undefined };
            setReferences((current) =>
              current.map((reference) =>
                reference.id === voiceReference.id ? { ...reference, ...cleared } : reference,
              ),
            );
            setPreview((p) => (p && p.id === voiceReference.id ? { ...p, ...cleared } : p));
            setDialog(null);
            setVoiceReference(null);
            notify(`Removed ${voiceReference.name}'s voice. MiniMax will choose a voice when they speak.`);
          }}
        />
      )}
      {dialog === "reference-settings" && referenceSettings && (
        <Modal
          title={`${referenceSettings.name} settings`}
          eyebrow="REFERENCE SETTINGS"
          onClose={() => {
            setDialog(null);
            setReferenceSettings(null);
            setReferenceDeleteBlock(null);
            setReferenceDeleteError("");
          }}
        >
          {(() => {
            const knownProjects = projectsUsingReference(referenceSettings.id);
            const blockedProjects =
              referenceDeleteBlock?.referenceId === referenceSettings.id
                ? [
                    ...new Map(
                      [...knownProjects, ...referenceDeleteBlock.projects].map(
                        (item) => [item.id, item],
                      ),
                    ).values(),
                  ]
                : knownProjects;
            return referenceSettings.sample ? (
              <p className="modal-intro">
                Example references are read-only. Add your own image to choose
                its group and voice.
              </p>
            ) : (
              <>
                <p className="modal-intro">
                  Choose one group for this reference. Locations and objects
                  cannot carry a voice reference.
                </p>
                <label className="field">
                  Reference group
                  <select
                    value={referenceSettings.category}
                    onChange={(event) => {
                      const category = event.target
                        .value as ReferenceImage["category"];
                      const next = {
                        ...referenceSettings,
                        category,
                        ...(category === "Character"
                          ? {}
                          : { voiceStoragePath: undefined }),
                      };
                      setReferenceSettings(next);
                      void changeReferenceCategory(referenceSettings, category);
                    }}
                  >
                    <option value="Character">Character</option>
                    <option value="Location">Location</option>
                    <option value="Object">Object</option>
                  </select>
                </label>
                {referenceSettings.category === "Character" && (
                  <div className="reference-settings-voice">
                    <div className="reference-settings-voice-details">
                      <strong>
                        {referenceSettings.platformVoiceId
                          ? `Selected platform voice (${referenceSettings.platformVoiceName ?? (referenceSettings.platformVoiceId.length > 16 ? `${referenceSettings.platformVoiceId.slice(0, 16)}…` : referenceSettings.platformVoiceId)})`
                          : referenceSettings.userVoiceId
                            ? `Your generated voice (${referenceSettings.userVoiceName ?? "voice"})`
                            : referenceSettings.voiceStoragePath
                              ? "Your voice sample"
                              : "No voice reference"}
                      </strong>
                      <p>
                        {referenceSettings.voiceStoragePath
                          ? "Preview the assigned voice before you continue."
                          : "Without one, MiniMax chooses the character's voice naturally."}
                      </p>
                    </div>
                    {referenceSettings.voiceStoragePath ? (
                      <div className="reference-settings-voice-actions">
                        <button
                          className={`button secondary voice-preview-button ${previewingReferenceVoiceId === referenceSettings.id ? "is-playing" : ""}`}
                          disabled={
                            loadingReferenceVoiceId === referenceSettings.id
                          }
                          onClick={() =>
                            void previewReferenceVoice(referenceSettings)
                          }
                        >
                          {loadingReferenceVoiceId === referenceSettings.id ? (
                            <LoaderCircle size={16} className="spin" />
                          ) : previewingReferenceVoiceId ===
                            referenceSettings.id ? (
                            <span className="voice-waveform" aria-hidden="true">
                              <i />
                              <i />
                              <i />
                              <i />
                            </span>
                          ) : (
                            <Play size={16} />
                          )}
                          {loadingReferenceVoiceId === referenceSettings.id
                            ? "Loading…"
                            : previewingReferenceVoiceId ===
                                referenceSettings.id
                              ? "Playing"
                              : "Play voice"}
                        </button>
                        <button
                          className="button secondary"
                          onClick={() => {
                            setVoiceReference(referenceSettings);
                            setDialog("voice");
                          }}
                        >
                          <AudioLines size={16} /> Change voice
                        </button>
                        <button
                          className="button secondary voice-remove-button"
                          onClick={() =>
                            void removeReferenceVoice(referenceSettings)
                          }
                        >
                          Remove voice
                        </button>
                      </div>
                    ) : (
                      <button
                        className="button secondary"
                        onClick={() => {
                          setVoiceReference(referenceSettings);
                          setDialog("voice");
                        }}
                      >
                        <AudioLines size={16} /> Add voice
                      </button>
                    )}
                  </div>
                )}
                {blockedProjects.length > 0 && (
                  <section
                    className="reference-delete-blocker"
                    aria-live="polite"
                  >
                    <LockKeyhole size={17} aria-hidden="true" />
                    <div>
                      <strong>
                        Still used in {blockedProjects.length}{" "}
                        {blockedProjects.length === 1 ? "project" : "projects"}
                      </strong>
                      <p>
                        Remove this reference from{" "}
                        {blockedProjects.map((item) => item.title).join(", ")}{" "}
                        before deleting it from your library.
                      </p>
                      <div className="reference-delete-blocker-projects">
                        {blockedProjects.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="reference-usage-project"
                            onClick={() => {
                              setReferenceSettings(null);
                              setReferenceDeleteBlock(null);
                              setDialog(null);
                              navigate({
                                view: "studio",
                                projectId: item.id,
                                tab: "clips",
                              });
                            }}
                          >
                            Open {item.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>
                )}
                {referenceDeleteError && (
                  <p className="reference-delete-error" role="alert">
                    {referenceDeleteError}
                  </p>
                )}
                <button
                  className="button reference-delete-action"
                  data-loading-feedback="off"
                  disabled={
                    deletingReferenceId === referenceSettings.id ||
                    blockedProjects.length > 0
                  }
                  onClick={() => void deleteReference(referenceSettings)}
                >
                  {blockedProjects.length > 0 ? (
                    <>
                      <LockKeyhole size={16} /> Remove from project first
                    </>
                  ) : deletingReferenceId === referenceSettings.id ? (
                    <>
                      <LoaderCircle size={16} className="spin" /> Deleting
                      reference…
                    </>
                  ) : (
                    <>
                      <Trash2 size={16} /> Delete reference
                    </>
                  )}
                </button>
              </>
            );
          })()}
        </Modal>
      )}
      {preview && (
        <Modal
          title={preview.name}
          eyebrow={`${preview.category.toUpperCase()} REFERENCE${preview.sample ? " · EXAMPLE" : ""}`}
          onClose={() => { setPreview(null); setPreviewExpanded(false); }}
        >
          <div className="reference-preview-wrap">
            <Photo
              className="reference-preview"
              src={preview.url}
              alt={preview.name}
            />
          </div>
          {preview.category === "Character" && !preview.sample && (
            <button
              type="button"
              className={`reference-preview-voice-status ${preview.voiceStoragePath ? "has-voice" : ""}`}
              onClick={() => {
                setVoiceReference(preview);
                setDialog("voice");
              }}
            >
              {preview.voiceStoragePath ? <span className="voice-waveform" aria-hidden="true"><i /><i /><i /><i /></span> : <AudioLines size={15} />}
              {preview.platformVoiceName
                ? preview.platformVoiceName
                : preview.userVoiceName
                  ? preview.userVoiceName
                  : preview.voiceStoragePath
                    ? "Custom voice sample"
                    : "No voice — MiniMax will choose"}
            </button>
          )}
          {preview.description ? (
            <div className="reference-preview-description">
              <span className="reference-preview-description-label">Image prompt</span>
              <p className={previewExpanded ? "" : "clamped"}>
                {preview.description}
              </p>
              {preview.description.length > 120 && (
                <button
                  type="button"
                  className="read-more-toggle"
                  onClick={() => setPreviewExpanded((v) => !v)}
                >
                  {previewExpanded ? "Read less" : "Read more"}
                </button>
              )}
            </div>
          ) : null}
        </Modal>
      )}
      {dialog === "help" && (
        <Modal
          title="From your words to a whole new world."
          eyebrow="A LITTLE GUIDANCE"
          onClose={() => setDialog(null)}
        >
          <div className="help-steps">
            {[
              [
                "Start with your story",
                "Paste a scene or upload a TXT/Markdown file. You can also describe an original idea.",
              ],
              [
                "Give it a familiar face",
                "Upload images to your account, add them to a project, and mention them using @Name.",
              ],
              [
                "Shape each moment",
                "Review readable clip descriptions. Edit the description or leave a short revision request for the writing assistant.",
              ],
              [
                "Make it part of the story",
                "Each completed render becomes continuity context for the next clip. Regenerate it whenever you need a new version.",
              ],
            ].map(([title, text], i) => (
              <div key={title}>
                <span className="step-dot">{i + 1}</span>
                <div>
                  <strong>{title}</strong>
                  <p>{text}</p>
                </div>
              </div>
            ))}
          </div>
          <p className="small muted">
            This version supports Supabase projects, image uploads, AI prompt
            planning and video rendering.
          </p>
          <button
            className="button primary full-width"
            onClick={() => {
              setContinuityChange(null);
              setDialog(null);
            }}
          >
            Let's make something <ArrowRight size={16} />
          </button>
        </Modal>
      )}
      {dialog === "settings" && settingsProject && (
        <Modal
          title="Project quick settings"
          eyebrow="SETTINGS"
          onClose={() => setDialog(null)}
        >
          <label className="field">
            Project name
            <input
              value={settingsProject.title}
              maxLength={200}
              onChange={(e) => {
                const title = e.target.value.trim();
                if (!title) return;
                if (project?.id === settingsProject.id) {
                  modifyProject({ title: e.target.value });
                  return;
                }
                const next = {
                  ...settingsProject,
                  title: e.target.value,
                  updatedAt: new Date().toISOString(),
                };
                setQuickSettingsProject(next);
                setProjects((current) =>
                  current.map((item) => (item.id === next.id ? next : item)),
                );
              }}
            />
          </label>
{/* Motion continuity hidden — bf16 unified worker */}
          <p className="small muted">
            Quick settings do not open the project editor.
          </p>
          <div className="project-settings-actions">
            <span className="eyebrow">PROJECT ACTIONS</span>
            <button
              className="button secondary full-width"
              disabled={settingsAction !== null}
              onClick={() => {
                setSettingsAction("duplicate");
                window.setTimeout(() => {
                  setDialog(null);
                  duplicateProject(settingsProject, false);
                  setSettingsAction(null);
                }, 140);
              }}
            >
              {settingsAction === "duplicate" ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Copy size={16} />
              )}{" "}
              {settingsAction === "duplicate"
                ? "Creating version…"
                : "Create a new project version"}
            </button>
            {wallet.is_admin && settingsProject.example && (
              <button
                className="button primary full-width"
                onClick={() => void publishExampleProject()}
              >
                <ArrowUpRight size={16} />{" "}
                {settingsProject.examplePublished
                  ? "Publish latest changes to site"
                  : "Publish to site"}
              </button>
            )}
            <button
              className="button danger full-width"
              onClick={() => setDialog("delete")}
            >
              <Trash2 size={16} /> Delete this project
            </button>
          </div>
        </Modal>
      )}{" "}
      {dialog === "account" && (
        <Modal
          title="Your creative workspace."
          eyebrow="ACCOUNT"
          onClose={() => setDialog(null)}
        >
          <div className="account-settings">
            <span className="account-avatar large">
              {userLabel[0].toUpperCase()}
            </span>
            <div>
              <strong>{user?.email ?? "You're exploring as a guest"}</strong>
              <p>Account reference library connected</p>
            </div>
          </div>
          <div className="account-tools">
            <div
              className="account-notification-slot"
              ref={setAccountNotificationTarget}
            />
            {wallet.is_admin && (
              <a href="/admin" className="wallet-pill">
                Admin
              </a>
            )}
            {user && (
              <button
                className="wallet-pill"
                onClick={() => setDialog("wallet")}
                aria-label="Open wallet"
              >
                <CreditCard size={15} />{" "}
                {wallet.free_generation ? "Generation wallet" : wallet.is_admin
                  ? "Unlimited"
                  : (wallet.free_clips_remaining ?? 0) > 0
                    ? `${wallet.free_clips_remaining} free clips remaining`
                    : `${Math.round(wallet.balance_cents / 10).toLocaleString()} tokens`}
              </button>
            )}
          </div>
          <button
            className="button secondary full-width"
            onClick={async () => {
              const result = await supabase?.auth.signOut();
              if (result?.error) notify(result.error.message);
              else setDialog(null);
            }}
          >
            <LogOut size={16} /> Sign out
          </button>
        </Modal>
      )}{" "}
      {(dialog === "wallet" || dialog === "rental-wallet") && user && (
        <WalletDialog
          unlimited={wallet.is_admin && dialog !== "rental-wallet"}
          balanceCents={wallet.balance_cents}
          email={user.email ?? ""}
          emailVerified={Boolean(user.email_confirmed_at)}
          reservedCents={wallet.reserved_cents}
          freeClipsRemaining={dialog === "rental-wallet" ? 0 : wallet.free_clips_remaining ?? 0}
          freeClipsReserved={dialog === "rental-wallet" ? 0 : wallet.free_clips_reserved ?? 0}
          onClose={() => setDialog(null)}
          onRefresh={refreshWallet}
        />
      )}
      {dialog === "regenerate" && project && clip && (
        <Modal
          title={
            continuityChange?.clipId === clip.id
              ? continuityChange.continuesPrevious
                ? "Continue from the previous clip?"
                : "Start a new scene from this clip?"
              : "Make a new version of this clip?"
          }
          onClose={() => {
            setContinuityChange(null);
            setDialog(null);
          }}
        >
          <p className="modal-intro">
            {continuityChange?.clipId === clip.id
              ? continuityChange.continuesPrevious
                ? "This starts a new render that continues from the previous clip's final motion and camera state."
                : "This starts a new render as a fresh scene, with no motion carried over from the previous clip."
              : "This starts a new render of this clip. Later clips that continue from it will need a new version too."}
          </p>
          <p className="small muted">
            Your current video stays until the new one is ready. The clips before
            this one will not change.
          </p>

          <div className="modal-footer">
            <button
              className="button secondary"
              disabled={regenerating}
              onClick={() => {
                setContinuityChange(null);
                setDialog(null);
              }}
            >
              Go back
            </button>
            <button
              className="button danger"
              disabled={regenerating}
              onClick={() => {
                setDialog(null);
                void regenerateClip(
                  clip,
                  continuityChange?.clipId === clip.id
                    ? continuityChange.continuesPrevious
                    : undefined,
                );
              }}
            >
              {regenerating ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Sparkles size={16} />
              )}
              {regenerating ? "Making new version…" : "Make new version"}
            </button>
          </div>
        </Modal>
      )}
      {dialog === "full-story" && project && (
        <Modal
          title="Choose clips for this run"
          eyebrow="FULL STORY"
          onClose={() => !storyRunStarting && setDialog(null)}
        >
          <p className="modal-intro">
            Ready unfinished clips are selected from the top, stopping at the
            first unresolved clip. Later clips stay marked as needing attention.
          </p>
          <label className="full-story-select-all">
            <input
              type="checkbox"
              checked={
                readyStoryClips.length > 0 &&
                fullStorySelection.length === readyStoryClips.length
              }
              disabled={storyRunStarting}
              onChange={(event) =>
                setFullStorySelection(
                  event.target.checked
                    ? readyStoryClips.map((candidate) => candidate.id)
                    : [],
                )
              }
            />
            <span>Select all ready clips</span>
          </label>
          <div
            className="full-story-picker"
            role="group"
            aria-label="Clips to generate"
          >
            {(() => {
              const chains = chainIndexes(project.clips);
              const groups: {
                chain: number;
                clips: { clip: Clip; index: number }[];
              }[] = [];
              project.clips.forEach((candidate, index) => {
                const current = groups.at(-1);
                if (current?.chain === chains[index])
                  current.clips.push({ clip: candidate, index });
                else
                  groups.push({
                    chain: chains[index],
                    clips: [{ clip: candidate, index }],
                  });
              });
              return groups.map((group) => (
                <div
                  key={group.chain}
                  className={`full-story-picker-chain${group.clips.length > 1 ? " connected" : ""}`}
                >
                  {group.clips.map(({ clip: candidate, index }, offset) => {
                    const approved =
                      candidate.status === "validated" &&
                      Boolean(candidate.videoUrl);
                    const needsAttention = !readyStoryIds.has(candidate.id);
                    return (
                      <label
                        key={candidate.id}
                        className={`full-story-picker-row${needsAttention ? " needs-attention" : ""}`}
                      >
                        {offset > 0 && (
                          <span
                            className="full-story-picker-link"
                            role="img"
                            aria-label="Continues from the previous clip"
                          >
                            <ArrowDown size={24} aria-hidden="true" />
                          </span>
                        )}
                        <input
                          type="checkbox"
                          checked={
                            !needsAttention &&
                            fullStorySelection.includes(candidate.id)
                          }
                          disabled={storyRunStarting || needsAttention}
                          onChange={(event) =>
                            toggleFullStoryClip(candidate, event.target.checked)
                          }
                        />
                        <span className="full-story-picker-index">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="full-story-picker-copy">
                          <strong>{candidate.title}</strong>
                          <small>
                            {needsAttention
                              ? "Needs attention — resolve this or an earlier clip first"
                              : `${approved ? "Regenerate" : "Generate"} · ${candidate.duration}s`}
                          </small>
                        </span>
                        {needsAttention && (
                          <span
                            className="full-story-picker-warning"
                            role="img"
                            aria-label="Needs attention"
                            title="Resolve this clip or an earlier clip first"
                          >
                            <CircleAlert size={16} aria-hidden="true" />
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              ));
            })()}
          </div>
          <p className="small muted">
            Continuous clips keep their required earlier clips selected. A new
            render profile restarts the selected scene from its first chosen
            approved clip.
          </p>
          {wallet.is_admin && <GpuRentalControl story profile={project?.clips.find(c=>fullStorySelection.includes(c.id))?.renderProfile}
            disabled={storyRunStarting||!!fullStoryBlockReason||!fullStorySelection.length} onConfirm={startSelectedStoryRun}/>}
          <div className="modal-footer">
            <button
              className="button secondary"
              disabled={storyRunStarting}
              onClick={() => setDialog(null)}
            >
              Cancel
            </button>
            <button
              className="button primary"
              disabled={
                storyRunStarting ||
                !!fullStoryBlockReason ||
                !fullStorySelection.length
              }
              onClick={() => void startSelectedStoryRun()}
            >
              {storyRunStarting ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Clapperboard size={16} />
              )}
              {storyRunStarting
                ? "Starting…"
                : `Generate ${fullStorySelection.length} clip${fullStorySelection.length === 1 ? "" : "s"} for free`}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
