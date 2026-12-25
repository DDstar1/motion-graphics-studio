import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const SOURCE_PROJECT_ID = "f1ad7854-110a-467c-bffb-64fb60021343";
const PROJECT_ID = "ba860ac6-6566-425d-9473-0b320f7a4da8";
const TEMPLATE_KEY = "last-train-to-haneul";
const BUCKET = "comfytr-reference-images";
const refsDirectory = path.resolve("public/story-references/last-train-to-haneul");

const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY;
if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !serviceKey) throw new Error("Supabase admin configuration is missing.");

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const definitions = [
  {
    file: "min-jae.webp",
    name: "MinJae",
    category: "Character",
    description: "Min-jae, a Korean man in his mid twenties with dark wavy hair, a charcoal overcoat, dark knit shirt, tailored black trousers and a worn canvas shoulder bag. He is observant and guarded, carrying quiet grief beneath his composure.",
  },
  {
    file: "seo-yeon.webp",
    name: "SeoYeon",
    category: "Character",
    description: "Seo-yeon, a Korean woman in her mid twenties with a chin-length black bob, a deep crimson overcoat, ivory blouse, black wide-leg trousers and black ankle boots. Her stillness is deliberate and gentle, with an expression that holds memory and resolve.",
  },
  {
    file: "platform-6.webp",
    name: "Platform6",
    category: "Location",
    description: "Platform 6 in Seoul after midnight: rain-polished tiles, chrome benches, a small forgotten paperback on the bench, an old silver train waiting under cool blue fluorescent lights and a few pools of warm carriage light.",
  },
  {
    file: "hidden-station.webp",
    name: "HaneulStation",
    category: "Location",
    description: "Haneul Station, a hidden underground platform absent from every public map. A weathered silver train stands with one open door beside tiled pillars, wet reflective flooring, a wooden bench and a long corridor vanishing into blue-black darkness.",
  },
];

const story = "On a rain-swept Seoul night, @MinJae misses the last ordinary train and finds a handwritten ticket tucked into a borrowed book. It sends him down to @Platform6, where @SeoYeon, the childhood friend who disappeared years ago, waits aboard a train bound for @HaneulStation, a stop erased from every map. Each station returns a memory they thought was lost. Min-jae has one ride to decide: follow Seo-yeon into the vanished city above, or return to the morning carrying the truth.";

const clipDefinitions = [
  {
    title: "The ticket after midnight",
    description: "@MinJae walks alone through a rain-glossed Seoul side street after midnight, his shoulder bag low at his side. He notices an old paper ticket caught under a puddled curb light, picks it up and reads the hand-written destination: Haneul. Begin with Min-jae facing away from camera, shoulders drawn in against the rain; he turns only slightly toward the red glow of the subway entrance, tense and uncertain. Use @MinJae as the character reference.",
    refs: ["MinJae"],
    continuesPrevious: false,
  },
  {
    title: "Platform 6",
    description: "@MinJae descends into @Platform6 and finds the platform otherwise empty. The borrowed book rests on the chrome bench while a silver train waits with warm carriage light behind its windows. He keeps a measured distance from the train, looking along the platform rather than at camera; his fear is controlled but visible in the way he tightens his hand around the ticket. Use @MinJae and @Platform6.",
    refs: ["MinJae", "Platform6"],
    continuesPrevious: false,
  },
  {
    title: "The passenger who waited",
    description: "Inside the stopped train at @Platform6, @SeoYeon stands by an open carriage door in her crimson coat while @MinJae remains on the platform. She looks at the ticket in his hand before she looks up at him, calm and unmistakably familiar. Begin in a side-on two-shot: Seo-yeon is composed and still, Min-jae is hesitant at the threshold. The atmosphere is intimate, rain-muted and full of recognition. Use @MinJae, @SeoYeon and @Platform6.",
    refs: ["MinJae", "SeoYeon", "Platform6"],
    continuesPrevious: false,
  },
  {
    title: "Haneul, not on the map",
    description: "The train doors open at @HaneulStation. @MinJae and @SeoYeon step onto the wet, abandoned platform as the carriage light fades behind them. Seo-yeon walks a half-step ahead, looking down the long dark corridor; Min-jae stays near the open door, caught between leaving and returning. Hold a quiet, suspended emotion as blue reflections ripple across the floor. Use @MinJae, @SeoYeon and @HaneulStation.",
    refs: ["MinJae", "SeoYeon", "HaneulStation"],
    continuesPrevious: false,
  },
];

const source = await db.from("comfyTR_projects").select("owner_id").eq("id", SOURCE_PROJECT_ID).single();
if (source.error) throw source.error;
const ownerId = source.data.owner_id;

