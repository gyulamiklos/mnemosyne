#!/usr/bin/env python3
"""Text and background pairs below WCAG 2.2 AA in every style and mode, read from the tokens.

    python3 scripts/contrast.py [--look base] [--mode light]

Reads Tailwind's theme, `frontend/src/index.css` and `frontend/src/looks.css`, works out every
colour, and checks
  - the semantic pairs (ink on sheet, on-action on action …),
  - every text colour the components use, on each surface it can lie on,
  - every text and background named together in one class string, with their transparency,
  - the colours of the four lines of a look that has them: as letters, as a ground for a letter, and
    whether they can be told apart with normal and with red-green colour blindness.
Without arguments it checks every style in both modes. A background chosen in another string than its text is not seen here;
`scripts/browser/shots.mjs --audit` measures the drawn page. It also names fills and borders
outside sRGB. Exit code 1 if it finds anything.
"""
import argparse
import itertools
import math
import re
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "frontend" / "src"
THEME = SRC.parent / "node_modules" / "tailwindcss" / "theme.css"
LOOKS = ("base", "album", "branches")
MODES = ("dark", "light")
SELECTOR = re.compile(r'(?::root|(?:\[data-look="(\w+)"\])?(?:\[data-mode="(\w+)"\])?)( \.on-photo)?')
SURFACES = ("page", "rail", "sheet", "tile", "popover", "zinc-950", "zinc-900", "zinc-800")
SCALES = "zinc|brand|red|rose|amber|emerald|green|sky|blue|indigo|violet"
SEMANTIC = "ink-strong|ink|soft|link|page-ref|on-action|on-fill|provenance"
FILLS = SEMANTIC + "|page|rail|sheet|tile|popover|raised|veil|line|edge|action-hover|action|focus|danger|warning|success|caution|tint-hover"
TEXT = re.compile(rf"^((?:[\w-]+(?:/\w+)?:)*)text-((?:{SCALES})-\d+|white|{SEMANTIC})(?:/(\d+))?$")
BACK = re.compile(rf"^((?:[\w-]+(?:/\w+)?:)*)bg-((?:{SCALES})-\d+|white|black|{FILLS})(?:/(\d+))?$")
STATES = ("hover:", "group-hover:")
# What the eye makes of a colour in linear sRGB (Machado, Oliveira and Fernandes 2009, full severity).
SIGHT = {"normal sight": ((1, 0, 0), (0, 1, 0), (0, 0, 1)),
         "deuteranopia": ((.367322, .860646, -.227968), (.280085, .672501, .047413), (-.011820, .042940, .968881)),
         "protanopia": ((.152286, 1.052583, -.204868), (.114503, .786281, .099216), (-.003882, -.048116, 1.051998))}
APART = 0.11      # the least distance in OKLab between two lines; the letters say the same without colour


def blocks(css):
    """(selectors, declarations) of every innermost block that sets variables."""
    css = re.sub(r"/\*.*?\*/|@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}", "", css, flags=re.S)
    for head, body in re.findall(r"([^{};]+)\{([^{}]*)\}", css):
        found = dict(re.findall(r"(--[\w-]+)\s*:\s*([^;]+);", body))
        if found:
            yield [s.strip() for s in head.split(",")], found


def tokens(look, mode, on_photo=False):
    """The variables of <html>, and on a photograph what .on-photo sets again."""
    env = {}

    def take(photo):
        found = []
        for n, css in enumerate((THEME, SRC / "index.css", SRC / "looks.css")):
            for heads, block in blocks(css.read_text(encoding="utf-8")):
                for head in heads:
                    if head.startswith("@theme"):
                        head = ":root"
                    m = SELECTOR.fullmatch(" .on-photo" if head == ".on-photo" else head)
                    if m and head and bool(m[3]) == photo and m[1] in (None, look) and m[2] in (None, mode):
                        found.append((n == 2, bool(m[1]) + bool(m[2]), len(found), block))
        for *_, block in sorted(found, key=lambda f: f[:3]):      # the layered files first, then the more exact selector
            env.update(block)

    take(False)
    if on_photo:
        take(True)
    return env


def number(text):
    return float(text[:-1]) / 100 if text.endswith("%") else float(text)


def linear(l, c, h):
    a, b = c * math.cos(math.radians(h)), c * math.sin(math.radians(h))
    x, y, z = ((l + k[0] * a + k[1] * b) ** 3 for k in
               ((0.3963377774, 0.2158037573), (-0.1055613458, -0.0638541728), (-0.0894841775, -1.2914855480)))
    return (4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
            -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
            -0.0041960863 * x - 0.7034186147 * y + 1.7076147010 * z)


