"""The network: its training, and the file that the extension reads."""

import base64
import copy
import json
import os

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

from pictures import SIDE

FORMAT = "espresso-logo-net/1"
NUMBERS = 64
# (in, out, side, stride, add). `add` is the layer whose input is added to the result: a
# thin 3x3 layer between two of 1x1 learns more than a large one with the same weights.
LAYERS = [
    (3, 32, 3, 1, None),
    (32, 64, 3, 2, None),
    (64, 32, 1, 1, None), (32, 32, 3, 1, None), (32, 64, 1, 1, 2),
    (64, 32, 1, 1, None),
    (32, 96, 3, 2, None),
    (96, 32, 1, 1, None), (32, 32, 3, 1, None), (32, 96, 1, 1, 7),
    (96, 32, 1, 1, None), (32, 32, 3, 1, None), (32, 96, 1, 1, 10),
]  # fmt: skip


class Network(nn.Module):
    def __init__(self):
        super().__init__()
        self.convolutions = nn.ModuleList(nn.Conv2d(i, o, side, stride, side // 2, bias=False) for i, o, side, stride, _ in LAYERS)
        self.norms = nn.ModuleList(nn.BatchNorm2d(o) for _, o, *_ in LAYERS)
        self.output = nn.Linear(LAYERS[-1][1] * 9, NUMBERS)

    def forward(self, x):
        inputs = []
        for convolution, norm, (*_, add) in zip(self.convolutions, self.norms, LAYERS):
            inputs.append(x)
            x = norm(convolution(x))
            x = F.relu(x if add is None else x + inputs[add])
        return F.normalize(self.output(F.avg_pool2d(x, 2).flatten(1)), dim=1)


def prepare(grids):
    x = grids.float()
    return x * 40 / (x.flatten(1).norm(dim=1)[:, None, None, None] + 1e-6)


def jitter(x):
    """Small changes, new at every step: place, size, strength and hue of the colours, a covered part."""
    n = len(x)
    between = lambda low, high: torch.rand(n) * (high - low) + low
    some = lambda share: torch.rand(n) < share
    wide = lambda v: v[:, None, None]
    move = torch.zeros(n, 2, 3)
    move[:, 0, 0], move[:, 1, 1], move[:, 0, 2], move[:, 1, 2] = between(0.92, 1.1), between(0.92, 1.1), between(-0.06, 0.06), between(-0.06, 0.06)
    moved = F.grid_sample(x, F.affine_grid(move, x.shape, align_corners=False), align_corners=False)
    light, a, b = torch.where(some(0.5)[:, None, None, None], moved, x).unbind(1)
    strength, angle = wide(between(0.6, 1.3)), wide(between(0, 2 * np.pi) * some(0.15))
    x = torch.stack([light, strength * (angle.cos() * a - angle.sin() * b), strength * (angle.sin() * a + angle.cos() * b)], 1)
    cell = torch.arange(SIDE)[None]
    band = lambda start, size: (cell >= start[:, None]) & (cell < (start + size)[:, None])
    rows, columns = (band(torch.randint(SIDE - 2, (n,)), torch.randint(2, 7, (n,))) for _ in "yx")
    covered = rows[:, :, None] & columns[:, None] & wide(some(0.25))
    return x * ~covered[:, None]


def same_logo(grids, brands):
    """Pairs that are neither equal nor different: one brand, or one logo with two names."""
    alike = lambda g: (v := F.normalize(g.float().flatten(1), dim=1)) @ v.T
    return (brands[:, None] == brands[None]) | (alike(grids) > 0.94) | (alike(grids[:, 0]).abs() > 0.97)


def train(grids, brands, steps, batch, seed):
    """`grids` has many versions of each logo. Two versions of one must be closer than any other logo.

    After a while, a third of each batch comes with the logos that the network still
    confuses. The result is an average of the last steps, which is steadier than the last one.
    """
    torch.set_num_threads(max(4, (os.cpu_count() or 4) - 2))  # with every core of a laptop it takes twice as long
    torch.manual_seed(seed)
    net = Network().to(memory_format=torch.channels_last)
    steady = copy.deepcopy(net).eval()
    optimizer = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=2e-3)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, 4e-3, steps, pct_start=0.15)
    same, count, versions = same_logo(grids[:, 0], brands), *grids.shape[:2]
    confused = None
    me = torch.arange(2 * batch)
    twin = (me + batch) % (2 * batch)
    for step in range(steps):
        if step % 200 == 0 and step >= steps * 0.12:
            with torch.no_grad():
                seen = torch.cat([steady(prepare(g)) for g in grids[:, 0].split(1024)])
            confused = (seen @ seen.T).masked_fill(same, -1).topk(12, 1).indices
        i = torch.randperm(count)[: 2 * batch]
        if confused is not None:
            some = i[: batch // 3]
            mixed = torch.cat([some, confused[some, torch.randint(12, (len(some),))], i[len(some) :]])
            i = torch.tensor(list(dict.fromkeys(mixed.tolist())))
        i = i[:batch]
        x = jitter(torch.cat([grids[i, torch.randint(versions, (batch,))] for _ in range(2)]).float())
        out = net(prepare(x).contiguous(memory_format=torch.channels_last))
        skip = same[i][:, i].repeat(2, 2)
        skip[me, twin], skip[me, me] = False, True
        loss = F.cross_entropy((out @ out.T / 0.06).masked_fill(skip, -1e9), twin)
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
        schedule.step()
        with torch.no_grad():
            for old, new in zip(steady.state_dict().values(), net.state_dict().values()):
                old.lerp_(new, 1 - min(0.998, (step + 1) / (step + 10))) if old.is_floating_point() else old.copy_(new)
        if step % (steps // 10) == 0 or step == steps - 1:
            print(f"  step {step + 1} of {steps}, error {loss.item():.2f}", flush=True)
    return steady.to(memory_format=torch.contiguous_format)


def pack(layer, weight, bias):
    """8 bits for each weight, and a scale for each output."""
    flat = weight.flatten(1)
    scale = flat.abs().amax(1).clamp_min(1e-9) / 127
    small = (flat / scale[:, None]).round().to(torch.int8).numpy()
    numbers = lambda t: [float(f"{v:.5g}") for v in t.tolist()]
    return {**layer, "scale": numbers(scale), "bias": numbers(bias), "weights": base64.b64encode(small.tobytes()).decode()}


@torch.no_grad()
def export(net):
    convolutions = []
    for convolution, norm, (i, o, side, stride, add) in zip(net.convolutions, net.norms, LAYERS):
        gain = norm.weight / (norm.running_var + norm.eps).sqrt()  # the normalization becomes part of the weights
        layer = {"in": i, "out": o, "side": side, "stride": stride, "add": add}
        convolutions.append(pack(layer, convolution.weight * gain[:, None, None, None], norm.bias - norm.running_mean * gain))
    output = {"in": net.output.in_features, "out": NUMBERS}
    return {"format": FORMAT, "convolutions": convolutions, "output": pack(output, net.output.weight, net.output.bias)}


class Exported:
    """Runs the file as logo-net.ts does."""

    def __init__(self, data):
        assert data["format"] == FORMAT
        self.data = data
        self.layers = [self.unpack(layer) for layer in (*data["convolutions"], data["output"])]

    @staticmethod
    def unpack(layer):
        small = np.frombuffer(base64.b64decode(layer["weights"]), np.int8).reshape(layer["out"], -1)
        return torch.from_numpy(small.astype(np.float32)) * torch.tensor(layer["scale"])[:, None], torch.tensor(layer["bias"])

    @torch.no_grad()
    def __call__(self, grids):
        out = []
        for x in torch.from_numpy(np.stack(grids)).split(512):
            x, inputs = prepare(x), []
            for layer, (weight, bias) in zip(self.data["convolutions"], self.layers):
                inputs.append(x)
                x = F.conv2d(x, weight.view(layer["out"], layer["in"], layer["side"], layer["side"]), bias, layer["stride"], layer["side"] // 2)
                x = F.relu(x if layer["add"] is None else x + inputs[layer["add"]])
            out.append(F.normalize(F.linear(F.avg_pool2d(x, 2).flatten(1), *self.layers[-1]), dim=1))
        return torch.cat(out).numpy()


def read(path):
    return Exported(json.loads(path.read_text()))
