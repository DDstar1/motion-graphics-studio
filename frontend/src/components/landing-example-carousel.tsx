"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, SyntheticEvent } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import LandingExampleButton from "./landing-example-button";
import LandingShowcaseVideo from "./landing-showcase-video";
import styles from "@/app/landing.module.css";

const projects = [
  {
    slug: "last-train-in-kyoto" as const,
    title: "Last Train in Kyoto",
    kicker: "Finished story",
    summary: "Yuki falls asleep on the final train home and wakes inside a carriage changed by lantern light, fox passengers, and a quiet mystery.",
    references: ["@Yuki", "Last train", "Lantern carriage"],
    sequence: [["Last Ride", "Set the mood"], ["Lantern Wake", "Reveal the change"], ["Fox Carriage", "Carry the story forward"]],
    result: "6 approved clips, merged into one story.",
    poster: "/landing/yuki-kyoto.webp",
    clipCount: 6,
  },
  {
    slug: "light-still-on" as const,
    title: "The Light Still On",
    kicker: "Finished story",
    summary: "After a difficult interview, Zainab hears her father's voice note and runs through the rain to the light waiting at home.",
    references: ["@Zainab", "@RedUmbrella", "@BlueGate", "@Papa"],
    sequence: [["The call", "Set the change"], ["Run home", "Carry the feeling"], ["The embrace", "Bring it home"]],
    result: "3 approved clips, merged into one story.",
    poster: "/landing/zainab-rain.jpg",
    clipCount: 3,
  },
  {
    slug: "last-train-to-haneul" as const,
    title: "Last Train to Haneul",
    kicker: "Finished story",
    summary: "A handwritten ticket sends Min-jae into Seoul’s midnight rain, where a vanished friend waits aboard a train bound for a station erased from every map.",
    references: ["@MinJae", "@SeoYeon", "@Platform6", "@HaneulStation"],
    sequence: [["The ticket after midnight", "Find the invitation"], ["Platform 6", "Step into the impossible"], ["The passenger who waited", "Face the missing years"]],
    result: "4 approved clips, ready as one story.",
    poster: "https://hjhvtnvffpppzpdzozbq.supabase.co/storage/v1/object/public/comfytr-reference-images/341bf0c2-37dc-4899-a40e-7eee6b18105c/21609508-1a1f-461a-8552-83d114ba7c3d/original.webp",
    clipCount: 4,
  },
  {
    slug: "red-signal-the-extraction" as const,
    title: "Red Signal: The Extraction",
    kicker: "Finished story",
    summary: "In a war-ruined city, Lyra Vex carries stolen evidence through ash rain. Sniper fire forces strangers to run together and begin a dangerous alliance.",
    references: ["@LyraVex", "@JosieKael", "@WrenAvo", "@RuinedCity"],
    sequence: [["Ash Rain", "Set the escape"], ["The Red Cone", "Close the trap"], ["Trust Under Fire", "Choose the alliance"]],
    result: "5 approved clips, ready as one story.",
    poster: "https://hjhvtnvffpppzpdzozbq.supabase.co/storage/v1/object/public/comfytr-reference-images/341bf0c2-37dc-4899-a40e-7eee6b18105c/a349d808-eb9d-4436-81a7-5a173e7f2289/original.jpg",
    clipCount: 5,
  },
  {
    slug: "red-fields-of-varga" as const,
    title: "The Red Fields of Varga",
    kicker: "Finished story",
    summary: "In the siege of Varga, a field medic and a teenage signal runner cross a city of shellfire, mud, and impossible choices to reach the last bridge before dawn.",
    references: ["@Mara", "@Niko", "Varga siege", "Last bridge"],
    sequence: [["Before the barrage", "Enter the siege"], ["No room for mercy", "Face the cost"], ["The last bridge", "Hold until dawn"]],
    result: "7 approved clips, merged into one story.",
    poster: "",
    clipCount: 7,
  },
];

// A stacked-cards carousel (the look of Swiper's "cards" effect): the active
// card sits in front, the others peek out behind it, and navigation rewinds
// from the last card to the first.
const AUTOPLAY_MS = 6000;
const SWIPE_PX = 70;
const MAX_DEPTH = 3;

function isInteractive(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("a, button, video, input, [role=button]"));
}

