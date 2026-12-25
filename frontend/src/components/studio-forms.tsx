"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { trackEvent } from "@/lib/mixpanel";
import { loadPlatformCatalog } from "@/lib/account-requests";
import { optimizeReferenceImage } from "@/lib/image-upload";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  ImagePlus,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Play,
  Upload,
  Pencil,
  Trash2,
} from "lucide-react";
import { Modal, Photo } from "./ui";

import { FrameShapePreview } from "./frame-shape-preview";
import { suggestedReferenceCategory, type ReferenceSuggestion } from "@/lib/reference-suggestions";
import { MATCH_REFERENCES } from "@/lib/visual-directions";
import {
  signInWithGoogle,
  supabase,
  REFERENCE_BUCKET,
  REFERENCE_TABLE,
  VOICE_REFERENCE_BUCKET,
} from "@/lib/supabase";
import {
  newProject,
  type Project,
  type ReferenceImage,
} from "@/lib/studio-model";

export function NewProjectForm({
  adminRenderAccess,
  onClose,
  onCreate,
}: {
  adminRenderAccess: boolean;
  onClose: () => void;
  onCreate: (project: Project) => void;
}) {
  const [style, setStyle] = useState(MATCH_REFERENCES);
  const [motionAdapter, setMotionAdapter] = useState<"none" | "natural">("none");
  const [quality, setQuality] = useState<Project["quality"]>("standard");
  const [defaultSubtitles, setDefaultSubtitles] = useState(true);
  const [generationSpeed, setGenerationSpeed] = useState<"slow" | "fast">("slow");
  const [clarification, setClarification] = useState("");
  const [clarifyingQuestion, setClarifyingQuestion] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [ratio, setRatio] = useState<Project["ratio"]>("16:9");
  const [title, setTitle] = useState("");
  const [story, setStory] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  async function readFile(upload?: File) {
    if (!upload) return;
    if (!/\.(txt|md)$/i.test(upload.name) || upload.size > 2 * 1024 * 1024) {
      setError(
        "Choose a TXT or Markdown file smaller than 2 MB. You can also paste a scene from another document.",
      );
      return;
    }
    try {
      const text = await upload.text();
      setStory(text);
      setFileName(upload.name);
      setError("");
    } catch {
      setError("This file could not be read. Try pasting your scene instead.");
    }
  }
  return (
    <Modal
      title="Every film starts with a story."
      eyebrow="A NEW BEGINNING"
      onClose={onClose}
      className="create-project-modal"
      wide
    >
      <p className="modal-intro">
        Describe what you want to make. Weavemotion will choose motion graphics or generated video from your brief.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (submitting) return;
          if (!title.trim() || !story.trim()) {
            setError(
              "Add a project name and a little of your story to get started.",
            );
            return;
          }
          setSubmitting(true);
          setError("");
          try {
            if (!supabase) throw new Error("Account connection is not configured on this deployment.");
            const { data } = await supabase.auth.getSession();
            if (!data.session) throw new Error("Sign in again to create a project.");
            const response = await fetch("/api/projects/classify", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
              body: JSON.stringify({ prompt: `${story.trim()}${clarification.trim() ? `\n\nFormat clarification from creator: ${clarification.trim()}` : ""}` }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error ?? "Project format detection failed.");
            if (result.kind === "unclear") {
              setClarifyingQuestion(result.clarifyingQuestion);
              return;
            }
            const kind = result.kind === "scene" ? "scene"
              : result.kind === "idea" ? "idea" : result.kind;
            if (!["scene", "idea", "narration", "motion_graphics"].includes(kind))
              throw new Error("The project format could not be determined. Please try again.");
            onCreate({ ...newProject(title.trim(), story.trim(), { ratio, quality }), style,
              motionAdapter: kind === "narration" || kind === "motion_graphics" ? "none" : motionAdapter,
              kind: kind as Project["kind"], generationSpeed: adminRenderAccess ? generationSpeed : "slow",
              defaultSubtitles, defaultNarratorVoice: null });
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : "Project format detection failed.");
          } finally {
            setSubmitting(false);
          }
        }}
      >
        <label className="field">
          Project name
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Give your story a name"
            maxLength={200}
            required
          />
        </label>
        <label className="field">
          Story or creative brief
          <textarea
            rows={7}
            value={story}
            onChange={(e) => setStory(e.target.value)}
            placeholder="Tell us what should happen, what the viewer should learn or feel, and any narration or visual style you have in mind…"
            required
          />
        </label>
        {clarifyingQuestion && <label className="field">
          {clarifyingQuestion}
          <input value={clarification} onChange={(e) => setClarification(e.target.value)} maxLength={300} required />
        </label>}
        <>
            <input
              ref={file}
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              hidden
              onChange={(e) => {
                void readFile(e.target.files?.[0]);
              }}
            />
            <button
              type="button"
              className="file-import"
              onClick={() => file.current?.click()}
            >
              <Upload size={16} />
              {fileName || "Or upload a story or brief"}
              <span>TXT, MD · up to 2 MB</span>
            </button>
        </>
        <div className="project-output-settings">
          <div className="field project-frame-setting">
            <label htmlFor="new-project-ratio">Device / frame size</label>
            <div className="setting-preview-row">
              <select id="new-project-ratio" value={ratio} onChange={(e) => setRatio(e.target.value as Project["ratio"])}>
                <option value="16:9">Landscape / desktop (16:9)</option>
                <option value="9:16">Portrait / phone (9:16)</option>
                <option value="1:1">Square (1:1)</option>
              </select>
              <FrameShapePreview ratio={ratio} />
            </div>
          </div>
{/* Motion continuity hidden — bf16 unified worker */}
          <div className="field">
            <label htmlFor="new-project-quality">Quality</label>
            <select id="new-project-quality" value={quality} onChange={(e) => setQuality(e.target.value as Project["quality"])}>
              <option value="draft">Draft</option>
              <option value="standard">Standard</option>
              <option value="high" disabled>High (coming soon)</option>
            </select>
            <span className="small muted">Default quality for new clips.</span>
          </div>
          <label className="field">
            Generation speed
            <select
              value={adminRenderAccess ? generationSpeed : "slow"}
              disabled={!adminRenderAccess}
              onChange={event => setGenerationSpeed(event.target.value === "fast" ? "fast" : "slow")}
            >
              <option value="slow">Standard</option>
              <option value="fast" disabled={!adminRenderAccess}>
                {adminRenderAccess ? "Fast (datacenter GPU)" : "Fast (rent a GPU)"}
              </option>
            </select>
          </label>
          <label className="field checkbox-field">
            <input type="checkbox" checked={defaultSubtitles} onChange={(e) => setDefaultSubtitles(e.target.checked)} />
            Add subtitles
            <span className="small muted">Automatically add captions to rendered clips.</span>
          </label>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-footer">
          <span className="muted small">
            You can shape the details as you go.
          </span>
          <button className="button primary" type="submit" disabled={submitting}>
            {submitting ? "Choosing a format…" : "Create project"} <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AuthForm({
  onClose,
  onSuccess,
  defaultMode = "signin",
}: {
  onClose: () => void;
  onSuccess: () => void;
  defaultMode?: "signin" | "signup";
}) {
  const [mode, setMode] = useState<"signin" | "signup" | "recovery">(
    defaultMode === "signup" ? "signup" : "signin",
  );
  const signup = mode === "signup";
  const recovery = mode === "recovery";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) {
      setError("Account connection is not configured on this deployment.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    if (recovery) {
      try {
        const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(
          email,
          { redirectTo: `${window.location.origin}/reset-password` },
        );
        if (recoveryError) throw recoveryError;
        setMessage("If that email has a Weavemotion account, we sent a password-reset link. It can take a minute, and may land in your spam or junk folder.");
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to send a reset link. Please try again.",
        );
      } finally {
        setBusy(false);
      }
      return;
    }
    if (signup && password !== confirmPassword) {
      setError("Passwords do not match.");
      setBusy(false);
      return;
    }
    try {
      const result = signup
        ? await supabase.auth.signUp({
            email,
            password,
            options: {
              data: { full_name: name.trim() },
              emailRedirectTo: `${window.location.origin}${window.location.pathname}${window.location.search}`,
            },
          })
        : await supabase.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (result.data.session) onSuccess();
      else
        setMessage(
          "Check your email to confirm your account, then come back to sign in. If it isn’t in your inbox, look in your spam or junk folder.",
        );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to sign in. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        signup
          ? "A home for your imagination."
          : recovery
            ? "Reset your password."
            : "Welcome back, storyteller."
      }
      eyebrow="YOUR CLIPWEAVE ACCOUNT"
      onClose={onClose}
    >
      <p className="modal-intro">
        {recovery
          ? "Enter your email and we’ll send a link to reset your password."
          : `${signup ? "Create an account" : "Sign in"} to upload images and keep a reference library you can use across projects. Projects are saved securely to your account.`}
      </p>
      {!recovery && (
        <>
          <div className="segmented auth-tabs" aria-label="Account action">
            <button
              type="button"
              className={!signup ? "active" : ""}
              onClick={() => setMode("signin")}
            >
              Sign in
            </button>
            <button
              type="button"
              className={signup ? "active" : ""}
              onClick={() => setMode("signup")}
            >
              Create account
            </button>
          </div>
          <button
            type="button"
            className="google-auth-button"
            onClick={() => {
              setBusy(true);
              setError("");
              void signInWithGoogle().catch((err: unknown) => {
                setError(
                  err instanceof Error
                    ? err.message
                    : "Google sign-in could not start.",
                );
                setBusy(false);
              });
            }}
            disabled={busy}
          >
            <span aria-hidden="true">G</span> Continue with Google
          </button>
          <div className="auth-divider">
            <span>or use email</span>
          </div>
        </>
      )}
      <form onSubmit={submit}>
        {signup && (
          <label className="field">
            <span>Your name</span>
            <input
              type="text"
              autoComplete="name"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="What should we call you?"
            />
          </label>
        )}
        <label className="field">
          <span>
            <Mail size={14} /> Email address
          </span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </label>
        {!recovery && <label className="field">
          <span>
            <LockKeyhole size={14} /> Password
          </span>
          <div className="password-field">
            <input
              type={showPassword ? "text" : "password"}
              autoComplete={signup ? "new-password" : "current-password"}
              minLength={6}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
        </label>}
        {signup && (
          <label className="field">
            <span>
              <LockKeyhole size={14} /> Confirm password
            </span>
            <div className="password-field">
              <input
                type={showConfirm ? "text" : "password"}
                autoComplete="new-password"
                minLength={6}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
              <button
                type="button"
                aria-label={
                  showConfirm
                    ? "Hide password confirmation"
                    : "Show password confirmation"
                }
                onClick={() => setShowConfirm((value) => !value)}
              >
                {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="form-success" role="status">
            {message}
          </p>
        )}
        <button
          className="button primary full-width"
          disabled={busy}
          type="submit"
          data-loading-feedback="off"
        >
          {busy ? <LoaderCircle className="spin" size={17} /> : null}
          {recovery ? "Send reset link" : signup ? "Create account" : "Sign in"}
          <ArrowRight size={16} />
        </button>
      </form>
      {recovery ? (
        <button
          className="text-button auth-switch"
          onClick={() => {
            setMode("signin");
            setError("");
            setMessage("");
          }}
        >
          Back to sign in
        </button>
      ) : (
        <>
          {!signup && (
            <button
              className="text-button auth-switch"
              onClick={() => {
                setMode("recovery");
                setError("");
                setMessage("");
              }}
            >
              Forgot your password?
            </button>
          )}
          <button
            className="text-button auth-switch"
            onClick={() => {
              setMode(signup ? "signin" : "signup");
              setError("");
              setMessage("");
              setConfirmPassword("");
            }}
          >
            {signup
              ? "Already have an account? Sign in"
              : "New here? Create an account"}
          </button>
        </>
      )}
    </Modal>
  );
}

