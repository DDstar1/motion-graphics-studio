// The project-wide looks offered on the Story tab. `hint` is shown under the
// picker; `director` tells the clip director how to apply it to every prompt.
export const REALISM_DIRECTION = "Realism (LoRA)";
export const MATCH_REFERENCES = "Match my references";

export const VISUAL_DIRECTIONS: Record<string, { hint: string; director: string }> = {
  [MATCH_REFERENCES]: {
    hint: "Keeps the look of your reference images: their lighting, colours and whether they are realistic or illustrated.",
    director: "derive the look from the supplied reference images: their lighting, colour palette, texture and whether they are photographic or illustrated, and add no other style. If the images differ, follow the main character's image. Without reference images, use natural, realistic cinematic footage.",
  },
  [REALISM_DIRECTION]: {
    hint: "Uses the Realism People LoRA for natural skin texture, believable expressions and film-like lighting.",
    director: "photorealistic people with natural skin texture, coherent expressions and gestures, film-like lighting and restrained documentary camera motion. Include the adapter trigger r34l1sm in the H3 summary, outside dialogue. Preserve the supplied identities and exact spoken words.",
  },
  Cinematic: {
    hint: "Film-like shots: dramatic lighting, shallow depth of field and deliberate camera moves.",
    director: "film-like footage with dramatic, motivated lighting, shallow depth of field, rich contrast and deliberate, smooth camera moves.",
  },
  "Natural & documentary": {
    hint: "Real-world feel: natural light, handheld camera and everyday colours.",
    director: "a real-world documentary feel with natural available light, a slightly handheld camera, everyday colours and unstaged-looking action.",
  },
  Dreamlike: {
    hint: "Soft and surreal: glowing light, gentle haze and slow, drifting camera.",
    director: "a soft, surreal look with glowing light, gentle haze and bloom, dreamy colours and slow, drifting camera movement.",
  },
  Animated: {
    hint: "Stylised animation look instead of live action, with bold colours and simplified forms.",
    director: "a stylised animated look instead of live action, with bold colours, simplified forms and clean shapes, while keeping each character recognisable from their reference.",
  },
};

export function directorStyleGuide() {
  return Object.entries(VISUAL_DIRECTIONS)
    .map(([name, { director }]) => `- ${name}: ${director}`)
    .join("\n");
}

/** Standalone image prompts must not depend on hidden project settings. */
export function referenceImageStyleContext(style: string, ratio: string) {
  const imageStyle: Record<string, string> = {
    Animated: "2D illustration with clean expressive shapes and consistent character proportions; match the scene's stated palette, texture and lighting.",
    Cinematic: "Cinematic photographic still, motivated lighting, rich contrast and shallow depth of field.",
    "Natural & documentary": "Natural photographic still with available light, everyday colours and unstaged detail.",
    Dreamlike: "Soft surreal imagery, glowing light, gentle haze and dreamy colours.",
    [REALISM_DIRECTION]: "Photorealistic imagery, natural skin texture, believable anatomy and film-like lighting.",
    [MATCH_REFERENCES]: "Match the supplied reference images' medium, palette, lighting and texture; if none are supplied, use natural cinematic realism.",
  };
  return `Visual style: ${style}. ${imageStyle[style] ?? style} Frame shape: ${ratio}. Single reference image, no captions or watermark.`;
}

export function withReferenceImageStyle(description: string, style: string, ratio: string) {
  const subject = description.replace(/^Visual style:[^\n]*\n/, "");
  return `${referenceImageStyleContext(style, ratio)}\n${subject}`;
}

/** Show the subject prompt without Weavemotion's generated settings header. */
export function referenceImageSubject(description: string) {
  return description.replace(
    /^Visual style:[^\n]*?Single reference image, no captions or watermark\.\s*/i,
    "",
  ).trim();
}
