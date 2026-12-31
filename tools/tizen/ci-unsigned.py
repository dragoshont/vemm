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
import xml.etree.ElementTree as ET
import zipfile


REVIEWED_VERSIONS = {
    "0.3.2": ("26cd06139770e0f3710eef4bc1028e95e36feff7", "49e5c833a9fa65163bcf603be2afcc5d1ef236dd"),
    "0.3.4": ("126ba0f8fdf6ffd6c2dd443e23751fb6aa5a56ac", "314ca36c7942541b931c8c99130bd373fd0a80bd"),
    "0.3.5": ("641225a053d8cf711f577da946da64e458d814bd", "99758d6dc8b4740f8b3f9b0df458dea910916ca4"),
    "0.3.6": ("1b9d2e9b6f1d60c602d6194d5782e86e87cfc378", "776f87f379728270b3d7ff0bde2efb95b1beef64"),
    "0.3.7": ("a2346c0de71b65b6a74bfbed803ccb54fb15092c", "c92a21c9a0fe3db5ceba126f65fbc8a554611b79"),
    "0.3.8": ("41682bdbc437ba07ebd42f19202bfcd52161844b", "6985c91647b638b61956460be9695fe43bc6f2f1"),
    "0.3.9": ("62bd218a19a172ff6596eebcd6ba1c7a19c78d1c", "185d034089180580c5d608f4bc8f3e6fc3d75ccb"),
}


def reviewed_source(version):
    if version not in REVIEWED_VERSIONS:
        raise ValueError("Unsigned version has no fixed reviewed source")
    return REVIEWED_VERSIONS[version]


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


def verify_public_source_paths(paths):
    for path in paths:
        name = Path(path)
        if (name.suffix.lower() in (".p12", ".pfx", ".pem", ".key", ".cer", ".crt", ".pw", ".wgt", ".age")
                or name.name in ("device-profile.xml", "profiles.xml", "author-signature.xml", "signature1.xml")):
            raise ValueError("Complete public source contains a private signing or package artifact")


