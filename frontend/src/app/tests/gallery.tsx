"use client";

import Image from "next/image";
import Link from "next/link";
import { Download, ArrowLeft, ArrowRight, CheckCircle2 } from "lucide-react";
import { useState } from "react";
import type { voiceBenchmarks } from "@/lib/voice-benchmark";
import styles from "./tests.module.css";

type Tests = Awaited<ReturnType<typeof voiceBenchmarks>>;
export default function Gallery({ projects, videos }: { projects: Tests; videos: (string | null)[][] }) {
  const [selected, select] = useState(0);
  const [index, setIndex] = useState(0);
  const project = projects[selected];
  const clip = project.clips[index];
  const video = videos[selected][index];
  const count = videos.flat().filter(Boolean).length;
  function download() {
    const file = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = file;
    link.download = project.id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(file), 1000);
  }
  return <main className={styles.lab}>
    <header><Link href="/"><Image src="/brand/clipweave-mark.png" width={32} height={32} alt=""/>ClipWeave</Link>
      <span>Voice tests</span><span>{count} / {videos.flat().length} clips rendered</span></header>
    <div className={styles.intro}>
      <h1>The blue ribbon</h1>
      <p>One story, four clips, eight tests. Switch settings to compare the same scene.</p>
    </div>
    <div className={styles.layout}>
      <nav aria-label="Test projects">{projects.map((p, i) =>
        <button key={p.id} aria-pressed={selected === i} onClick={() => select(i)}>
          <b>{p.letter}</b><span>{p.name}<small>{p.gpu} · {p.steps} steps · {p.precision}</small></span>
          <small>{videos[i].filter(Boolean).length}/4</small>
        </button>)}</nav>
      <section>
        <div className={styles.row}>
          <div aria-live="polite"><h2>{project.letter} · {project.name}</h2><p>{project.purpose}</p></div>
          <button onClick={download}><Download size={16}/> Project JSON</button>
        </div>
        <div className={styles.screen}>
          {video ? <video key={video} controls playsInline src={video} aria-label={clip.title}/> : <>
            <Image src={clip.images[0].path!} alt="Zainab in a yellow jacket on a rainy Lagos street" fill unoptimized/>
            <span>Reference image · Awaiting render</span>
          </>}
        </div>
        <div className={styles.timeline}>{project.clips.map((c, i) =>
          <button key={c.title} aria-pressed={index === i} onClick={() => setIndex(i)}>
            <small>0{i+1} · 11s {videos[selected][i] && <CheckCircle2 size={13} aria-label="Rendered"/>}</small>{c.title}
          </button>)}</div>
        <div className={styles.script} aria-live="polite">
          <div className={styles.row}><h3>Clip {index+1} · {clip.title}</h3>
            <div><button disabled={!index} aria-label="Previous clip" onClick={() => setIndex(index-1)}><ArrowLeft size={16}/></button>
            <button disabled={index === 3} aria-label="Next clip" onClick={() => setIndex(index+1)}><ArrowRight size={16}/></button></div>
          </div>
          <blockquote>“{clip.line}”</blockquote><p>{clip.check}</p>
        </div>
        <div className={styles.voice}>
          <div><h3>Zainab · Reference voice</h3><p>Same sample for all four clips</p></div>
          <audio controls preload="metadata" aria-label="Original reference voice" src={clip.audios[0].path}/>
        </div>
        <details><summary>Prompt and render settings</summary>
          <p>{clip.prompt}</p>
          <p>{project.model} · {project.gpu} · {project.precision} · {project.attention} · {project.steps} steps ·
            {" "}{String(clip.workflow["1"].inputs.sampler_name)} / {String(clip.workflow["1"].inputs.scheduler)} · 1152 × 640 · 24 fps · Seed {clip.seed}</p>
          <a href={clip.images[0].path} download>Download image</a>
          <a href={clip.audios[0].path} download>Download voice</a>
        </details>
      </section>
    </div>
  </main>;
}
