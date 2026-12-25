"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AudioLines, Captions, Mic, Music2, Palette, Play, Scissors, Smartphone, UserRound } from "lucide-react";
import styles from "@/app/landing.module.css";
import CoverflowCarousel from "./coverflow-carousel";

// Only list what every signed-in creator can use today. Voice cloning, Voice
// Design and generated music are owner-only, so they are not promised here.
const groups = [
  {
    label: "Sound & voice",
    cards: [
      { Icon: AudioLines, title: "Clips that speak", body: "Every clip is generated with its own sound, and your characters can speak the lines you write." },
      { Icon: Mic, title: "Narrate your story", body: "Choose a narrator voice. Weavemotion pulls out the spoken script and shows the cost before any audio is made." },
      { Icon: UserRound, title: "Give characters a voice", body: "Attach a voice to a character reference so they sound like themselves in every clip." },
      { Icon: Music2, title: "Your music and ambience", body: "Upload music, ambience or sound effects once, then place them in any of your videos." },
    ],
  },
  {
    label: "Edit & finish",
    cards: [
      { Icon: Scissors, title: "Edit without generating again", body: "Trim or cut moments, add sounds and captions to a finished clip. Edits never start a new render, and you can restore the original at any time." },
      { Icon: Captions, title: "Captions built in", body: "Add captions to your video, then adjust the wording and timing yourself." },
      { Icon: Smartphone, title: "Made for every screen", body: "Widescreen 16:9, vertical 9:16 for TikTok, Reels and Shorts, or square 1:1." },
      { Icon: Palette, title: "Choose the look", body: "Match your reference images, or pick Realism, Cinematic, Documentary, Dreamlike or Animated." },
      { Icon: Play, title: "Generate the whole story", body: "Render every clip in order with one click, or go one clip at a time and approve as you go." },
    ],
  },
];

type Card = (typeof groups)[number]["cards"][number];

// Scroll distance, in px, a card holds before it starts turning, and the
// distance that turns it through its full 360°.
// No extra hold: the faded second half of each turn already acts as the pause.
const HOLD_PX = 0;
const TURN_PX = 380;
const STEP_PX = HOLD_PX + TURN_PX;
// Past this angle the turning card passes behind the rest of the deck.
const BEHIND_AT_DEG = 150;
// Height of the pinned group label above the deck (matches --deck-label).
const LABEL_PX = 32;
// The pile is a fan hinged at the shared bottom-right pivot: each layer under
// the active card sits a uniform step further round. The whole fan rotates as
// the active card turns, so the card becoming active arrives at exactly 0°.
// At most three layers show.
const PILE_STEP_DEG = -4;
const PILE_LAYERS = 3;

/** Pose for a card `depth` layers below the active one; fractional while the fan rotates. */
function pilePose(depth: number, direction = 1) {
  const transform = `rotate(${(Math.min(depth, PILE_LAYERS + 1) * PILE_STEP_DEG * direction).toFixed(2)}deg)`;
  // Layers past the visible fan fade in as they rotate up into it.
  return { transform, opacity: depth > PILE_LAYERS ? Math.max(0, 1 - (depth - PILE_LAYERS)) : 1 };
}

/** Phones without reduced motion get the scroll-linked deck; everyone else the grid. */
function useDeckMode() {
  const [deck, setDeck] = useState(false);
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 620px)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setDeck(phone.matches && !reduced.matches);
    update();
    phone.addEventListener("change", update);
    reduced.addEventListener("change", update);
    return () => {
      phone.removeEventListener("change", update);
      reduced.removeEventListener("change", update);
    };
  }, []);
  return deck;
}

function CardBody({ card }: { card: Card }) {
  const { Icon, title, body } = card;
  return (
    <>
      <span className={styles.capabilityIcon} aria-hidden="true"><Icon size={19} /></span>
      <strong>{title}</strong>
      <p>{body}</p>
    </>
  );
}


/**
 * The deck pins in the middle of the screen. Scrolling turns the top card
 * clockwise around its bottom-right corner after a short hold; it swings away
 * to reveal the next card, continues behind the deck and settles at the back.
 * A vertical line in the left margin shows how far through the deck you are.
 */
/**
 * `mirrored` decks pivot on the bottom-left corner and turn anticlockwise,
 * with the fan mirrored; the default pivots bottom-right and turns clockwise.
 */
