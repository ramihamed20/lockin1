#!/usr/bin/env python3
"""Generate Android Adaptive Icons & Splash assets from Lock-in canonical brand PNGs."""
from __future__ import annotations

import pathlib
from PIL import Image, ImageDraw

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
ICONS_DIR = REPO_ROOT / "frontend" / "public" / "icons"
RES_DIR = REPO_ROOT / "mobile" / "android" / "app" / "src" / "main" / "res"

LEGACY_SIZES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

ADAPTIVE_FG_SIZES = {
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}

BG_COLOR = (7, 11, 22, 255)  # #070B16 Lock-in Night


def make_round(img: Image.Image) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size - 1, size - 1), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def make_adaptive_foreground(src: Image.Image, target_px: int) -> Image.Image:
    """Place the Lock-in mark inside the 66/108 safe zone of an Android adaptive icon."""
    canvas = Image.new("RGBA", (target_px, target_px), (0, 0, 0, 0))
    inner = int(round(target_px * 0.62))
    resized = src.resize((inner, inner), Image.Resampling.LANCZOS)
    offset = (target_px - inner) // 2
    canvas.paste(resized, (offset, offset), resized)
    return canvas


def main() -> None:
    full_icon = Image.open(ICONS_DIR / "lockin-midnight-512-v3.png").convert("RGBA")
    maskable_icon = Image.open(ICONS_DIR / "lockin-midnight-maskable-512-v3.png").convert("RGBA")

    for density, px in LEGACY_SIZES.items():
        out_dir = RES_DIR / f"mipmap-{density}"
        out_dir.mkdir(parents=True, exist_ok=True)
        square = full_icon.resize((px, px), Image.Resampling.LANCZOS)
        square.save(out_dir / "ic_launcher.png")
        make_round(square).save(out_dir / "ic_launcher_round.png")

    for density, px in ADAPTIVE_FG_SIZES.items():
        out_dir = RES_DIR / f"mipmap-{density}"
        out_dir.mkdir(parents=True, exist_ok=True)
        fg = make_adaptive_foreground(maskable_icon, px)
        fg.save(out_dir / "ic_launcher_foreground.png")

    # Generate splash drawable (centered mark on Lock-in Night background)
    drawable_dir = RES_DIR / "drawable"
    drawable_dir.mkdir(parents=True, exist_ok=True)
    splash = Image.new("RGBA", (1024, 1024), BG_COLOR)
    mark = full_icon.resize((360, 360), Image.Resampling.LANCZOS)
    splash.paste(mark, ((1024 - 360) // 2, (1024 - 360) // 2), mark)
    splash.save(drawable_dir / "splash.png")

    print(f"Generated Android adaptive icons and splash assets in {RES_DIR}")


if __name__ == "__main__":
    main()
