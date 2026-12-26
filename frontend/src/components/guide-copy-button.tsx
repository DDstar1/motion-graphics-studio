"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import styles from "@/app/guide/guide.module.css";

export default function GuideCopyButton({
  text,
  label = "Copy agent instructions",
}: {
  text: string;
  label?: string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className={styles.copyControl}>
      <button
        type="button"
        className={styles.primary}
        onClick={() => void copy()}
      >
        {status === "copied" ? <Check size={17} /> : <Copy size={17} />}
        {status === "copied" ? "Copied" : label}
      </button>
      <span role="status">
        {status === "copied"
          ? "Paste this into your AI agent to begin."
          : status === "failed"
            ? "Clipboard unavailable. Select the text below or open the plain-text version."
            : ""}
      </span>
    </div>
  );
}