export function UploadForm({
  userId,
  onClose,
  onUploaded,
  suggestion,
  existingNames = [],
}: {
  userId: string;
  onClose: () => void;
  onUploaded: (image: ReferenceImage, warning?: string) => void;
  suggestion?: ReferenceSuggestion;
  existingNames?: string[];
}) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState("");
  const [name, setName] = useState(suggestion?.name.slice(0, 100) ?? "");
  const [description, setDescription] = useState(suggestion?.description ?? "");
  const [category, setCategory] = useState<ReferenceImage["category"]>(() => suggestedReferenceCategory(suggestion));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function choose(next?: File) {
    if (!next) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(next.type)) {
      setError("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (next.size > 20 * 1024 * 1024) {
      setError("This image is too large. Choose an image smaller than 20 MB.");
      return;
    }
    try {
      const bitmap = await createImageBitmap(next);
      bitmap.close();
      const reader = new FileReader();
      reader.onload = () => {
        setPreview(String(reader.result));
        setFile(next);
        setName((current) => current ||
          next.name
            .replace(/\.[^.]+$/, "")
            .slice(0, 100) || "Reference",
        );
        setError("");
      };
      reader.readAsDataURL(next);
    } catch {
      setError(
        "This file could not be opened as an image. Please choose another.",
      );
    }
  }
  async function upload(e: FormEvent) {
    e.preventDefault();
    if (!file || !supabase) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Add a reference name.");
      return;
    }
    if (
      existingNames.some(
        (existing) =>
          existing.trim().toLocaleLowerCase() === cleanName.toLocaleLowerCase(),
      )
    ) {
      setError(`You already have a reference named “${cleanName}”. Choose a different name.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const id = crypto.randomUUID();
      const image = await optimizeReferenceImage(file);
      const session = await supabase.auth.getSession();
      const access = session.data.session?.access_token;
      if (!access) throw new Error("Sign in to upload a reference.");
      const form = new FormData();
      form.set("kind", "image"); form.set("referenceId", id); form.set("file", image, image.name);
      const stored = await fetch("/api/reference-media", { method: "POST", headers: { Authorization: `Bearer ${access}` }, body: form });
      const storedBody = await stored.json().catch(() => ({}));
      if (!stored.ok || typeof storedBody.path !== "string" || typeof storedBody.url !== "string") throw new Error(storedBody.error || "Reference upload failed.");
      const path = storedBody.path as string;
      const url = storedBody.url as string;
      const inserted = await supabase.from(REFERENCE_TABLE).insert({
        id,
        owner_id: userId,
        name: cleanName,
        description: description.trim(),
        category,
        storage_path: path,
      }).select("slug").single();
      if (inserted.error) {
        await fetch(`/api/reference-media?path=${encodeURIComponent(path)}`, { method: "DELETE", headers: { Authorization: `Bearer ${access}` } });
        if (inserted.error.code === "23505")
          throw new Error(`You already have a reference named “${cleanName}”. Choose a different name.`);
        throw new Error("The file uploaded, but its library record could not be saved. Please retry.");
      }
      let savedDescription = description.trim();
      let warning: string | undefined;
      if (!savedDescription) {
        try {
          const described = await fetch("/api/references/describe", {
            method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
            body: JSON.stringify({ referenceId: id }), signal: AbortSignal.timeout(35_000),
          });
          const result = await described.json().catch(() => ({}));
          if (!described.ok || typeof result.description !== "string" || !result.description.trim())
            throw new Error("Description unavailable.");
          savedDescription = result.description;
        } catch {
          warning = "Image saved. Its automatic description is temporarily unavailable.";
        }
      }
      trackEvent("reference_uploaded", {
        reference_category: category,
        has_description: Boolean(savedDescription),
      });
      onUploaded({
        id,
        name: cleanName,
        slug: inserted.data.slug,
        description: savedDescription,
        url,
        category,
      }, warning);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Upload failed. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Give your story a familiar face."
      eyebrow="ADD A REFERENCE"
      onClose={onClose}
    >
      <p className="modal-intro">
        Characters, places, little details. Upload once, use in any project.
      </p>
      <form onSubmit={upload}>
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => {
            void choose(e.target.files?.[0]);
          }}
        />
        <button
          type="button"
          className={`dropzone ${drag ? "dragging" : ""} ${preview ? "has-preview" : ""}`}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            void choose(e.dataTransfer.files[0]);
          }}
        >
          {preview ? (
            <>
              <Photo key={preview} src={preview} alt="Selected image preview" />
              <span>
                <Check size={16} />
                {file?.name} · Click to change
              </span>
            </>
          ) : (
            <>
              <span className="upload-icon">
                <ImagePlus size={25} />
              </span>
              <strong>Drop an image here, or browse</strong>
              <span>JPEG, PNG, WebP · up to 20 MB</span>
            </>
          )}
        </button>
        <label className="field">
          Reference name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={100}
            placeholder="e.g. Elena or Whispering Forest"
          />
          <span className="field-hint">
            Spaces are welcome. Your @mention handle is created automatically when you save.
          </span>
        </label>
        <label className="field">
          Reference type
          <select value={category} onChange={(event) => setCategory(event.target.value as ReferenceImage["category"])}>
            <option value="Character">Character</option>
            <option value="Location">Location</option>
            <option value="Object">Object</option>
          </select>
          <span className="field-hint">A reference belongs to one group. Only characters can have a voice reference.</span>
        </label>
        <label className="field">
          A little context <span className="optional">Optional</span>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Who or what does this image represent?"
          />
          <span className="field-hint">Leave blank to generate a short image description when you save.</span>
        </label>
        <p className="small muted">
          Images are public and viewable by anyone with their link.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-footer">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="button primary"
            type="submit"
            disabled={!file || busy || !name.trim()}
          >
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Upload size={16} />
            )}
            {busy ? "Uploading…" : "Add to library"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const VOICE_TYPES = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
  "audio/flac",
]);

export function VoiceReferenceForm({
  userId,
  reference,
  onClose,
  onBack,
  onUploaded,
  onRemoved,
}: {
  userId: string;
  reference: ReferenceImage;
  onClose: () => void;
  onBack: () => void;
  onUploaded: (voice: Pick<ReferenceImage, "voiceStoragePath" | "platformVoiceId" | "platformVoiceName" | "userVoiceId" | "userVoiceName">) => void;
  onRemoved: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [platformVoices, setPlatformVoices] = useState<{ id: string; name: string; voice_description: string; tags: string[] }[]>([]);
  const [personalVoices, setPersonalVoices] = useState<{ id: string; name: string; status: string; voice_description: string }[]>([]);
  const [voiceSearch, setVoiceSearch] = useState("");
  const [voiceTag, setVoiceTag] = useState("");
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState("");
  const [previewLoading, setPreviewLoading] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const previewAudio = useRef<HTMLAudioElement>(null);
  const availableTags = [...new Set(platformVoices.flatMap(voice => voice.tags ?? []))].sort();
  const visiblePlatformVoices = platformVoices.filter(voice => {
    const value = `${voice.name} ${voice.voice_description} ${(voice.tags ?? []).join(" ")}`.toLowerCase();
    return value.includes(voiceSearch.toLowerCase()) && (!voiceTag || voice.tags?.includes(voiceTag));
  });
  useEffect(() => {
    let active = true;
    async function loadPlatformVoices() {
      setVoiceLoading(true);
      try {
        const session = await supabase?.auth.getSession();
        const access = session?.data.session?.access_token;
        if (!access) return;
        const [catalog, personalResponse] = await Promise.all([loadPlatformCatalog(session!.data.session!.user.id, access), fetch("/api/user-voices", { headers: { Authorization: `Bearer ${access}` } })]);
        const personalBody = await personalResponse.json();
        if (!personalResponse.ok) throw new Error(personalBody.error);
        if (active) { setPlatformVoices(catalog); setPersonalVoices(personalBody.voices ?? []); }
      } catch (reason) { if (active) setError(reason instanceof Error ? reason.message : "Platform voices could not be loaded."); }
      finally { if (active) setVoiceLoading(false); }
    }
    void loadPlatformVoices();
    return () => { active = false; };
  }, []);
  function choose(next?: File) {
    if (!next) return;
    if (!VOICE_TYPES.has(next.type)) {
      setError("Choose an MP3, WAV, M4A, OGG, or FLAC audio file.");
      return;
    }
    if (next.size > 12 * 1024 * 1024) {
      setError("This voice sample is too large. Choose one smaller than 12 MB.");
      return;
    }
    setFile(next);
    setError("");
  }
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || !supabase) return;
    setBusy(true);
    setError("");
    try {
      const session = await supabase.auth.getSession();
      const access = session.data.session?.access_token;
      if (!access) throw new Error("Sign in to upload a voice sample.");
      const form = new FormData();
      form.set("kind", "voice"); form.set("referenceId", reference.id); form.set("file", file);
      const stored = await fetch("/api/reference-media", { method: "POST", headers: { Authorization: `Bearer ${access}` }, body: form });
      const storedBody = await stored.json().catch(() => ({}));
      if (!stored.ok || typeof storedBody.path !== "string") throw new Error(storedBody.error || "Voice sample upload failed.");
      const path = storedBody.path as string;
      const updated = await supabase
        .from(REFERENCE_TABLE)
        .update({ voice_storage_path: path, platform_voice_id: null })
        .eq("id", reference.id)
        .eq("owner_id", userId);
      if (updated.error) throw updated.error;
      onUploaded({ voiceStoragePath: path, platformVoiceId: undefined, platformVoiceName: undefined });
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Voice sample upload failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function selectPlatformVoice(voice: { id: string; name: string }) {
    if (!supabase) return;
    setBusy(true); setError("");
    try {
      const updated = await supabase.from(REFERENCE_TABLE).update({ voice_storage_path: null, platform_voice_id: voice.id, platform_voice_name: voice.name }).eq("id", reference.id).eq("owner_id", userId);
      if (updated.error) throw updated.error;
      onUploaded({ voiceStoragePath: `platform/${voice.id}/voice.wav`, platformVoiceId: voice.id, platformVoiceName: voice.name });
    } catch (selectionError) { setError(selectionError instanceof Error ? selectionError.message : "Voice selection failed."); }
    finally { setBusy(false); }
  }
  async function selectPersonalVoice(voice: { id: string; name: string }) {
    if (!supabase) return;
    setBusy(true); setError("");
    try {
      const updated = await supabase.from(REFERENCE_TABLE).update({ voice_storage_path: null, platform_voice_id: null, platform_voice_name: null, user_voice_id: voice.id, user_voice_name: voice.name }).eq("id", reference.id).eq("owner_id", userId);
      if (updated.error) throw updated.error;
      onUploaded({ voiceStoragePath: `personal/${voice.id}/voice.wav`, platformVoiceId: undefined, platformVoiceName: undefined, userVoiceId: voice.id, userVoiceName: voice.name });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Voice selection failed."); }
    finally { setBusy(false); }
  }
  const currentVoice = reference.userVoiceName || reference.platformVoiceName
    || (reference.voiceStoragePath ? "Uploaded voice sample" : "");
  async function removeVoice() {
    if (!supabase) return;
    setBusy(true); setError("");
    try {
      const updated = await supabase.from(REFERENCE_TABLE).update({ voice_storage_path: null, platform_voice_id: null, platform_voice_name: null, user_voice_id: null, user_voice_name: null }).eq("id", reference.id).eq("owner_id", userId);
      if (updated.error) throw updated.error;
      onRemoved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The voice could not be removed."); }
    finally { setBusy(false); }
  }
  async function previewPersonalVoice(voice: { id: string }) {
    const audio = previewAudio.current;
    if (!audio) return;
    if (previewingVoice === voice.id) { audio.pause(); audio.currentTime = 0; setPreviewingVoice(""); return; }
    setPreviewLoading(voice.id);
    try {
      const session = await supabase?.auth.getSession();
      const access = session?.data.session?.access_token;
      if (!access) throw new Error("Sign in to preview your voices.");
      const response = await fetch(`/api/user-voices/${voice.id}`, { headers: { Authorization: `Bearer ${access}` }, cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.audioUrl) throw new Error(body.error ?? "Voice preview is unavailable.");
      audio.src = body.audioUrl;
      await audio.play();
      setPreviewingVoice(voice.id);
    } catch (previewError) { setError(previewError instanceof Error ? previewError.message : "Voice preview could not be played."); }
    finally { setPreviewLoading(""); }
  }
  async function previewPlatformVoice(voice: { id: string }) {
    const audio = previewAudio.current;
    if (!audio) return;
    if (previewingVoice === voice.id) {
      audio.pause();
      setPreviewingVoice("");
      return;
    }
    setPreviewLoading(voice.id);
    setError("");
    try {
      const session = await supabase?.auth.getSession();
      const access = session?.data.session?.access_token;
      if (!access) throw new Error("Sign in to preview platform voices.");
      const response = await fetch(`/api/platform-voices/${voice.id}`, { headers: { Authorization: `Bearer ${access}` }, cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.audioUrl) throw new Error(body.error ?? "Voice preview is unavailable.");
      audio.src = body.audioUrl;
      await audio.play();
      setPreviewingVoice(voice.id);
    } catch (previewError) { setError(previewError instanceof Error ? previewError.message : "Voice preview could not be played."); }
    finally { setPreviewLoading(""); }
  }
  return (
    <Modal title={`Voice for ${reference.name}`} eyebrow="MINIMAX VOICE REFERENCE" onClose={() => !busy && onClose()}>
      <p className="modal-intro">Find a platform voice by name or tag, or create a private voice for your account.</p>
      <button type="button" className="voice-picker-back" disabled={busy} onClick={onBack}><ArrowLeft size={15} /> Back to settings</button>
      {currentVoice && <div className="voice-current"><span>Current voice: <strong>{currentVoice}</strong></span><button type="button" className="voice-remove" disabled={busy} onClick={() => void removeVoice()}><Trash2 size={14} /> Remove voice</button></div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="platform-voice-picker"><div className="platform-voice-picker-heading"><strong>Your voices</strong><span>{personalVoices.filter(voice => voice.status === "ready").length} ready</span></div><div className="platform-voice-list">{personalVoices.map(voice => <div className="platform-voice-option" key={voice.id}><button type="button" className="platform-voice-select" disabled={busy || voice.status !== "ready"} onClick={() => void selectPersonalVoice(voice)}><strong>{voice.name}</strong><span>{voice.status === "ready" ? "Private to your account" : `${voice.status}…`}</span></button>{voice.status === "ready" && <button type="button" className={`platform-voice-preview ${previewingVoice === voice.id ? "is-playing" : ""}`} disabled={busy || previewLoading === voice.id} onClick={() => void previewPersonalVoice(voice)} aria-label={`${previewLoading === voice.id ? "Loading" : previewingVoice === voice.id ? "Pause" : "Play"} ${voice.name} preview`}>{previewLoading === voice.id ? <LoaderCircle size={15} className="spin" /> : previewingVoice === voice.id ? <span className="voice-waveform" aria-hidden="true"><i /><i /><i /><i /></span> : <Play size={15} />}</button>}</div>)}{!personalVoices.length && <p className="small muted">Create a voice from the Voices tab, then return here to assign it.</p>}</div></div>
      <div className="platform-voice-picker">
        <div className="platform-voice-picker-heading"><strong>Platform voices</strong><span>{voiceLoading ? "Loading…" : `${visiblePlatformVoices.length} available`}</span></div>
        {voiceLoading ? <div className="platform-voice-loading" role="status"><LoaderCircle size={18} className="spin" /><span>Fetching voices…</span></div> : <><div className="platform-voice-filters"><input value={voiceSearch} onChange={event => setVoiceSearch(event.target.value)} placeholder="Search voice or tag" /><select value={voiceTag} onChange={event => setVoiceTag(event.target.value)}><option value="">All tags</option>{availableTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}</select></div><div className="platform-voice-list">{visiblePlatformVoices.map(voice => <div className="platform-voice-option" key={voice.id}><button type="button" className="platform-voice-select" disabled={busy} onClick={() => void selectPlatformVoice(voice)}><strong>{voice.name}</strong><span>{voice.tags.join(", ")}</span></button><button type="button" className={`platform-voice-preview ${previewingVoice === voice.id ? "is-playing" : ""}`} disabled={busy || previewLoading === voice.id} onClick={() => void previewPlatformVoice(voice)} aria-label={`${previewLoading === voice.id ? "Loading" : previewingVoice === voice.id ? "Pause" : "Play"} ${voice.name} preview`}>{previewLoading === voice.id ? <LoaderCircle size={15} className="spin" /> : previewingVoice === voice.id ? <span className="voice-waveform" aria-hidden="true"><i /><i /><i /><i /></span> : <Play size={15} />}</button></div>)}{!visiblePlatformVoices.length && <p className="small muted">No platform voices match those filters.</p>}</div></>}
      </div>
      <audio ref={previewAudio} onEnded={() => setPreviewingVoice("")} />
    </Modal>
  );
}
