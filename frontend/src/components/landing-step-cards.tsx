"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from "framer-motion";
import {
  BookOpenText,
  Clapperboard,
  ImagePlus,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import styles from "@/app/landing.module.css";

const steps = [
  [BookOpenText, "Pick your tool", "Create from a script, enhance existing footage, edit a clip, or describe what's in a video."],
  [ImagePlus, "Upload or write", "Drop in a video file, paste a scene, or add reference images — each tool takes what it needs."],
  [Sparkles, "AI handles the work", "GPU workers process your job while you wait. Create uses a director; Enhance, Edit, and Describe run standalone."],
  [Clapperboard, "Download your result", "Review the output, copy the transcript, compare the enhanced footage, or merge your clips into one video."],
] as const;

type StepCardProps = {
  Icon: LucideIcon;
  title: string;
  copy: string;
  index: number;
  range: [number, number];
  targetScale: number;
  progress: MotionValue<number>;
  reduceMotion: boolean | null;
};

function StepCard({ Icon, title, copy, index, range, targetScale, progress, reduceMotion }: StepCardProps) {
  const scale = useTransform(progress, range, [1, targetScale]);
  const entranceStart = Math.max(0, index * 0.25 - 0.16);
  const entranceEnd = Math.max(0.12, index * 0.25 + 0.04);
  const y = useTransform(progress, [entranceStart, entranceEnd], [56, 0]);
  const opacity = useTransform(progress, [entranceStart, entranceEnd], [0, 1]);

  return (
    <div
      className={styles.stepCardContainer}
      style={{ "--card-index": index } as CSSProperties}
    >
      <motion.article
        className={styles.stepCard}
        style={{
          scale: reduceMotion ? 1 : scale,
          y: reduceMotion ? 0 : y,
          opacity: reduceMotion ? 1 : opacity,
        }}
      >
        <div className={styles.stepTop}>
          <Icon size={23} />
          <span>0{index + 1}</span>
        </div>
        <h3>{title}</h3>
        <p>{copy}</p>
      </motion.article>
    </div>
  );
}

export default function LandingStepCards() {
  const section = useRef<HTMLDivElement>(null);
  const [headingClearance, setHeadingClearance] = useState<number>();
  const { scrollYProgress } = useScroll({
    target: section,
    offset: ["start center", "end end"],
  });
  const reduceMotion = useReducedMotion();

  useLayoutEffect(() => {
    const heading = document.querySelector<HTMLElement>("[data-process-heading]");
    if (!heading) return;

    // Cards stop 4px below the pinned heading, which itself sits below the nav.
    const updateClearance = () => {
      const pinnedTop = parseFloat(getComputedStyle(heading).top) || 0;
      setHeadingClearance(Math.ceil(heading.getBoundingClientRect().height + pinnedTop) + 4);
    };

    updateClearance();
    const observer = new ResizeObserver(updateClearance);
    observer.observe(heading);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={styles.stepGrid}
      ref={section}
      style={
        headingClearance
          ? ({ "--step-heading-clearance": `${headingClearance}px` } as CSSProperties)
          : undefined
      }
    >
      {steps.map(([Icon, title, copy], index) => (
        <StepCard
          key={title}
          Icon={Icon}
          title={title}
          copy={copy}
          index={index}
          range={[index * 0.25, 1]}
          targetScale={1 - (steps.length - index) * 0.05}
          progress={scrollYProgress}
          reduceMotion={reduceMotion}
        />
      ))}
    </div>
  );
}
