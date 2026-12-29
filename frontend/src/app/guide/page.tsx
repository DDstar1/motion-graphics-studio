import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, FileText, ListChecks } from "lucide-react";
import LandingNav from "@/components/landing-nav";
import LandingFooter from "@/components/landing-footer";
import GuideCopyButton from "@/components/guide-copy-button";
import {
  motionAgentGuide,
  visualBriefExample,
} from "@/lib/motion-prompt-guide";
import home from "@/app/motion-home.module.css";
import styles from "./guide.module.css";

export const metadata: Metadata = {
  title: "AI agent prompt guide — Weavemotion",
  description:
    "Technical instructions for AI agents writing Weavemotion briefs: interview questions, scene structure, timing, references, narration and validation.",
};

export default function GuidePage() {
  return (
    <div className={home.page}>
      <LandingNav />
      <main className={styles.guide}>
        <header className={styles.header}>
          <p className={styles.eyebrow}>WEAVEMOTION / AGENT PLAYBOOK</p>
          <h1>
            A better brief.
            <br />
            <span>A more precise video.</span>
          </h1>
          <p>
            Give your AI agent a technical playbook for writing your Weavemotion
            brief. It covers what to ask you, how to specify each scene, and
            what to check before handing the prompt back.
          </p>
          <div className={styles.actions}>
            <GuideCopyButton text={motionAgentGuide} />
            <a href="/guide/prompt" className={styles.textLink}>
              Open plain text <ArrowUpRight size={15} />
            </a>
          </div>
        </header>
        <div className={styles.readingLayout}>
          <aside className={styles.contents} aria-label="On this page">
            <span>ON THIS PAGE</span>
            <a href="#use-the-guide">How to use it</a>
            <a href="#agent-instructions">Agent instructions</a>
            <a href="#example">Worked example</a>
            <a href="#handoff">Before rendering</a>
          </aside>
          <div className={styles.article}>
            <section id="use-the-guide">
              <p className={styles.eyebrow}>01 / START HERE</p>
              <h2>Paste the instructions into your agent.</h2>
              <p>
                Use the copy button, paste the instructions into your AI
                assistant, and describe the video you want. You can also give an
                agent this page’s URL or the plain-text link above.
              </p>
              <ol className={styles.steps}>
                <li>
                  <strong>Resolve the missing decisions.</strong> Your agent
                  should ask about the audience, exact message, visual style,
                  length, narration and available brand assets.
                </li>
                <li>
                  <strong>Build a scene-by-scene brief.</strong> Keep
                  backgrounds, exact on-screen text, movement and transitions
                  separate. Map every reference image to its scene.
                </li>
                <li>
                  <strong>Check, then paste into the studio.</strong> Your agent
                  returns a structured brief, not code or an API payload. You
                  approve the script and settings.
                </li>
              </ol>
            </section>
            <section id="agent-instructions">
              <p className={styles.eyebrow}>02 / COPYABLE CONTRACT</p>
              <h2>Instructions for your AI agent.</h2>
              <p>
                The full text below is included in the copy button. It contains
                the interview sequence, current output constraints, a scene
                template and a final validation checklist.
              </p>
              <div className={styles.contractHeading}>
                <span>
                  <FileText size={16} /> WEAVEMOTION AGENT INSTRUCTIONS
                </span>
                <a href="/guide/prompt">Read as plain text ↗</a>
              </div>
              <pre className={styles.contract}>{motionAgentGuide}</pre>
            </section>
            <section id="example">
              <p className={styles.eyebrow}>03 / WORKED EXAMPLE</p>
              <h2>What a finished brief looks like.</h2>
              <p>
                A fictional 15-second, visual-only coffee launch. The product
                image is an example filename, not an included asset. Replace it
                with a real upload; this example does not generate a video.
              </p>
              <GuideCopyButton
                text={visualBriefExample}
                label="Copy example brief"
              />
              <details className={styles.example}>
                <summary>Read the complete three-scene brief</summary>
                <pre className={styles.contract}>{visualBriefExample}</pre>
              </details>
            </section>
            <section id="handoff" className={styles.handoff}>
              <ListChecks size={25} />
              <h2>The brief is the handoff, not the render.</h2>
              <p>
                Upload the reference images named in your brief. Check the
                separate Script field, choose the voice-over mode or visual-only
                duration, then choose music, effects and animated backgrounds
                before creating the scene plan. Review the generated scenes;
                changing render options requires updating the plan. Confirm the
                displayed usage before creating your video.
              </p>
              <Link href="/studio" className={styles.textLink}>
                Open the studio <ArrowUpRight size={16} />
              </Link>
            </section>
          </div>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}
