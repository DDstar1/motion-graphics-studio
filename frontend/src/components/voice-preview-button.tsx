"use client";

import { LoaderCircle, Play } from "lucide-react";
import styles from "./voice-preview-button.module.css";

export function VoicePreviewButton({
  name,
  isPlaying,
  isLoading = false,
  disabled = false,
  className,
  onClick,
}: {
  name: string;
  isPlaying: boolean;
  isLoading?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
}) {
  const label = isLoading ? "Loading" : isPlaying ? "Pause" : "Play";
  return (
    <button
      type="button"
      className={[styles.button, className].filter(Boolean).join(" ")}
      onClick={onClick}
      disabled={disabled || isLoading}
      aria-label={`${label} ${name} preview`}
      aria-pressed={isPlaying}
      title={`${isPlaying ? "Pause" : "Preview"} ${name}`}
    >
      {isLoading ? <LoaderCircle size={16} className={styles.spinner} /> : isPlaying ? (
        <span className={styles.waveform} aria-hidden="true"><i /><i /><i /><i /></span>
      ) : <Play size={16} fill="currentColor" />}
    </button>
  );
}
