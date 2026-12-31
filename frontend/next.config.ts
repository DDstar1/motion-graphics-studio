import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    return [{
      source: "/_next/static/:path*",
      // Stream application bundles through nginx instead of its temporary-file buffer.
      headers: [{ key: "X-Accel-Buffering", value: "no" }],
    }];
  },
  ...(process.env.MOTIONWEAVE_DOCKER_BUILD === "true" || process.env.CLIPWEAVE_DOCKER_BUILD === "true" ? { output: "standalone" as const, cacheMaxMemorySize: 0 } : {}),
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/motion-graphics/narration-upload": ["./node_modules/ffmpeg-static/**/*"],
    "/api/projects/merge": ["./node_modules/ffmpeg-static/**/*"],
    "/api/videos/edit": ["./node_modules/ffmpeg-static/**/*", "./src/lib/server/fonts/**/*"],
    "/api/renders": ["./node_modules/ffmpeg-static/**/*", "./src/lib/server/fonts/**/*"],
    "/api/renders/complete": ["./node_modules/ffmpeg-static/**/*", "./src/lib/server/fonts/**/*"],
    "/api/background-sounds/*/complete": ["./node_modules/ffmpeg-static/**/*"],
  },
};

export default nextConfig;
