export function soundUploadPaths(uploadPath: string) {
  // Nine 3 MiB parts cover the 25 MiB file limit; delete every possible part
  // even after byte_size has been replaced by the normalized output size.
  return [uploadPath, `${uploadPath}.scope.json`, ...Array.from({ length: 9 }, (_, index) => `${uploadPath}.part-${index}`)];
}

export type FreedSound = { id: string; storage_path: string | null; upload_path: string | null };

/** Every stored object that belongs to one library sound. */
export function soundObjectPaths(sound: FreedSound) {
  const storage = sound.storage_path;
  const folder = storage ? storage.slice(0, storage.lastIndexOf("/") + 1) : "";
  const narration = storage && /\/(?:elevenlabs-)?narration-/.test(storage)
    ? ["narration-manifest.json", "source.mp3", "source.wav", "alignment.json"].map(name => folder + name) : [];
  const generated = storage && /\/(elevenlabs-[a-z]+|dialogue-)[^/]*$/.test(storage) ? [folder + "elevenlabs-source.mp3"] : [];
  const uploadedNarration = storage?.includes("/uploaded-narration") ? [`${folder}narration-manifest.json`] : [];
  return [storage, ...(sound.upload_path ? soundUploadPaths(sound.upload_path) : []), ...narration, ...generated, ...uploadedNarration]
    .filter((path, index, all): path is string => typeof path === "string" && !!path && all.indexOf(path) === index);
}
