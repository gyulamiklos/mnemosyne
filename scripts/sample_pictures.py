"""Drawn pictures for the sample archive (sample_archive.py). Nobody in them exists.

They need not pass for photographs, but they have to behave like them in a grid: portraits,
groups, houses and landscapes in several proportions, from pale grey prints to colour, with
light, depth and grain. Everything follows from the arguments, so the same call gives the
same picture. Sizes are relative to `edge`, the longer side; the tests draw small ones.
"""

import math
import random
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image as Pil, ImageDraw, ImageFilter, ImageFont

SS = 1.5    # drawn this much larger, for smooth edges


def seed_of(text: str) -> int:
    return zlib.crc32(text.encode("utf-8"))


# ── small helpers ─────────────────────────────────────────────────────────────

def mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def shade(c, f):
    return tuple(max(0, min(255, round(v * f))) for v in c)


def spline(points, steps=9):
    """A closed smooth curve through the points (Catmull-Rom)."""
    n, out = len(points), []
    for i in range(n):
        p0, p1, p2, p3 = (points[(i + k) % n] for k in (-1, 0, 1, 2))
        for s in range(steps):
            t = s / steps
            out.append(tuple(
                0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t
                       + (3 * b - a - 3 * c + d) * t ** 3)
                for a, b, c, d in zip(p0, p1, p2, p3)))
    return out


def gradient(w, h, stops):
    """Vertical colours: [(0..1, colour), …]."""
    ys = np.linspace(0, 1, h)
    at = [s[0] for s in stops]
    column = np.stack([np.interp(ys, at, [s[1][k] for s in stops]) for k in range(3)], -1)
    return Pil.fromarray(np.repeat(column[:, None], w, 1).astype(np.uint8))


def cloud(rng, w, h, cells, low=0.0, high=1.0):
    """Soft irregular light, 0..1."""
    small = rng.random((max(2, round(cells * h / w)) + 1, cells + 1))
    big = Pil.fromarray((small * 255).astype(np.uint8)).resize((w, h), Pil.Resampling.BICUBIC)
    return low + (high - low) * np.asarray(big, np.float32) / 255


