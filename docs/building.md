# Building and distributing Vemm for Samsung

The maintained source is `samsung/Vemm/`, a public-API Tizen Web app with
Samsung AVPlay. No ARM cross-toolchain, native Makefile or LG SDK is required.
Node and Python 3.10+ run the host checks; an **already-installed** Tizen Studio
Web CLI is needed only for the unsigned SDK build or separately authorized
signing. Do not install SDKs or access certificates as an implicit test step.

## Host loop

```sh
npm ci --prefix tests/tizen --ignore-scripts --no-audit --no-fund
tools/tizen/test.sh
tools/tizen/build-source.sh samsung/Vemm
```

`test.sh` runs synthetic DOM/API contracts, independent repository inventory,
locale/icon freshness, Python staging/source tests, benchmark/probe host tests
and the ES5/Chromium M47 compatibility gate. No device or account is contacted.
`build-source.sh` uses `TIZEN_CLI`, PATH or `TIZEN_HOME`, builds unsigned into a
unique temporary directory and removes only its owned output.

Catalogs are under `samsung/locales/`; additions/overrides are
`samsung/strings.json`. After edits run
`node tools/tizen/build-locales.js --write`.
Colours in `samsung/Vemm/css/style.css` are theme tokens (`samsung/Vemm/js/theme.js`); after
changing one run `node tools/tizen/build-theme.js --write`.
The original icon is reproducible with `python3 tools/tizen/build-icon.py --write`.
The generated outputs have freshness checks.

Commit and confirm a clean tree before the final gates. Afterward confirm the
tree remains clean; bind evidence to that exact SHA. An unsigned source build
does not prove signing, install/update, remote input, AVPlay decoding, HDR,
panel output or performance. Those require separately authorized named-model
acceptance, not an LG native benchmark.

## Separate Vemm distribution

Vemm uses `VemmTvApp0` / `VemmTvApp0.Vemm`, `vemm-tizen-*` storage,
`Vemm-X.Y.Z.wgt`, `Vemm-source-<sha>.zip`, `vX.Y.Z` tags and a separately
retained Vemm author certificate. It is not an update to the historical Plx app
and reads none of that app's tokens/preferences. Published `Plx-*.wgt`,
`samsung-v*` tags and old source offers remain immutable history.

For a separately authorized release:

```sh
python3 samsung/source_bundle.py --output /absolute/private/release-directory
python3 samsung/release.py X.Y.Z --notes-file /path/to/vX.Y.Z-notes.md
```

The source builder refuses a dirty or untracked source tree and existing output
files. It archives **all tracked source at HEAD**, including tests, build recipes,
catalogs, notices and license texts; its filename includes the exact SHA and it
writes a checksum. The local publisher includes that archive and checksum next
to the WGT. `--no-publish` builds without publishing, but still requires signing
authorization. Do not execute the publisher merely to validate source cleanup.

`samsung/build.py` stages the explicit root app files, flat `.js`, `.css` and
`.svg` assets from their product directories, plus `LICENSE`, `LICENSING.md`,
`THIRD-PARTY-NOTICES.md`, `TRADEMARKS.md` and the explicit `LICENSE_FILES`
inventory from `licenses/` (not arbitrary local directory contents). Hidden files, source maps, old WGTs
and unrelated/private file types are not product assets. This is a staging
boundary, not a secret scanner: review the actual source and staged entries.
The notices are legal payload,
not executable dependencies. Review actual archive entries and preserve matching
complete-source availability under GPL section 6(d).