const existing = await db.from("comfyTR_projects").select("id").eq("id", PROJECT_ID).maybeSingle();
if (existing.error) throw existing.error;
if (existing.data) {
  // A published source must not also be seeded back into its publisher's own
  // account. Remove only these generated, unpublished duplicates.
  const copies = await db.from("comfyTR_projects")
    .select("id").eq("owner_id", ownerId).eq("example_template_key", PROJECT_ID)
    .is("example_published_at", null);
  if (copies.error) throw copies.error;
  if (copies.data?.length) {
    const removed = await db.from("comfyTR_projects").delete().in("id", copies.data.map((copy) => copy.id));
    if (removed.error) throw removed.error;
  }

  const existingClips = await db.from("comfyTR_clips")
    .select("id,status").eq("project_id", PROJECT_ID).order("position");
  if (existingClips.error) throw existingClips.error;
  if ((existingClips.data ?? []).some((clip) => clip.status !== "draft"))
    throw new Error("Cannot change the Haneul example to portrait after a clip has been rendered.");

  const links = await db.from("comfyTR_project_references")
    .select("reference_image_id,mention_name").eq("project_id", PROJECT_ID);
  if (links.error) throw links.error;
  const referenceIds = new Map((links.data ?? []).map((link) => [link.mention_name, link.reference_image_id]));
  const clearClips = await db.from("comfyTR_clips").delete().eq("project_id", PROJECT_ID);
  if (clearClips.error) throw clearClips.error;
  const update = await db.from("comfyTR_projects").update({ ratio: "9:16", quality: "standard", updated_at: new Date().toISOString() }).eq("id", PROJECT_ID);
  if (update.error) throw update.error;
  const replacementClips = await db.from("comfyTR_clips").insert(clipDefinitions.map((clip, position) => ({
    id: randomUUID(),
    project_id: PROJECT_ID,
    owner_id: ownerId,
    position,
    title: clip.title,
    description: clip.description,
    duration: 10,
    quality: "standard",
    reference_ids: clip.refs.map((name) => referenceIds.get(name)),
    status: "draft",
    image_url: "",
    continues_previous: clip.continuesPrevious,
    suggested_references: [],
  })));
  if (replacementClips.error) throw replacementClips.error;
  console.log(`Updated ${TEMPLATE_KEY} to portrait and removed ${copies.data?.length ?? 0} duplicate copy/copies.`);
  process.exit(0);
}

const referenceRows = [];
for (const definition of definitions) {
  const id = randomUUID();
  const storagePath = `${ownerId}/${id}/original.webp`;
  const bytes = await readFile(path.join(refsDirectory, definition.file));
  const upload = await db.storage.from(BUCKET).upload(storagePath, bytes, { contentType: "image/webp", upsert: false });
  if (upload.error) throw upload.error;
  referenceRows.push({ id, owner_id: ownerId, name: definition.name, description: definition.description, category: definition.category, bucket_id: BUCKET, storage_path: storagePath });
}

const savedReferences = await db.from("comfyTR_reference_images").insert(referenceRows);
if (savedReferences.error) throw savedReferences.error;
const referenceIds = new Map(referenceRows.map((reference) => [reference.name, reference.id]));
const coverPath = referenceRows.find((reference) => reference.name === "Platform6").storage_path;
const coverUrl = db.storage.from(BUCKET).getPublicUrl(coverPath).data.publicUrl;

const project = await db.from("comfyTR_projects").insert({
  id: PROJECT_ID,
  owner_id: ownerId,
  title: "Last Train to Haneul",
  story,
  ratio: "9:16",
  quality: "standard",
  style: "Korean urban fantasy; cinematic midnight rain, cool blue subway fluorescents, warm carriage light, intimate mystery and reflective wet surfaces.",
  image_url: coverUrl,
  is_example: true,
  example_template_key: TEMPLATE_KEY,
  example_published_at: new Date().toISOString(),
});
if (project.error) throw project.error;

const links = await db.from("comfyTR_project_references").insert(referenceRows.map((reference) => ({
  project_id: PROJECT_ID,
  owner_id: ownerId,
  reference_image_id: reference.id,
  mention_name: reference.name,
})));
if (links.error) throw links.error;

const clips = await db.from("comfyTR_clips").insert(clipDefinitions.map((clip, position) => ({
  id: randomUUID(),
  project_id: PROJECT_ID,
  owner_id: ownerId,
  position,
  title: clip.title,
  description: clip.description,
  duration: 10,
  quality: "standard",
  reference_ids: clip.refs.map((name) => referenceIds.get(name)),
  status: "draft",
  image_url: coverUrl,
  continues_previous: clip.continuesPrevious,
  suggested_references: [],
})));
if (clips.error) throw clips.error;

console.log(`Created ${TEMPLATE_KEY} with ${referenceRows.length} optimized references and ${clipDefinitions.length} planned clips.`);
