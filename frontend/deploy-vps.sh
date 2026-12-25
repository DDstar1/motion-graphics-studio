#!/bin/bash
# Root-owned forced SSH entry point. Receives a gzip-compressed Docker image archive.
set -Eeuo pipefail
umask 077
base=/opt/motionweave-web
exec 9>"$base/deploy.lock"
flock -w 300 9 || { echo "Another website deployment is active"; exit 1; }
if [[ "${1:-}" == --reuse-current ]]; then
  current=$(cat "$base/DEPLOYED_REVISION")
  [[ "$current" =~ ^[0-9a-f]{40}$ ]] || exit 1
  image="motionweave-web:$current"
else
  loaded=$(gzip -dc | docker load)
  image=$(printf '%s\n' "$loaded" | sed -n 's/^Loaded image: //p')
fi
[[ "$image" =~ ^motionweave-web:([0-9a-f]{40})$ ]] || { echo "Unexpected website image identity"; exit 1; }
revision=${BASH_REMATCH[1]}
mkdir -p "$base/monitoring"
chmod 755 "$base/monitoring"
event() { printf '{"at":"%s","revision":"%s","status":"%s"}\n' "$(date -u +%FT%TZ)" "$revision" "$1" >>"$base/deploy-events.jsonl"; }
event installing
previous=$(cat "$base/active-slot" 2>/dev/null || true)
slot=blue
port=3004
if [[ "$previous" == blue ]]; then slot=green; port=3005; fi
name="motionweave-web-$slot"
# Never reuse a recently retired slot before its in-flight requests have drained.
deadline=$(cat "$base/retire-$slot-after" 2>/dev/null || echo 0)
[[ "$deadline" =~ ^[0-9]+$ ]] || exit 1
while (( $(date +%s) < deadline )); do sleep 5; done
rm -f "$base/retire-$slot-after"
# Reuse the inactive slot; the currently routed container remains running.
docker rm -f "$name" >/dev/null 2>&1 || true
cleanup() {
  code=$?
  if [[ "$code" != 0 ]]; then
    event failed
    echo "Website deployment failed; retaining previous upstream"
    docker rm -f "$name" >/dev/null 2>&1 || true
  fi
  exit "$code"
}
trap cleanup EXIT
# Install a fixed local control service from the trusted image, never from input.
installer=$(docker create "$image")
if docker cp "$installer:/app/deployment/env-control.py" "$base/env-control-next.py" 2>/dev/null; then
  docker cp "$installer:/app/deployment/install-env-control.sh" "$base/install-env-control-next.sh"
  bash -n "$base/install-env-control-next.sh"
  bash "$base/install-env-control-next.sh" "$base/env-control-next.py"
fi
docker rm "$installer" >/dev/null
# The env file uses Docker's literal KEY=value format; PEM newlines are escaped for the app's existing decoder.
docker run -d --name "$name" --restart unless-stopped --init --memory=448m --memory-swap=640m --cpus=.75 \
  --mount "type=bind,source=$base/monitoring,target=/app/monitoring,readonly" \
  --mount "type=bind,source=$base/environment-control,target=/app/environment-control,readonly" \
  --pids-limit=128 --security-opt=no-new-privileges --cap-drop=ALL \
  --log-opt max-size=10m --log-opt max-file=3 --env-file "$base/.env" \
  -e APP_REVISION="$revision" -e NODE_OPTIONS=--max-old-space-size=256 -e MALLOC_ARENA_MAX=2 \
  -p "127.0.0.1:$port:3000" "$image" >/dev/null
ready=0
for i in $(seq 1 45); do
  if curl --fail --silent --max-time 3 "http://127.0.0.1:$port/api/healthz" >"$base/health-candidate.json" && [[ "$(docker inspect -f '{{.State.Health.Status}}' "$name")" == healthy ]]; then ready=1; break; fi
  sleep 2
done
[[ "$ready" == 1 ]] || { echo "Website startup health check failed"; exit 1; }
# Check an actual app page, not only liveness, before routing users here.
curl --fail --silent --max-time 20 "http://127.0.0.1:$port/studio" -o /dev/null
sleep 5
[[ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$name")" == 'true 0' ]] || { echo "Website process restarted during startup"; exit 1; }
cp /etc/nginx/conf.d/motionweave-web-upstream.conf "$base/upstream.previous.conf"
printf 'upstream motionweave_web { server 127.0.0.1:%s; keepalive 16; }\n' "$port" >/etc/nginx/conf.d/motionweave-web-upstream.conf
if ! nginx -t || ! systemctl reload nginx; then
  cp "$base/upstream.previous.conf" /etc/nginx/conf.d/motionweave-web-upstream.conf
  nginx -t && systemctl reload nginx || true
  exit 1
fi
trap - EXIT
printf '%s\n' "$slot" >"$base/active-slot"
printf '%s\n' "$revision" >"$base/DEPLOYED_REVISION"
printf '%s\n' "$previous" >"$base/previous-slot"
# Extract helper updates from a fresh, never-started copy of the trusted image.
helper=$(docker create "$image")
if docker cp "$helper:/app/deployment/deploy-vps.sh" "$base/deploy-next.sh" 2>/dev/null; then
  docker cp "$helper:/app/deployment/retire-vps.sh" "$base/retire-next.sh"
  bash -n "$base/deploy-next.sh"
  bash -n "$base/retire-next.sh"
  chmod 750 "$base/deploy-next.sh" "$base/retire-next.sh"
  mv -f "$base/retire-next.sh" /usr/local/sbin/motionweave-web-retire
  mv -f "$base/deploy-next.sh" /usr/local/sbin/motionweave-deploy-web
  if docker cp "$helper:/app/deployment/monitor-vps.py" "$base/monitor-next.py" 2>/dev/null; then
    chmod 750 "$base/monitor-next.py"
    mv -f "$base/monitor-next.py" /usr/local/sbin/motionweave-monitor
  fi
  if docker cp "$helper:/app/deployment/retain-vps.py" "$base/retain-next.py" 2>/dev/null; then
    chmod 750 "$base/retain-next.py"
    mv -f "$base/retain-next.py" /usr/local/sbin/motionweave-retain
  fi
fi
if [[ -f /usr/local/sbin/motionweave-retain ]]; then
  python3 /usr/local/sbin/motionweave-retain web --apply || echo "Image cleanup skipped; serving deployment retained"
fi
docker rm "$helper" >/dev/null
event deployed
echo "Website deployed: $revision ($slot, loopback $port)"
# Draining stays outside this deployment: nginx's existing connections may finish against the old process.
# A systemd timer retires the inactive container after six minutes to release its RAM.
if [[ "$previous" == blue || "$previous" == green ]]; then
  printf '%s\n' "$(( $(date +%s) + 360 ))" >"$base/retire-$previous-after"
  old_id=$(docker inspect -f '{{.Id}}' "motionweave-web-$previous")
  systemd-run --unit="motionweave-web-retire-$previous-$(date +%s)" --on-active=6m \
    /usr/local/sbin/motionweave-web-retire "$previous" "$old_id" >/dev/null || true
fi
