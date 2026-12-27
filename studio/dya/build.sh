#!/usr/bin/env bash
# Builds cormoran/dya-studio (AGPL-3.0) with android.patch into the app's assets.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
commit=bfd88db94305606fff8bdd21dd5f768676c2e838
work="${DYA_WORK:-$here/../.dya}"
if [ ! -d "$work/.git" ]; then
  git init -q "$work"
  git -C "$work" remote add origin https://github.com/cormoran/dya-studio
  git -C "$work" fetch -q --depth 1 origin "$commit"
fi
git -C "$work" checkout -qf "$commit"
git -C "$work" clean -qfd -e node_modules
git -C "$work" apply "$here/android.patch"
mkdir -p "$work/src/android"
cp "$here/androidHost.ts" "$here"/../src/{ble,guard,wire,keymap}.ts "$here/../src/constants.json" "$work/src/android/"
cd "$work"
[ -d node_modules ] || npm ci --no-audit --no-fund
npm run generate
npx tsc -b
VITE_BASE=/ npx vite build
out="$here/../../app/src/main/assets/studio"
rm -rf "$out"
mkdir -p "$out"
cp -r dist/. "$out/"
cp LICENSE "$out/LICENSE.txt"
