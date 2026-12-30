#!/usr/bin/env python3
"""Sign only in Actions using the installed SDK and secrets supplied on stdin."""
import argparse
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[2]
HOUSEHOLD_RECIPIENT = "age1ma6vgarre66x9y5r7sye7za24mfkaddrm33cd3t92ztmj4ra09ps3n2rrr"


def require_household_context(environment, recipient):
    if (environment.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
            or environment.get("GITHUB_REF") != "refs/heads/main"
            or environment.get("GITHUB_REPOSITORY") != "dragoshont/vemm"):
        raise ValueError("Household signing requires the repository's main workflow dispatch")
    if recipient != HOUSEHOLD_RECIPIENT:
        raise ValueError("Household output requires the verified owner-controlled recipient")


def require_distributor_identity(fingerprint, count):
    expected = {
        1: "f58f584277d4b39a56ef1fe260d40a18acaab7e1919aa6dce8cfef7b9a8b09a4",
        2: "5c350a153c07b2092ebfe4273e73e1b4c8f84efda9ae38f273a122e8731fa5f4",
    }
    if expected.get(count) != fingerprint:
        raise ValueError("Private distributor identity does not match the selected device scope")


def sdk_tools(sdk):
    java = sdk / "jdk/bin/java"
    javac = sdk / "jdk/bin/javac"
    if sys.platform == "darwin":
        java = sdk / "jdk/Contents/Home/bin/java"
        javac = sdk / "jdk/Contents/Home/bin/javac"
    return java, javac


