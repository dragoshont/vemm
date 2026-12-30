# Install Vemm for Samsung Tizen

The published [0.2.0 prerelease](https://github.com/dragoshont/vemm/releases/tag/v0.2.0)
is historical. **[0.3.2 is source-only](https://github.com/dragoshont/vemm/releases/tag/v0.3.2):
no signed WGT is offered. Source/unsigned output is not installable.** The
[canonical releases page](https://github.com/dragoshont/vemm/releases) is the
only Vemm release source. No Samsung Store approval is implied;
source readiness is not signed-package or TV acceptance.

## Build and sign 0.3.2 for your own TV

Use reviewed source commit `26cd06139770e0f3710eef4bc1028e95e36feff7` and
its complete-source archive/checksum. The source manifest placeholder is
versioned through the normal packaging stage, not by substituting later
helper/feature source.

Use Tizen Studio with the TV SDK and Samsung Certificate Extension. In
**Tools > Certificate Manager**, choose **Samsung > TV**, sign in using
your own Samsung Developer account and select/create the appropriate TV
author/distributor profile for your own target DUID. Select that profile,
package the Web project and use the normal Device Manager/Run workflow.
Follow Samsung's [certificate instructions](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html)
and [TV setup instructions](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/tv-device.html).
Keep passwords, private certificate containers, accounts and DUIDs private;
do not upload them to this repository. A generic SDK distributor is not a
promised substitute for the official Samsung TV route.

**If the newly signed package changes an existing Vemm installation's author,
uninstall and reinstall it; an in-place update will not work across that
author change.** Settings and saved sign-in may be lost;
expect to reconfigure and relink Plex. Fresh installs are unaffected by this
migration.

Downloading source alone does not require uninstalling anything.
This documentation does not authorize an agent to uninstall, reset or operate
on a TV. The preserved private test packages are not public downloads. Generic signed
candidates failed installation; a later device-bound private install/launch
does not establish full playback or universal public-package acceptance.

Intermittent 2017/Tizen 3 playback and seek crashes remain under investigation.
The earlier narrow UE55MU6172 journey is not an all-regressions-fixed claim.

Vemm is a **separate install**, with package `VemmTvApp0`, application
`VemmTvApp0.Vemm` and `vemm-tizen-*` local data. It does not update, uninstall
or import credentials/preferences from the historical Plx app. You must link
Plex again. Preserve an existing app and its author certificate; do not
uninstall the historical Plx app to simulate a Vemm migration. The explicit
public 0.3.2 Vemm author-change reinstall above is a separate case.

## Build the current source

Developers can use the [source/build guide](building.md) and
[Samsung development guide](samsung-getting-started.md). Host checks and an
unsigned SDK build do not create an installable release. Signing, certificate
access, installation and launch require the owner's authorization for an exact
TV. Keep certificates, DUIDs, account tokens and server locations private.

Vemm uses public Tizen Web APIs and Samsung AVPlay; no root is required.
The manifest requires Tizen 3.0, but that is not a compatibility promise for
every TV or media format. Existing model-specific observations concern earlier
builds; consult the [readiness register](samsung-upstream-readiness.md) and
[named-device evidence](samsung-graphics-device-matrix.md). A future Vemm release
must publish its own accepted models, firmware and limitations.

## When a Vemm package is published

Use only the exact versioned Vemm asset and its matching complete-source archive
and checksums from the canonical release. Follow that release's reviewed
instructions and the current
[Tizen TV Builder documentation](https://github.com/dragoshont/tizen-tv-builder).
The toolkit is separate software; its installed plugin and current checkout may
offer different commands. Do not substitute a historical package or use an
unverified download URL.

Developer installation needs Samsung Developer Mode, an authorized target and
the appropriate author/distributor signing profile. Retain the Vemm author for
future updates after the one-time author migration. An SDK acknowledgement or app-list entry is not proof of
installed version, successful playback or Samsung Store approval.

## Historical Plx users

The [historical Plx 0.2.7 installation guide](install-samsung-historical.md)
retains the old package URL, identity and update cautions. Those assets are not
Vemm and do not establish Vemm compatibility.

Report Vemm problems to
[dragoshont/vemm Issues](https://github.com/dragoshont/vemm/issues), with the
source/release and model/runtime, using synthetic or redacted evidence.
For sensitive reports, follow the [security policy](../SECURITY.md).