function CapabilityDeck({ label, cards, mirrored = false }: { label: string; cards: Card[]; mirrored?: boolean }) {
  const direction = mirrored ? -1 : 1;
  const track = useRef<HTMLDivElement>(null);
  const deck = useRef<HTMLUListElement>(null);
  const [height, setHeight] = useState(0);
  const [scrolled, setScrolled] = useState(0);
  // Only the pinned deck shows its progress line, so two decks never overlap.
  const [active, setActive] = useState(false);
  // Every card but the last holds then turns; the last card holds at the end.
  const range = (cards.length - 1) * STEP_PX + HOLD_PX;

  // Every card shares the tallest card's size, so the deck never changes shape.
  useEffect(() => {
    const list = deck.current;
    if (!list) return;
    const measure = () => {
      list.style.setProperty("--deck-height", "auto");
      const tallest = Math.max(...Array.from(list.children, child => (child as HTMLElement).scrollHeight));
      list.style.removeProperty("--deck-height");
      setHeight(Math.ceil(tallest));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [cards]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const element = track.current;
      if (!element || !height) return;
      // 0 when the deck first reaches the middle of the screen.
      const offset = (window.innerHeight - height) / 2 - LABEL_PX - element.getBoundingClientRect().top;
      setScrolled(Math.min(range, Math.max(0, offset)));
      setActive(offset >= 0 && offset <= range);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [range, height]);

  const trackStyle = { "--deck-height": `${height}px`, height: height ? LABEL_PX + height + range : undefined } as CSSProperties;
  return (
    <div ref={track} className={styles.deckTrack} style={trackStyle} data-mirrored={mirrored || undefined}>
      {/* The group label stays pinned above its deck while the cards turn. */}
      <div className={styles.deckSticky}>
      <h3>{label}</h3>
      <div className={styles.deckProgress} aria-hidden="true" data-active={active || undefined}>
        <span className={styles.deckProgressFill} style={{ transform: `scaleY(${scrolled / range})` }} />
        {cards.map((card, index) => (
          <span key={card.title} className={styles.deckProgressDot}
            data-reached={scrolled >= index * STEP_PX || undefined}
            style={{ top: `${(index * STEP_PX / range) * 100}%` }} />
        ))}
      </div>
      <ul ref={deck} className={styles.deck}>
        {cards.map((card, index) => {
          const last = index === cards.length - 1;
          const angle = last ? 0 : Math.min(1, Math.max(0, (scrolled - index * STEP_PX - HOLD_PX) / TURN_PX)) * 360;
          const turning = angle > 0 && angle < 360;
          // How many layers below the active card this one sits. The next card
          // straightens and grows in step with the active card's turn.
          const depth = index - scrolled / STEP_PX;
          const pile = depth > 0 ? pilePose(depth, direction) : null;
          // Every card, in the pile or turning, pivots on the same bottom-right corner.
          const transform = pile ? pile.transform : `rotate(${angle * direction}deg)`;
          // Fades from the moment it starts turning, gone by the halfway
          // point as it passes behind the deck.
          const opacity = pile ? pile.opacity : 1 - Math.min(1, angle / 180);
          const behind = angle >= BEHIND_AT_DEG;
          // Unturned cards stack top-down; turned cards sit beneath them.
          const zIndex = behind ? index + 1 : cards.length * 2 - index;
          return (
            <li key={card.title} className={`${styles.capabilityCard} ${styles.deckCard}`}
              data-turning={turning || undefined}
              style={{ transform, zIndex, opacity }}>
              <CardBody card={card} />
            </li>
          );
        })}
      </ul>
      </div>
    </div>
  );
}

export default function LandingCapabilities() {
  const deckMode = useDeckMode();
  return (
    <section className={styles.capabilities} id="features" aria-labelledby="capabilities-heading">
      <div className={styles.capabilitiesHeading}>
        <p className={styles.eyebrow}>
          <span /> More than video
        </p>
        <h2 id="capabilities-heading">Sound, voice and finishing — built into Create.</h2>
        <p>
          Clips arrive with sound. Add narration, character voices, music and captions, then polish without paying to render again.
        </p>
      </div>
      {groups.map((group) => (
        <div key={group.label} className={styles.capabilityGroup}>
          <CoverflowCarousel label={group.label}>
            {group.cards.map(card => (
              <CardBody key={card.title} card={card} />
            ))}
          </CoverflowCarousel>
        </div>
      ))}
    </section>
  );
}
