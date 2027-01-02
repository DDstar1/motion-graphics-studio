"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PointerEvent } from "react";
import { ArrowLeft, ArrowRight, Pause, Play } from "lucide-react";
import styles from "@/app/motion-home.module.css";

const projects = [
  { name: "Charlie’s Gym", category: "Promote an offer", file: "charlies-gym" },
  {
    name: "Tradologie",
    category: "Explain your value",
    file: "tradologie-promo",
  },
  {
    name: "GlowUp Skincare",
    category: "Build brand recognition",
    file: "glowup-skincare",
  },
  {
    name: "SwiftHaul",
    category: "Make your service memorable",
    file: "swifthaul",
  },
  {
    name: "AuraSound",
    category: "Bring your product to life",
    file: "aurasound",
  },
  { name: "Weavemotion — Centre Stage", category: "Put your brand in the spotlight", file: "weavemotion-centre-stage" },
  { name: "Weavemotion — Make Your Move", category: "Turn an idea into a campaign", file: "weavemotion-make-your-move" },
  { name: "Seasonal Suit Offer", category: "Promote a seasonal offer", file: "tailor-seasonal-offer" },
];
const motionQuery = "(prefers-reduced-motion: reduce)";
function subscribeMotion(callback: () => void) {
  const media = window.matchMedia(motionQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
function reducedMotion() {
  return window.matchMedia(motionQuery).matches;
}

export default function ShowcaseCarousel() {
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const videos = useRef<Array<HTMLVideoElement | null>>([]);
  const slides = useRef<Array<HTMLElement | null>>([]);
  const current = useRef(0);
  const hovering = useRef(false);
  const visible = useRef(false);
  const [index, setIndex] = useState(0);
  const [order, setOrder] = useState(() => projects.map((_, i) => i));
  const orderRef = useRef(order);
  const position = useRef(0);
  const adjustment = useRef<{ reset: boolean; shift: number } | null>(null);
  const pointerDown = useRef(false);
  const desktopDrag = useRef<{ row: number; startX: number; startScroll: number }>({ row: -1, startX: 0, startScroll: 0 });
  const manualUntil = useRef(0);
  const frameState = useRef({ paused: false, reduced: true });
  const [paused, setPaused] = useState(false);
  const reduceMotion = useSyncExternalStore(
    subscribeMotion,
    reducedMotion,
    () => true,
  );

  const startDesktopDrag = (row: number, event: PointerEvent<HTMLDivElement>) => {
    desktopDrag.current = { row, startX: event.clientX, startScroll: event.currentTarget.scrollLeft };
    event.currentTarget.setPointerCapture(event.pointerId);
    root.current?.setAttribute("data-dragging", "true");
  };
  const moveDesktopDrag = (row: number, event: PointerEvent<HTMLDivElement>) => {
    const drag = desktopDrag.current;
    if (drag.row !== row) return;
    event.currentTarget.scrollLeft = drag.startScroll - (event.clientX - drag.startX);
  };
  const endDesktopDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    desktopDrag.current.row = -1;
    root.current?.removeAttribute("data-dragging");
  };

  const renderProject = (projectIndex: number, duplicate = false) => {
    const project = projects[projectIndex];
    return (
      <article
        key={`${project.file}-${duplicate ? "duplicate" : "primary"}`}
        className={`${styles.project} ${styles.carouselSlide} ${styles.desktopShowcaseCard}`}
        role="group"
        aria-hidden={duplicate ? true : undefined}
        aria-roledescription="slide"
        aria-label={`${projectIndex + 1} of ${projects.length}: ${project.name}`}
      >
        <div className={styles.projectMedia}>
          <video
            ref={(node) => {
              if (!duplicate) videos.current[projectIndex] = node;
            }}
            controls={!duplicate}
            playsInline
            preload="none"
            tabIndex={duplicate ? -1 : 0}
            poster={`/landing/motion/${project.file}.jpg`}
            aria-label={duplicate ? undefined : `Motion graphics showcase: ${project.name}`}
            onPlay={(event) => {
              videos.current.forEach((video) => {
                if (video && video !== event.currentTarget) video.pause();
              });
            }}
          >
            <source
              src={`https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/${project.file}.mp4`}
              type="video/mp4"
            />
            Your browser does not support HTML video.
          </video>
        </div>
        <div className={styles.projectCaption}>
          <div>
            <span>{project.category}</span>
            <h3>{project.name}</h3>
          </div>
          <span className={styles.projectNumber}>/0{projectIndex + 1}</span>
        </div>
      </article>
    );
  };

  const pauseVideos = useCallback(() => {
    videos.current.forEach((video) => video?.pause());
  }, []);

  const showSlide = useCallback((next: number, manual = false) => {
    if (manual) pauseVideos();
    const at = orderRef.current.indexOf(next);
    adjustment.current = { reset: true, shift: 0 };
    const rotated = [...orderRef.current.slice(at), ...orderRef.current.slice(0, at)];
    orderRef.current = rotated;
    setOrder(rotated);
    current.current = next;
    setIndex(next);
  }, [pauseVideos]);

  useLayoutEffect(() => {
    orderRef.current = order;
    const pending = adjustment.current;
    if (!track.current || !pending) return;
    position.current = pending.reset ? 0 : Math.max(0, position.current - pending.shift);
    track.current.scrollLeft = position.current;
    adjustment.current = null;
  }, [order]);

  useEffect(() => { frameState.current = { paused, reduced: reduceMotion }; }, [paused, reduceMotion]);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible.current = entry.isIntersecting;
      },
      { threshold: 0.35 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let frame = 0;
    let previous = 0;
    function release() { if (!pointerDown.current) return; pointerDown.current = false; manualUntil.current = performance.now() + 800; }
    function tick(now: number) {
      const delta = previous ? Math.min(64, now - previous) : 0;
      previous = now;
      const viewport = track.current;
      const desktopBento = window.matchMedia("(min-width: 701px)").matches;
      const focused = root.current?.contains(document.activeElement) && !(document.activeElement as HTMLElement)?.hasAttribute("data-auto-control");
      if (viewport && (pointerDown.current || now < manualUntil.current)) position.current = viewport.scrollLeft;
      else if (viewport && !desktopBento && !adjustment.current && !frameState.current.paused && !frameState.current.reduced
          && visible.current && !document.hidden && !hovering.current && !focused
          && !videos.current.some(video => video && !video.paused && !video.ended)) {
        // Fractional accumulation keeps a consistent 40px/s on both low- and high-refresh screens.
        position.current += delta * 0.04;
        viewport.scrollLeft = position.current;
        const first = slides.current[orderRef.current[0]];
        const second = slides.current[orderRef.current[1]];
        const step = first && second ? second.offsetLeft - first.offsetLeft : 0;
        if (step > 0 && position.current >= step) {
          // Move only an entirely offscreen card to the end. Stable React keys retain one video per project.
          adjustment.current = { reset: false, shift: step };
          const rotated = [...orderRef.current.slice(1), orderRef.current[0]];
          orderRef.current = rotated;
          setOrder(rotated);
        }
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("pointerup", release); window.removeEventListener("pointercancel", release); };
  }, []);

  function updatePosition() {
    const viewport = track.current;
    if (!viewport) return;
    const centre = viewport.scrollLeft;
    let nearest = 0;
    let distance = Infinity;
    slides.current.forEach((slide, i) => {
      if (!slide) return;
      const delta = Math.abs(slide.offsetLeft - centre);
      if (delta < distance) {
        nearest = i;
        distance = delta;
      }
    });
    current.current = nearest;
    setIndex(nearest);
  }

  return (
    <div
      ref={root}
      className={styles.carousel}
      data-paused={paused || reduceMotion ? "true" : "false"}
      role="region"
      aria-roledescription="carousel"
      aria-label="Video showcase"
      onMouseEnter={() => {
        hovering.current = true;
      }}
      onMouseLeave={() => {
        hovering.current = false;
      }}
    >
      <div className={styles.carouselToolbar}>
        <p>Explore the work. Play a video to take a closer look.</p>
        <button
          type="button"
          className={styles.carouselAuto}
          data-auto-control="true"
          disabled={reduceMotion}
          aria-pressed={paused || reduceMotion}
          onClick={() => setPaused((value) => !value)}
          aria-label={
            reduceMotion
              ? "Automatic sliding disabled by reduced motion"
              : paused
                ? "Start automatic sliding"
                : "Pause automatic sliding"
          }
        >
          {paused || reduceMotion ? <Play size={14} /> : <Pause size={14} />}
          {reduceMotion
            ? "Motion off"
            : paused
              ? "Auto-slide off"
              : "Auto-slide on"}
        </button>
      </div>
      <div
        ref={track}
        data-showcase-track="true"
        className={styles.carouselTrack}
        onPointerDown={() => { pointerDown.current = true; }}
        onWheel={() => { manualUntil.current = performance.now() + 800; }}
        onScroll={updatePosition}
      >
        {order.map((i) => { const project = projects[i]; return (
          <article
            ref={(node) => {
              slides.current[i] = node;
            }}
            key={project.file}
            className={`${styles.project} ${styles.carouselSlide}`}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${projects.length}: ${project.name}`}
          >
            <div className={styles.projectMedia}>
              <video
                ref={(node) => {
                  videos.current[i] = node;
                }}
                controls
                playsInline
                preload="none"
                poster={`/landing/motion/${project.file}.jpg`}
                aria-label={`Motion graphics showcase: ${project.name}`}
                onPlay={(event) => {
                  videos.current.forEach((video) => {
                    if (video && video !== event.currentTarget) video.pause();
                  });
                }}
              >
                <source
                  src={`https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev/videos/showcase/${project.file}.mp4`}
                  type="video/mp4"
                />
                Your browser does not support HTML video.
              </video>
            </div>
            <div className={styles.projectCaption}>
              <div>
                <span>{project.category}</span>
                <h3>{project.name}</h3>
              </div>
              <span className={styles.projectNumber}>/0{i + 1}</span>
            </div>
          </article>
        ); })}
      </div>
      <div className={styles.desktopShowcase} aria-label="Continuous video showcase">
        {[projects.slice(0, 4), projects.slice(4)].map((row, rowIndex) => (
          <div
            className={styles.desktopShowcaseViewport}
            key={`showcase-row-${rowIndex}`}
            onPointerDown={(event) => startDesktopDrag(rowIndex, event)}
            onPointerMove={(event) => moveDesktopDrag(rowIndex, event)}
            onPointerUp={endDesktopDrag}
            onPointerCancel={endDesktopDrag}
          >
            <div className={`${styles.desktopShowcaseTrack} ${rowIndex === 1 ? styles.desktopShowcaseTrackReverse : ""}`}>
              {row.map((project) => renderProject(projects.indexOf(project)))}
              {row.map((project) => renderProject(projects.indexOf(project), true))}
            </div>
          </div>
        ))}
      </div>
      <div className={styles.carouselControls}>
        <div className={styles.carouselArrows}>
          <button
            type="button"
            aria-label="Previous showcase"
            onClick={() =>
              showSlide((index - 1 + projects.length) % projects.length, true)
            }
          >
            <ArrowLeft size={18} />
          </button>
          <button
            type="button"
            aria-label="Next showcase"
            onClick={() => showSlide((index + 1) % projects.length, true)}
          >
            <ArrowRight size={18} />
          </button>
        </div>
        <div className={styles.carouselDots} aria-label="Choose a showcase">
          {projects.map((project, i) => (
            <button
              key={project.file}
              type="button"
              aria-label={`Show ${project.name}`}
              aria-current={index === i ? "true" : undefined}
              onClick={() => showSlide(i, true)}
            >
              <span />
            </button>
          ))}
        </div>
        <span className={styles.carouselCount}>
          {String(index + 1).padStart(2, "0")} /{" "}
          {String(projects.length).padStart(2, "0")}
        </span>
      </div>
    </div>
  );
}
