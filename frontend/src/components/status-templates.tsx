"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowLeft, ArrowRight, Check, Copy, Download, Share2 } from "lucide-react";
import type { LandingPriceCopy } from "@/lib/landing-pricing";
import { isVideoGenerationOpen } from "@/lib/generation-launch";
import { isWaitlistOfferActive } from "@/lib/server/vast-pricing";
import { copyText } from "@/lib/use-referral";
import styles from "@/app/referrals/referrals.module.css";

type Template = { id: string; image: string; alt: string; caption: (link: string) => string };

// Ready-made WhatsApp status posts: a 1080x1920 picture from public/status
// (made by scripts/make-status-images.py) and a caption with the person's own
// referral link, so sharing Weavemotion takes no writing.
function templates(prices: LandingPriceCopy): Template[] {
  const launch = isVideoGenerationOpen() ? "Weavemotion is live." : "Weavemotion launches November 6.";
  const offer = isWaitlistOfferActive()
    ? ` Clips from ${prices.standardClipPrice} each.`
    : "";
  return [
    {
      id: "story-to-film",
      image: "/status/story-to-film.jpg",
      alt: "A cinematic scene with the words: Your story, turned into a film.",
      caption: (link) => `I've been turning stories into short films with Weavemotion. Paste a story, upload your characters, and it makes the clips for you.\n\nTry it with my link: ${link}`,
    },
    {
      id: "same-characters",
      image: "/status/same-characters.jpg",
      alt: "A woman on a rainy street with the words: Same face in every scene.",
      caption: (link) => `Tired of AI videos where the character's face changes every scene? Weavemotion keeps your characters consistent from the first clip to the last.\n\nCreate your account here: ${link}`,
    },
    {
      id: "no-editing",
      image: "/status/no-editing.jpg",
      alt: "A woman on a night train with the words: No editor. No complicated prompts.",
      caption: (link) => `No video editor. No complicated prompts. Weavemotion breaks your story into short clips you approve, then merges them into one video.\n\nJoin with my link: ${link}`,
    },
    {
      id: "join-me",
      image: "/status/join-me.jpg",
      alt: "A Lagos street scene with the words: Tell your story on screen.",
      caption: (link) => `${launch}${offer} Turn your ideas into short films, one clip at a time.\n\nSign up with my link: ${link}`,
    },
    {
      id: "plan-scenes",
      image: "/status/plan-scenes.jpg",
      alt: "A filmmaker arranging three cinematic story moments with the words: Shape the story scene by scene.",
      caption: (link) => `I can plan my story scene by scene before I pay to create it. Weavemotion lets me shape every moment, then turn it into a film.\n\nTry it with my link: ${link}`,
    },
    {
      id: "references",
      image: "/status/references.jpg",
      alt: "A filmmaker choosing character, location and object references with the words: Your people and places stay familiar.",
      caption: (link) => `I can bring the people, places and objects from my story into every scene. Weavemotion keeps my references connected as the film grows.\n\nCreate your account here: ${link}`,
    },
    {
      id: "review-clips",
      image: "/status/review-clips.jpg",
      alt: "A creator reviewing individual cinematic clips before a finished projection with the words: Approve each clip. Then make the film.",
      caption: (link) => `I don't have to start over when one moment is wrong. With Weavemotion, I review each clip, keep the good ones, and only fix what needs work.\n\nJoin with my link: ${link}`,
    },
    {
      id: "story-world",
      image: "/status/story-world.jpg",
      alt: "An illustrated lantern-lit story world with a blue gate, red umbrella and distant train with the words: A world worth bringing to screen.",
      caption: (link) => `Your story does not have to stay in your head. With Weavemotion, you can turn an idea into cinematic moments worth watching.\n\nStart with my link: ${link}`,
    },
    {
      id: "how-it-works",
      image: "/status/how-it-works.jpg",
      alt: "A product workflow poster showing the three steps: write your story, add your references, review clips then merge.",
      caption: (link) => `This is how I make story videos with Weavemotion: write the story, add the people and places, review the clips, then merge the film.\n\nTry it with my link: ${link}`,
    },
    {
      id: "reference-flow",
      image: "/status/reference-flow.jpg",
      alt: "A product workflow poster showing character, place and object references flowing into a connected rainy-street scene.",
      caption: (link) => `I choose the people, places and objects that matter once, then Weavemotion carries them through every scene so the story still feels connected.\n\nTry it with my link: ${link}`,
    },
    {
      id: "fix-one-clip",
      image: "/status/fix-one-clip.jpg",
      alt: "A product workflow poster showing one selected clip being updated while the rest of the story remains in place.",
      caption: (link) => `If one moment is wrong, I can fix that clip and continue from there. I do not have to start the whole film again.\n\nCreate your account here: ${link}`,
    },
    {
      id: "merge-clips",
      image: "/status/merge-clips.jpg",
      alt: "A product workflow poster showing individual story clips coming together into one finished video.",
      caption: (link) => `I review each scene, approve the clips I love, then Weavemotion turns them into one finished video.\n\nJoin with my link: ${link}`,
    },
  ];
}

