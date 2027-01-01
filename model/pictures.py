"""Turns logos into the small grids that the network sees, and alters them."""

import io
import json
import random
import re
from pathlib import Path

import cairosvg
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

LOGOS = Path("/data/logos/logos")
ICONS = Path("/data/simple-icons")
SIDE = 24
EDGE = 28  # as in logo.ts
WORDS = (
    "Sign in|Log in|Login|Welcome back|Accedi|Continue|Create account|Password|Your account|Sign up|Enter your email|Help|Support|"
    "Bentornato|Anmelden|Connexion|Register|Next|Get started|Portal|My page|Online|Secure|Cloud|Business|Mail|Docs|Drive|Team|"
    "Workspace|Home|Inc.|Official|Verify|Identity|Login page|Members|Pro|Plus"
).split("|")
FONTS = sorted(
    str(p) for p in Path("/usr/share/fonts/truetype").rglob("*.ttf") if re.match(r"(Liberation|DejaVu)(Sans|Serif|Mono)|Noto(Sans|Serif)-", p.name)
)


# --- The grid of the extension -------------------------------------------------


def common_color(pixels):
    values, counts = np.unique(pixels.reshape(-1, 3), axis=0, return_counts=True)
    return values[counts.argmax()].astype(float)


def grid(rgb, background):
    """The same as logoPrint() in logo.ts: 3 channels of 24x24."""
    a = rgb.astype(float) - background
    side = max(a.shape[:2]) * 1.15
    step = side / SIDE
    for length in a.shape[:2]:  # the exact area of each cell, first by rows and then by columns
        total = np.concatenate([np.zeros((1, *a.shape[1:])), np.cumsum(a, 0)])
        at = np.clip((length - side) / 2 + np.arange(SIDE + 1) * step, 0, length)
        i = np.minimum(at.astype(int), length - 1)
        part = (at - i)[:, None, None]
        a = np.diff(total[i] * (1 - part) + total[i + 1] * part, axis=0).transpose(1, 0, 2)
    r, g, b = np.moveaxis(a / step**2, 2, 0)
    return np.rint(np.stack([(0.299 * r + 0.587 * g + 0.114 * b) * 0.49, (r - g) / 3, (b - (r + g) / 2) / 3])).astype(np.int8)


def picture_of(print_):
    """Back from a grid to a small picture: services/ has no other copy of a logo.
    The colour of the background is not in the grid: take the lightest grey that fits."""
    light, c1, c2 = print_.reshape(3, SIDE, SIDE).astype(float)
    light, c1, c2 = light / 0.49, c1 * 3, c2 * 3
    r = light + 0.644 * c1 - 0.114 * c2  # solves the three equations above
    g = r - c1
    change = np.stack([r, g, c2 + (r + g) / 2], 2)
    return Image.fromarray(np.uint8(np.clip(change + np.clip(255 - change.max(), 0, 255), 0, 255)))


def trim(image):
    """The logo without the blank border, and the colour of the border."""
    a = np.asarray(image.convert("RGB"))
    background = common_color(np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]]))
    ink = np.abs(a - background).max(2) > EDGE
    if ink.sum() < 20:
        return None
    y, x = np.where(ink.any(1))[0], np.where(ink.any(0))[0]
    logo = a[y[0] : y[-1] + 1, x[0] : x[-1] + 1]
    return (Image.fromarray(logo), background) if min(logo.shape[:2]) >= 8 else None


# --- The collections -------------------------------------------------------------


def brand_of(name):
    return re.split(r"[-_. ]", name.lower())[0]


def catalogue():
    """Every logo as (brand, kind, file, colour, title), always in the same order."""
    out = [(brand_of(p.stem), "logo", str(p), None, p.stem) for p in sorted(LOGOS.glob("*.svg"))]
    data = json.loads((ICONS / "data/simple-icons.json").read_text())
    plain = lambda s: re.sub(r"[^a-z0-9]", "", s.lower().replace("+", "plus").replace(".", "dot").replace("&", "and"))
    icons = {i.get("slug") or plain(i["title"]): i for i in (data if isinstance(data, list) else data["icons"])}
    for p in sorted((ICONS / "icons").glob("*.svg")):
        if not (icon := icons.get(p.stem)):
            continue
        color = icon["hex"] if sum(bytes.fromhex(icon["hex"])) <= 620 else "333333"  # visible on white
        for kind in ("icon", "icon and name"):
            out.append((brand_of(icon["title"]), kind, str(p), f"#{color}", icon["title"][:16]))
    return out


