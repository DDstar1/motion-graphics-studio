import type { Project } from "@/lib/studio-model";

export function FrameShapePreview({ ratio }: { ratio: Project["ratio"] }) {
  return (
    <figure className="project-frame-preview" aria-label={`${ratio === "16:9" ? "Desktop landscape" : ratio === "9:16" ? "Phone portrait" : "Square video"} frame preview, ${ratio}`}>
      <svg viewBox="0 0 112 86" aria-hidden="true" focusable="false">
        {ratio === "16:9" ? <>
          <rect className="project-frame-screen" x="16" y="12" width="80" height="45" rx="2" />
          <rect x="12" y="8" width="88" height="53" rx="5" />
          <path d="M48 61v9h16v-9M40 71h32" />
          <path className="project-frame-scenery" d="m17 50 20-20 18 17 12-10 28 20M72 24h.01" />
        </> : ratio === "9:16" ? <>
          <rect className="project-frame-screen" x="40" y="14" width="31.5" height="56" rx="3" />
          <rect x="36" y="7" width="39.5" height="70" rx="7" />
          <path d="M51 11h9M52 73h7" />
          <path className="project-frame-scenery" d="m41 57 11-14 10 11 9-7M61 29h.01" />
        </> : <>
          <rect className="project-frame-screen" x="30" y="14" width="52" height="52" rx="3" />
          <rect x="26" y="10" width="60" height="60" rx="6" />
          <path className="project-frame-scenery" d="m31 59 15-18 14 14 10-9 11 13M67 28h.01" />
        </>}
      </svg>
    </figure>
  );
}