def oklch(l, c, h):
    return [min(1, max(0, 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055)) for v in linear(l, c, h)]


def resolved(value, env):
    for _ in range(12):
        value, n = re.subn(r"var\((--[\w-]+)\)", lambda m: env[m[1]], value)
        if not n:
            break
    return value.strip()


def outside_srgb(look, mode):
    """Fills and borders sRGB cannot show. Chrome draws these in a wrong colour along a round corner."""
    env = tokens(look, mode)
    code = "\n".join(f.read_text(encoding="utf-8") for f in SRC.rglob("*.tsx"))
    used = {f"--color-{name}" for name in re.findall(r"\b(?:bg|ring|from|via|to)-([a-z]+-\d+)", code)}
    for name in re.findall(r"\bborder(?:-[xytrbl])?-([a-z]+-\d+)", code):
        used.add(f"--border-color-{name}" if f"--border-color-{name}" in env else f"--color-{name}")
    used |= set(re.findall(r"--[\w-]+(?=\s*:)", (SRC / "looks.css").read_text(encoding="utf-8")))
    for name in sorted(used & env.keys()):
        if name.startswith(("--color-", "--border-color-")):
            m = re.fullmatch(r"oklch\(([\d.]+%?) ([\d.]+) ([\d.]+)\)", resolved(env[name], env))
            if m and not all(-0.002 <= v <= 1.002 for v in linear(number(m[1]), float(m[2]), float(m[3]))):
                yield name


def colour(value, env):
    """[r, g, b, alpha] from 0 to 1. An unknown notation is an error, not a guess."""
    value = resolved(value, env)
    if m := re.fullmatch(r"#([0-9a-f]{3}|[0-9a-f]{6})", value, re.I):
        digits = m[1] if len(m[1]) == 6 else "".join(c * 2 for c in m[1])
        return [int(digits[i:i + 2], 16) / 255 for i in (0, 2, 4)] + [1]
    if m := re.fullmatch(r"oklch\(([^()]+)\)", value):
        parts, _, alpha = m[1].partition("/")
        l, c, h = parts.split()
        return oklch(number(l), float(c), float(h)) + [number(alpha.strip()) if alpha else 1]
    raise ValueError(f"cannot read the colour {value!r}")


def named(kind, name, env):
    if name in ("white", "black"):
        return [1, 1, 1, 1] if name == "white" else [0, 0, 0, 1]
    return colour(env.get(f"--{kind}-{name}") or env[f"--color-{name}"], env)


def over(front, back):
    return [f * front[3] + b * (1 - front[3]) for f, b in zip(front[:3], back[:3])] + [1]


