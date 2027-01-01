"""Trains the network again. Writes dist/model/logo-net.json and report.md.

Usage: ./dev train. It takes about 30 minutes, without network: the logos are in
the image. The services are never used to train, only to find the logos that look
like theirs. With --exam it only does this and the exam again, in one minute, for
model/logo-net.json.
"""

import json
import math
import os
import random
import sys
import time
import zlib
from multiprocessing import Pool

import numpy as np
import torch

from check import ROOT, check, plain_grid, same_brand, service_logos
from network import Exported, export, train
from pictures import WORDS, alter, catalogue, exam, grid, grid_of, load, textures

SEED, VERSIONS, STEPS, BATCH = 1, 20, int(os.environ.get("STEPS", 6000)), 384
RARE = 50_000  # one pair of different logos in so many may look the same
SAME_PICTURE = 0.985  # one logo with two names in the collections
CLOSE = 0.05  # below the threshold: a look-alike, drawn in another way, could pass it


def versions(item):
    """The logo as it is, and altered at random. None if it cannot be drawn."""
    if (logo := load(item)) is None:
        return None
    image, background = logo
    rnd = random.Random("".join(map(str, item)))
    out = [grid(np.asarray(image), background)]
    while len(out) < VERSIONS:
        altered, c = alter(image, background, rnd)
        out.append(grid(np.asarray(altered), c) if min(altered.size) >= 4 else out[0])
    return np.stack(out)


def examined(item):
    logo = load(item)
    return None if logo is None else {k: grid_of(v) for k, v in exam(*logo).items()}


def split():
    """(logos to learn, logos for the exam): a tenth of the brands is for the exam, and those in services/ are in neither."""
    names = set().union(*(n for _, n, _ in service_logos()))
    items = [i for i in catalogue() if not same_brand(names, i)]
    for_exam = [zlib.crc32(i[0].encode()) % 10 == 0 for i in items]
    return [i for i, e in zip(items, for_exam) if not e], [i for i, e in zip(items, for_exam) if e]


def drawn(function, items):
    """The items that can be drawn, and the result of the function for each."""
    with Pool() as pool:
        return zip(*[(i, r) for i, r in zip(items, pool.map(function, items, 16)) if r is not None])


def learned():
    items, made = drawn(versions, split()[0] + [(f"words {w}", "words", w, None, w) for w in WORDS])
    number = {b: n for n, b in enumerate(sorted({i[0] for i in items}))}
    print(f"{len(items)} logos of {len(number)} brands to learn", flush=True)
    return export(train(torch.from_numpy(np.stack(made)), torch.tensor([number[i[0]] for i in items]), STEPS, BATCH, SEED))


def choose_threshold(items, own):
    """Two different logos of the exam must seldom look the same."""
    pairs = own @ own.T
    brands = np.array([i[0] for i in items])
    pairs[(brands[:, None] == brands[None]) | (pairs > SAME_PICTURE)] = -1
    strange = np.sort(pairs[np.triu_indices(len(own), 1)])[::-1]
    return math.ceil(100 * strange[len(strange) // RARE]) / 100


def find_lookalikes(net, others, services, threshold):
    """The logos of others that look like one of a service. The extension knows them, so they give no alarm."""
    seen = net([g for _, g in others])
    found = {}
    for _, names, print_ in services:
        for i in np.flatnonzero(seen @ net([print_])[0] >= threshold - CLOSE):
            if not same_brand(names, others[i][0]):
                found[int(i)] = {"name": others[i][0][4], "numbers": [round(float(v), 4) for v in seen[i]]}
    return [found[i] for i in sorted(found)]


def examine(data):
    """Chooses the threshold, and returns the report."""
    net, services = Exported(data), list(service_logos())
    learn, known = drawn(plain_grid, split()[0])
    kept, clean = drawn(plain_grid, split()[1])
    answers = drawn(examined, kept)
    answers = list(answers)[1]
    others = list(zip(learn + kept, known + clean))
    own = net(clean)
    threshold = data["threshold"] = choose_threshold(kept, own)
    data["lookalikes"] = find_lookalikes(net, others, services, threshold)

    middle = np.stack([net(g).mean(0) for g in textures(SEED).values()])
    data["textures"] = [[round(float(v), 4) for v in m / np.linalg.norm(m)] for m in middle]

    # The extension compares this with what it computes itself (test/logo-net.test.ts).
    sample = np.stack([services[0][2], clean[0]])
    data["samples"] = [{"print": s.ravel().tolist(), "numbers": [round(float(v), 4) for v in n]} for s, n in zip(sample, net(sample))]

    flat = lambda g: np.stack(g).reshape(len(g), -1).astype(float)
    grids = lambda g: flat(g) / (np.linalg.norm(flat(g), axis=1, keepdims=True) + 1e-9)
    lines, totals = ["| Change | Network | Without it |", "| --- | --- | --- |"], np.zeros(2)
    for change in answers[0]:
        ok = [n for n, a in enumerate(answers) if a[change] is not None]
        altered = [answers[n][change] for n in ok]
        by_net = ((net(altered) * own[ok]).sum(1) >= threshold).mean()
        by_grid = ((grids(altered) * grids(clean)[ok]).sum(1) >= 0.92).mean()
        totals += by_net, by_grid
        name = f"{change} (also in the training)" if change == "hue" else change
        lines.append(f"| {name} | {by_net:.0%} | {by_grid:.0%} |")
    lines.append("| **all** | **{:.0%}** | **{:.0%}** |".format(*totals / len(answers[0])))
    table, good = check(net, data, others)
    return "\n".join([
        f"{len(kept)} logos of brands never seen, with changes never seen. Threshold {threshold:.2f}.", "", *lines, "",
        table, "", f"Known look-alikes: {', '.join(x['name'] for x in data['lookalikes'])}.", "", "✓ No logo of others is taken for a service." if good else "✗ Some services are not fine.", "",
    ])


if __name__ == "__main__":
    start = time.time()
    data = json.loads((ROOT / "model/logo-net.json").read_text()) if "--exam" in sys.argv else learned()
    report = examine(data)
    out = ROOT / "dist/model"
    out.mkdir(parents=True, exist_ok=True)
    (out / "logo-net.json").write_text(json.dumps(data) + "\n")
    (out / "report.md").write_text(report)
    print(f"{report}\nDone in {(time.time() - start) / 60:.0f} minutes. If it is better than the one in use:\n  cp dist/model/logo-net.json model/logo-net.json")
