"""Ticket-stub icon in stage teal, with two lyric lines. Drawn at 8x then downsampled."""
from PIL import Image, ImageDraw
TEAL = (63, 214, 198, 255); INK = (6, 43, 39, 255)
for size in (16, 32, 48, 128):
    S = size * 8
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    m = S * 0.08; top, bot = S * 0.2, S * 0.8
    d.rounded_rectangle([m, top, S - m, bot], radius=S * 0.1, fill=TEAL)
    r = S * 0.09
    for cx in (m, S - m):
        d.ellipse([cx - r, S / 2 - r, cx + r, S / 2 + r], fill=(0, 0, 0, 0))
    lw = max(S * 0.07, 8)
    for y, x2 in ((S * 0.42, S * 0.72), (S * 0.58, S * 0.6)):
        d.rounded_rectangle([S * 0.28, y - lw / 2, x2, y + lw / 2], radius=lw / 2, fill=INK)
    im.resize((size, size), Image.LANCZOS).save(f"extension/icons/{size}.png")
