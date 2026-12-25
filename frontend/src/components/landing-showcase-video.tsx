"use client";

import { useEffect, useRef, useState } from "react";
import styles from "@/app/landing.module.css";

const fullClip = 0;

type LandingShowcaseVideoProps = {
  active: boolean;
  slug?: string;
  title?: string;
  poster?: string;
  clipCount?: number;
};

export default function LandingShowcaseVideo({
  active,
  slug = "last-train-in-kyoto",
  title = "Last Train in Kyoto",
  poster = "/landing/yuki-kyoto.webp",
  clipCount = 6,
}: LandingShowcaseVideoProps) {
  const [activeClip, setActiveClip] = useState(1);
  const videoRef = useRef<HTMLVideoElement>(null);
  const projectClips = Array.from({ length: clipCount }, (_, index) => `Clip ${index + 1}`);

  useEffect(() => {
    const video = videoRef.current;
    if (!active) video?.pause();
    return () => video?.pause();
  }, [active, activeClip]);

  return (
    <div className={styles.exampleImage}>
      <video
        key={activeClip}
        ref={videoRef}
        className={styles.exampleVideo}
        controls={active}
        playsInline
        preload={active ? "metadata" : "none"}
        onPlay={(event) => {
          if (!active) event.currentTarget.pause();
        }}
        poster={poster}
        aria-label={`Play ${activeClip === fullClip ? "the full story" : projectClips[activeClip - 1]} from ${title}`}
      >
        <source src={`/api/showcase/preview?slug=${slug}&clip=${activeClip}`} type="video/mp4" />
      </video>
      <div className={styles.exampleClipTags} aria-label={`Choose a clip from ${title}`}>
        <button
          type="button"
          disabled={!active}
          className={activeClip === fullClip ? styles.exampleClipTagActive : ""}
          aria-pressed={activeClip === fullClip}
          onClick={() => setActiveClip(fullClip)}
        >
          Full clip
        </button>
        {projectClips.map((label, index) => {
          const clipNumber = index + 1;
          return (
            <button
              key={label}
              type="button"
              disabled={!active}
              className={activeClip === clipNumber ? styles.exampleClipTagActive : ""}
              aria-pressed={activeClip === clipNumber}
              onClick={() => setActiveClip(clipNumber)}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