export default function LandingExampleCarousel() {
  const count = projects.length;
  const [active, setActive] = useState(0);
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [playingCard, setPlayingCard] = useState<number | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const pointer = useRef<{ x: number; y: number; id: number } | null>(null);

  const next = useCallback(() => setActive((current) => (current + 1) % count), [count]);
  const previous = useCallback(() => setActive((current) => (current - 1 + count) % count), [count]);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotion = () => setReduceMotion(query.matches);
    const updateVisibility = () => setPageVisible(document.visibilityState === "visible");
    updateMotion();
    query.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    return () => {
      query.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);

  // Autoplay pauses on hover, while dragging, while an example video plays,
  // in a background tab, and for reduced-motion users.
  const paused = hovered || dragging || playingCard === active || reduceMotion || !pageVisible;
  useEffect(() => {
    if (paused || count < 2) return;
    const timer = window.setTimeout(next, AUTOPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [paused, active, next, count]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || isInteractive(event.target)) return;
    pointer.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
  }
  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const origin = pointer.current;
    if (!origin || origin.id !== event.pointerId) return;
    const dx = event.clientX - origin.x;
    // Leave vertical scrolling to the page until the gesture is clearly sideways.
    if (!dragging) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(event.clientY - origin.y)) return;
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setDrag(dx);
  }
  function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointer.current || pointer.current.id !== event.pointerId) return;
    pointer.current = null;
    if (dragging) {
      if (drag <= -SWIPE_PX) next();
      else if (drag >= SWIPE_PX) previous();
    }
    setDragging(false);
    setDrag(0);
  }
  const onVideoPlay = (event: SyntheticEvent) => {
    if (!(event.target instanceof HTMLVideoElement)) return;
    const card = event.target.closest<HTMLElement>("[data-card-index]");
    if (card?.dataset.active) setPlayingCard(Number(card.dataset.cardIndex));
  };
  const onVideoStop = (event: SyntheticEvent) => {
    if (!(event.target instanceof HTMLVideoElement)) return;
    const card = event.target.closest<HTMLElement>("[data-card-index]");
    if (card) {
      const index = Number(card.dataset.cardIndex);
      setPlayingCard((current) => current === index ? null : current);
    }
  };

  return (
    <div
      className={styles.exampleCarousel}
      role="region"
      aria-roledescription="carousel"
      aria-label="Example Weavemotion projects"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") next();
        else if (event.key === "ArrowLeft") previous();
      }}
    >
      <div className={styles.cardStage}>
      <div className={styles.exampleArrowTrack}>
        <div className={styles.exampleArrowRail}>
          <button type="button" data-loading-feedback="off" className={styles.exampleNavButton} onClick={previous} aria-label="Previous example project">
            <ArrowLeft size={18} />
          </button>
          <button type="button" data-loading-feedback="off" className={styles.exampleNavButton} onClick={next} aria-label="Next example project">
            <ArrowRight size={18} />
          </button>
        </div>
      </div>
      <div
        className={styles.cardStack}
        data-dragging={dragging || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPlayCapture={onVideoPlay}
        onPauseCapture={onVideoStop}
        onEndedCapture={onVideoStop}
      >
        {projects.map((project, index) => {
          // Position relative to the front card: 0 in front, positive stacked
          // behind to the right, negative stacked behind to the left.
          const offset = index - active;
          const depth = Math.min(Math.abs(offset), MAX_DEPTH);
          const isActive = offset === 0;
          const x = isActive ? drag : Math.sign(offset) * depth * 22;
          const rotate = isActive ? drag / 24 : Math.sign(offset) * depth * 2.5;
          const scale = isActive ? 1 : 1 - depth * 0.04;
          return (
            <div
              key={project.slug}
              className={styles.stackCard}
              data-active={isActive || undefined}
              data-card-index={index}
              style={{
                transform: `translate3d(${x}px, 0, 0) rotate(${rotate}deg) scale(${scale})`,
                zIndex: count - Math.abs(offset),
                opacity: Math.abs(offset) > MAX_DEPTH ? 0 : 1,
              }}
              role="group"
              aria-roledescription="slide"
              aria-label={`${index + 1} of ${count}: ${project.title}`}
              aria-hidden={!isActive}
              inert={!isActive}
            >
              <article className={`${styles.exampleStory} ${styles.kyotoStory}`}>
                <LandingShowcaseVideo active={isActive} slug={project.slug} title={project.title} poster={project.poster} clipCount={project.clipCount} />
                <div className={styles.exampleContent}>
                  <p className={styles.exampleKicker}>{project.kicker}</p>
                  <h3>{project.title}</h3>
                  <p className={styles.exampleSummary}>{project.summary}</p>
                  <div className={styles.exampleReferences} aria-label={`References used in ${project.title}`}>
                    {project.references.map((reference) => <span key={reference}>{reference}</span>)}
                  </div>
                  <ol className={styles.exampleSequence}>
                    {project.sequence.map(([title, detail]) => <li key={title}><strong>{title}</strong><span>{detail}</span></li>)}
                  </ol>
                  <p className={styles.exampleResult}>{project.result}</p>
                  <LandingExampleButton slug={project.slug} className={styles.exampleAction}>
                    Open studio <ArrowRight size={16} />
                  </LandingExampleButton>
                </div>
              </article>
            </div>
          );
        })}
      </div>
      </div>
      <div className={styles.exampleCarouselFooter}>
        <div className={styles.examplePagination} role="tablist" aria-label="Choose an example project">
          {projects.map((project, index) => (
            <button
              key={project.slug}
              type="button"
              role="tab"
              aria-selected={index === active}
              aria-label={`Show ${project.title}`}
              className={styles.exampleDot}
              data-active={index === active || undefined}
              onClick={() => setActive(index)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
