"""Offline WGT staging and exact committed-source contracts. No SDK or certificates."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


build = load("samsung_build", ROOT / "samsung/build.py")
source = load("samsung_source", ROOT / "samsung/source_bundle.py")
ci_sign = load("vemm_ci_sign", ROOT / "tools/tizen/ci-sign.py")
ci_unsigned = load("vemm_ci_unsigned", ROOT / "tools/tizen/ci-unsigned.py")


class DistributionTests(unittest.TestCase):
    def test_plain_unsigned_wgt_has_root_config_exact_bytes_and_no_signing_material(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stage = root / "app"
            build.stage(stage, "0.3.6")
            payload = {p.relative_to(stage).as_posix(): p.read_bytes()
                       for p in stage.rglob("*") if p.is_file()}
            target, digest = ci_unsigned.write_plain_unsigned_wgt(root, payload, "0.3.6")
            with zipfile.ZipFile(target) as widget:
                self.assertEqual(len(widget.namelist()), 64)
                self.assertEqual(set(widget.namelist()), set(payload))
                self.assertIn("config.xml", widget.namelist())
                self.assertIsNone(widget.testzip())
                for name, data in payload.items():
                    self.assertEqual(widget.read(name), data)
            self.assertEqual(target.with_suffix(".wgt.sha256").read_text(),
                             hashlib.sha256(target.read_bytes()).hexdigest() + "  Vemm-0.3.6.wgt\n")
            self.assertEqual(digest, hashlib.sha256(target.read_bytes()).hexdigest())
            for bad in ("author-signature.xml", "signature1.xml", "private.p12", "../escape.js"):
                with self.subTest(path=bad), self.assertRaises(ValueError):
                    ci_unsigned.write_plain_unsigned_wgt(root, dict(payload, **{bad: b"synthetic"}), "0.3.6")
            with self.assertRaisesRegex(ValueError, "identity or version"):
                ci_unsigned.write_plain_unsigned_wgt(root, payload, "0.3.5")

    def test_unsigned_versions_bind_only_reviewed_products(self):
        self.assertEqual(ci_unsigned.reviewed_source("0.3.2"),
                         ("26cd06139770e0f3710eef4bc1028e95e36feff7",
                          "49e5c833a9fa65163bcf603be2afcc5d1ef236dd"))
        self.assertEqual(ci_unsigned.reviewed_source("0.3.4"),
                         ("126ba0f8fdf6ffd6c2dd443e23751fb6aa5a56ac",
                          "314ca36c7942541b931c8c99130bd373fd0a80bd"))
        self.assertEqual(ci_unsigned.reviewed_source("0.3.5"),
                         ("641225a053d8cf711f577da946da64e458d814bd",
                          "99758d6dc8b4740f8b3f9b0df458dea910916ca4"))
        self.assertEqual(ci_unsigned.reviewed_source("0.3.6"),
                         ("1b9d2e9b6f1d60c602d6194d5782e86e87cfc378",
                          "776f87f379728270b3d7ff0bde2efb95b1beef64"))
        self.assertEqual(ci_unsigned.reviewed_source("0.3.7"),
                         ("a2346c0de71b65b6a74bfbed803ccb54fb15092c",
                          "c92a21c9a0fe3db5ceba126f65fbc8a554611b79"))
        self.assertEqual(ci_unsigned.reviewed_source("0.3.8"),
                         ("41682bdbc437ba07ebd42f19202bfcd52161844b",
                          "6985c91647b638b61956460be9695fe43bc6f2f1"))
        self.assertEqual(ci_unsigned.reviewed_source("0.3.9"),
                         ("62bd218a19a172ff6596eebcd6ba1c7a19c78d1c",
                          "185d034089180580c5d608f4bc8f3e6fc3d75ccb"))
        for value in ("0.3.3", "0.3.10", "main", "0.3.4; echo synthetic"):
            with self.subTest(version=value):
                with self.assertRaisesRegex(ValueError, "fixed reviewed source"):
                    ci_unsigned.reviewed_source(value)
        workflow = (ROOT / ".github/workflows/samsung.yml").read_text().split("\n  unsigned:\n")[1]
        self.assertIn('contains(fromJSON(\'["0.3.2","0.3.4","0.3.5","0.3.6","0.3.7","0.3.8","0.3.9"]\'), inputs.unsigned_version)', workflow)
        self.assertIn("Vemm-source-${{ env.REVIEWED_SOURCE }}.zip.sha256", workflow)
        self.assertIn('ci-unsigned.py --version "$UNSIGNED_VERSION"', workflow)
        self.assertNotIn("inputs.source", workflow)
        self.assertNotIn("secrets.", workflow)

    def test_public_source_archive_inventory_rejects_private_signing_artifacts(self):
        ci_unsigned.verify_public_source_paths(
            ["samsung/Vemm/main.js", ".github/workflows/samsung.yml", "samsung/build.py", "LICENSE"])
        for path in ("private/author.p12", "private/author.pw", "certificate.crt", "private.key",
                     "device-profile.xml", "profile/profiles.xml", "author-signature.xml",
                     "signature1.xml", "Vemm-0.3.4.wgt", "household.wgt.age"):
            with self.subTest(path=path):
                with self.assertRaisesRegex(ValueError, "private signing or package artifact"):
                    ci_unsigned.verify_public_source_paths(["LICENSE", path])

    def test_private_distributor_scope_is_pinned_without_modern_fallback(self):
        modern = "5c350a153c07b2092ebfe4273e73e1b4c8f84efda9ae38f273a122e8731fa5f4"
        mu = "f58f584277d4b39a56ef1fe260d40a18acaab7e1919aa6dce8cfef7b9a8b09a4"
        ci_sign.require_distributor_identity(modern, 2)
        ci_sign.require_distributor_identity(mu, 1)
        for fingerprint, count in ((modern, 1), (mu, 2), ("0" * 64, 1), (mu, 3)):
            with self.subTest(count=count, fingerprint=fingerprint):
                with self.assertRaisesRegex(ValueError, "selected device scope"):
                    ci_sign.require_distributor_identity(fingerprint, count)
        workflow = (ROOT / ".github/workflows/samsung.yml").read_text()
        self.assertIn("options: [modern_pair, mu6172]\n        default: modern_pair", workflow)
        steps = re.split(r"^      - ", workflow, flags=re.MULTILINE)
        modern_step = next(step for step in steps
                           if step.startswith("name: Sign and encrypt household-only two-TV"))
        mu_step = next(step for step in steps
                       if step.startswith("name: Sign and encrypt household-only MU"))
        self.assertIn("inputs.household_target == 'modern_pair'", modern_step)
        self.assertIn("inputs.household_target == 'mu6172'", mu_step)
        self.assertNotIn("VEMM_MU_DISTRIBUTOR_", modern_step)
        self.assertNotIn("VEMM_TV_DISTRIBUTOR_", mu_step)
        self.assertIn("--private-device-count 1", mu_step)
        self.assertNotIn("||", mu_step)

    def test_unsigned_payload_verification_rejects_changed_product_and_private_remnants(self):
        with tempfile.TemporaryDirectory() as directory:
            stage = Path(directory) / "stage"
            build.stage(stage, "0.3.2")
            expected = {p.relative_to(stage).as_posix(): p.read_bytes()
                        for p in stage.rglob("*") if p.is_file()}
            ci_unsigned.verify_payload(stage, expected)
            for name in ("author-signature.xml", "signature1.xml",
                         "private.p12", "private.crt", "household.wgt.age"):
                with self.subTest(name=name):
                    extra = stage / name
                    extra.write_bytes(b"synthetic private-remnant canary")
                    with self.assertRaisesRegex(ValueError, "signing or private artifact"):
                        ci_unsigned.verify_payload(stage, expected)
                    extra.unlink()
            (stage / "main.js").write_bytes(b"synthetic changed product")
            with self.assertRaisesRegex(ValueError, "exact reviewed product/legal"):
                ci_unsigned.verify_payload(stage, expected)

    def test_unsigned_dispatch_and_signing_jobs_are_separate_and_never_tag_automatic(self):
        workflow = (ROOT / ".github/workflows/samsung.yml").read_text()
        self.assertNotIn("tags:", workflow)
        self.assertNotIn("startsWith(github.ref, 'refs/tags/v')", workflow)
        signing, unsigned = workflow.split("\n  unsigned:\n")
        self.assertIn("inputs.unsigned_version == ''", signing)
        self.assertIn("github.event_name == 'workflow_dispatch'", unsigned)
        self.assertIn("github.ref == 'refs/heads/main'", unsigned)
        self.assertIn("inputs.sign_version == '' && !inputs.household_private", unsigned)
        self.assertNotIn("secrets.", unsigned)
        self.assertNotIn("ci-sign.py", unsigned)
        self.assertNotIn("actions/cache@", unsigned)
        self.assertIn("26cd06139770e0f3710eef4bc1028e95e36feff7", unsigned)
        self.assertIn("SIGN-BEFORE-INSTALL.zip", unsigned)
        self.assertNotIn(".wgt*", unsigned)

    def test_unsigned_export_refuses_local_context_and_wrong_reviewed_source(self):
        context = {"GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
                   "GITHUB_REF": "refs/heads/main", "GITHUB_REPOSITORY": "dragoshont/vemm"}
        ci_unsigned.require_context(context)
        for key, value in (("GITHUB_ACTIONS", "false"), ("GITHUB_EVENT_NAME", "push"),
                           ("GITHUB_REF", "refs/tags/v0.3.2"),
                           ("GITHUB_REPOSITORY", "synthetic/fork")):
            with self.subTest(key=key):
                with self.assertRaisesRegex(ValueError, "main Actions dispatch"):
                    ci_unsigned.require_context(dict(context, **{key: value}))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            subprocess.run(["git", "-C", str(root), "-c", "user.name=Synthetic",
                            "-c", "user.email=synthetic@example.invalid", "commit",
                            "--allow-empty", "-qm", "Synthetic"], check=True)
            with self.assertRaisesRegex(ValueError, "exact reviewed revision"):
                ci_unsigned.export(root, root / "not-used", root / "out")

    def test_household_context_rejects_untrusted_events_refs_and_recipients(self):
        context = {"GITHUB_EVENT_NAME": "workflow_dispatch",
                   "GITHUB_REF": "refs/heads/main", "GITHUB_REPOSITORY": "dragoshont/vemm"}
        ci_sign.require_household_context(context, ci_sign.HOUSEHOLD_RECIPIENT)
        for key, value in (("GITHUB_EVENT_NAME", "pull_request"),
                           ("GITHUB_REF", "refs/tags/v0.3.2"),
                           ("GITHUB_REPOSITORY", "synthetic/fork")):
            with self.subTest(key=key):
                with self.assertRaisesRegex(ValueError, "main workflow dispatch"):
                    ci_sign.require_household_context(dict(context, **{key: value}),
                                                     ci_sign.HOUSEHOLD_RECIPIENT)
        with self.assertRaisesRegex(ValueError, "owner-controlled recipient"):
            ci_sign.require_household_context(context, "synthetic-unapproved-recipient")

    def test_household_artifact_selection_excludes_all_plaintext_and_credential_files(self):
        workflow = (ROOT / ".github/workflows/samsung.yml").read_text()
        uploads = [step for step in re.split(r"^      - ", workflow, flags=re.MULTILINE)
                   if "uses: actions/upload-artifact@" in step]
        self.assertEqual(len(uploads), 3)
        private = next(step for step in uploads if "Upload encrypted household widget only" in step)
        public = next(step for step in uploads if "CANDIDATE-SamsungVD-New8plus" in step)
        self.assertIn("if: ${{ !inputs.household_private }}", public)
        self.assertIn("inputs.household_private &&", private)
        self.assertIn("github.event_name == 'workflow_dispatch'", private)
        self.assertIn("github.ref == 'refs/heads/main'", private)
        selector = re.search(r"^          path: (.+)$", private, re.MULTILINE).group(1)
        selector = selector.replace("${{ steps.plan.outputs.version }}", "0.3.2")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            dist = root / "samsung/dist"
            dist.mkdir(parents=True)
            for name in ("Vemm-0.3.2-household.wgt.age", "Vemm-0.3.2.wgt",
                         "Vemm-0.3.2.wgt.sha256", "private.p12", "private.crt",
                         "signature1.xml", "Vemm-source-synthetic.zip"):
                (dist / name).write_bytes(b"synthetic upload-selection canary")
            self.assertEqual([p.name for p in root.glob(selector)],
                             ["Vemm-0.3.2-household.wgt.age"])

    def test_household_missing_distributor_input_fails_without_exposing_author_input(self):
        canary = "synthetic-author-input-not-a-real-secret"
        result = subprocess.run(
            ["python3", str(ROOT / "tools/tizen/ci-sign.py"), "0.3.2",
             "--author-sha256", "0" * 64, "--compiled-stage", "/not-used",
             "--household-private", "--age-recipient", ci_sign.HOUSEHOLD_RECIPIENT],
            input="synthetic-unused-container\n" + canary + "\n\n\n\n",
            capture_output=True, text=True,
            env=dict(os.environ, GITHUB_ACTIONS="true", GITHUB_EVENT_NAME="workflow_dispatch",
                     GITHUB_REF="refs/heads/main", GITHUB_REPOSITORY="dragoshont/vemm"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Private distributor inputs are required", result.stderr)
        self.assertNotIn(canary, result.stdout + result.stderr)

    def test_ci_signing_refuses_local_execution_without_reading_private_input(self):
        environment = dict(os.environ)
        environment.pop("GITHUB_ACTIONS", None)
        result = subprocess.run(
            ["python3", str(ROOT / "tools/tizen/ci-sign.py"), "0.3.2",
             "--author-sha256", "0" * 64, "--compiled-stage", "/not-used"],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, env=environment)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("restricted to GitHub Actions", result.stderr)

    def test_ci_signing_rejects_missing_input_without_printing_it(self):
        result = subprocess.run(
            ["python3", str(ROOT / "tools/tizen/ci-sign.py"), "0.3.2",
             "--author-sha256", "0" * 64, "--compiled-stage", "/not-used"],
            input="\n\n", capture_output=True, text=True,
            env=dict(os.environ, GITHUB_ACTIONS="true"))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Two signing inputs are required", result.stderr)

    def test_staged_identity_and_notices(self):
        with tempfile.TemporaryDirectory() as tmp:
            app = Path(tmp) / "app"
            build.stage(app, "0.2.7")
            config = (app / "config.xml").read_text()
            self.assertIn('id="VemmTvApp0.Vemm" package="VemmTvApp0"', config)
            self.assertIn('version="0.2.7"', config)
            self.assertIn("<name>Vemm</name>", config)
            for name in ("LICENSE", "LICENSING.md", "THIRD-PARTY-NOTICES.md", "TRADEMARKS.md",
                         "licenses/PlxNative-historical-MIT.txt", "licenses/native-history-NOTICES.md"):
                self.assertEqual((app / name).read_bytes(), (ROOT / name).read_bytes())
            self.assertEqual((app / "icon.png").read_bytes(), (ROOT / "samsung/Vemm/icon.png").read_bytes())
            self.assertEqual((app / "brand/vemm-mark.svg").read_bytes(),
                             (ROOT / "samsung/brand/vemm-mark.svg").read_bytes())
            self.assertFalse(list(app.rglob("*.wgt")))
            self.assertFalse((app / "node_modules").exists())
            self.assertFalse((app / "author-signature.xml").exists())
            self.assertFalse((app / ".buildResult").exists())

    def test_inherited_language_fixture_is_frozen(self):
        catalog = json.loads((ROOT / "tests/tizen/fixtures/account-languages.json").read_text())
        data = json.dumps(catalog["languages"], ensure_ascii=False, separators=(",", ":")).encode()
        self.assertEqual(hashlib.sha256(data).hexdigest(),
                         "668f2f8d75481e5749b7a4ad99e0e5dac5cac35f98a94189a861859966293679")

    def test_staging_excludes_non_product_root_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            here = Path(tmp) / "samsung"
            product = here / "Vemm"
            product.mkdir(parents=True)
            for name in ("config.xml", "index.html", "main.js", "icon.png"):
                (product / name).write_bytes((ROOT / "samsung/Vemm" / name).read_bytes())
            for name in ("js", "css", "brand"):
                (product / name).mkdir()
            (product / "js/product.js").write_text('"use strict";')
            (product / "css/style.css").write_text("body {}")
            (product / "brand/vemm-mark.svg").write_text("<svg/>")
            for directory in ("js", "css", "brand"):
                for name in ("synthetic-private.p12", "author.pw", "private.txt", "old.wgt", "source.map"):
                    (product / directory / name).write_text("synthetic canary, never real credentials")
                (product / directory / ".settings").mkdir()
                (product / directory / ".settings/account.txt").write_text("synthetic-account")
            (product / "private.txt").write_text("synthetic-private-value")
            (product / ".settings").mkdir()
            (product / ".settings/account.txt").write_text("synthetic-account")
            (product / "author-signature.xml").write_text("synthetic-signature")
            with patch.object(build, "HERE", here):
                build.stage(Path(tmp) / "stage", "0.2.7")
            files = {p.name for p in (Path(tmp) / "stage").iterdir()}
            self.assertEqual(files, {"config.xml", "index.html", "main.js", "icon.png", "js", "css", "brand",
                                     "LICENSE", "LICENSING.md", "THIRD-PARTY-NOTICES.md",
                                     "TRADEMARKS.md", "licenses"})
            for directory, expected in (("js", {"product.js"}), ("css", {"style.css"}),
                                        ("brand", {"vemm-mark.svg"})):
                self.assertEqual({p.name for p in (Path(tmp) / "stage" / directory).iterdir()}, expected)

    def test_staging_licenses_are_an_explicit_source_inventory(self):
        expected = {
            "Apache-2.0.txt", "FreeType.txt", "GCC-exception-3.1.txt", "HarfBuzz-Old-MIT.txt",
            "ICU4X.txt", "LGPL-2.1.txt", "LLVM-exception.txt", "MIT.txt",
            "PlxNative-historical-MIT.txt", "SGI-B-2.0.txt", "Unicode-3.0.txt", "Zlib.txt",
            "libass-ISC.txt", "libm.txt", "qrcodegen.txt", "native-history-NOTICES.md",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "source"
            (root / "licenses").mkdir(parents=True)
            for name in ("LICENSE", "LICENSING.md", "THIRD-PARTY-NOTICES.md", "TRADEMARKS.md"):
                (root / name).write_text("synthetic root notice")
            for name in expected:
                (root / "licenses" / name).write_text("synthetic license")
            for name in ("synthetic-private.p12", "unreviewed-notice.txt"):
                (root / "licenses" / name).write_text("synthetic canary, never real credentials")
            with patch.object(build, "ROOT", root):
                build.stage(Path(tmp) / "stage", "0.2.7")
            self.assertEqual({p.name for p in (Path(tmp) / "stage/licenses").iterdir()}, expected)

    def test_exact_source_ignores_private_files_and_refuses_dirty_or_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()

            def git(*args):
                return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.STDOUT)

            git("init", "-q")
            git("config", "user.name", "Synthetic Test")
            git("config", "user.email", "synthetic@example.invalid")
            (root / ".gitignore").write_text("private.txt\n")
            (root / "app.js").write_text('"use strict";\n')
            git("add", ".gitignore", "app.js")
            git("commit", "-qm", "Synthetic source")
            (root / "private.txt").write_text("synthetic-private-value")
            sha = git("rev-parse", "HEAD").decode().strip()
            output = Path(tmp) / "output"
            archive = source.create(output, root)
            checksum = archive.with_suffix(".zip.sha256")
            self.assertEqual(checksum.read_text(), f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {archive.name}\n")
            prefix = f"Vemm-source-{sha}/"
            with zipfile.ZipFile(archive) as package:
                self.assertEqual(sorted(package.namelist()), [prefix, prefix + ".gitignore", prefix + "app.js"])
                self.assertEqual(package.read(prefix + "app.js"), b'"use strict";\n')
            with self.assertRaises(FileExistsError):
                source.create(output, root)
            (root / "app.js").write_text("changed")
            with self.assertRaisesRegex(ValueError, "clean committed tree"):
                source.create(Path(tmp) / "dirty", root)
            (root / "app.js").write_text('"use strict";\n')
            (root / "untracked.txt").write_text("not committed")
            with self.assertRaisesRegex(ValueError, "clean committed tree"):
                source.create(Path(tmp) / "untracked", root)


if __name__ == "__main__":
    unittest.main()
