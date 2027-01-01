export const ACTIVITY_PAGES = [
  "/",
  "/studio",
  "/guide",
  "/contact",
  "/other",
] as const;
export type ActivityPage = (typeof ACTIVITY_PAGES)[number];
export function activityPage(path: string): ActivityPage | null {
  if (/^\/(admin|api|auth|reset-password)(\/|$)/.test(path)) return null;
  if (path === "/") return "/";
  for (const page of ["/studio", "/guide", "/contact"] as const)
    if (path === page || path.startsWith(page + "/")) return page;
  return "/other";
}
