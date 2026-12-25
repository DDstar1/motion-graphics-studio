"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./coverflow-carousel.module.css";

const SCROLL_PX = 300;
const NAV_HEIGHT = 82;
const CARD_HEIGHT = 300;
const RADIUS = 280;
const TILT_X = -4;

interface Props {
  label: string;
  children: ReactNode[];
}

export default function CoverflowCarousel({ label, children }: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [angle, setAngle] = useState(0);

  const count = children.length;
  const slotDeg = 360 / count;
  const range = (count - 1) * SCROLL_PX;

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const stickyTop = window.innerHeight / 2 - NAV_HEIGHT / 2 - CARD_HEIGHT / 2;
      const offset = -(rect.top - stickyTop);
      const clamped = Math.max(0, Math.min(range, offset));
      setAngle(-(clamped / SCROLL_PX) * slotDeg);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      window.removeEventListener("scroll", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [range, slotDeg]);

  return (
    <div ref={trackRef} className={styles.track} style={{ height: range + 500 }}>
      <div className={styles.sticky}>
        <h3 className={styles.label}>{label}</h3>
        <div className={styles.scene}>
          <div
            className={styles.ring}
            style={{
              transform: `rotateX(${TILT_X}deg) rotateY(${angle.toFixed(2)}deg)`,
            }}
          >
            {children.map((child, i) => {
              const cardAngle = i * slotDeg;
              const facing = ((cardAngle + angle) % 360 + 360) % 360;
              const inFront = facing < 90 || facing > 270;
              const scrollProgress = -angle / slotDeg;
              const wrapping = Math.abs(i - scrollProgress) > count / 2;
              const visible = inFront && !wrapping;
              return (
                <div
                  key={i}
                  className={styles.card}
                  style={{
                    transform: `rotateY(${cardAngle}deg) translateZ(${RADIUS}px)`,
                    opacity: visible ? 1 : 0,
                  }}
                >
                  {child}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