def write_plain_unsigned_wgt(output, payload, version):
    reviewed_source(version)
    verify_public_source_paths(payload)
    if len(payload) != 64 or "config.xml" not in payload:
        raise ValueError("Plain unsigned widget requires the exact 64-file root-config payload")
    for path in payload:
        if path.startswith("/") or "\\" in path or ".." in path.split("/"):
            raise ValueError("Plain unsigned widget contains an unsafe archive path")
    config = ET.fromstring(payload["config.xml"])
    app = config.find("{http://tizen.org/ns/widgets}application")
    if (config.get("version") != version or app is None
            or app.get("id") != "VemmTvApp0.Vemm" or app.get("package") != "VemmTvApp0"):
        raise ValueError("Plain unsigned widget identity or version differs")
    target = output / ("Vemm-" + version + ".wgt")
    with zipfile.ZipFile(target, "x", zipfile.ZIP_DEFLATED) as package:
        for path, data in sorted(payload.items()):
            entry = zipfile.ZipInfo(path, (2026, 12, 30, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, data)
    with zipfile.ZipFile(target) as package:
        if (len(package.namelist()) != 64 or set(package.namelist()) != set(payload)
                or package.testzip() is not None
                or any(package.read(path) != data for path, data in payload.items())):
            raise ValueError("Plain unsigned widget failed inventory, CRC or payload readback")
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix(".wgt.sha256").write_text(digest + "  " + target.name + "\n")
    return target, digest


def export(source, compiled, output, version="0.3.2"):
    source_sha, source_tree = reviewed_source(version)
    name = "Vemm-" + version + "-SIGN-BEFORE-INSTALL"
    source = source.resolve()
    revision = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD"], text=True).strip()
    tree = subprocess.check_output(
        ["git", "-C", str(source), "rev-parse", "HEAD^{tree}"], text=True).strip()
    if revision != source_sha or tree != source_tree:
        raise ValueError("Unsigned payload source is not the exact reviewed revision and tree")
    if subprocess.check_output(
            ["git", "-C", str(source), "status", "--porcelain", "--untracked-files=all"]):
        raise ValueError("Reviewed source checkout must remain clean")
    tracked_source = subprocess.check_output(
        ["git", "-C", str(source), "ls-tree", "-r", "--name-only", "HEAD"], text=True).splitlines()
    verify_public_source_paths(tracked_source)
    spec = importlib.util.spec_from_file_location("vemm_unsigned_build", source / "samsung/build.py")
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    with tempfile.TemporaryDirectory(prefix="vemm-unsigned-inventory-") as directory:
        stage = Path(directory) / "app"
        build.stage(stage, version)
        expected = {p.relative_to(stage).as_posix(): p.read_bytes()
                    for p in stage.rglob("*") if p.is_file()}
    verify_payload(compiled, expected)
    output.mkdir(parents=True, exist_ok=True)
    archive = output / (name + ".zip")
    with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED) as package:
        for path in sorted(expected):
            entry = zipfile.ZipInfo(name + "/" + path, (2026, 12, 30, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, (compiled / path).read_bytes())
    with zipfile.ZipFile(archive) as package:
        if set(package.namelist()) != {name + "/" + path for path in expected}:
            raise ValueError("Prebuilt archive inventory differs from the exact product allowlist")
        for path, value in expected.items():
            if package.read(name + "/" + path) != value:
                raise ValueError("Prebuilt archive changed an approved product/legal entry")
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(digest + "  " + archive.name + "\n")
    plain_widget, plain_digest = write_plain_unsigned_wgt(output, expected, version)
    source_spec = importlib.util.spec_from_file_location(
        "vemm_unsigned_source", source / "samsung/source_bundle.py")
    source_bundle = importlib.util.module_from_spec(source_spec)
    source_spec.loader.exec_module(source_bundle)
    complete_source = source_bundle.create(output, source)
    with zipfile.ZipFile(complete_source) as package:
        prefix = "Vemm-source-" + source_sha + "/"
        actual = {path for path in package.namelist() if not path.endswith("/")}
        if actual != {prefix + path for path in tracked_source}:
            raise ValueError("Complete source archive differs from the reviewed tracked-source inventory")
    provenance = {
        "label": "SIGN BEFORE INSTALL - not a ready-to-install WGT",
        "version": version,
        "product_source_commit": source_sha,
        "product_source_tree": source_tree,
        "complete_product_source_archive": complete_source.name,
        "complete_product_source_sha256": hashlib.sha256(complete_source.read_bytes()).hexdigest(),
        "source_version_staging": "config.xml stamped to " + version + "; all other product/legal bytes unchanged",
        "CI_helper_commit": os.environ.get("GITHUB_SHA"),
        "CI_run_id": os.environ.get("GITHUB_RUN_ID"),
        "SDK": "Tizen Studio Web CLI 6.0",
        "archive": archive.name, "archive_sha256": digest,
        "archive_bytes": archive.stat().st_size,
        "plain_unsigned_widget": plain_widget.name,
        "plain_unsigned_widget_sha256": plain_digest,
        "plain_unsigned_widget_bytes": plain_widget.stat().st_size,
        "plain_unsigned_widget_config_at_root": True,
        "payload_file_count": len(expected),
        "payload_sha256": {name: hashlib.sha256(value).hexdigest()
                           for name, value in sorted(expected.items())},
        "author_or_distributor_signatures": False,
        "certificates_or_household_artifacts": False,
        "product_build_required_by_user": False,
        "user_signing_required": True,
        "device_install_or_runtime_acceptance": False,
    }
    (output / ("Vemm-" + version + "-unsigned-provenance.json")).write_text(
        json.dumps(provenance, indent=2) + "\n")
    print(json.dumps({key: value for key, value in provenance.items() if key != "payload_sha256"}))
    return archive


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", choices=tuple(REVIEWED_VERSIONS), default="0.3.2")
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--compiled-stage", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    require_context(os.environ)
    export(args.source_root, args.compiled_stage, args.output, args.version)


if __name__ == "__main__":
    main()
