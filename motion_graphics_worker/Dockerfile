# Flattened Remotion worker for Vast.ai CPU instances.
# Combines API + renderer in one image (no Docker-in-Docker).
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive NODE_ENV=production PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

# System deps: Chromium for Remotion, FFmpeg for encoding/validation, Python for API
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium ffmpeg fonts-liberation fonts-noto-core \
    python3 python3-pip python3-venv \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium REMOTION_CHROME_EXECUTABLE=/usr/bin/chromium

# Remotion and React (pinned versions, same as sandbox)
WORKDIR /opt/renderer
RUN npm init -y >/dev/null \
    && npm install --omit=dev --ignore-scripts \
       remotion@4.0.550 @remotion/cli@4.0.550 @remotion/renderer@4.0.550 \
       react@19.2.0 react-dom@19.2.0 typescript@5.9.3

# Python API
WORKDIR /srv/app
RUN python3 -m venv /srv/venv
ENV PATH="/srv/venv/bin:$PATH"
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app

# Render script
COPY render.sh /usr/local/bin/render-motion
RUN chmod 0555 /usr/local/bin/render-motion

# Data directories
RUN mkdir -p /data /scratch && chown 10001:10001 /data /scratch

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
