import { notFound } from "next/navigation";
import Studio from "@/components/studio-entry";

const sections = [
  "library",
  "voices",
  "background-sounds",
  "ai-edits",
  "video-enhance",
  "describe",
] as const;

export const dynamicParams = false;

export function generateStaticParams() {
  return sections.map((section) => ({ section }));
}

export default async function StudioSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ project?: string | string[] }>;
}) {
  const { section } = await params;
  const view = sections.find((candidate) => candidate === section);
  if (!view) notFound();
  const query = await searchParams;
  const projectId =
    view === "library" && typeof query.project === "string"
      ? query.project
      : undefined;
  return (
    <Studio initialRoute={{ view, ...(projectId ? { projectId } : {}) }} />
  );
}
