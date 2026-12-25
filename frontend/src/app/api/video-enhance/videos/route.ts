import { checkSource, deleteToolVideo, register } from "@/lib/server/tool-video-registration";

export const runtime = "nodejs";
export const maxDuration = 60;

export function GET(request: Request) { return checkSource(request, "video-enhance"); }
export function POST(request: Request) { return register(request, "video-enhance", false); }
export function PATCH(request: Request) { return register(request, "video-enhance", true); }
export function DELETE(request: Request) { return deleteToolVideo(request, "video-enhance"); }
