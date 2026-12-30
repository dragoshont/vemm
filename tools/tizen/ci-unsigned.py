#!/usr/bin/env python3
"""Export an SDK-built, signature-free payload for normal user signing, in CI only."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile


SOURCE = "26cd06139770e0f3710eef4bc1028e95e36feff7"
TREE = "49e5c833a9fa65163bcf603be2afcc5d1ef236dd"
VERSION = "0.3.2"
NAME = "Vemm-" + VERSION + "-SIGN-BEFORE-INSTALL"


def require_context(environment):
    if (environment.get("GITHUB_ACTIONS") != "true"
            or environment.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
            or environment.get("GITHUB_REF") != "refs/heads/main"
            or environment.get("GITHUB_REPOSITORY") != "dragoshont/vemm"):
        raise ValueError("Unsigned distribution requires this repository's main Actions dispatch")


def verify_payload(compiled, expected):
    if len(expected) != 64:
        raise ValueError("Reviewed product/legal inventory must contain exactly 64 files")
    for path in compiled.rglob("*"):
        if path.is_symlink():
            raise ValueError("Unsigned SDK output contains a symbolic link")
        if path.is_file() and (path.name in ("author-signature.xml", "signature1.xml")
                               or path.suffix.lower() in (".p12", ".pfx", ".pem", ".cer", ".crt", ".pw", ".wgt", ".age")):
            raise ValueError("Unsigned SDK output contains signing or private artifact remnants")
    for name, value in expected.items():
        path = compiled / name
        if not path.is_file() or path.read_bytes() != value:
            raise ValueError("SDK output differs from the exact reviewed product/legal payload")


def export(source, compiled, output):
    source = source.resolve()
    revision = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    tree = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD^{tree}"], text=True).strip()
    if revision != SOURCE or tree != TREE:
        raise ValueError("Unsigned payload source is not the exact reviewed revision and tree")
    if subprocess.check_output(
            ["git", "-C", str(source), "status", "--porcelain", "--untracked-files=all"]):
        raise ValueError("Reviewed source checkout must remain clean")
    spec = importlib.util.spec_from_file_location("vemm_unsigned_build", source / "samsung/build.py")
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    with tempfile.TemporaryDirectory(prefix="vemm-unsigned-inventory-") as directory:
        stage = Path(directory) / "app"
        build.stage(stage, VERSION)
        expected = {p.relative_to(stage).as_posix(): p.read_bytes()
                    for p in stage.rglob("*") if p.is_file()}
    verify_payload(compiled, expected)
    output.mkdir(parents=True, exist_ok=True)
    archive = output / (NAME + ".zip")
    with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED) as package:
        for name in sorted(expected):
            entry = zipfile.ZipInfo(NAME + "/" + name, (2026, 12, 30, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, (compiled / name).read_bytes())
    with zipfile.ZipFile(archive) as package:
        if set(package.namelist()) != {NAME + "/" + name for name in expected}:
            raise ValueError("Prebuilt archive inventory differs from the exact product allowlist")
        for name, value in expected.items():
            if package.read(NAME + "/" + name) != value:
                raise ValueError("Prebuilt archive changed an approved product/legal entry")
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(digest + "  " + archive.name + "\n")
    provenance = {
        "label": "SIGN BEFORE INSTALL - not a ready-to-install WGT",
        "version": VERSION,
        "product_source_commit": SOURCE,
        "product_source_tree": TREE,
        "CI_helper_commit": os.environ.get("GITHUB_SHA"),
        "CI_run_id": os.environ.get("GITHUB_RUN_ID"),
        "SDK": "Tizen Studio Web CLI 6.0",
        "archive": archive.name, "archive_sha256": digest,
        "archive_bytes": archive.stat().st_size,
        "payload_file_count": len(expected),
        "payload_sha256": {name: hashlib.sha256(value).hexdigest()
                           for name, value in sorted(expected.items())},
        "author_or_distributor_signatures": False,
        "certificates_or_household_artifacts": False,
        "product_build_required_by_user": False,
        "user_signing_required": True,
        "device_install_or_runtime_acceptance": False,
    }
    (output / ("Vemm-" + VERSION + "-unsigned-provenance.json")).write_text(
        json.dumps(provenance, indent=2) + "\n")
    print(json.dumps({key: value for key, value in provenance.items() if key != "payload_sha256"}))
    return archive


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--compiled-stage", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    require_context(os.environ)
    export(args.source_root, args.compiled_stage, args.output)


if __name__ == "__main__":
    main()
