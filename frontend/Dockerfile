# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV MOTIONWEAVE_DOCKER_BUILD=true
# Only NEXT_PUBLIC_* configuration is provided to the build. Runtime secrets stay on the VPS.
RUN --mount=type=secret,id=public_build_env,target=/app/.env.production npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 \
    NEXT_PUBLIC_VIDEO_R2_PUBLIC_URL=https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev \
    NEXT_PUBLIC_MEDIA_R2_PUBLIC_URL=https://pub-ce43d268a61b4f31bd2ede37d9f2e129.r2.dev
RUN groupadd --gid 10001 motionweave && useradd --uid 10001 --gid 10001 --create-home motionweave
COPY --from=build --chown=10001:10001 /app/.next/standalone ./
COPY --from=build --chown=10001:10001 /app/.next/static ./.next/static
COPY --from=build --chown=10001:10001 /app/public ./public
COPY --from=build --chown=10001:10001 /app/node_modules/ffmpeg-static ./node_modules/ffmpeg-static
RUN mkdir -p ./deployment && chmod 755 ./deployment
COPY --chown=10001:10001 frontend/deploy-vps.sh frontend/retire-vps.sh frontend/monitor-vps.py frontend/retain-vps.py frontend/env-control.py frontend/install-env-control.sh ./deployment/
RUN chmod 750 ./deployment/*.sh ./deployment/*.py 2>/dev/null || true
RUN mkdir -p .next/cache && chown -R 10001:10001 .next/cache
USER 10001:10001
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node","server.js"]
