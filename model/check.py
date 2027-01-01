"""Does the network in the repository work for every service? No training.

For each logo in services/: how many altered copies it recognises, and which
logos of other brands it takes for it. Usage: ./dev model-check [file...]
"""

import base64
import json
import random
import re
import sys
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image

from network import read
from pictures import SIDE, alter, brand_of, catalogue, exam, grid, grid_of, load, picture_of, trim

ROOT = Path(__file__).resolve().parent.parent
COPIES = 40
FEW = 0.3
TEXTURE, SAME_NAME = 0.6, 0.9  # as in logo-net.ts


def service_logos():
    """(service, its names, grid) for each reference with a logo."""
    for file in sorted((ROOT / "services").glob("*/*.json")):
        if file.parent.name not in ("official", "community"):
            continue
        service = json.loads(file.read_text())
        names = {re.sub(r"[^a-z0-9]", "", n.lower()) for n in (file.stem, service["name"], *service["brandKeywords"])} - {""}
        for reference in service["references"]:
            if "logo" in reference:
                yield file.relative_to(ROOT).as_posix(), names, np.frombuffer(base64.b64decode(reference["logo"]), np.int8).reshape(3, SIDE, SIDE)


def plain_grid(item):
    logo = load(item)
    return None if logo is None else grid(np.asarray(logo[0]), logo[1])


def copies_of(print_):
    """Altered copies. The grid is small, so these are also blurred."""
    logo, background = trim(picture_of(print_).resize((SIDE * 7, SIDE * 7), Image.BICUBIC))
    rnd = random.Random(1)
    out = [alter(logo, background, rnd) for _ in range(COPIES)]
    return [grid(np.asarray(image), c) for image, c in out if min(image.size) >= 4] + [g for g in map(grid_of, exam(logo, background).values()) if g is not None]


def same_brand(names, item):
    """Also a longer name: "github" and "githubcopilot"."""
    title = re.sub(r"[^a-z0-9]", "", (item[4] + Path(item[2]).stem).lower())
    return any(n in title for n in names) or brand_of(item[4]) in names


def strangers():
    """The logos of the collections, to look for false alarms."""
    items = catalogue()
    with Pool() as pool:
        grids = pool.map(plain_grid, items, 32)
    return [(item, g) for item, g in zip(items, grids) if g is not None]


def recognised(marks, me, data):
    """For each mark, whether it is this logo: the same as sameLogo() in logo-net.ts."""
    alike = [n for n in (np.array(x["numbers"]) for x in data["lookalikes"]) if n @ me < SAME_NAME]
    mine = marks @ me
    return (mine >= data["threshold"]) & (mine > (marks @ np.stack(alike).T).max(1) if alike else True)


def check(net, data, others, only=()):
    """A table for people, and whether everything is fine."""
    rows, good = ["| Service | Altered copies recognised | Logos of others taken for it |", "| --- | --- | --- |"], True
    seen = net([g for _, g in others])
    for file, names, print_ in service_logos():
        if only and file not in only:
            continue
        me = net([print_])[0]
        if (np.array(data["textures"]) @ me).max() >= TEXTURE:
            rows.append(f"| {file} | not used | looks like a photo or a code, not like a logo |")
            good = False
            continue
        copies = float(recognised(net(copies_of(print_)), me, data).mean())
        alike = [(float(seen[i] @ me), others[i][0][4]) for i in np.flatnonzero(recognised(seen, me, data)) if not same_brand(names, others[i][0])]
        wrong = ", ".join(f"{title} ({s:.2f})" for s, title in sorted(alike, reverse=True)[:5])
        rows.append(f"| {file} | {copies:.0%}{' (few)' if copies < FEW else ''} | {wrong or 'none'}{f' and {len(alike) - 5} more' if len(alike) > 5 else ''} |")
        good &= not alike
    return "\n".join(rows), good


if __name__ == "__main__":
    data = json.loads((ROOT / "model/logo-net.json").read_text())
    table, good = check(read(ROOT / "model/logo-net.json"), data, strangers(), sys.argv[1:])
    print(f"## The network and the logos of the services\n\n{table}\n")
    if good:
        print("✓ No logo of others is taken for these. No new training is needed.")
    else:
        print("✗ The network cannot tell one of these from others. See model/README.md.")
        sys.exit(1)
