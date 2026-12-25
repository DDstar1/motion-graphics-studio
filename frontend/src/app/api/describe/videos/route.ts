import { checkSource, deleteToolVideo, register } from "@/lib/server/tool-video-registration";

export const runtime = "nodejs";
export const maxDuration = 60;

export function GET(request: Request) { return checkSource(request, "describe"); }
export function POST(request: Request) { return register(request, "describe", false); }
export function PATCH(request: Request) { return register(request, "describe", true); }
export function DELETE(request: Request) { return deleteToolVideo(request, "describe"); }
