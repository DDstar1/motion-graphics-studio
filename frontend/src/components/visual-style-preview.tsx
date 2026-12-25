"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { X, ZoomIn } from "lucide-react";
import { MATCH_REFERENCES, REALISM_DIRECTION, VISUAL_DIRECTIONS } from "@/lib/visual-directions";

const STYLE_IMAGES: Record<string, string> = {
  [MATCH_REFERENCES]: "reference",
  [REALISM_DIRECTION]: "realism",
  Cinematic: "cinematic",
  "Natural & documentary": "documentary",
  Dreamlike: "dreamlike",
  Animated: "animated",
};

export function VisualStylePreview({ style }: { style: string }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const image = `/style-previews/${STYLE_IMAGES[style] ?? "reference"}.webp`;

  useEffect(() => {
    const element = dialog.current;
    if (open) element?.showModal();
    else if (element?.open) {
      element.close();
      trigger.current?.focus();
    }
  }, [open]);

  return <>
    <button ref={trigger} type="button" className="visual-style-thumbnail" onClick={() => setOpen(true)} aria-label={`Enlarge ${style} style example`} aria-haspopup="dialog">
      <Image src={image} width={640} height={640} sizes="44px" alt={`${style} example: a woman by a café window`} />
      <span aria-hidden="true"><ZoomIn size={12} /></span>
    </button>
    <dialog ref={dialog} className="modal visual-style-dialog" aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); setOpen(false); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) setOpen(false);
      }}>
      <div className="modal-header">
        <h2 id={titleId}>{style}</h2>
        <button type="button" className="icon-button" aria-label="Close style preview" onClick={() => setOpen(false)}><X size={20} /></button>
      </div>
      <Image className="visual-style-large-image" src={image} width={640} height={640} sizes="(max-width: 700px) 90vw, 640px" alt={`${style} example: a woman holding a mug beside an arched café window`} />
      <p className="visual-style-description">{VISUAL_DIRECTIONS[style]?.hint}</p>
      <p className="small muted">{style === MATCH_REFERENCES
        ? "Illustrative example only. Your uploaded references determine the actual look."
        : "Illustrative style example. Generated video results will vary."}</p>
    </dialog>
  </>;
}
