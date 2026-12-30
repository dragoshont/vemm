#!/usr/bin/env python3
"""Normal unsigned SDK build, before any private signing input is supplied."""
import argparse
import importlib.util
import os
from pathlib import Path
import subprocess


ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("version")
parser.add_argument("--sdk", type=Path, default=Path.home() / "tizen-studio")
parser.add_argument("--source-root", type=Path, default=ROOT)
args = parser.parse_args()
if os.environ.get("GITHUB_ACTIONS") != "true":
    parser.error("This release build entry point is restricted to Actions")
spec = importlib.util.spec_from_file_location("vemm_build", args.source_root.resolve() / "samsung/build.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)
stage = Path(os.environ["RUNNER_TEMP"]) / "vemm-unsigned-input"
output = Path(os.environ["RUNNER_TEMP"]) / "vemm-unsigned-output"
build.stage(stage, args.version)
subprocess.run([str(args.sdk / "tools/ide/bin/tizen"), "build-web",
                "--output", str(output), "--", str(stage)], check=True)
expected = {p.relative_to(stage).as_posix(): p.read_bytes()
            for p in stage.rglob("*") if p.is_file()}
for name, data in expected.items():
    if (output / name).read_bytes() != data:
        raise RuntimeError("SDK build changed the approved product payload")
print("Normal SDK build preserved", len(expected), "product files")