def compile_adapter(sdk, classes):
    java, javac = sdk_tools(sdk)
    classpath = os.pathsep.join((
        str(sdk / "tools/certificate-generator/KeyCertGeneratorApi.jar"),
        str(sdk / "tools/ide/lib-ncli/*"),
        str(classes),
    ))
    subprocess.run([str(javac), "-cp", classpath, "-d", str(classes),
                    str(ROOT / "tools/tizen/VemmSdkSigning.java"),
                    str(ROOT / "tools/tizen/VemmVerifySignature.java")], check=True)
    return java, classpath


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("--sdk", type=Path, default=Path.home() / "tizen-studio")
    parser.add_argument("--output", type=Path, default=ROOT / "samsung/dist")
    parser.add_argument("--author-sha256", required=True)
    parser.add_argument("--compiled-stage", type=Path, required=True)
    parser.add_argument("--household-private", action="store_true")
    parser.add_argument("--age-recipient")
    parser.add_argument("--private-device-count", type=int, choices=(1, 2), default=2)
    args = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true":
        parser.error("Release signing is restricted to GitHub Actions")
    if args.household_private:
        require_household_context(os.environ, args.age_recipient)
    encoded = sys.stdin.readline().strip()
    password = sys.stdin.readline().strip()
    if not encoded or len(password) < 24:
        parser.error("Two signing inputs are required on standard input")
    if args.household_private:
        distributor_encoded = sys.stdin.readline().strip()
        distributor_password = sys.stdin.readline().strip()
        distributor_sha256 = sys.stdin.readline().strip()
        if (not distributor_encoded or len(distributor_password) < 24
                or not re.fullmatch(r"[0-9a-f]{64}", distributor_sha256)):
            parser.error("Private distributor inputs are required on standard input")
        require_distributor_identity(distributor_sha256, args.private_device_count)
    os.umask(0o077)
    spec = importlib.util.spec_from_file_location("vemm_build", ROOT / "samsung/build.py")
    build = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build)
    with tempfile.TemporaryDirectory(prefix="vemm-ci-sign-") as directory:
        work = Path(directory)
        p12 = work / "author.p12"
        p12.write_bytes(base64.b64decode(encoded, validate=True))
        stage = work / "app"
        build.stage(stage, args.version)
        expected = {p.relative_to(stage).as_posix(): p.read_bytes()
                    for p in stage.rglob("*") if p.is_file()}
        compiled = work / "compiled"
        shutil.copytree(args.compiled_stage, compiled)
        for name, data in expected.items():
            if (compiled / name).read_bytes() != data:
                raise RuntimeError("SDK build changed an approved product payload entry")
        stage = compiled
        java, classpath = compile_adapter(args.sdk, work)
        command = [str(java), "-Dlog4j.configurationFile=" +
                   str(ROOT / "tools/tizen/sdk-signing-log.xml"), "-cp", classpath,
                   "keycertificategenerator.VemmSdkSigning", "sign",
                   str(args.sdk), str(stage), str(p12), "new"]
        signing_input = password + "\n"
        if args.household_private:
            distributor = work / "distributor.p12"
            distributor.write_bytes(base64.b64decode(distributor_encoded, validate=True))
            command[-5:] = ["sign-private", str(args.sdk), str(stage), str(p12),
                            str(distributor), str(work / "distributor-ca.cer")]
            signing_input += distributor_password + "\n"
        result = subprocess.run(command, input=signing_input, text=True,
                                capture_output=True, timeout=180)
        if result.returncode:
            raise RuntimeError("Installed SDK signing failed; private diagnostics withheld")
        for name, data in expected.items():
            if (stage / name).read_bytes() != data:
                raise RuntimeError("SDK changed an approved product payload entry")
        actual = {p.relative_to(stage).as_posix() for p in stage.rglob("*") if p.is_file()}
        metadata = stage / ".manifest.tmp"
        if ".manifest.tmp" in actual:
            for name in ("author-signature.xml", "signature1.xml"):
                if b".manifest.tmp" in (stage / name).read_bytes():
                    raise RuntimeError("SDK metadata was included in signed product references")
            metadata.unlink()
            actual.remove(".manifest.tmp")
        if actual != set(expected) | {"author-signature.xml", "signature1.xml"}:
            raise RuntimeError("Unexpected signed payload inventory")
        verify_command = [str(java), "-cp", classpath, "VemmVerifySignature",
             str(stage), str(args.sdk), args.author_sha256,
             "private" if args.household_private else "new"]
        if args.household_private:
            verify_command.append(str(args.private_device_count))
        verification = subprocess.run(
            verify_command,
            input=(distributor_sha256 + "\n") if args.household_private else None,
            text=True, capture_output=True, timeout=60)
        if verification.returncode:
            raise RuntimeError("Independent JDK signature/identity/date/issuer validation failed")
        author = re.search(r"author-key-bits=(\d+) author-valid-until=(\S+)",
                           verification.stdout)
        if author is None:
            raise RuntimeError("Author key/validity policy report missing")
        args.output.mkdir(parents=True, exist_ok=True)
        target = (work if args.household_private else args.output) / ("Vemm-" + args.version + ".wgt")
        if target.exists():
            raise FileExistsError(target)
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            for name in sorted(actual):
                archive.write(stage / name, name)
        with zipfile.ZipFile(target) as archive:
            if len(archive.namelist()) != len(set(archive.namelist())):
                raise RuntimeError("Duplicate packaged entries")
            if set(archive.namelist()) != actual:
                raise RuntimeError("Packaged inventory differs from verified staging")
            for name, data in expected.items():
                if archive.read(name) != data:
                    raise RuntimeError("Packaged product bytes differ from approved staging")
        if args.household_private:
            encrypted = args.output / ("Vemm-" + args.version + "-household.wgt.age")
            if encrypted.exists():
                raise FileExistsError(encrypted)
            result = subprocess.run(
                ["age", "--encrypt", "--recipient", args.age_recipient,
                 "--output", str(encrypted), str(target)],
                capture_output=True, timeout=60)
            if result.returncode:
                encrypted.unlink(missing_ok=True)
                raise RuntimeError("Household artifact encryption failed; private diagnostics withheld")
            print(json.dumps({
                "ciphertext": encrypted.name,
                "ciphertext_sha256": hashlib.sha256(encrypted.read_bytes()).hexdigest(),
                "ciphertext_bytes": encrypted.stat().st_size,
                "payload_files": len(expected),
                "scope": "HOUSEHOLD-PRIVATE-MU-TV" if args.private_device_count == 1 else "HOUSEHOLD-PRIVATE-TWO-TV",
                "plaintext_uploaded": False, "device_trust_proven": False,
            }))
            return
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        policy = {
            "scope": "CANDIDATE-SamsungVD-New-Tizen8plus",
            "signing_identity_eligible": True,
            "publishable": False,
            "author_sha256": args.author_sha256,
            "author_key_bits": int(author.group(1)),
            "author_valid_until": author.group(2),
            "author_issuer": "Samsung VD Author CA",
            "author_issuer_sha256": "5079196a1c32872a8bce74523fc12ad3557e2d87c56fafba7c6d09dced13b710",
            "reason": "Proper vendor author/key/date policy passed. Actual native install, launch and functional acceptance remain required before publication.",
            "distributor": "Stock Public/New, documented for Tizen 8+ only",
            "device_trust_proven": False,
        }
        target.with_suffix(".wgt.sha256").write_text(digest + "  " + target.name + "\n")
        (args.output / "Vemm-signature-verification.txt").write_text(verification.stdout)
        (args.output / "Vemm-production-policy.json").write_text(
            json.dumps(policy, indent=2) + "\n")
        print(json.dumps({"package": target.name, "sha256": digest,
                          "bytes": target.stat().st_size, "payload_files": len(expected),
                          "scope": policy["scope"], "signing_identity_eligible": True,
                          "publishable": False}))


if __name__ == "__main__":
    main()
