"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import styles from "./motion-scene-review.module.css";

type Scene = { title: string; visual: string; onScreenText: string; startWord: number; endWord: number };
export default function MotionSceneReview({ plan, narrated }: {
  plan: { title: string; visualDirection: string; scenes: Scene[] }; narrated: boolean;
}) {
  const [selection, setSelection] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const index = Math.min(selection, Math.max(0, plan.scenes.length - 1));
  const scene = plan.scenes[index];
  return <div className={styles.review}>
    <div className={styles.overview}>
      <div><span className={styles.label}>{plan.scenes.length} scenes</span><h3>{plan.title}</h3></div>
      <p className={expanded ? undefined : styles.short}>{plan.visualDirection}</p>
      <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Less direction" : "Read direction"}</button>
    </div>
    {scene ? <div className={styles.workspace}>
      <nav aria-label="Scenes" className={styles.list}>{plan.scenes.map((item, i) =>
        <button type="button" key={i} aria-pressed={index === i} onClick={() => setSelection(i)}>
          <span className={styles.number}>{String(i+1).padStart(2,"0")}</span><span>{item.title}</span>
        </button>)}</nav>
      <article className={styles.detail} aria-live="polite">
        <div className={styles.heading}><span className={styles.label}>Scene {index+1} of {plan.scenes.length}</span>
          {!narrated && <span className={styles.timing}>{scene.startWord}–{scene.endWord+1}s</span>}</div>
        <h4>{scene.title}</h4>
        <span className={styles.label}>What happens</span><p>{scene.visual}</p>
        {scene.onScreenText && <div className={styles.caption}><span className={styles.label}>On-screen text</span><blockquote>{scene.onScreenText}</blockquote></div>}
        <div className={styles.paging}>
          <button type="button" disabled={!index} onClick={() => setSelection(index-1)}><ArrowLeft size={15}/>Previous</button>
          <button type="button" disabled={index === plan.scenes.length-1} onClick={() => setSelection(index+1)}>Next scene<ArrowRight size={15}/></button>
        </div>
      </article>
    </div> : <p>No scenes yet. Update your plan to continue.</p>}
  </div>;
}
