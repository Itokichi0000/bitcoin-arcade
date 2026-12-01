#!/bin/bash
# build.py が描き出した PNG を WebP にして src/assets/ へ入れる
#   使い方（リポジトリのルートで）:
#     nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/pose-wall/art/build.py -- <出力フォルダ>
#     sh games/pose-wall/art/webp.sh <出力フォルダ>
set -e
SRC=$1
DST="$(cd "$(dirname "$0")/.." && pwd)/src/assets"
mkdir -p "$DST"
for f in "$SRC"/*.png; do
  n=$(basename "$f" .png)
  case "$n" in
    stage) q=84 ;;
    wall|boss) q=84 ;;
    *) q=88 ;;
  esac
  cwebp -quiet -q $q -alpha_q 90 -m 6 "$f" -o "$DST/$n.webp"
done
du -ch "$DST"/*.webp | tail -1
