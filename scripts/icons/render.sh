#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Re-render the PNG icons from the SVG sources (needs rsvg-convert, e.g. `brew install librsvg`).
# The PNGs are committed, so this only runs when the icon design changes.
set -e
cd "$(dirname "$0")/../.."
out=public/icons
rsvg-convert -w 512 -h 512 public/icons/icon.svg -o $out/icon-512.png
rsvg-convert -w 192 -h 192 public/icons/icon.svg -o $out/icon-192.png
rsvg-convert -w 32 -h 32 public/icons/icon.svg -o $out/favicon-32.png
rsvg-convert -w 512 -h 512 scripts/icons/icon-maskable.svg -o $out/icon-maskable-512.png
rsvg-convert -w 180 -h 180 scripts/icons/icon-maskable.svg -o $out/apple-touch-icon-180.png
echo "icons rendered to $out"
