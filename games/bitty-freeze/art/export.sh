#!/bin/sh
# Blender で絵を描き出して WebP にし、src/assets/ に置く。
# 使い方（リポジトリのルートで）： sh games/bitty-freeze/art/export.sh [作業フォルダ]
# 作業フォルダ（大きな PNG の置き場）は既定で $TMPDIR/bitty-freeze-art。リポジトリには入れない
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${1:-${TMPDIR:-/tmp}/bitty-freeze-art}
DEST="$HERE/../src/assets"
mkdir -p "$WORK" "$DEST"
nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python "$HERE/build.py" -- "$WORK" --samples 40
for f in "$WORK"/*.png; do
  n=$(basename "$f" .png)
  q=85
  [ "$n" = bg ] && q=90
  cwebp -quiet -q $q -alpha_q 90 -m 6 "$f" -o "$DEST/$n.webp"
done
ls -la "$DEST"
