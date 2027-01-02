#!/bin/bash
set -Eeuo pipefail
base=/opt/motionweave-web
mkdir -p "$base/environment-control"
chown root:10001 "$base/environment-control"
chmod 750 "$base/environment-control"
changed=0
if ! cmp -s "$1" /usr/local/sbin/motionweave-env-control; then
  install -m 750 "$1" /usr/local/sbin/motionweave-env-control
  changed=1
fi
unit=$(mktemp)
trap 'rm -f "$unit"' EXIT
cat >"$unit" <<'UNIT'
[Unit]
Description=MotionWeave restricted environment controller
After=docker.service
Requires=docker.service
[Service]
ExecStart=/usr/bin/python3 /usr/local/sbin/motionweave-env-control
Restart=always
RestartSec=3
UMask=0077
MemoryMax=96M
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=full
ReadWritePaths=/opt/motionweave-web /usr/local/sbin /etc/nginx/conf.d /etc/systemd/system
TimeoutStopSec=10
[Install]
WantedBy=multi-user.target
UNIT
if ! cmp -s "$unit" /etc/systemd/system/motionweave-env-control.service; then
  install -m 644 "$unit" /etc/systemd/system/motionweave-env-control.service
  systemctl daemon-reload
  changed=1
fi
systemctl enable motionweave-env-control.service >/dev/null
if [[ "$changed" == 1 ]] || ! systemctl is-active --quiet motionweave-env-control.service; then
  systemctl restart motionweave-env-control.service
fi
for i in $(seq 1 30); do [[ -S "$base/environment-control/control.sock" ]] && exit 0; sleep 1; done
exit 1
