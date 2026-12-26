"use client";

import { useState } from "react";
import { ArrowUpRight, Pause, Play } from "lucide-react";
import styles from "@/app/motion-home.module.css";

export default function MotionHero() {
  const [paused, setPaused] = useState(false);
  return (
    <div className={styles.composition} data-paused={paused}>
      <div className={styles.compositionHeader}>
        <span>
          <i /> CREATIVE PLAYGROUND
        </span>
        <span>001 — TYPE IN MOTION</span>
      </div>
      <div
        className={styles.canvas}
        role="img"
        aria-label="Animated typographic composition: Make it move, with orbiting graphic shapes"
      >
        <span className={styles.canvasLabel}>
          AN IDEA IS JUST THE BEGINNING.
        </span>
        <div className={styles.orbit} aria-hidden="true">
          <i />
          <i />
        </div>
        <div className={styles.motionCrosshair} aria-hidden="true">
          <i />
          <i />
          <span />
        </div>
        <div className={styles.kinetic} aria-hidden="true">
          <span>MAKE</span>
          <span className={styles.outline}>
            IT <ArrowUpRight />
          </span>
          <span>
            MOVE<span className={styles.smallStar}>✷</span>
          </span>
        </div>
        <span className={styles.canvasFooter}>
          WEAVEMOTION® <span>LET’S MAKE A LITTLE NOISE.</span>
        </span>
        <div className={styles.floatingTag} aria-hidden="true">
          <span /> YOUR IDEA, AMPLIFIED.
        </div>
      </div>
      <div className={styles.transport}>
        <button
          type="button"
          onClick={() => setPaused((value) => !value)}
          aria-label={paused ? "Play hero animation" : "Pause hero animation"}
          aria-pressed={paused}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </button>
        <span className={styles.transportLabel}>
          KINETIC TYPE / DESIGN EXPLORATION
        </span>
        <div className={styles.progress} aria-hidden="true">
          <span />
        </div>
        <span className={styles.loop}>LOOP ↻</span>
      </div>
    </div>
  );
}