async function imageFile(template: Template) {
  const response = await fetch(template.image);
  const blob = await response.blob();
  return new File([blob], `clipweave-${template.id}.jpg`, { type: blob.type || "image/jpeg" });
}

export default function StatusTemplates({ link, prices }: { link: string; prices: LandingPriceCopy }) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [order, setOrder] = useState<string[] | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const allTemplates = templates(prices);
  const shownTemplates = order
    ? order.map((id) => allTemplates.find((template) => template.id === id)).filter((template): template is Template => Boolean(template))
    : allTemplates;

  // Shuffle only after hydration so the server and browser begin with the same
  // markup, then give every referral-page visit a fresh selection order.
  useEffect(() => {
    const ids = allTemplates.map((template) => template.id);
    for (let index = ids.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(Math.random() * (index + 1));
      [ids[index], ids[swap]] = [ids[swap], ids[index]];
    }
    setOrder(ids);
  }, []);

  // Keeps the arrows in step with the row: disabled at either end, and both
  // disabled when every template already fits on screen.
  useEffect(() => {
    const row = list.current;
    if (!row) return;
    const update = () => setEdges({
      start: row.scrollLeft <= 2,
      end: row.scrollLeft + row.clientWidth >= row.scrollWidth - 2,
    });
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);

  function slide(direction: 1 | -1) {
    const row = list.current;
    const card = row?.querySelector("li");
    if (!row || !card) return;
    row.scrollBy({ left: direction * (card.getBoundingClientRect().width + 16), behavior: "smooth" });
  }

  function flashCopied(id: string) {
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 2000);
  }

  async function copyCaption(template: Template) {
    if (await copyText(template.caption(link))) flashCopied(template.id);
  }

  // Shares the picture with the caption. WhatsApp often drops the text when a
  // picture is shared to Status, so the caption is also copied to paste in.
  async function share(template: Template) {
    const caption = template.caption(link);
    const copied = await copyText(caption);
    try {
      const file = await imageFile(template);
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: caption });
        setNote(copied ? "Caption copied too. If WhatsApp leaves it out, paste it in." : "");
        return;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
    setNote("Sharing pictures isn't supported in this browser. Download the picture, then paste the copied caption.");
  }

  return (
    <section className={styles.templatesSection} aria-labelledby="status-templates-heading">
      <div className={styles.templatesInner}>
        <div className={styles.templatesHeading}>
          <h2 id="status-templates-heading">WhatsApp status templates</h2>
          <div className={styles.templatesNav}>
            <button type="button" aria-label="Previous template" disabled={edges.start} onClick={() => slide(-1)}><ArrowLeft size={17} /></button>
            <button type="button" aria-label="Next template" disabled={edges.end} onClick={() => slide(1)}><ArrowRight size={17} /></button>
          </div>
        </div>
        <p className={styles.templatesIntro}>
          Pick a picture, tap Share and choose WhatsApp, then My status. The caption already includes your link.
        </p>
        {note && <p className={styles.templatesNote} role="status">{note}</p>}
      </div>
      <ul className={styles.templates} ref={list} aria-label="Status templates">
        {shownTemplates.map((template) => (
          <li key={template.id} className={styles.template}>
            <Image src={template.image} alt={template.alt} width={1080} height={1920} sizes="(max-width: 720px) 74vw, 300px" />
            <p className={styles.caption}>{template.caption(link)}</p>
            <div className={styles.templateActions}>
              <button type="button" className={styles.copyButton} disabled={!link} onClick={() => void share(template)}>
                <Share2 size={15} /> Share
              </button>
              <a className={styles.shareButton} href={template.image} download={`clipweave-${template.id}.jpg`}>
                <Download size={15} /> Picture
              </a>
              <button type="button" className={styles.shareButton} disabled={!link} onClick={() => void copyCaption(template)}>
                {copiedId === template.id ? <Check size={15} /> : <Copy size={15} />} {copiedId === template.id ? "Copied" : "Caption"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
