#!/bin/sh
# 全アセットを作り直す（リポジトリのどこからでも）。引数でスクリプト名をしぼれる: build_all.sh ufo walker
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
BL=/Applications/Blender.app/Contents/MacOS/Blender
run() { nice -n 10 "$BL" -b --factory-startup --python "$HERE/$1.py" -- $2 2>&1 | grep -E "\[earth\]|Traceback|Error:" || true; }
LIST=${*:-"bug bug_elite ufo walker mothership city pickups textures"}
for s in $LIST; do
  case $s in
    bug_elite) run bug --elite ;;
    *) [ -f "$HERE/$s.py" ] && run "$s" ;;
  esac
done
