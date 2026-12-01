#!/bin/sh
# build.py が描いた PNG（$SE_RAW/final）を WebP にして src/assets/ へ
set -e
RAW=${SE_RAW:-/tmp/se-art}
DST="$(cd "$(dirname "$0")/.." && pwd)/src/assets"
mkdir -p "$DST"
for f in "$RAW"/final/*.png; do
  n=$(basename "$f" .png)
  q=85
  case "$n" in maze*) q=82 ;; esac
  cwebp -quiet -q $q -alpha_q 90 -m 6 "$f" -o "$DST/$n.webp"
done
du -ch "$DST"/*.webp | tail -1
