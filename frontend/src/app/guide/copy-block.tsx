"use client";

import { useState, type ReactNode } from "react";
import { Copy, Check } from "lucide-react";
import styles from "./guide.module.css";

const STRUCTURAL_HEADERS = [
  "VISUAL STYLE FOR EVERY CLIP:",
  "VISUAL STYLE:",
  "FILM:",
  "CHARACTERS",
  "VOICE AND SOUND:",
  "NARRATOR VOICE:",
  "SETTING:",
  "AMBIENCE AND MUSIC:",
  "SCENE",
  "DIALOGUE:",
];

function highlight(text: string): ReactNode[] {
  const lines = text.split("\n");
  return lines.map((line, i) => {
    const parts: ReactNode[] = [];
    let rest = line;
    let key = 0;

    // Comment lines (// ...)
    const commentIdx = rest.indexOf("//");
    if (commentIdx !== -1 && rest.slice(0, commentIdx).trim() === "") {
      if (commentIdx > 0) parts.push(rest.slice(0, commentIdx));
      parts.push(
        <span key={`c${key++}`} className={styles.synComment}>
          {rest.slice(commentIdx)}
        </span>
      );
      return (
        <span key={i}>
          {parts}
          {i < lines.length - 1 ? "\n" : null}
        </span>
      );
    }

    for (const hdr of STRUCTURAL_HEADERS) {
      const idx = rest.indexOf(hdr);
      if (idx !== -1) {
        if (idx > 0) parts.push(rest.slice(0, idx));
        parts.push(
          <span key={`h${key++}`} className={styles.synBlock}>
            {hdr}
          </span>
        );
        rest = rest.slice(idx + hdr.length);
        break;
      }
    }

    if (rest.startsWith("===")) {
      parts.push(
        <span key={`h${key++}`} className={styles.synBlock}>
          {rest}
        </span>
      );
      rest = "";
    }

    const refPattern = /@[A-Z][A-Za-z]+/g;
    let match: RegExpExecArray | null;
    let lastIdx = 0;
    const remaining = rest;
    while ((match = refPattern.exec(remaining)) !== null) {
      if (match.index > lastIdx)
        parts.push(remaining.slice(lastIdx, match.index));
      parts.push(
        <span key={`r${key++}`} className={styles.synRef}>
          {match[0]}
        </span>
      );
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < remaining.length) parts.push(remaining.slice(lastIdx));

    return (
      <span key={i}>
        {parts}
        {i < lines.length - 1 ? "\n" : null}
      </span>
    );
  });
}

export default function CopyBlock({
  title,
  children,
}: {
  title: string;
  children: string;
}) {
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(children).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className={styles.codeBlock}>
      <header>
        <span>{title}</span>
        <button
          type="button"
          className={styles.copyBtn}
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy template"}
        >
          {copied ? (
            <>
              <Check size={14} /> Copied
            </>
          ) : (
            <>
              <Copy size={14} /> Copy
            </>
          )}
        </button>
      </header>
      <pre>{highlight(children)}</pre>
    </div>
  );
}
