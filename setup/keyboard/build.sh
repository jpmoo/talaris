#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Jeff Moore
#
# Talaris's on-screen keyboard: wvkbd (https://github.com/jjsullivan5196/wvkbd, GPL-3.0), at a known commit, with
# Talaris's patch (wvkbd-autocap.patch):
#   --autocap  Shift comes on by itself at the start of a sentence, and the keys show capitals while it is on. The text
#              before the cursor is the app's own (input-method-v2's surrounding text) where the app gives it, else
#              what the keyboard itself typed since it was shown.
#   --talk     a socket (talk.h): what is before the cursor, and text to type, for the strip of suggestions and the
#              writing block that stand on it (surfaces/kbstrip.py); --room keeps their place free above it.
#   --auto     waits 300 ms before coming up, so a page that has the keys for an instant does not flash it.
# Built in ~/.cache/talaris/wvkbd and put at ~/.local/bin/wvkbd-mobintl: no sudo. keyboard.py uses it when it is there
# (and Squeekboard otherwise). Run again after changing the patch.
set -euo pipefail

COMMIT=a7a1d7fd0af0a0bb0bb5e193eb849078ad9095a6
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${XDG_CACHE_HOME:-$HOME/.cache}/talaris/wvkbd"
BIN="$HOME/.local/bin"

missing=()
for pc in wayland-client xkbcommon pangocairo; do
  pkg-config --exists "$pc" || missing+=("$pc")
done
command -v wayland-scanner >/dev/null || missing+=(wayland-scanner)
if ((${#missing[@]})); then
  echo "Missing to build it: ${missing[*]}" >&2
  echo "On Ubuntu: sudo apt install build-essential pkg-config libwayland-dev wayland-protocols libxkbcommon-dev libpango1.0-dev libcairo2-dev" >&2
  exit 1
fi

if [[ ! -d "$WORK/.git" ]]; then
  mkdir -p "$(dirname "$WORK")"
  git clone -q https://github.com/jjsullivan5196/wvkbd.git "$WORK"
fi
cd "$WORK"
git fetch -q origin 2>/dev/null || true
git reset -q --hard "$COMMIT"
git clean -qfdx
git apply "$HERE/wvkbd-autocap.patch"
make -s -j"$(nproc)" wvkbd-mobintl
mkdir -p "$BIN"
install -m755 wvkbd-mobintl "$BIN/wvkbd-mobintl.new"
mv -f "$BIN/wvkbd-mobintl.new" "$BIN/wvkbd-mobintl"
echo "Built: $BIN/wvkbd-mobintl ($(git -C "$WORK" rev-parse --short HEAD) + Talaris's patch)"
