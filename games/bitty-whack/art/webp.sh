#!/bin/bash
# build.py が描き出した PNG を WebP にして src/assets/ へ入れる
#   art/webp.sh <出力フォルダ>
set -e
SRC=$1
DST="$(cd "$(dirname "$0")/.." && pwd)/src/assets"
mkdir -p "$DST"
for f in "$SRC"/*.png; do
  n=$(basename "$f" .png)
  if [ "$n" = bg ]; then q=82; else q=85; fi
  cwebp -quiet -q $q -alpha_q 90 -m 6 "$f" -o "$DST/$n.webp"
done
du -ch "$DST"/*.webp | tail -1
