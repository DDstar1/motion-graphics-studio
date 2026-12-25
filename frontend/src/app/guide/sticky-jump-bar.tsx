"use client";

import { type MouseEvent, useEffect, useRef } from "react";
import styles from "./guide.module.css";

const SECTIONS = [
  { id: "limits", label: "Limits" },
  { id: "generation-costs", label: "Generation costs" },
  { id: "original-idea", label: "Original idea" },
  { id: "narration", label: "Narration" },
  { id: "book-scene", label: "Book scene" },
  { id: "motion-graphics", label: "Motion graphics" },
  { id: "references", label: "References" },
  { id: "tips", label: "Tips" },
];

export default function StickyJumpBar() {
  const barRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function sync() {
      const nav = document.querySelector<HTMLElement>(
        'nav[aria-label="Main navigation"]'
      );
      if (nav && barRef.current) {
        barRef.current.style.top = `${nav.getBoundingClientRect().height}px`;
      }
    }
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  function scrollTo(e: MouseEvent<HTMLAnchorElement>, id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    const nav = document.querySelector<HTMLElement>(
      'nav[aria-label="Main navigation"]'
    );
    const navH = nav?.getBoundingClientRect().height ?? 0;
    const barH = barRef.current?.getBoundingClientRect().height ?? 0;
    const y = target.getBoundingClientRect().top + window.scrollY - navH - barH - 16;
    window.scrollTo({ top: y, behavior: "smooth" });
  }

  return (
    <nav ref={barRef} className={styles.jumpBar} aria-label="Jump to section">
      {SECTIONS.map((s) => (
        <a
          key={s.id}
          href={`#${s.id}`}
          className={styles.jumpPill}
          onClick={(e) => scrollTo(e, s.id)}
        >
          {s.label}
        </a>
      ))}
    </nav>
  );
}
