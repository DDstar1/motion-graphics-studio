#!/bin/bash
set -euo pipefail
base=/opt/motionweave-web
slot=${1:?}; expected=${2:?}
[[ "$slot" == blue || "$slot" == green ]] || exit 1
exec 9>"$base/deploy.lock"
flock -w 300 9 || exit 0
[[ "$(cat "$base/active-slot")" != "$slot" ]] || exit 0
actual=$(docker inspect -f '{{.Id}}' "motionweave-web-$slot" 2>/dev/null || true)
[[ "$actual" == "$expected" ]] || exit 0
docker stop --time 30 "$expected" >/dev/null