def lit(img, factor):
    a = np.asarray(img.convert("RGB"), np.float32) * factor[..., None]
    return Pil.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def blurred(img, radius):
    """A wide blur, made on a small copy because it is the same to the eye."""
    k = max(1, int(radius // 4))
    if k == 1:
        return img.filter(ImageFilter.GaussianBlur(radius))
    small = img.resize((max(1, img.width // k), max(1, img.height // k)), Pil.Resampling.BILINEAR)
    return small.filter(ImageFilter.GaussianBlur(radius / k)).resize(img.size, Pil.Resampling.BICUBIC)


# ── people ────────────────────────────────────────────────────────────────────

SKINS = [(236, 200, 176), (228, 188, 160), (240, 208, 188), (218, 176, 146)]
HAIRS = [(58, 42, 34), (92, 64, 44), (36, 30, 30), (132, 94, 58), (168, 130, 84), (110, 58, 38)]
GREY = (206, 202, 198)


@dataclass
class Look:
    """What stays the same about somebody in every picture."""
    sex: str
    skin: tuple
    hair: tuple
    wide: float         # width of the face
    jaw: float
    style: int
    beard: int          # 0 none, 1 moustache, 2 full
    glasses: bool
    bald: bool
    brow: float


def look_of(name: str, sex: str) -> Look:
    r = random.Random(seed_of(name))
    man = sex == "M"
    return Look(sex, r.choice(SKINS), r.choice(HAIRS), r.uniform(0.70, 0.80), r.uniform(0.42, 0.58),
                r.randrange(4), r.choice([0, 0, 1, 1, 2]) if man else 0, r.random() < 0.3,
                man and r.random() < 0.4, r.uniform(0.7, 1.3))


@dataclass
class Sitter:
    name: str
    sex: str
    age: int
    x: float = 0.5              # middle of the head, 0..1 of the picture
    y: float = 0.4
    r: float = 0.16             # half the height of the head, of the picture's height
    pose: str = "bust"          # bust, stand, sit
    turn: float = 0.0           # -1..1, where the face looks
    box: list = field(default_factory=list)


def _size(age):
    """(height, head) of somebody that age, an adult being 1."""
    ages = [0, 2, 5, 10, 14, 18]
    return (float(np.interp(age, ages, [0.38, 0.52, 0.65, 0.80, 0.93, 1.0])),
            float(np.interp(age, ages, [0.70, 0.78, 0.86, 0.92, 0.97, 1.0])))


def _dress(year, look, age, rng):
    """(main colour, second colour, kind)."""
    man = look.sex == "M"
    if year < 1922:
        main = rng.choice([(44, 40, 44), (58, 50, 50), (70, 64, 66), (40, 44, 56)])
        if not man and rng.random() < 0.4 or age < 8:
            main = rng.choice([(222, 214, 204), (200, 190, 182)])
        return main, (238, 234, 226), "suit" if man and age > 9 else "high"
    if year < 1958:
        main = rng.choice([(62, 66, 78), (92, 82, 76), (120, 116, 118), (50, 56, 60), (84, 96, 104)])
        if not man:
            main = rng.choice([(150, 128, 128), (186, 176, 170), (92, 100, 122), (212, 204, 196), (70, 60, 72)])
        return main, (236, 232, 226), "suit" if man and age > 12 else "collar"
    if year < 1990:
        main = rng.choice([(178, 108, 60), (92, 118, 88), (74, 98, 140), (196, 160, 84), (150, 72, 72),
                           (110, 92, 78), (214, 200, 176)])
        return main, (234, 226, 210), rng.choice(["collar", "knit", "suit"] if man and age > 15 else ["collar", "knit", "round"])
    main = rng.choice([(58, 88, 124), (188, 74, 66), (232, 228, 222), (66, 72, 78), (108, 138, 116),
                       (224, 180, 92), (134, 104, 148), (40, 60, 84), (214, 148, 132)])
    return main, (240, 240, 238), rng.choice(["round", "knit", "collar", "round"])


def _volume(tile, side, strength):
    """Give a flat shape roundness: darker towards its edges, and more so away from the light."""
    area = tile.getchannel("A").getbbox()
    if not area:
        return tile
    whole, tile = tile, tile.crop(area)
    alpha = tile.getchannel("A")
    k = max(1, int(side // 10))
    small = alpha.resize((max(1, tile.width // k), max(1, tile.height // k)), Pil.Resampling.BILINEAR)
    soft = np.asarray(small.filter(ImageFilter.GaussianBlur(side / k * 0.42)), np.float32) / 255
    d = max(1, round(side / k * 0.30))
    # The light comes from the upper left, so what lies lower right keeps less of it.
    turned = 0.45 * soft + 0.55 * np.pad(soft, ((0, d), (0, d)), mode="edge")[d:, d:] if min(soft.shape) > d else soft
    f = 1 - strength + strength * np.clip(turned * 1.45 - 0.22, 0, 1.12)
    f = np.asarray(Pil.fromarray(f.astype(np.float32)).resize(tile.size, Pil.Resampling.BICUBIC))
    a = np.asarray(tile, np.float32).copy()
    a[..., :3] = np.clip(a[..., :3] * f[..., None], 0, 255)
    whole.paste(Pil.fromarray(a.astype(np.uint8)), area[:2])
    return whole


def draw_sitter(canvas: Pil.Image, s: Sitter, year: int) -> None:
    """Draw one person into the oversized canvas and note where the face is."""
    W, H = canvas.size
    look, rng = look_of(s.name, s.sex), random.Random(seed_of(f"{s.name}{year}"))
    tall, head = _size(s.age)
    r = s.r * H * head
    child, old = s.age < 13, s.age > 58
    total = 14.4 * tall / head              # height of the body in units of r
    cx, cy = s.x * W, s.y * H
    reach = {"bust": 7.5, "stand": total, "sit": total * 0.80}[s.pose]
    half = 2.8
    ox, oy = cx - half * r, cy - 2.0 * r
    below = min(reach, (H - cy) / r + 0.5)        # what falls outside the picture is not drawn
    size = (max(4, round(2 * half * r)), max(4, round((2.0 + below) * r)))

    def at(x, y):
        return (x * r + cx - ox, y * r + cy - oy)

    def layer():
        t = Pil.new("RGBA", size, (0, 0, 0, 0))
        return t, ImageDraw.Draw(t)

    def shape(d, points, colour, smooth=True):
        pts = [at(*p) for p in (spline(points) if smooth else points)]
        d.polygon(pts, fill=(*colour, 255))

    def oval(d, x, y, rx, ry, colour, alpha=255):
        a, b = at(x - rx, y - ry), at(x + rx, y + ry)
        d.ellipse([*a, *b], fill=(*colour, alpha))

    def stroke(d, points, colour, width, alpha=255):
        d.line([at(*p) for p in points], fill=(*colour, alpha), width=max(1, round(width * r)), joint="curve")

    skin = mix(look.skin, (228, 190, 170), 0.25) if not old else mix(look.skin, (214, 184, 164), 0.4)
    gone = min(1.0, max(0.0, (s.age - 42) / 30))
    hair = mix(look.hair, GREY, gone)
    if s.age < 9:
        hair = mix(hair, (190, 150, 98), 0.35)
    main, second, kind = _dress(year, look, s.age, rng)
    skirt = s.sex == "F" and (year < 1972 or rng.random() < 0.3)
    grown = 1.0 if not child else 0.62
    sh = (1.95 if s.sex == "M" else 1.62) * (grown if child else 1.0)

    # ── body ──
    body, d = layer()
    neck = 1.42 if not child else 1.18
    if s.pose == "bust":
        shape(d, [(-0.3, neck), (-0.9, neck + 0.18), (-sh, neck + 0.75), (-sh - 0.35, neck + 2.6), (-sh - 0.5, 8.5),
                  (sh + 0.5, 8.5), (sh + 0.35, neck + 2.6), (sh, neck + 0.75), (0.9, neck + 0.18), (0.3, neck)], main)
    else:
        end = reach - 0.2
        hip = neck + (end - neck) * (0.42 if s.pose == "stand" else 0.62)
        wide = sh * 0.78
        dark = shade(main, 0.55) if not skirt else main
        if skirt:
            hem = end - (0.5 if year < 1922 else 2.2) * grown
            shape(d, [(-wide * 0.8, hip - 0.8), (wide * 0.8, hip - 0.8), (wide * 1.35, hem), (0, hem + 0.12), (-wide * 1.35, hem)], main)
            for side in (-1, 1):
                stroke(d, [(side * wide * 0.42, hem), (side * wide * 0.40, end)], shade(skin, 0.86), 0.36)
        elif s.pose == "stand":
            for side in (-1, 1):
                shape(d, [(side * 0.02, hip - 0.4), (side * wide * 1.04, hip - 0.4), (side * wide * 0.86, end), (side * wide * 0.24, end)], dark, False)
        else:
            shape(d, [(-wide * 1.25, hip - 0.5), (wide * 1.25, hip - 0.5), (wide * 1.3, hip + 1.2), (-wide * 1.3, hip + 1.2)], dark)
            for side in (-1, 1):
                shape(d, [(side * 0.15, hip + 0.4), (side * wide * 1.22, hip + 0.4), (side * wide * 0.95, end), (side * wide * 0.3, end)], dark, False)
        for side in (-1, 1):
            oval(d, side * wide * 0.52, end, wide * 0.42, 0.2, (38, 32, 32))
        shape(d, [(-0.3, neck), (-0.8, neck + 0.15), (-sh * 0.95, neck + 0.6), (-wide * 1.02, neck + 2.2), (-wide * 0.98, hip),
                  (wide * 0.98, hip), (wide * 1.02, neck + 2.2), (sh * 0.95, neck + 0.6), (0.8, neck + 0.15), (0.3, neck)], main)
        for side in (-1, 1):
            low = hip + 0.35 if s.pose == "stand" else hip + 0.1
            inner = 0.72 if s.pose == "stand" else 0.45
            stroke(d, [(side * sh * 0.92, neck + 0.95), (side * sh * 1.08, neck + 2.4), (side * sh * inner * 1.25, low)], shade(main, 0.84), 0.62 * (0.7 if child else 1))
            oval(d, side * sh * inner * 1.25, low + 0.12, 0.27, 0.32, skin)
    body = _volume(body, r * 1.5, 0.52)
    d = ImageDraw.Draw(body)
    # what is worn at the neck
    if kind == "suit":
        shape(d, [(-0.55, neck + 0.02), (0.55, neck + 0.02), (0.06, neck + 2.5), (-0.06, neck + 2.5)], second, False)
        tie = rng.choice([(70, 40, 46), (40, 44, 60), (96, 84, 70)])
        shape(d, [(-0.14, neck + 0.32), (0.14, neck + 0.32), (0.2, neck + 1.9), (0, neck + 2.3), (-0.2, neck + 1.9)], tie, False)
        for side in (-1, 1):
            shape(d, [(side * 0.5, neck - 0.04), (side * 1.0, neck + 0.55), (side * 0.72, neck + 0.95), (side * 0.06, neck + 2.55)], shade(main, 1.22), False)
    elif kind == "high":
        shape(d, [(-0.52, neck - 0.42), (0.52, neck - 0.42), (0.62, neck + 0.28), (0, neck + 0.45), (-0.62, neck + 0.28)], mix(main, second, 0.55))
        oval(d, 0, neck + 0.34, 0.12, 0.15, (206, 190, 160))
    elif kind == "collar":
        for side in (-1, 1):
            shape(d, [(0, neck + 0.62), (side * 0.6, neck - 0.1), (side * 0.98, neck + 0.42), (side * 0.42, neck + 0.92)], second, False)
        for i in range(3):
            oval(d, 0, neck + 1.2 + i * 0.75, 0.05, 0.05, shade(main, 0.6))
    elif kind == "knit":
        stroke(d, [(-0.66, neck + 0.14), (0, neck + 0.52), (0.66, neck + 0.14)], shade(main, 0.78), 0.2)

    # ── behind the head, neck ──
    back, d = layer()
    t = s.turn * 0.10
    long_hair = s.sex == "F" and not (old and look.style != 1)
    if long_hair and look.style == 0 and year > 1955 or (long_hair and s.age < 12 and look.style < 2):
        shape(d, [(-0.7, -0.8), (0.7, -0.8), (1.0, 0.3), (0.92, 1.7), (0.4, 1.9), (-0.4, 1.9), (-0.92, 1.7), (-1.0, 0.3)], shade(hair, 0.8))
    elif long_hair and look.style in (1, 2) and year > 1922:
        shape(d, [(-0.7, -0.9), (0.7, -0.9), (1.04, -0.1), (0.98, 0.72), (0.5, 0.95), (-0.5, 0.95), (-0.98, 0.72), (-1.04, -0.1)], shade(hair, 0.82))
    elif s.sex == "F":
        oval(d, -t, -1.22, 0.46, 0.36, shade(hair, 0.86))
        if year < 1925:
            shape(d, [(-1.0, -0.1), (-0.98, -0.8), (-0.4, -1.3), (0.4, -1.3), (0.98, -0.8), (1.0, -0.1), (0, 0.3)], shade(hair, 0.88))
    shape(d, [(-0.42, 0.5), (0.42, 0.5), (0.46, neck), (0.78, neck + 0.3), (0, neck + 0.62), (-0.78, neck + 0.3), (-0.46, neck)], shade(skin, 0.74))
    back = _volume(back, r * 0.8, 0.25)

    # ── face ──
    face, d = layer()
    w, jaw = look.wide + (0.06 if child else 0), look.jaw + (0.10 if child else 0)
    for side in (-1, 1):
        oval(d, side * (w + 0.02) - t, 0.10, 0.12, 0.21, shade(skin, 0.86))
    outline = [(0, -1.0), (0.5, -0.88), (w, -0.32), (w * 0.97, 0.22), (jaw, 0.74), (0.18, 0.99), (-0.18, 0.99), (-jaw, 0.74), (-w * 0.97, 0.22), (-w, -0.32), (-0.5, -0.88)]
    shape(d, outline, skin)
    face = _volume(face, r * 0.85, 0.42)
    soft, d = layer()
    warm = (206, 120, 104)
    for side in (-1, 1):
        oval(d, side * 0.42 + t * 2, 0.38, 0.20, 0.15, warm, 70 if child or s.sex == "F" else 38)
        oval(d, side * 0.31 + t * 2, -0.03, 0.22, 0.13, shade(skin, 0.62), 95)
    oval(d, 0.10 + t * 3, 0.36, 0.12, 0.10, shade(skin, 0.55), 120)
    oval(d, 0.02 + t * 2, 0.80, 0.22, 0.05, shade(skin, 0.6), 110)
    if old:
        for side in (-1, 1):
            stroke(d, [(side * 0.24 + t * 2, 0.38), (side * 0.40 + t * 2, 0.64)], shade(skin, 0.55), 0.05, 170)
    soft = blurred(soft, max(1.0, r * 0.055))
    soft.putalpha(Pil.fromarray(np.minimum(np.asarray(soft.getchannel("A")), np.asarray(face.getchannel("A")))))
    face.alpha_composite(soft)
    d = ImageDraw.Draw(face)
    ey = 0.10 if child else 0.0
    big = 1.22 if child else 1.0
    line = shade(mix(hair, (60, 40, 34), 0.6), 0.75)
    for side in (-1, 1):
        ex = side * 0.31 + t * 2.4
        oval(d, ex, ey, 0.135 * big, 0.072 * big, (240, 234, 228))
        oval(d, ex + s.turn * 0.05, ey, 0.066 * big, 0.070 * big, (62, 50, 44))
        oval(d, ex + s.turn * 0.05 - 0.02, ey - 0.024, 0.018, 0.018, (250, 250, 250))
        stroke(d, [(ex - 0.15 * big, ey + 0.01), (ex - 0.07, ey - 0.07 * big), (ex + 0.07, ey - 0.07 * big), (ex + 0.15 * big, ey + 0.01)], line, 0.034)
        stroke(d, [(ex - 0.17, ey - 0.20 + 0.02 * side), (ex, ey - 0.25), (ex + 0.17, ey - 0.20 - 0.02 * side)], mix(hair, line, 0.4) if gone < 0.8 else shade(hair, 0.8), 0.05 * look.brow, 220)
    stroke(d, [(0.06 + t * 3, 0.08), (0.12 + t * 3.4, 0.33), (0.02 + t * 3.2, 0.39)], shade(skin, 0.66), 0.03, 200)
    smile = 0.02 if year < 1930 else rng.uniform(0.03, 0.11)
    lip = (176, 84, 80) if s.sex == "F" and not child else shade(mix(skin, (170, 90, 80), 0.5), 0.86)
    mx, my = t * 2.4, 0.62
    if smile > 0.075 and year > 1950:
        shape(d, [(mx - 0.24, my - 0.05), (mx, my), (mx + 0.24, my - 0.05), (mx + 0.12, my + 0.09), (mx, my + 0.12), (mx - 0.12, my + 0.09)], shade(lip, 0.8))
        shape(d, [(mx - 0.18, my - 0.025), (mx, my + 0.015), (mx + 0.18, my - 0.025), (mx, my + 0.055)], (242, 236, 228))
    else:
        stroke(d, [(mx - 0.21, my - smile), (mx - 0.08, my + smile * 0.3), (mx + 0.08, my + smile * 0.3), (mx + 0.21, my - smile)], lip, 0.065)
    if look.beard and s.age > 24 and not (1965 > year > 1935 and look.beard == 2):
        fur = shade(hair, 0.95)
        if look.beard == 2:
            shape(d, [(-w * 0.95, 0.15), (-w * 0.62, 0.42), (-0.28, 0.46), (0, 0.42), (0.28, 0.46), (w * 0.62, 0.42), (w * 0.95, 0.15), (jaw * 1.08, 0.84), (0, 1.22), (-jaw * 1.08, 0.84)], fur)
            stroke(d, [(mx - 0.15, my + 0.02), (mx + 0.15, my + 0.02)], lip, 0.06)
        else:
            shape(d, [(mx - 0.36, 0.60), (mx - 0.16, 0.46), (mx, 0.49), (mx + 0.16, 0.46), (mx + 0.36, 0.60), (mx, 0.57)], fur)

    # ── hair on top ──
    top, d = layer()
    j = look.style * 0.05
    if s.age < 2:
        shape(d, [(-0.6, -0.72), (0, -1.06), (0.6, -0.72), (0.3, -0.86), (-0.3, -0.86)], hair)
    elif look.bald and s.age > 40:
        for side in (-1, 1):
            shape(d, [(side * 0.72, -0.50), (side * 0.90, -0.25), (side * 0.86, 0.16), (side * 0.72, 0.10)], hair)
    elif s.sex == "M":
        shape(d, [(-w - 0.05, 0.06), (-w - 0.12, -0.52), (-0.56, -1.10 - j), (0.08, -1.24 - j), (0.64, -1.06), (w + 0.12, -0.5), (w + 0.05, 0.06),
                  (w - 0.06, -0.34), (0.44, -0.62 - j), (-0.12 + j, -0.56), (-0.46, -0.70), (-w + 0.07, -0.36)], hair)
    elif look.style == 3 and 1930 < year < 1975 or (old and look.style == 2):
        for i in range(15):         # curls
            a = math.pi * (0.92 + i / 14 * 1.16)
            oval(d, math.cos(a) * (w + 0.10), math.sin(a) * 1.0 - 0.06, 0.25, 0.25, shade(hair, 0.92 + 0.12 * (i % 2)))
        shape(d, [(-w, -0.35), (-0.5, -1.05), (0.5, -1.05), (w, -0.35), (0.35, -0.68), (-0.35, -0.68)], hair)
    else:
        part = -0.22 + look.style * 0.14
        shape(d, [(-w - 0.10, 0.30), (-w - 0.16, -0.46), (-0.58, -1.08), (part, -1.20), (0.62, -1.06), (w + 0.16, -0.46), (w + 0.10, 0.30),
                  (w - 0.05, -0.20), (0.46, -0.58), (part, -0.86), (-0.46, -0.58), (-w + 0.05, -0.20)], hair)
    top = _volume(top, r * 0.7, 0.45)
    d = ImageDraw.Draw(top)
    if (look.glasses and s.age > 15 or s.age > 74) and year > 1905 and r > 24:     # finer than a pixel in a small picture
        rim = (60, 46, 40) if year > 1950 else (110, 100, 84)
        for side in (-1, 1):
            ex = side * 0.31 + t * 2.4
            a, b = at(ex - 0.23, ey - 0.17), at(ex + 0.23, ey + 0.20)
            d.rounded_rectangle([*a, *b], radius=0.15 * r, outline=(*rim, 255), width=max(1, round(0.045 * r)))
        stroke(d, [(-0.08 + t * 2.4, ey), (0.08 + t * 2.4, ey)], rim, 0.045)

    # ── put together, with a shadow on whatever is behind ──
    whole = back
    for part in (body, face, top):
        whole.alpha_composite(part)
    dark = Pil.new("RGBA", size, (18, 12, 14, 0))
    dark.putalpha(blurred(whole.getchannel("A"), r * 0.30).point(lambda v: v * 0.42))
    _paste(canvas, dark, ox + r * 0.22, oy + r * 0.16)
    _paste(canvas, whole, ox, oy)
    s.box = [(cx - (w + 0.10) * r) / W, (cy - 1.12 * r) / H, (cx + (w + 0.10) * r) / W, (cy + 1.04 * r) / H]


def _paste(canvas, tile, x, y):
    x, y = round(x), round(y)
    box = (max(0, -x), max(0, -y), min(tile.width, canvas.width - x), min(tile.height, canvas.height - y))
    if box[2] > box[0] and box[3] > box[1]:
        canvas.alpha_composite(tile.crop(box), (max(0, x), max(0, y)))


# ── places ────────────────────────────────────────────────────────────────────

def studio(w, h, rng, r, year):
    base = r.choice([(150, 142, 138), (116, 108, 106), (182, 174, 166), (92, 88, 92), (168, 156, 142)])
    if year > 1965:
        base = r.choice([(150, 128, 104), (104, 122, 138), (176, 158, 140), (122, 132, 112), (196, 190, 184)])
    img = gradient(w, h, [(0, shade(base, 1.04)), (0.6, base), (1, shade(base, 0.66))])
    xs, ys = np.meshgrid(np.linspace(-1, 1, w), np.linspace(-1, 1, h))
    glow = 1.18 - 0.42 * np.sqrt((xs + r.uniform(-0.35, 0.35)) ** 2 + (ys + 0.25) ** 2)
    return lit(img, glow * cloud(rng, w, h, 6, 0.90, 1.10))


def garden(w, h, rng, r, year):
    green = r.choice([(108, 136, 82), (92, 124, 84), (138, 146, 84), (150, 128, 74)])
    ground = 0.62
    img = gradient(w, h, [(0, shade(green, 1.25)), (ground - 0.06, shade(green, 0.72)), (ground, shade(green, 1.06)), (1, shade(green, 0.86))])
    d = ImageDraw.Draw(img)
    for _ in range(420):
        x, y = r.random() * w, r.random() ** 1.3 * h * ground
        s = r.uniform(0.015, 0.06) * h
        d.ellipse([x - s, y - s * 0.8, x + s, y + s * 0.8], fill=shade(mix(green, r.choice([(214, 222, 160), (52, 74, 44)]), r.random() * 0.75), 1))
    for _ in range(26):         # sky through the leaves
        x, y, s = r.random() * w, r.random() * h * 0.35, r.uniform(0.01, 0.035) * h
        d.ellipse([x - s, y - s, x + s, y + s], fill=(238, 240, 226))
    img = blurred(img, h * 0.012)
    d = ImageDraw.Draw(img)
    for _ in range(1300):       # grass
        x, y = r.random() * w, h * (ground + 0.02 + r.random() * (1 - ground))
        s = (y / h - ground) * 0.10 * h + 2
        d.line([x, y, x + r.uniform(-0.3, 0.3) * s, y - s], fill=shade(green, r.uniform(0.62, 1.32)), width=max(1, round(s * 0.07)))
    return lit(img.filter(ImageFilter.GaussianBlur(h * 0.0016)), cloud(rng, w, h, 5, 0.72, 1.18))


def room(w, h, rng, r, year):
    wall = r.choice([(202, 184, 156), (174, 182, 172), (206, 196, 186), (186, 160, 138), (164, 174, 190)])
    floor = 0.80
    img = gradient(w, h, [(0, shade(wall, 0.92)), (floor, wall), (floor + 0.001, (128, 92, 66)), (1, (92, 64, 48))])
    d = ImageDraw.Draw(img)
    wx, wy, ww, wh = r.uniform(0.04, 0.12) * w, 0.08 * h, 0.40 * h, 0.52 * h
    d.rectangle([wx - 0.02 * h, wy - 0.02 * h, wx + ww + 0.02 * h, wy + wh + 0.02 * h], fill=(238, 232, 222))
    d.rectangle([wx, wy, wx + ww, wy + wh], fill=(244, 246, 240))
    d.rectangle([wx + ww * 0.5 - 0.006 * h, wy, wx + ww * 0.5 + 0.006 * h, wy + wh], fill=(226, 218, 206))
    d.rectangle([wx, wy + wh * 0.32, wx + ww, wy + wh * 0.335], fill=(226, 218, 206))
    curtain = r.choice([(214, 206, 190), (170, 96, 80), (132, 150, 140)])
    for x0, x1 in ((-0.07, 0.13), (0.87, 1.07)):
        for i in range(5):
            a = wx + ww * (x0 + (x1 - x0) * i / 5)
            d.rectangle([a, wy - 0.04 * h, a + ww * 0.045, wy + wh + 0.10 * h], fill=shade(curtain, 0.84 + 0.12 * (i % 2)))
    for i in range(r.randrange(2, 5)):      # pictures on the wall
        x, y = w * (0.58 + 0.13 * i), h * r.uniform(0.10, 0.20)
        pw, ph = h * r.uniform(0.09, 0.14), h * r.uniform(0.11, 0.17)
        d.rectangle([x, y, x + pw, y + ph], fill=(84, 60, 44))
        d.rectangle([x + 0.010 * h, y + 0.010 * h, x + pw - 0.010 * h, y + ph - 0.010 * h], fill=r.choice([(196, 186, 168), (136, 146, 140), (90, 96, 108)]))
    img = blurred(img, h * 0.006)
    xs, ys = np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, h))
    light = 0.66 + 0.55 * np.exp(-(((xs - (wx + ww) / w) / 0.42) ** 2 + ((ys - 0.42) / 0.6) ** 2))
    return lit(img, light.astype(np.float32) * cloud(rng, w, h, 4, 0.94, 1.06))


def _sky(w, h, r, kind):
    top, low = {"clear": ((112, 150, 190), (214, 224, 226)), "grey": ((150, 156, 164), (212, 212, 208)),
                "evening": ((96, 92, 128), (246, 190, 132)), "pale": ((190, 200, 208), (236, 234, 226)),
                "night": ((26, 34, 58), (74, 82, 112))}[kind]
    return gradient(w, h, [(0, top), (0.62, low), (1, low)])


def landscape(w, h, rng, r, kind):
    skykind = {"lake": "clear", "evening": "evening", "snow": "pale", "village": "clear", "storm": "grey", "night": "night"}.get(kind, r.choice(["clear", "pale"]))
    img = _sky(w, h, r, skykind)
    clouds = cloud(rng, w, h, 7) * 0.6 + cloud(rng, w, h, 18) * 0.4
    a = np.asarray(img, np.float32)
    lift = np.clip((clouds - 0.52) * 3.2, 0, 1)[..., None] * np.linspace(1, 0.2, h)[:, None, None]
    white = np.array((250, 246, 240) if skykind != "night" else (90, 98, 128), np.float32)
    img = Pil.fromarray((a + (white - a) * lift * (0.8 if skykind != "grey" else 0.4)).astype(np.uint8))
    d = ImageDraw.Draw(img)
    if kind == "evening":
        x, y, s = w * 0.66, h * 0.50, h * 0.05
        halo = Pil.new("RGB", (w, h))
        ImageDraw.Draw(halo).ellipse([x - s * 5, y - s * 5, x + s * 5, y + s * 5], fill=(120, 70, 30))
        ImageDraw.Draw(halo).ellipse([x - s, y - s, x + s, y + s], fill=(255, 230, 180))
        img = Pil.fromarray(np.clip(np.asarray(img, np.int16) + np.asarray(blurred(halo, h * 0.05), np.int16), 0, 255).astype(np.uint8))
        d = ImageDraw.Draw(img)
    near, far = {"snow": ((226, 230, 236), (172, 184, 200)), "evening": ((44, 40, 48), (150, 112, 118)),
                 "storm": ((70, 80, 66), (146, 154, 160)), "night": ((14, 18, 28), (50, 58, 84)),
                 "vineyard": ((122, 128, 62), (150, 170, 178)), "field": ((198, 170, 96), (142, 162, 164))}.get(
        kind, ((86, 112, 62), (142, 164, 182)))
    layers = 5
    for i in range(layers):
        t = i / (layers - 1)
        base, amp = h * (0.50 + 0.30 * t ** 1.4), h * (0.09 - 0.05 * t)
        phase, f1, f2 = r.random() * 6.3, r.uniform(1.2, 2.4), r.uniform(4, 7)
        ridge = [(x, base - amp * (math.sin(phase + f1 * x / w * 3.1) + 0.35 * math.sin(phase * 2 + f2 * x / w * 3.1))) for x in range(0, w + 24, 12)]
        d.polygon([*ridge, (w, h), (0, h)], fill=mix(far, near, t))
        if 0 < i < 4 and kind not in ("lake",):        # woods and bushes along the ridge
            for _ in range(70):
                k = r.randrange(len(ridge))
                x, y = ridge[k]
                s = h * r.uniform(0.006, 0.014) * (1 + 1.6 * t)
                d.ellipse([x - s, y - s * r.uniform(0.6, 1.5), x + s, y + s], fill=shade(mix(far, near, t), r.uniform(0.62, 0.86)))
    if kind == "lake":
        top = round(h * 0.66)
        mirror = img.crop((0, top - round(h * 0.34), w, top)).transpose(Pil.Transpose.FLIP_TOP_BOTTOM).resize((w, h - top))
        img.paste(lit(blurred(mirror, h * 0.006), np.full((h - top, w), 0.84, np.float32)), (0, top))
        d = ImageDraw.Draw(img)
        for _ in range(130):
            y = top + (h - top) * r.random() ** 1.4
            x, s = r.random() * w, w * r.uniform(0.01, 0.07)
            d.line([x, y, x + s, y], fill=mix((214, 224, 230), (90, 120, 140), r.random()), width=max(1, round(h * 0.0016)))
        d.polygon([(0, h), (0, h * 0.90), (w * 0.34, h * 0.965), (w * 0.42, h)], fill=(74, 78, 50))
        for _ in range(60):
            x = r.random() * w * 0.32
            y = h * (0.90 + 0.065 * x / (w * 0.34)) + 4
            d.line([x, y, x + r.uniform(-8, 12), y - h * r.uniform(0.05, 0.15)], fill=(86, 92, 52), width=max(1, round(h * 0.003)))
    if kind == "vineyard" or kind == "field":
        for i in range(-16, 32):
            x = w * i / 15
            d.line([w * 0.5 + (x - w * 0.5) * 0.14, h * 0.80, x + (x - w * 0.5) * 0.7, h * 1.02], fill=shade(near, 0.66), width=max(2, round(h * 0.010)))
    if kind in ("village", "snow", "evening", "night"):
        roof = (168, 92, 70) if kind == "village" else (232, 236, 242) if kind == "snow" else (34, 30, 38)
        wall = (232, 222, 202) if kind in ("village", "snow") else (58, 50, 58)
        for i in range(13):
            x, y, s = w * (0.16 + 0.052 * i + r.uniform(-0.01, 0.01)), h * r.uniform(0.70, 0.755), h * r.uniform(0.026, 0.04)
            d.rectangle([x - s, y, x + s, y + s * 1.2], fill=shade(wall, r.uniform(0.85, 1.04)))
            d.polygon([(x - s * 1.25, y), (x, y - s * 0.95), (x + s * 1.25, y)], fill=shade(roof, r.uniform(0.82, 1.1)))
            glow = (250, 206, 120) if kind in ("evening", "night") else (92, 84, 80)
            d.rectangle([x - s * 0.4, y + s * 0.35, x - s * 0.05, y + s * 0.8], fill=glow)
        x, y, s = w * 0.47, h * 0.70, h * 0.026        # the church
        d.rectangle([x - s, y - s * 5, x + s, y + s * 2], fill=shade(wall, 1.03))
        d.polygon([(x - s * 1.15, y - s * 5), (x, y - s * 9.5), (x + s * 1.15, y - s * 5)], fill=shade(roof, 0.75))
    if kind in ("tree", "storm", "field"):
        x, y, s = w * r.choice([0.27, 0.70]), h * 0.80, h * 0.20
        d.line([x, y + s * 0.25, x + s * 0.04, y - s * 0.9], fill=(58, 46, 38), width=round(s * 0.13))
        for _ in range(240):
            a, q = r.random() * 6.3, math.sqrt(r.random())
            px, py, ps = x + math.cos(a) * q * s, y - s * 1.35 + math.sin(a) * q * s * 0.8, s * r.uniform(0.06, 0.16)
            d.ellipse([px - ps, py - ps, px + ps, py + ps], fill=shade(mix((58, 74, 42), (134, 148, 78), r.random() * (1.0 if py < y - s * 1.4 else 0.4)), 1))
    if kind == "snow":
        for _ in range(500):
            x, y, s = r.random() * w, r.random() * h, h * r.uniform(0.001, 0.0035)
            d.ellipse([x - s, y - s, x + s, y + s], fill=(252, 252, 252))
    return img.filter(ImageFilter.GaussianBlur(h * 0.0012))


def house(w, h, rng, r, kind):
    img = landscape(w, h, rng, r, "snow" if kind == "winter" else "tree")
    ground = h * 0.80
    d = ImageDraw.Draw(img)
    d.polygon([(0, ground), (w, ground * 0.985), (w, h), (0, h)], fill=(224, 228, 234) if kind == "winter" else (142, 134, 100))
    wall = r.choice([(236, 224, 196), (226, 206, 178), (240, 236, 226), (214, 188, 140), (196, 204, 192)])
    roof = (236, 238, 242) if kind == "winter" else r.choice([(146, 76, 58), (112, 70, 58), (96, 84, 80)])
    x0, x1 = w * 0.14, w * (0.80 if kind != "tall" else 0.62)
    floors = 2 if kind == "tall" else 1
    top = ground - h * (0.27 * floors if floors == 2 else 0.30)
    d.rectangle([x0, top, x1, ground], fill=wall)
    d.rectangle([x0, ground - h * 0.045, x1, ground], fill=shade(wall, 0.66))
    d.polygon([(x0 - w * 0.03, top), (x0 + w * 0.07, top - h * 0.19), (x1 - w * 0.07, top - h * 0.19), (x1 + w * 0.03, top)], fill=roof)
    for i in range(9):
        y = top - h * 0.19 * i / 9
        cut = w * 0.10 * i / 9
        d.line([x0 - w * 0.03 + cut, y, x1 + w * 0.03 - cut, y], fill=shade(roof, 0.84), width=max(1, round(h * 0.003)))
    cx = x0 + (x1 - x0) * 0.72
    d.rectangle([cx, top - h * 0.27, cx + w * 0.035, top - h * 0.12], fill=(150, 96, 78))
    n = 5 if w > h * 1.2 else 3
    door = n // 2
    for f in range(floors):
        for i in range(n):
            x = x0 + (x1 - x0) * (i + 0.5) / n
            ww, wh = (x1 - x0) / n * 0.26, h * 0.075
            y = top + h * (0.07 + 0.25 * f) + wh * 0.6
            if i == door and f == floors - 1:
                d.rectangle([x - ww, ground - h * 0.20, x + ww, ground], fill=(96, 62, 44))
                d.rectangle([x - ww * 0.7, ground - h * 0.18, x + ww * 0.7, ground - h * 0.10], fill=(126, 88, 62))
                d.polygon([(x - ww * 1.6, ground), (x + ww * 1.6, ground), (x + ww * 1.9, ground + h * 0.02), (x - ww * 1.9, ground + h * 0.02)], fill=(180, 174, 164))
                continue
            d.rectangle([x - ww * 1.15, y - wh * 1.12, x + ww * 1.15, y + wh * 1.12], fill=shade(wall, 1.08))
            d.rectangle([x - ww, y - wh, x + ww, y + wh], fill=(72, 84, 96))
            d.polygon([(x - ww, y - wh), (x + ww * 0.3, y - wh), (x - ww, y + wh * 0.4)], fill=(150, 168, 180))
            d.line([x, y - wh, x, y + wh], fill=(236, 230, 218), width=max(1, round(h * 0.006)))
            d.line([x - ww, y - wh * 0.2, x + ww, y - wh * 0.2], fill=(236, 230, 218), width=max(1, round(h * 0.006)))
            for side in (-1, 1):
                d.rectangle(sorted_box(x + side * ww * 1.2, y - wh, x + side * ww * 1.75, y + wh), fill=(92, 112, 92))
    if kind != "winter":            # a creeper and a fence
        for _ in range(420):
            a = r.random() ** 2
            x, y = x0 + w * 0.10 * a + r.uniform(-4, 4), ground - (ground - top) * r.random() * (1 - a * 0.5)
            s = h * r.uniform(0.004, 0.012)
            d.ellipse([x - s, y - s, x + s, y + s], fill=shade((94, 122, 66), r.uniform(0.6, 1.25)))
    for i in range(60):
        x = w * i / 58
        d.rectangle([x, ground + h * 0.035, x + w * 0.006, ground + h * 0.115], fill=shade((156, 140, 120), 0.78 + 0.2 * (i % 2)))
    d.rectangle([0, ground + h * 0.055, w, ground + h * 0.063], fill=(128, 112, 94))
    xs = np.linspace(0, 1, w, dtype=np.float32)[None].repeat(h, 0)
    return lit(img.filter(ImageFilter.GaussianBlur(h * 0.001)), (1.10 - 0.26 * xs) * cloud(rng, w, h, 5, 0.86, 1.10))


def sorted_box(xa, ya, xb, yb):
    return [min(xa, xb), min(ya, yb), max(xa, xb), max(ya, yb)]


# ── how the print looks ───────────────────────────────────────────────────────

def develop(img: Pil.Image, tone: str, rng, r) -> Pil.Image:
    """From the drawn scene to a print of its time."""
    a = np.asarray(img.convert("RGB"), np.float32) / 255
    h, w = a.shape[:2]
    grey = (a @ np.array([0.35, 0.52, 0.13], np.float32))[..., None]
    xs, ys = np.meshgrid(np.linspace(-1, 1, w, dtype=np.float32), np.linspace(-1, 1, h, dtype=np.float32))
    far = np.sqrt(xs ** 2 + ys ** 2)[..., None]
    grain, edge = 0.03, 0.18
    if tone == "faint":             # an old print that has gone pale
        a = 0.46 + 0.42 * grey ** 0.9
        a = a * np.array([1.0, 0.965, 0.90], np.float32)
        a = a + (np.array([0.93, 0.90, 0.85], np.float32) - a) * np.clip(far * 1.5 - 0.95, 0, 1)
        edge = 0
    elif tone == "brown":
        a = np.clip(0.10 + 0.86 * grey ** 1.05, 0, 1) * np.array([1.0, 0.90, 0.76], np.float32)
        edge = 0.26
    elif tone == "grey":
        a = np.repeat(np.clip(0.07 + 0.86 * grey, 0, 1), 3, -1)
    elif tone == "hard":
        g = np.clip((grey - 0.5) * 1.55 + 0.47, 0, 1)
        a = np.repeat(0.03 + 0.95 * g, 3, -1)
        grain, edge = 0.045, 0.30
    elif tone == "faded":           # colour film of the seventies
        a = 0.13 + 0.90 * (0.72 * a + 0.28 * grey)
        a = a * np.array([1.06, 0.97, 0.84], np.float32) + np.array([0.02, 0.0, 0.03], np.float32)
        grain = 0.028
    elif tone == "print":
        a = np.clip(0.04 + 0.96 * (1.12 * a - 0.12 * grey), 0, 1) * np.array([1.02, 1.0, 0.95], np.float32)
        grain = 0.018
    else:                           # digital
        a = np.clip((1.22 * a - 0.22 * grey - 0.5) * 1.12 + 0.52, 0, 1)
        grain, edge = 0.008, 0.08
    a = a * (1 - edge * np.clip(far - 0.35, 0, 1.1) ** 1.6) * r.uniform(0.92, 1.07)
    noise = rng.normal(0, 1, (h, w)).astype(np.float32)
    noise = 0.55 * noise + 0.45 * (np.roll(noise, 1, 0) + np.roll(noise, 1, 1)) * 0.7
    a = a + noise[..., None] * grain
    out = Pil.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
    if tone in ("faint", "brown", "hard"):
        marks = Pil.new("L", (w, h), 0)
        d = ImageDraw.Draw(marks)
        for _ in range(r.randrange(14, 40)):        # dust
            x, y, s = r.random() * w, r.random() * h, max(w, h) * r.uniform(0.0004, 0.0013)
            d.ellipse([x - s, y - s, x + s, y + s], fill=r.randrange(60, 170))
        for _ in range(r.randrange(0, 3)):          # scratches
            x, y = r.random() * w, r.random() * h
            d.line([x, y, x + r.uniform(-0.05, 0.05) * w, y + r.uniform(0.1, 0.5) * h], fill=80, width=1)
        out = Pil.composite(Pil.new("RGB", (w, h), (238, 234, 226)), out, marks)
    return out


def _border(img):
    """The white edge of a paper print."""
    w, h = img.size
    m = round(max(w, h) * 0.022)
    d = ImageDraw.Draw(img)
    c = (240, 237, 230)
    for box in ([0, 0, w, m], [0, h - m, w, h], [0, 0, m, h], [w - m, 0, w, h]):
        d.rectangle(box, fill=c)


# ── whole pictures ────────────────────────────────────────────────────────────

def picture(path: Path, scene: str, year: int, tone: str, ratio: float, sitters: list[Sitter],
            border: bool = False, edge: int = 1400, exif_date: str | None = None) -> dict:
    """Draw one picture and save it. Returns {width, height, boxes in pixels}."""
    key = seed_of(path.name)
    rng, r = np.random.default_rng(key), random.Random(key)
    w, h = (edge, round(edge / ratio)) if ratio >= 1 else (round(edge * ratio), edge)
    W, H = round(w * SS), round(h * SS)
    place, _, kind = scene.partition(":")
    draw = {"studio": studio, "garden": garden, "room": room}.get(place)
    if draw:
        back = draw(w, h, rng, r, year)
    else:
        back = (house if place == "house" else landscape)(w, h, rng, r, kind)
        if sitters:
            back = blurred(back, h * 0.004)
    if sitters:
        canvas = back.resize((W, H), Pil.Resampling.BICUBIC).convert("RGBA")
        for s in sitters:
            draw_sitter(canvas, s, year)
        back = canvas.convert("RGB").resize((w, h), Pil.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(edge * 0.0005))
    img = develop(back, tone, rng, r)
    if border:
        _border(img)
    save(img, path, exif_date)
    return {"width": w, "height": h, "boxes": [
        [round(v * (w if i % 2 == 0 else h), 1) for i, v in enumerate(s.box)] for s in sitters]}


def save(img, path, exif_date=None):
    exif = Pil.Exif()
    if exif_date:
        exif.get_ifd(0x8769)[0x9003] = exif_date        # DateTimeOriginal
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "JPEG", quality=86, exif=exif)


def rows(people: list[tuple[str, str, int]], ratio: float, seed: str) -> list[Sitter]:
    """Place a group as a photographer would: the tall stand behind, the old and the small sit in front."""
    r = random.Random(seed_of(seed))
    n = len(people)
    if not n:
        return []
    if n <= 3:
        gap = min(0.27, 0.62 / n)
        size = min(0.115, 0.115 * ratio)
        tallest = max(_size(p[2])[0] for p in people)
        placed = [Sitter(*p, x=0.5 + (i - (n - 1) / 2) * gap + r.uniform(-0.01, 0.01),
                       y=0.33 + (tallest - _size(p[2])[0]) * 0.75 + r.uniform(-0.01, 0.01), r=size, pose="bust",
                       turn=(1 if i < (n - 1) / 2 else -1 if i > (n - 1) / 2 else 0) * 0.7) for i, p in enumerate(people)]
        return sorted(placed, key=lambda s: -s.age)     # the small ones in front
    seated = sorted(people, key=lambda p: (p[2] >= 12, p[2] < 55))[:n // 2]
    behind = [p for p in people if p not in seated]
    out = []
    size = min(0.072, 0.88 * ratio / (max(len(behind), len(seated)) * 3.3))
    ground = max(0.88, 0.24 + 14.4 * size)      # a big group is cut at the knees
    for row, feet, pose in ((behind, ground, "stand"), (seated, ground + 0.09, "sit")):
        for i, p in enumerate(row):
            tall, head = _size(p[2])
            small = p[2] < 12 and pose == "sit"
            length = 14.4 * tall * (0.80 if pose == "sit" and not small else 1.0)
            spread = min(0.90, len(row) * size * 3.7 / ratio)
            out.append(Sitter(*p, x=0.5 + ((i + 0.5) / len(row) - 0.5) * spread + r.uniform(-0.006, 0.006),
                              y=feet - length * size + r.uniform(-0.008, 0.008), r=size,
                              pose="stand" if small else pose, turn=r.uniform(-0.8, 0.8)))
    return out


# ── papers ────────────────────────────────────────────────────────────────────

FONTS = {
    "serif": ("LiberationSerif-Regular.ttf", "DejaVuSerif.ttf", "times.ttf", "Times New Roman.ttf"),
    "bold": ("LiberationSerif-Bold.ttf", "DejaVuSerif-Bold.ttf", "timesbd.ttf", "Times New Roman Bold.ttf"),
    "italic": ("LiberationSerif-Italic.ttf", "DejaVuSerif-Italic.ttf", "timesi.ttf", "Times New Roman Italic.ttf"),
}


def font(kind, size):
    for name in FONTS[kind]:
        try:
            return ImageFont.truetype(name, max(6, round(size)))
        except OSError:
            pass
    return ImageFont.load_default(max(6, round(size)))


def _hand(d, r, x, y, width, size, ink, slant=0.35):
    """A line that looks like handwriting from arm's length. It says nothing."""
    end = x + width
    while x < end - size * 2:
        length = min(r.uniform(1.6, 6.5) * size, end - x)
        pts, px, up = [], x, True
        while px < x + length:
            tall = r.choice([0.42, 0.42, 0.5, 0.95, 0.42, -0.45]) * size
            pts.append((px + slant * max(tall, 0) * (1 if up else 0), y - (tall if up else r.uniform(-0.04, 0.05) * size)))
            px += size * r.uniform(0.12, 0.24)
            up = not up
        if len(pts) > 2:
            d.line(pts, fill=ink, width=max(1, round(size * 0.085)), joint="curve")
        x += length + size * r.uniform(0.35, 0.6)


def paper(path: Path, kind: str, heading: str, lines: list[str], edge: int = 1400) -> dict:
    """A scanned paper: certificate, register, letter, postcard, booklet, plan or clipping."""
    key = seed_of(path.name)
    rng, r = np.random.default_rng(key), random.Random(key)
    ratio = {"register": 1.38, "postcard": 1.5, "plan": 1.3, "booklet": 1.42, "clipping": 0.8}.get(kind, 0.72)
    w, h = (edge, round(edge / ratio)) if ratio >= 1 else (round(edge * ratio), edge)
    m = min(w, h)
    sheet = r.choice([(234, 222, 194), (240, 232, 212), (226, 212, 180), (238, 234, 222)])
    img = lit(Pil.new("RGB", (w, h), sheet), cloud(rng, w, h, 5, 0.90, 1.04) * cloud(rng, w, h, 40, 0.97, 1.03))
    d = ImageDraw.Draw(img)
    ink, print_ = r.choice([(44, 46, 82), (58, 44, 40), (38, 40, 56)]), (62, 50, 46)
    middle = w / 2

    def head(y, size, colour=print_):
        size *= m
        f = font("bold", size)
        while size > 8 and d.textlength(heading, font=f) > w * 0.80:
            size *= 0.92
            f = font("bold", size)
        d.text((middle, y * h), heading, font=f, fill=colour, anchor="mm")

    if kind in ("certificate", "booklet"):
        for k, t in ((0.035, 0.006), (0.050, 0.002)):
            d.rectangle([m * k, m * k, w - m * k, h - m * k], outline=(126, 104, 78), width=max(1, round(m * t)))
        if kind == "booklet":
            d.line([middle, 0, middle, h], fill=shade(sheet, 0.7), width=max(2, round(m * 0.006)))
            d.rectangle([w * 0.10, h * 0.30, w * 0.24, h * 0.64], fill=(150, 144, 138), outline=(110, 100, 92))
            d.ellipse([w * 0.14, h * 0.36, w * 0.20, h * 0.48], fill=(196, 188, 180))
            d.ellipse([w * 0.115, h * 0.50, w * 0.225, h * 0.80], fill=(84, 80, 80))
            d.rectangle([w * 0.10, h * 0.64, w * 0.24, h * 0.82], fill=img.getpixel((round(w * 0.3), round(h * 0.7))))
        head(0.13, 0.062)
        left = 0.12 if kind == "certificate" else 0.55
        f = font("serif", m * 0.026)
        for i, text in enumerate(lines):
            y = h * (0.24 + i * 0.52 / max(6, len(lines)))
            d.text((w * left, y), text, font=f, fill=print_, anchor="ls")
            x = w * left + d.textlength(text, font=f) + m * 0.02
            d.line([x, y + 3, w * 0.89, y + 3], fill=(150, 132, 108), width=1)
            _hand(d, r, x + m * 0.01, y, w * 0.87 - x, m * 0.030, ink)
    elif kind == "register":
        head(0.07, 0.045)
        columns = [0.04, 0.10, 0.22, 0.42, 0.60, 0.78, 0.96]
        for c in columns:
            d.line([w * c, h * 0.13, w * c, h * 0.96], fill=(132, 108, 92), width=max(1, round(m * 0.002)))
        f = font("italic", m * 0.021)
        for c, text in zip(columns, ["", *lines]):
            d.text((w * (c + 0.008), h * 0.165), text, font=f, fill=print_, anchor="ls")
        for i in range(9):
            y = h * (0.19 + i * 0.0855)
            d.line([w * 0.04, y, w * 0.96, y], fill=(132, 108, 92), width=max(1, round(m * 0.002)))
            for a, b in zip(columns, columns[1:]):
                _hand(d, r, w * (a + 0.008), y + h * 0.037, w * (b - a - 0.016), m * 0.024, ink)
                if r.random() < 0.6:
                    _hand(d, r, w * (a + 0.008), y + h * 0.072, w * (b - a - 0.016) * r.uniform(0.5, 1), m * 0.024, ink)
    elif kind == "letter":
        _hand(d, r, w * 0.55, h * 0.08, w * 0.34, m * 0.036, ink)
        _hand(d, r, w * 0.12, h * 0.15, w * 0.42, m * 0.040, ink)
        for i in range(19):
            _hand(d, r, w * (0.10 + (0.05 if i % 6 == 0 else 0)), h * (0.21 + i * 0.036), w * (0.80 if i % 6 != 5 else 0.42), m * 0.034, ink)
        _hand(d, r, w * 0.56, h * 0.94, w * 0.30, m * 0.050, ink)
        for y in (0.335, 0.665):        # where it was folded
            d.line([0, h * y, w, h * y], fill=shade(sheet, 0.84), width=max(1, round(m * 0.003)))
    elif kind == "postcard":
        d.line([middle, h * 0.10, middle, h * 0.92], fill=print_, width=max(1, round(m * 0.003)))
        head(0.07, 0.045)
        for i in range(8):
            _hand(d, r, w * 0.05, h * (0.20 + i * 0.09), w * 0.42, m * 0.045, ink)
        for i in range(4):
            y = h * (0.56 + i * 0.10)
            d.line([w * 0.55, y + 4, w * 0.95, y + 4], fill=print_, width=1)
            _hand(d, r, w * 0.56, y, w * r.uniform(0.24, 0.37), m * 0.05, ink)
        d.rectangle([w * 0.83, h * 0.13, w * 0.95, h * 0.37], fill=(150, 78, 70), outline=(240, 236, 226), width=max(2, round(m * 0.008)))
        for k in (0.11, 0.09):
            d.ellipse([w * 0.80 - m * k, h * 0.30 - m * k, w * 0.80 + m * k, h * 0.30 + m * k], outline=(52, 48, 56), width=max(1, round(m * 0.004)))
    elif kind == "plan":
        head(0.08, 0.045)
        line = (62, 78, 116)
        t = max(2, round(m * 0.007))
        d.rectangle([w * 0.16, h * 0.20, w * 0.84, h * 0.78], outline=line, width=t)
        for x0, y0, x1, y1 in ((0.42, 0.20, 0.42, 0.78), (0.42, 0.50, 0.84, 0.50), (0.64, 0.50, 0.64, 0.78), (0.16, 0.56, 0.42, 0.56)):
            d.line([w * x0, h * y0, w * x1, h * y1], fill=line, width=t)
        f = font("italic", m * 0.030)
        for (x, y), text in zip(((0.29, 0.38), (0.63, 0.35), (0.29, 0.67), (0.53, 0.64), (0.74, 0.64)), lines):
            d.text((w * x, h * y), text, font=f, fill=line, anchor="mm")
        d.line([w * 0.16, h * 0.86, w * 0.84, h * 0.86], fill=line, width=max(1, t // 2))
    else:       # clipping
        head(0.08, 0.075, (40, 38, 38))
        d.line([w * 0.08, h * 0.135, w * 0.92, h * 0.135], fill=(60, 56, 54), width=max(1, round(m * 0.003)))
        f = font("serif", m * 0.024)
        words = " ".join(lines).split()
        for c in range(2):
            x, y = w * (0.08 + 0.43 * c), h * 0.17
            i = 0
            while y < h * 0.95 and words:
                text = ""
                while d.textlength(text + " " + words[i % len(words)], font=f) < w * 0.40:
                    text += " " + words[i % len(words)]
                    i += 1
                if not text:
                    break
                d.text((x, y), text.strip(), font=f, fill=(70, 66, 64))
                y += m * 0.034
    if kind in ("certificate", "register", "booklet"):      # a stamp
        stamp = Pil.new("RGBA", (w, h), (0, 0, 0, 0))
        s = ImageDraw.Draw(stamp)
        x, y, q = w * r.uniform(0.66, 0.80), h * r.uniform(0.78, 0.86), m * 0.085
        colour = r.choice([(84, 60, 130), (150, 50, 56), (50, 70, 130)])
        for k, t in ((1, 0.008), (0.72, 0.004)):
            s.ellipse([x - q * k, y - q * k, x + q * k, y + q * k], outline=(*colour, 150), width=max(1, round(m * t)))
        for i in range(8):
            a = i * math.pi / 4
            s.line([x, y, x + math.cos(a) * q * 0.5, y + math.sin(a) * q * 0.5], fill=(*colour, 130), width=max(1, round(m * 0.006)))
        img.paste(stamp, (0, 0), stamp)
    marks = np.ones((h, w), np.float32)
    xs, ys = np.meshgrid(np.linspace(-1, 1, w), np.linspace(-1, 1, h))
    marks -= 0.16 * np.clip(np.maximum(np.abs(xs), np.abs(ys)) - 0.86, 0, 1) / 0.14
    if r.random() < 0.5:        # a ring left by a cup, or damp
        x, y, q = r.uniform(-0.8, 0.8), r.uniform(-0.8, 0.8), r.uniform(0.2, 0.4)
        far = np.sqrt((xs - x) ** 2 * (w / h) ** 2 + (ys - y) ** 2)
        marks -= 0.07 * np.exp(-((far - q) / 0.02) ** 2) + 0.03 * (far < q)
    noise = rng.normal(0, 0.012, (h, w)).astype(np.float32)
    save(lit(img, (marks + noise).astype(np.float32)), path)
    return {"width": w, "height": h}
