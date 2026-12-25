"use client";

import { useEffect, useRef, useState } from "react";
import type { Swiper as SwiperInstance } from "swiper";
import { A11y, Autoplay, EffectCoverflow, FreeMode, Navigation, Pagination } from "swiper/modules";
import { Swiper, SwiperSlide } from "swiper/react";
import {
  AtSign,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  Clapperboard,
  Combine,
  FilePenLine,
} from "lucide-react";
import styles from "@/app/landing.module.css";

const cards = [
  {
    title: "One wallet, every tool",
    body: "Top up once and spend across Create, Enhance, Edit, and Describe. See the cost before every job starts.",
    Icon: CircleDollarSign,
  },
  {
    title: "References that stick",
    body: "Upload characters and locations once. Mention them by name and they stay consistent across every clip you create.",
    Icon: AtSign,
  },
  {
    title: "Write naturally. Direct precisely.",
    body: "Describe what you want in plain words. The Director turns it into detailed instructions for the video model.",
    Icon: FilePenLine,
  },
  {
    title: "Enhance without re-creating",
    body: "Upload existing footage and get a sharper, higher-quality version back — no prompt needed.",
    Icon: Clapperboard,
  },
  {
    title: "Know what's in any video",
    body: "Drop in a clip and get a full transcript plus a visual description. Copy the text or use it as a starting point.",
    Icon: Combine,
  },
  {
    title: "Everything in one place",
    body: "Create, enhance, edit, describe, and download — all from one account, one studio, one workflow.",
    Icon: Check,
  },
];

export default function LandingWhyCarousel({ paidGeneration }: { paidGeneration: boolean }) {
  const features = paidGeneration ? cards : [
    { title: "Free to use", body: "Create, Enhance, Edit, and Describe are free for every account.", Icon: CircleDollarSign },
    ...cards.slice(1),
  ];
  const swiper = useRef<SwiperInstance | null>(null);
  const [active, setActive] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduceMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  function moveBy(direction: 1 | -1) {
    const next = (active + direction + cards.length) % cards.length;
    swiper.current?.slideToLoop(next);
    setActive(next);
  }

  return (
    <div
      className={styles.whyCarousel}
      role="region"
      aria-label="Reasons to choose Weavemotion"
    >
      <Swiper
        className={styles.whySwiper}
        modules={[A11y, Autoplay, EffectCoverflow, FreeMode, Navigation, Pagination]}
        slidesPerView={1.5}
        spaceBetween={10}
        centeredSlides
        loop
        loopAddBlankSlides={false}
        effect="coverflow"
        coverflowEffect={{ rotate: 45 }}
        freeMode={{ enabled: true }}
        pagination={{ clickable: true }}
        autoplay={reduceMotion ? false : { pauseOnMouseEnter: true }}
        speed={650}
        breakpoints={{
          620: { slidesPerView: 2.3, spaceBetween: 10 },
          1024: { slidesPerView: 2.5, spaceBetween: 10 },
        }}
        onSwiper={(instance) => {
          swiper.current = instance;
          setActive(instance.realIndex);
        }}
        onSlideChange={(instance) => setActive(instance.realIndex)}
      >
        {features.map(({ title, body, Icon }, index) => (
          <SwiperSlide key={title}>
            <article aria-label={`${index + 1} of ${cards.length}`}>
              <span className={styles.whyIcon}><Icon size={21} /></span>
              <h3>{title}</h3>
              <p>{body}</p>
            </article>
          </SwiperSlide>
        ))}
      </Swiper>
      <div className={styles.whyCarouselFooter}>
        <p aria-live="polite">{active + 1} / {cards.length}</p>
        <div className={styles.whyControls}>
          <button type="button" data-loading-feedback="off" onClick={() => moveBy(-1)} aria-label="Previous reason">
            <ChevronLeft size={18} />
          </button>
          <button type="button" data-loading-feedback="off" onClick={() => moveBy(1)} aria-label="Next reason">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
