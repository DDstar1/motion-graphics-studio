export type StudioRoute = { view: "projects" | "studio" | "library" | "voices" | "background-sounds" | "ai-edits" | "video-enhance" | "describe"; projectId?: string; tab?: "story" | "clips" };

export function studioUrl(route: StudioRoute) {
  if (route.view === "library")
    return route.projectId
      ? `/studio/library?project=${encodeURIComponent(route.projectId)}`
      : "/studio/library";
  if (route.view === "voices") return "/studio/voices";
  if (route.view === "background-sounds") return "/studio/background-sounds";
  if (route.view === "ai-edits") return "/studio/ai-edits";
  if (route.view === "video-enhance") return "/studio/video-enhance";
  if (route.view === "describe") return "/studio/describe";
  if (route.view === "projects") return "/studio";
  return `/studio/projects/${encodeURIComponent(route.projectId ?? "")}?tab=${route.tab ?? "clips"}`;
}

export function readStudioRoute(url: URL): StudioRoute {
  const legacy = url.hash.replace(/^#\/?/, "").split("/");
  const parts = url.pathname.split("/").filter(Boolean);
  if (legacy[0] === "projects") return { view: "projects" };
  if (legacy[0] === "library" || parts[1] === "library") {
    const projectId = url.searchParams.get("project");
    return projectId ? { view: "library", projectId } : { view: "library" };
  }
  if (legacy[0] === "voices" || parts[1] === "voices") return { view: "voices" };
  if (legacy[0] === "ai-edits" || parts[1] === "ai-edits") return { view: "ai-edits" };
  if (legacy[0] === "video-enhance" || parts[1] === "video-enhance") return { view: "video-enhance" };
  if (legacy[0] === "describe" || parts[1] === "describe") return { view: "describe" };
  if (legacy[0] === "background-sounds" || parts[1] === "background-sounds") return { view: "background-sounds" };
  const projectId = legacy[0] === "project" ? legacy[1] : parts[1] === "projects" ? parts[2] : undefined;
  if (!projectId) return { view: "projects" };
  const tab = legacy[0] === "project" ? legacy[2] : url.searchParams.get("tab");
  try {
    return { view: "studio", projectId: decodeURIComponent(projectId),
      tab: tab === "story" ? tab : "clips" };
  } catch { return { view: "projects" }; }
}
