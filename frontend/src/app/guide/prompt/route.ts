import { motionAgentGuide } from "@/lib/motion-prompt-guide";

export function GET() {
  return new Response(motionAgentGuide, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