`.github/workflows/samsung.yml` runs host/source checks for all PR/main changes.
Its SDK/signing job accepts an explicit `vX.Y.Z` tag or a manual `sign_version`
input. Both routes produce artifacts only; they do not publish a release.
The permanent CI author is held in the write-only repository Actions secrets
`VEMM_AUTHOR_P12_B64` and `VEMM_AUTHOR_PW`. They are not a recoverable backup.
The signing step supplies private inputs through runner-local standard input,
not environment variables or process arguments. The small Java adapter calls
the installed SDK's own generator/signer entry points with in-memory inputs;
it does not implement signatures or edit protected profile XML. Private SDK
diagnostic sinks are disabled and private material is removed with its temporary
directory. Release signing is refused outside Actions.
The CI CLI is pinned to 6.0 because the standalone 6.1 installer reproduced
[the reported build-web runtime failure](https://github.com/Samsung/Tizen.Issues/issues/17).
This changes the build tool only, not the approved widget payload or author.
The current candidate uses the normally issued **Samsung VD author** with a
2048-bit RSA key and certificate expiry of 2027-12-29. CI pins that exact public
author and its Samsung VD Author CA, checks the end-entity/digital-signature
role and minimum key size, and validates all embedded dates and issuer links.
The earlier generic 1024-bit author expiring on 2027-01-01 was not an adequate
permanent signing identity and its failed artifacts must not be substituted.
The SDK Public/New distributor is documented for Tizen 8+; this is not a
Tizen 7-or-older compatibility or Samsung device-trust claim. The earlier Old
distributor and CA were expired. A successful CI candidate still requires
actual native install, launch and functional acceptance before publication.

### Household-only encrypted CI artifacts

The proper-author/Public-New candidate failed a Q80C clean install with an
invalid-certificate-chain error. Do not treat its successful CI verification as
public distribution acceptance or repeat generic signing variants implicitly.

The separately authorized `household_private: true` dispatch is restricted to
this repository's `main` branch. It reuses the retained author and separate
`VEMM_TV_DISTRIBUTOR_P12_B64`, `VEMM_TV_DISTRIBUTOR_PW` and
`VEMM_TV_DISTRIBUTOR_SHA256` Actions inputs. The official Samsung distributor's
**Public privilege level does not mean public distribution**: its device-bound
certificate and resulting widget remain household-private.

The installed SDK signs only inside Actions. The runner encrypts the widget
with standard age to the verified owner-controlled public recipient before
uploading the single explicit `.wgt.age` artifact. It uploads no plaintext
widget, certificate, signing container, signature report, private log or
credential backup. The private age identity stays in owner-protected custody
and reaches local age decryption only through standard input. This transport
does not provide an off-Mac signing-credential backup or establish TV trust.
Current private signing covers exactly the two verified device bindings;
another TV requires separate normal Samsung issuance and acceptance.

The non-household `sign_version` route retains the earlier generic-candidate
artifact format; it is not the household route and its previous CI success is
not publication acceptance. Do not retry generic variants as a workaround for
the observed native rejection. Any later separately authorized public candidate
needs its matching complete-source archive, exact commit and retained author
identity as well as native acceptance. Recovery requires
both the encrypted author container and its passphrase from an independently
verified secure backup; do not rotate the identity just because an input is
temporarily unavailable. Release identity and
post-publication checks are in [the transition contract](samsung-project-transition.md).

## Public WGT: retained author and SDK-generic distributor

The [published v0.2.0 notes](https://github.com/dragoshont/vemm/releases/tag/v0.2.0)
record the proven public-distribution policy: the public WGT used the stock
SDK generic distributor, the same retained Vemm author and identical product
payload as the private TV package, but different distributor signatures and
package checksum. Private TV-bound distributor certificates were not published
because they contained device identifiers. This is historical method evidence,
not proof that a later package has been built or accepted by every TV.

### Preconditions and normal local command

Use the already-installed SDK and the existing retained release author through
the authorized normal release setup. `samsung/release.py` expects the existing
release-author container and password input at its configured `VEMM_RELEASE_DIR`;
`samsung/build.py` also supports the existing `VEMM_AUTHOR_P12` /
`VEMM_AUTHOR_PW` setup. Do not put credential values in documentation, logs or
commands shared with others. Do not create a replacement author merely because
one default directory is absent.

From the exact clean committed release source, with signing authorized:

```sh
python3 samsung/release.py X.Y.Z --no-publish --notes-file /path/to/approved-notes.md
```

This creates the matching complete-source archive and signs locally without
publishing. The normal `build.py` path uses the SDK's stock distributor under
`tools/certificate-generator/certificates/distributor/`, not the distributor
from an arbitrary active household profile. Its temporary profile bookkeeping
must preserve the prior persistent profile bytes and the existing author/key.
Use one signing owner. No SDK installation, new certificate, credential export
or private-profile change is implied.

An existing working private profile proves its author can be used by that
profile; it does not prove that the local public-release input is configured.
If the normal public input is absent, use only a supported SDK-managed
protected-reference route that leaves the persistent private profile intact.
Do not decrypt/export credentials, duplicate protected blobs, hand-edit signing
XML or use a different default author as a workaround. When the installed SDK
cannot select the retained author with a generic distributor through a
supported route, report that exact capability/input gap. The owner can resolve
it through normal Certificate Manager or the existing release-author setup;
do not invent a credential manager or silently create another identity.

### Exact-payload companion and privacy checks

For an already-qualified private candidate, preserve its WGT and rollback
unchanged. Prepare a separate public companion only through the authorized
normal SDK route; do not rebuild or change product source merely to change
distribution signing. Compare every non-signature WGT entry byte-for-byte,
including the version-stamped manifest, icon, all scripts/styles and legal
inventory. Require the exact same author certificate/public-key identity.
Only the distributor/signature container and resulting WGT checksum may differ.

Inspect the actual embedded public certificate metadata without publishing
identifier values. Public certificates are expected in a signed WGT and are
not private keys. An already-public author/contact identity alone is not a
new private-account leak. Device-labelled SAN entries or other private
household/account bindings are different: keep that package private. Compare
the proposed generic distributor against the known SDK/public reference;
never upload a household WGT, including as a draft asset, just because signing
or signature-reference checks passed.

Verify archive paths/inventory, app/package/version, signature structure and
references, all file digests, and ordinary SDK/installed signature verification
where available. State the actual scope: reference/digest checks alone do not
verify the signature value, trust chain, distributor device coverage or Store
approval. Do not weaken verification to make packaging succeed.

Write a new checksum from the actual public WGT and retain a distinct private
comparison checksum. Correlate the public payload with its exact source
commit/tag, supported version-staging override, matching complete source ZIP
and GPL/notices. Never call an inventory digest a Git commit or point a release
at a stale main snapshot. Never replace published assets or tags.

Generic-distributor installation is model/profile dependent. Private normal
update/playback evidence does not establish that the generic package was
installed, or that every target accepts it. A signature-only companion does
not by itself require another TV run to prepare release metadata; any actual
installation/acceptance claim must still name its package and observed scope.
Publication and social messages retain their separate owner approval.
