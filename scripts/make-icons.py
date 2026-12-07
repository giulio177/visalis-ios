"""Draws the Visalis app icon and splash mark (sapphire cinema iris, twin of Sonalis).

Usage: python3 scripts/make-icons.py  (needs Pillow)
"""
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ACCENT = (59, 130, 246)
ACCENT2 = (6, 182, 212)
BG = (9, 9, 13)
OUT = Path(__file__).resolve().parent.parent / "assets"
S = 1024


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def mark(size, background):
    scale = 4
    w = size * scale
    img = Image.new("RGBA", (w, w), background + (255,) if background else (0, 0, 0, 0))
    c = w / 2
    glow = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = w * 0.36
    gd.ellipse((c - r, c - r, c + r, c + r), fill=ACCENT + (115,))
    glow = glow.filter(ImageFilter.GaussianBlur(w * 0.09))
    img.alpha_composite(glow)
    d = ImageDraw.Draw(img)
    rings = [(0.30, 0.022, 255), (0.355, 0.012, 175), (0.40, 0.007, 105)]
    for radius, width, alpha in rings:
        rr = w * radius
        lw = max(2, int(w * width))
        steps = 360
        for i in range(steps):
            a0 = 2 * math.pi * i / steps
            a1 = 2 * math.pi * (i + 1.5) / steps
            t = (math.sin(a0 - 0.8) + 1) / 2
            col = mix(ACCENT, ACCENT2, t) + (alpha,)
            d.line(
                [(c + rr * math.cos(a0), c + rr * math.sin(a0)), (c + rr * math.cos(a1), c + rr * math.sin(a1))],
                fill=col,
                width=lw,
            )
    ir = w * 0.225
    iris = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    idr = ImageDraw.Draw(iris)
    for k in range(60, 0, -1):
        rk = ir * k / 60
        t = k / 60
        col = mix((10, 14, 24), (20, 44, 72), t ** 2)
        idr.ellipse((c - rk, c - rk, c + rk, c + rk), fill=col + (255,))
    img.alpha_composite(iris)
    # Subtle play prism inside the iris.
    pr = w * 0.085
    cx = c + w * 0.012
    tri = [
        (cx - pr * 0.65, c - pr * 0.85),
        (cx - pr * 0.65, c + pr * 0.85),
        (cx + pr * 0.95, c),
    ]
    d.polygon(tri, fill=(240, 248, 255, 225))
    return img.resize((size, size), Image.LANCZOS)


OUT.mkdir(exist_ok=True)
mark(S, BG).convert("RGB").save(OUT / "icon.png")
mark(S, None).save(OUT / "splash-icon.png")
print("wrote", OUT / "icon.png", OUT / "splash-icon.png")
