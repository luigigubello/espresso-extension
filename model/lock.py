"""Writes requirements.txt from requirements.in, with the hash of every package for
the two kinds of computers that run the container. Usage: ./dev lock-model"""

import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
INDEX = "https://download.pytorch.org/whl/cpu"  # the torch of PyPI brings gigabytes for graphics cards
packages: dict[str, set[str]] = {}
for machine in ("x86_64", "aarch64"):
    command = [sys.executable, "-m", "pip", "install", "--quiet", "--dry-run", "--ignore-installed", "--only-binary=:all:", "--target", "/tmp/none", "--report", "-"]
    platforms = [f"--platform=manylinux_2_{n}_{machine}" for n in (28, 27, 17)] + [f"--platform=manylinux2014_{machine}"]
    done = subprocess.run([*command, *platforms, "--extra-index-url", INDEX, "-r", str(HERE / "requirements.in")], check=True, capture_output=True, text=True)
    for item in json.loads(done.stdout)["install"]:
        meta, url = item["metadata"], item["download_info"]
        packages.setdefault(f"{meta['name'].lower()}=={meta['version']}", set()).add(url["archive_info"]["hashes"]["sha256"])

lines = ["# Written by ./dev lock-model from requirements.in: do not edit.", f"--extra-index-url {INDEX}"]
for name, hashes in sorted(packages.items()):
    lines.append(" \\\n".join([name, *(f"    --hash=sha256:{h}" for h in sorted(hashes))]))
(HERE / "requirements.txt").write_text("\n".join(lines) + "\n")
print(f"{len(packages)} packages")
