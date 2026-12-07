"""
Textures for Overline's generated cars, drawn in code (Pillow + numpy): carbon weave, tyre sidewalls, livery decals.
Every one is the project's own work (AGPL-3.0 like the code that draws it).
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
CACHE = os.path.join(HERE, ".cache")


def orbitron(weight=900):
    """The brand font (src/app/fonts/orbitron-variable.woff2, OFL) as a static TTF at `weight`"""
    os.makedirs(CACHE, exist_ok=True)
    out = os.path.join(CACHE, f"orbitron-{weight}.ttf")
    if not os.path.exists(out):
        from fontTools.ttLib import TTFont
        from fontTools.varLib import instancer

        font = TTFont(os.path.join(ROOT, "src", "app", "fonts", "orbitron-variable.woff2"))
        inst = instancer.instantiateVariableFont(font, {"wght": weight})
        inst.flavor = None
        inst.save(out)
    return out


def carbon_weave(path, size=1024, tows=16, base=(16, 17, 20), sheen=46):
    """2x2 twill carbon weave: colour with a soft sheen across each tow, and a matching roughness map beside it"""
    y, x = np.mgrid[0:size, 0:size].astype(float)
    cell = size / tows
    i = np.floor(x / cell).astype(int)
    j = np.floor(y / cell).astype(int)
    fx = (x % cell) / cell
    fy = (y % cell) / cell
    # twill: which tow is on top steps by one each row
    horiz = ((i + j) // 2) % 2 == 0
    along = np.where(horiz, fx, fy)
    across = np.where(horiz, fy, fx)
    tow = np.sin(np.pi * across) ** 0.7
    stripe = 0.5 + 0.5 * np.cos(2 * np.pi * along * 3)
    light = np.where(horiz, 1.0, 0.55) * tow * (0.75 + 0.25 * stripe)
    noise = np.random.default_rng(7).normal(0, 3, (size, size))
    rgb = np.stack([base[k] + sheen * light + noise for k in range(3)], -1)
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(path, quality=90)
    rough = np.clip(70 + 60 * (1 - tow) + noise * 2, 0, 255).astype(np.uint8)
    Image.fromarray(rough).convert("RGB").save(path.replace(".jpg", "_rough.jpg"), quality=90)


def sidewall(path, text="OVERLINE", stripe=(204, 255, 0), size=2048):
    """A tyre sidewall in polar layout (u = angle, v = radius from rim to tread): rubber, a compound stripe and the
    wordmark twice round the wall"""
    w, h = size, size // 8
    img = Image.new("RGB", (w, h), (22, 22, 24))
    d = ImageDraw.Draw(img)
    # moulded rings
    for k, shade in ((0.18, 30), (0.82, 30)):
        d.line([(0, int(h * k)), (w, int(h * k))], fill=(shade, shade, shade + 2), width=3)
    d.rectangle([0, int(h * 0.56), w, int(h * 0.66)], fill=stripe)
    font = ImageFont.truetype(orbitron(900), int(h * 0.30))
    for k in range(2):
        cx = w * (0.25 + 0.5 * k)
        tw = d.textlength(text, font=font)
        d.text((cx - tw / 2, h * 0.22), text, font=font, fill=(236, 238, 242))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    img.save(path, quality=92)


def decal(path, text, fg=(245, 247, 250), size=(2048, 512), weight=900, stroke=0, stroke_fill=(0, 0, 0), italic=0.0):
    """A transparent decal of `text` filling the image width"""
    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    font_size = h
    font = ImageFont.truetype(orbitron(weight), font_size)
    while d.textlength(text, font=font) > w * 0.94 and font_size > 8:
        font_size -= 4
        font = ImageFont.truetype(orbitron(weight), font_size)
    tw = d.textlength(text, font=font)
    box = d.textbbox((0, 0), text, font=font)
    th = box[3] - box[1]
    d.text(((w - tw) / 2, (h - th) / 2 - box[1]), text, font=font, fill=fg, stroke_width=stroke, stroke_fill=stroke_fill)
    if italic:
        img = img.transform(img.size, Image.AFFINE, (1, italic, -italic * h / 2, 0, 1, 0), resample=Image.BICUBIC)
    img.save(path)


def number_plate(path, number, fg=(8, 9, 13), bg=(204, 255, 0), size=512):
    """A race number on a rounded plate"""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([8, 8, size - 8, size - 8], radius=size // 8, fill=bg)
    font = ImageFont.truetype(orbitron(900), int(size * 0.62))
    box = d.textbbox((0, 0), number, font=font)
    d.text(((size - (box[2] - box[0])) / 2 - box[0], (size - (box[3] - box[1])) / 2 - box[1]), number, font=font, fill=fg)
    img.save(path)


def livery_stripes(path, colours, size=1024):
    """A swept livery band texture for the body's planar projection from above: primary field, a diagonal accent
    sweep and a thin pinstripe; u runs along the car (nose at 1), v across it"""
    w = h = size
    prim, acc, pin = colours
    y, x = np.mgrid[0:h, 0:w].astype(float) / size
    img = np.zeros((h, w, 3))
    img[:] = prim
    # accent sweep: a band that runs from the nose tip, widening back along the sidepods
    band = (x * 0.9 + np.abs(y - 0.5) * 1.6)
    accent = (band > 0.62) & (band < 0.78)
    img[accent] = acc
    pinline = (band > 0.80) & (band < 0.81)
    img[pinline] = pin
    Image.fromarray(img.astype(np.uint8)).save(path)


def swoosh(path, fill, edge, size=(2048, 512)):
    """A livery sweep: a long blade that is tall at the front (left of the image) and tapers to a point at the back,
    with a contrasting leading edge"""
    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    top = [(0, h * 0.10), (w * 0.35, h * 0.22), (w * 0.75, h * 0.48), (w, h * 0.62)]
    bot = [(w, h * 0.66), (w * 0.70, h * 0.70), (w * 0.30, h * 0.86), (0, h * 0.92)]
    d.polygon(top + bot, fill=fill)
    d.line(top, fill=edge, width=max(4, h // 28))
    img = img.filter(ImageFilter.GaussianBlur(1.0))
    img.save(path)


def louvres(path, n=7, size=(512, 512)):
    """Cooling louvres: dark slots with a lit lip, for the engine cover's flanks"""
    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for k in range(n):
        y = h * (0.1 + 0.8 * k / max(1, n - 1))
        d.rounded_rectangle([w * 0.06, y - h * 0.035, w * 0.94, y + h * 0.035], radius=int(h * 0.03), fill=(4, 4, 6, 255))
        d.line([(w * 0.08, y - h * 0.036), (w * 0.92, y - h * 0.036)], fill=(90, 96, 110, 255), width=3)
    img.save(path)
