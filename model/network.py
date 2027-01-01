"""The network: its training, and the file that the extension reads."""

import base64
import json

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

from pictures import SIDE

FORMAT = "espresso-logo-net/1"
CHANNELS, STRIDES, NUMBERS = (32, 48, 64, 96), (1, 2, 1, 2), 64


def build():
    layers, last = [], 3
    for channels, stride in zip(CHANNELS, STRIDES):
        layers += [nn.Conv2d(last, channels, 3, stride, 1, bias=False), nn.BatchNorm2d(channels), nn.ReLU()]
        last = channels
    return nn.Sequential(*layers, nn.AvgPool2d(2), nn.Flatten(), nn.Linear(last * 9, NUMBERS))


def prepare(grids):
    x = grids.float()
    return x * 40 / (x.flatten(1).norm(dim=1)[:, None, None, None] + 1e-6)


def train(grids, brands, steps, batch, seed):
    """`grids` has many versions of each logo. Two versions of one must be closer than any other logo."""
    torch.manual_seed(seed)
    net = build()
    optimizer = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=2e-3)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimizer, 4e-3, steps, pct_start=0.15)
    versions = grids.shape[1]
    for step in range(steps):
        i = torch.randperm(len(grids))[:batch]
        x = torch.cat([grids[i, torch.randint(versions, (batch,))] for _ in range(2)])
        out = F.normalize(net(prepare(x)), dim=1)
        me = torch.arange(2 * batch)
        twin = (me + batch) % (2 * batch)
        brand = brands[i].repeat(2)
        skip = brand[:, None] == brand[None]  # other logos of the same brand are neither equal nor different
        skip[me, twin] = False
        loss = F.cross_entropy((out @ out.T / 0.08).masked_fill(skip, -1e9), twin)
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
        schedule.step()
        if step % (steps // 10) == 0 or step == steps - 1:
            print(f"  step {step + 1} of {steps}, error {loss.item():.2f}", flush=True)
    return net.eval()


def pack(layer, weight, bias):
    """8 bits for each weight, and a scale for each output."""
    flat = weight.flatten(1)
    scale = flat.abs().amax(1).clamp_min(1e-9) / 127
    small = (flat / scale[:, None]).round().to(torch.int8).numpy()
    numbers = lambda t: [float(f"{v:.5g}") for v in t.tolist()]
    return {**layer, "scale": numbers(scale), "bias": numbers(bias), "weights": base64.b64encode(small.tobytes()).decode()}


@torch.no_grad()
def export(net):
    convolutions, last = [], 3
    for i, (channels, stride) in enumerate(zip(CHANNELS, STRIDES)):
        conv, norm = net[i * 3], net[i * 3 + 1]
        gain = norm.weight / (norm.running_var + norm.eps).sqrt()  # the normalization becomes part of the weights
        convolutions.append(pack({"in": last, "out": channels, "stride": stride}, conv.weight * gain[:, None, None, None], norm.bias - norm.running_mean * gain))
        last = channels
    linear = net[-1]
    return {"format": FORMAT, "convolutions": convolutions, "output": pack({"in": linear.in_features, "out": linear.out_features}, linear.weight, linear.bias)}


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
            x = prepare(x)
            for layer, (weight, bias) in zip(self.data["convolutions"], self.layers):
                x = F.relu(F.conv2d(x, weight.view(layer["out"], layer["in"], 3, 3), bias, layer["stride"], 1))
            out.append(F.normalize(F.linear(F.avg_pool2d(x, 2).flatten(1), *self.layers[-1]), dim=1))
        return torch.cat(out).numpy()


def read(path):
    return Exported(json.loads(path.read_text()))
