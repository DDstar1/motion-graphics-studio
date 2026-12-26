#!/bin/sh
set -eu
INPUT=""
OUTPUT=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --input) INPUT="$2"; shift 2 ;;
    --output) OUTPUT="$2"; shift 2 ;;
    *) echo "Unknown argument" >&2; exit 2 ;;
  esac
done
[ -n "$INPUT" ] && [ -n "$OUTPUT" ]
cd /opt/renderer
export NODE_PATH=/opt/renderer/node_modules
/opt/renderer/node_modules/.bin/remotion render "$INPUT/src/index.ts" Motion "$OUTPUT" \
  --props="$INPUT/render-input.json" --public-dir="$INPUT/public" --codec=h264 --log=verbose --concurrency=2 --disable-web-security
[ -s "$OUTPUT" ]
SIZE="$(stat -c %s "$OUTPUT")"
[ "$SIZE" -le 536870912 ]
ffprobe -v error -select_streams v:0 -show_entries stream=codec_type -of csv=p=0 "$OUTPUT" | grep -qx video
ffprobe -v error -select_streams a:0 -show_entries stream=codec_type -of csv=p=0 "$OUTPUT" | grep -qx audio
DURATION="$(ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$OUTPUT")"
awk -v duration="$DURATION" 'BEGIN { exit !(duration >= 0.1 && duration <= 300.5) }'
