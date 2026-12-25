# Generated TSX runs only inside this disposable, networkless image.
FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends chromium ffmpeg fonts-liberation fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium REMOTION_CHROME_EXECUTABLE=/usr/bin/chromium
WORKDIR /opt/renderer
RUN npm init -y >/dev/null && npm install --omit=dev --ignore-scripts remotion@4.0.550 @remotion/cli@4.0.550 @remotion/renderer@4.0.550 react@19.2.0 react-dom@19.2.0 typescript@5.9.3
COPY render.sh /usr/local/bin/render-motion
RUN chmod 0555 /usr/local/bin/render-motion
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/render-motion"]
