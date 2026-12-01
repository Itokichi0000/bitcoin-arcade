#!/bin/sh
# Blender で描き出した PNG（build.py の --out）を WebP にして src/assets/art/ に置く。
#   sh games/zappy-bitty/art/export.sh <PNG のフォルダ>
set -e
SRC="${1:?PNG のフォルダ}"
DST="$(cd "$(dirname "$0")/.." && pwd)/src/assets/art"
mkdir -p "$DST"
for f in "$SRC"/*.png; do
  n="$(basename "$f" .png)"
  case "$n" in sheet*|tmp*) continue ;; esac
  q=84
  case "$n" in city-*|clouds-*) q=80 ;; ground-*) q=92 ;; esac
  cwebp -quiet -q "$q" -alpha_q 90 -exact "$f" -o "$DST/$n.webp"
done
du -ch "$DST"/*.webp | tail -1

# 共通の bitty くん（packages/ui/assets/bitty3d、512px）を、ゲームで表示する大きさ（論理 84px × 2）に縮めて置く
B3D="$(cd "$(dirname "$0")/../../.." && pwd)/packages/ui/assets/bitty3d"
for pair in up:side-flap-up down:side-flap-down hurt:front-hurt fall:side-fall; do
  n="${pair%%:*}"; f="${pair#*:}"
  T="$(mktemp -d)"
  ffmpeg -loglevel error -y -i "$B3D/$f.webp" -vf "scale=176:176:flags=lanczos,format=rgba" "$T/b.png"
  cwebp -quiet -q 88 -alpha_q 95 -exact "$T/b.png" -o "$DST/bitty-$n.webp"
  rm -rf "$T"
done
du -ch "$DST"/*.webp | tail -1