def render(kind, file, color, title, rnd):
    svg = Path(file).read_text()
    if color:
        svg = svg.replace("<svg", f'<svg fill="{color}"', 1)
    drawn = Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=200))).convert("RGBA")
    image = Image.new("RGBA", (drawn.width + 4, drawn.height + 4), "white")
    image.alpha_composite(drawn, (2, 2))
    image = image.convert("RGB")
    if kind == "icon and name":
        icon, _ = trim(image)
        icon = icon.resize((max(4, icon.width * 60 // icon.height), 60), Image.LANCZOS)
        name = write(title, rnd.randint(36, 60), rnd.choice((color, "#222", "#555")), "white", rnd)
        image = Image.new("RGB", (icon.width + name.width + 18, 68), "white")
        image.paste(icon, (2, 4))
        image.paste(name, (icon.width + 16, max(2, (68 - name.height) // 2)))
    return image


def load(item):
    """The logo on its background, at most 160 pixels long, or None if it cannot be drawn."""
    _, kind, file, color, title = item
    rnd = random.Random(file + kind)
    try:
        image = write(title, 40, "#223", "white", rnd, 3) if kind == "words" else render(kind, file, color, title, rnd)
        logo, background = trim(image)
    except Exception:  # an SVG that the renderer does not support, or a blank one
        return None
    scale = 160 / max(logo.size)
    return logo.resize((max(8, int(logo.width * scale)), max(8, int(logo.height * scale))), Image.LANCZOS), background


# --- Changes -----------------------------------------------------------------------


def ints(color):
    return tuple(int(v) for v in color)


def write(text, size, ink, background, rnd, border=0):
    font = ImageFont.truetype(rnd.choice(FONTS), size)
    left, top, right, bottom = font.getbbox(text)
    image = Image.new("RGB", (max(4, int(right - left)) + 2 * border, max(4, int(bottom - top)) + 2 * border), background)
    ImageDraw.Draw(image).text((border - left, border - top), text, ink, font)
    return image


def jpeg(image, quality):
    data = io.BytesIO()
    image.save(data, "JPEG", quality=quality)
    return Image.open(data).convert("RGB")


def onto(image, background, new):
    a = np.asarray(image, float)
    alpha = np.clip(np.abs(a - background).max(2, keepdims=True) / 60, 0, 1)
    return Image.fromarray(np.uint8(np.clip(a * alpha + np.array(new) * (1 - alpha), 0, 255)))


def invert(image):
    a = np.asarray(image, int)
    return Image.fromarray(np.uint8(a + 255 - a.max(2, keepdims=True) - a.min(2, keepdims=True)))


def beside(image, background, rnd):
    """Words next to the logo, on any side."""
    light = sum(background) > 384
    ink = tuple(rnd.randint(0, 130) if light else rnd.randint(140, 255) for _ in "rgb")
    w, h = image.size
    words = write(rnd.choice(WORDS), max(9, int(h * rnd.uniform(0.25, 0.9))), ink, ints(background), rnd)
    gap = max(2, int(h * rnd.uniform(0.08, 0.35)))
    scale = min(1, 1.3 * w / words.width) if h > w * 0.5 else 1
    words = words.resize((max(4, int(words.width * scale)), max(4, int(words.height * scale))), Image.LANCZOS)
    pair = [image, words]
    side = rnd.choice("rrlbt")
    if side in "lt":
        pair.reverse()
    if side in "lr":
        out = Image.new("RGB", (w + gap + words.width, max(h, words.height)), ints(background))
        for p, x in zip(pair, (0, pair[0].width + gap)):
            out.paste(p, (x, (out.height - p.height) // 2))
    else:
        out = Image.new("RGB", (max(w, words.width), h + gap + words.height), ints(background))
        for p, y in zip(pair, (0, pair[0].height + gap)):
            out.paste(p, ((out.width - p.width) // 2, y))
    return out


def alter(image, background, rnd):
    """A random mix of changes, for the training."""
    c, chance = background, rnd.random
    if chance() < 0.3:
        new = np.array([rnd.randint(0, 255) for _ in "rgb"], float) * 0.25 + (190 if sum(c) > 384 else 0)
        image, c = onto(image, c, new), new
    if chance() < 0.5:
        image = image.resize((max(6, int(image.width * rnd.uniform(0.78, 1.3))), image.height))
    if chance() < 0.5:
        z = rnd.uniform(0.15, 0.7)
        image = image.resize((max(6, int(image.width * z)), max(6, int(image.height * z))), rnd.choice((Image.BILINEAR, Image.LANCZOS, Image.BOX)))
    if chance() < 0.3:
        image = image.rotate(rnd.uniform(-7, 7), Image.BICUBIC, True, fillcolor=ints(c))
    if chance() < 0.3:
        w, h = image.size
        image = image.crop((int(w * rnd.uniform(0, 0.1)), int(h * rnd.uniform(0, 0.1)), int(w * rnd.uniform(0.9, 1)), int(h * rnd.uniform(0.9, 1))))
    colours = chance()
    if colours < 0.1:
        image, c = image.convert("L").convert("RGB"), np.full(3, 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])
    elif colours < 0.22:
        image, c = Image.merge("RGB", [image.split()[i] for i in (1, 2, 0)]), c[[1, 2, 0]]
    elif colours < 0.34:
        image, c = invert(image), c + 255 - c.max() - c.min()
    if chance() < 0.35:
        image = beside(image, c, rnd)
    if chance() < 0.2:
        image = jpeg(image, rnd.randint(15, 60))
    return image, c


def exam(image, background):
    """Changes that the training never uses, to know how it does with new ones."""
    c, light = ints(background), sum(background) > 384
    padded = Image.new("RGB", (image.width + 16, image.height + 16), c)
    padded.paste(image, (8, 8))
    a, (w, h) = np.asarray(padded, float), padded.size
    alpha = np.clip(np.abs(a - background).max(2, keepdims=True) / 60, 0, 1)
    picture = lambda x: Image.fromarray(np.uint8(np.clip(x, 0, 255)))
    across = np.linspace(0, 1, w)[None, :, None]
    shade = np.roll(alpha, (4, 4), (0, 1)) * (1 - alpha) * 0.5
    y, x = np.mgrid[0:h, 0:w]
    hsv = np.asarray(padded.convert("HSV")).copy()
    hsv[..., 0] += 64
    lined = padded.copy()
    ImageDraw.Draw(lined).line((0, h / 2, w, h / 2), fill=(200, 60, 60), width=2)
    return {
        "faded": picture(background + (a - background) * 0.5),
        "gradient": picture(a + alpha * (np.array([150, 60, 200]) - a) * across * 0.7),
        "shadow": picture(a * (1 - shade) + (0 if light else 255) * shade),
        "noise": picture(a + np.random.RandomState(1).normal(0, 18, a.shape) * alpha),
        "few colours": padded.quantize(4).convert("RGB"),
        "bold": padded.filter(ImageFilter.MinFilter(3) if light else ImageFilter.MaxFilter(3)),
        "slanted": padded.transform((w + h // 4, h), Image.AFFINE, (1, 0.25, -h * 0.25, 0, 1, 0), Image.BICUBIC, fillcolor=c),
        "perspective": padded.transform((w, h), Image.QUAD, (0, 0, w * 0.06, h, w * 0.94, h, w, 0), Image.BICUBIC, fillcolor=c),
        "wavy": picture(a[np.clip(y + np.rint(h * 0.05 * np.sin(x / w * 9)).astype(int), 0, h - 1), x]),
        "hue": Image.fromarray(hsv, "HSV").convert("RGB"),
        "line across": lined,
    }


def grid_of(image):
    """Of a picture with a border, as the extension would cut it."""
    cut = trim(image)
    return grid(np.asarray(cut[0]), cut[1]) if cut else None


# --- Not logos ---------------------------------------------------------------------


def textures(seed):
    """Noise, codes to scan and photos. The network never saw any: for it those of a kind are all alike."""
    r = np.random.RandomState(seed)
    white = np.full(3, 255.0)
    big = lambda a, n: np.uint8(np.kron(a, np.ones((n, n, 1))))
    photo = lambda h, w, k: np.asarray(Image.fromarray(big(r.randint(0, 255, (h, w, 3)), 160 // w)).filter(ImageFilter.GaussianBlur(k)))
    return {
        "noise": [np.int8(np.where(r.rand(3, SIDE, SIDE) < 0.2, r.randint(-100, 100, (3, SIDE, SIDE)), 0)) for _ in range(60)],
        "code": [grid(big(np.where(r.rand(n, n, 1) < 0.5, 0, 255) * np.ones(3), 160 // n), white) for n in (21, 25, 29, 33) for _ in range(15)],
        "photo": [grid(photo(n, n, k), white) for n in (4, 8, 16) for k in (5, 12) for _ in range(10)],
        "wide photo": [grid(photo(n, 4 * n, k), white) for n in (2, 4, 8) for k in (3, 8) for _ in range(10)],
    }
