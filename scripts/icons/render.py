# SPDX-License-Identifier: GPL-2.0-only
"""Render the app icons in public/icons/ from scripts/icons/logo.png.

Needs Pillow (`python3 -m pip install Pillow`). The PNGs are committed, so this
only runs when the logo changes: `npm run icons`.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
LOGO = Image.open(ROOT / 'scripts/icons/logo.png').convert('RGBA')
OUT = ROOT / 'public/icons'
# Opaque icons (maskable, Apple touch) need a background; the logo's black
# outlines would disappear on the app's dark grey, so they sit on warm white.
TILE = (246, 241, 232, 255)


def icon(size: int, scale: float, background=None) -> Image.Image:
    """The logo centred on a size×size canvas, `scale` of its side."""
    canvas = Image.new('RGBA', (size, size), background or (0, 0, 0, 0))
    side = round(size * scale)
    logo = LOGO.resize((side, side), Image.Resampling.LANCZOS)
    offset = (size - side) // 2
    canvas.alpha_composite(logo, (offset, offset))
    return canvas


def save(image: Image.Image, name: str) -> None:
    # A 256-colour palette keeps the PNGs small; the logo has few real colours.
    image = image.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    image.save(OUT / name, optimize=True)
    print(f'{name}: {image.width}×{image.height}')


# "any" icons: transparent, with a small margin.
save(icon(512, 0.94), 'icon-512.png')
save(icon(192, 0.94), 'icon-192.png')
save(icon(32, 1.0), 'favicon-32.png')
# Maskable: the logo stays inside the 80 % safe circle (its corners included).
save(icon(512, 0.62, TILE), 'icon-maskable-512.png')
# Apple touch icon: opaque; iOS/macOS round the corners themselves.
save(icon(180, 0.84, TILE), 'apple-touch-icon-180.png')