def ratio(a, b):
    def luminance(c):
        r, g, b = (v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c[:3])
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    high, low = sorted((luminance(a), luminance(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def seen_as(c, sight):
    """An sRGB colour in OKLab, as somebody with this sight sees it."""
    rgb = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c[:3]]
    r, g, b = (min(1, max(0, sum(k * v for k, v in zip(row, rgb)))) for row in SIGHT[sight])
    l = (.4122214708 * r + .5363325363 * g + .0514459929 * b) ** (1 / 3)
    m = (.2119034982 * r + .6806995451 * g + .1073969566 * b) ** (1 / 3)
    s = (.0883024619 * r + .2817188376 * g + .6299787005 * b) ** (1 / 3)
    return (.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s,
            .0259040371 * l + .7827717662 * m - .808675766 * s)


def too_close(env):
    """Two line colours, on the screen or in the dark PNG, that some eyes take for one."""
    for prefix in ("--color-line-", "--export-dark-line-"):
        lines = {n: colour(env[f"{prefix}{n}"], env) for n in range(1, 5) if f"{prefix}{n}" in env}
        for (a, one), (b, other) in itertools.combinations(lines.items(), 2):
            for sight in SIGHT:
                gap = math.dist(seen_as(one, sight), seen_as(other, sight))
                if gap < APART:
                    yield f"{prefix}{a} and {b} are {gap:.3f} apart with {sight} (needs {APART})"


def class_strings():
    for path in [*sorted(SRC.glob("*.tsx")), *sorted((SRC / "components").glob("*.tsx"))]:
        for n, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
            for piece in re.split(r"['\"`{}]", line):
                if "text-" in piece or "bg-" in piece:
                    yield f"{path.name}:{n}", piece.split()


def pairs():
    """(text, its opacity, background or None, its opacity, on a photograph, where)."""
    seen = {}
    for where, classes in class_strings():
        photo = "on-photo" in classes
        texts, backs = {}, {}
        for c in classes:
            for pattern, into in ((TEXT, texts), (BACK, backs)):
                if (m := pattern.match(c)) and (m[1] == "" or m[1] in STATES):
                    into["hover" if m[1] else ""] = (m[2], int(m[3] or 100))
        filled = backs.get("", ("",))[0]
        if not texts and "font-medium" in classes and re.search(r"-[4-7]00$", filled) and not filled.startswith("zinc"):
            texts[""] = ("ink", 100)         # no colour of its own: it inherits the page's
        for state in ("", "hover"):
            text = texts.get(state) or texts.get("")
            back = backs.get(state) or backs.get("")
            if text and (state == "" or state in texts or state in backs):
                seen.setdefault((*text, *(back or (None, 100)), photo), where)
    return seen


def check(look, mode):
    plain, photo = tokens(look, mode), tokens(look, mode, on_photo=True)
    bad, count = {}, 0

    def compare(text, back, need, label, where):
        nonlocal count
        count += 1
        r = ratio(over(text, back), back)
        if r < need and (label not in bad or r < bad[label][0]):
            bad[label] = (r, need, where)

    for on in SURFACES + ("raised",):
        for name in ("ink", "ink-strong", "soft", "link", "page-ref", "provenance"):
            compare(named("text-color", name, plain), named("color", on, plain), 4.5, f"{name} on {on}", "token")
        for name in ("edge", "focus"):       # not text: the border of a control, the focus ring
            compare(named("color", name, plain), named("color", on, plain), 3, f"{name} on {on} (not text)", "token")
    for name in ("action", "action-hover"):
        compare(named("color", "on-action", plain), named("color", name, plain), 4.5, f"on-action on {name}", "token")

    for n in range(1, 5):
        if f"--color-line-{n}" in plain:     # the letters of a line, and the letter on its disc
            line = named("color", f"line-{n}", plain)
            for on in SURFACES[:5]:
                compare(line, named("color", on, plain), 4.5, f"line-{n} on {on}", "token")
            compare(named("color", "on-line", plain), line, 4.5, f"on-line on line-{n}", "token")
            compare(colour(plain[f"--export-dark-line-{n}"], plain), colour(plain["--export-dark-bg"], plain), 4.5, f"line-{n} in the dark PNG", "token")

    for (text, alpha, back, back_alpha, on_photo), where in pairs().items():
        env = photo if on_photo else plain
        if back and back not in ("white", "black") and f"--color-{back}" not in env:
            continue                         # a class Tailwind does not know draws nothing
        ink = named("text-color", text, env)
        ink[3] *= alpha / 100
        label = f"{text}{'' if alpha == 100 else f'/{alpha:.0f}'}"
        if back is None:
            if text in ("white", "on-action", "on-fill", "zinc-900"):
                continue                     # belongs to a fill that another string names
            grounds = {on: named("color", on, env) for on in SURFACES}
        else:
            fill = named("color", back, env)
            fill[3] *= back_alpha / 100
            ends = {"zinc-950": named("color", "zinc-950", env), "zinc-800": named("color", "zinc-800", env)}
            if on_photo and back == "black":
                ends = {"a mid-grey picture": [0.5, 0.5, 0.5, 1]}
            grounds = {f"{back}{'' if back_alpha == 100 else f'/{back_alpha}'} over {k}": over(fill, v) for k, v in ends.items()}
        on, ground = min(grounds.items(), key=lambda g: ratio(over(ink, g[1]), g[1]))     # the worst one
        compare(ink, ground, 4.5, f"{label} on {on}{' (on-photo)' if on_photo else ''}", where)
    return count, bad


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--look", choices=LOOKS, action="append")
    parser.add_argument("--mode", choices=MODES, action="append")
    args, failed = parser.parse_args(), False
    for look, mode in itertools.product(args.look or LOOKS, args.mode or MODES):
        count, bad = check(look, mode)
        print(f"{look} {mode}: {count} pairs, {len(bad)} below AA")
        for label, (r, need, where) in sorted(bad.items(), key=lambda b: b[1][0]):
            print(f"  {r:5.2f} (needs {need})  {label}   {where}")
        outside = list(outside_srgb(look, mode))
        if outside:
            print("  outside sRGB: " + ", ".join(outside))
        close = list(too_close(tokens(look, mode)))
        for line in close:
            print(f"  {line}")
        failed |= bool(bad or outside or close)
    return failed


if __name__ == "__main__":
    sys.exit(main())
