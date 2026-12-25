# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN --mount=from=migrations,target=/supabase/migrations,ro node --test tests/request-origin.test.mjs tests/background-sound-api.test.mjs tests/render-attempts.test.mjs tests/vps-monitor.test.mjs tests/environment-api.test.mjs tests/flutterwave-api.test.mjs tests/flutterwave-checkout.test.mjs tests/flutterwave-sql.test.mjs tests/render-queue-order.test.mjs tests/openai-final-text.test.mjs tests/mp4-inspect.test.mjs
ENV CLIPWEAVE_DOCKER_BUILD=true
# Only NEXT_PUBLIC_* configuration is provided to the build. Runtime secrets stay on the VPS.
RUN --mount=type=secret,id=public_build_env,target=/app/.env.production npm run build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN groupadd --gid 10001 clipweave && useradd --uid 10001 --gid 10001 --create-home clipweave
COPY --from=build --chown=10001:10001 /app/.next/standalone ./
COPY --from=build --chown=10001:10001 /app/.next/static ./.next/static
COPY --from=build --chown=10001:10001 /app/public ./public
COPY --from=build --chown=10001:10001 /app/node_modules/ffmpeg-static ./node_modules/ffmpeg-static
COPY --from=build --chown=10001:10001 /app/src/lib/server/fonts ./src/lib/server/fonts
COPY deploy-vps.sh retire-vps.sh monitor-vps.py retain-vps.py env-control.py install-env-control.sh ./deployment/
RUN mkdir -p .next/cache && chown -R 10001:10001 .next/cache
USER 10001:10001
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node","server.js"]
