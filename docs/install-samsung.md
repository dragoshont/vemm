# Install Vemm for Samsung Tizen

The published [0.2.0 prerelease](https://github.com/dragoshont/vemm/releases/tag/v0.2.0)
is historical. **[0.3.2 provides source + a verified SIGN BEFORE INSTALL
prebuilt ZIP](https://github.com/dragoshont/vemm/releases/tag/v0.3.2). No product
build is needed: extract, sign with your own Samsung TV profile, then install.**
The unsigned ZIP is not a ready-to-install WGT. The
[canonical releases page](https://github.com/dragoshont/vemm/releases) is the
only Vemm release source. No Samsung Store approval is implied;
source readiness is not signed-package or TV acceptance.

## Sign and install the 0.3.2 prebuilt on your own TV

### Prebuilt: SIGN BEFORE INSTALL (no product build)

Download `Vemm-0.3.2-SIGN-BEFORE-INSTALL.zip` and its matching checksum
from the [actual release](https://github.com/dragoshont/vemm/releases/tag/v0.3.2).
ZIP SHA256:
`b1c9243341ca14f7e2779da62c22998b207f2f3e41ac13d5c0a1d7b9c5dce4b9`.
This CI-built ZIP contains the exact64 reviewed product/legal payload files
and no signatures or private certificates. **It is not a ready-to-install
WGT.** No source build or `build-web` step is required.

Configure your own Samsung TV profile and device as described below, verify
the ZIP checksum, then run in a fresh directory:

```sh
unzip Vemm-0.3.2-SIGN-BEFORE-INSTALL.zip
mkdir signed
tizen package -t wgt -s YOUR_SAMSUNG_TV_PROFILE -o signed -- Vemm-0.3.2-SIGN-BEFORE-INSTALL
tizen install -s TV_IP:26101 -n Vemm.wgt -- signed
tizen run -s TV_IP:26101 -p VemmTvApp0.Vemm
```

Replace the profile/TV placeholders with your own setup. The extracted directory
is `Vemm-0.3.2-SIGN-BEFORE-INSTALL/`; packaging produces `signed/Vemm.wgt`.
No password argument is needed. The [official Samsung CLI guide](https://developer.samsung.com/smarttv/develop/getting-started/using-sdk/command-line-interface.html)
documents packaging prebuilt output, installing and running. Your profile's
signing and your TV's acceptance are local steps, not claimed public-artifact
device tests. Keep your DUIDs, account and private certificates private.

### Optional source build

Only if you want to build or modify the source yourself, use reviewed commit
`26cd06139770e0f3710eef4bc1028e95e36feff7` and
its complete-source archive/checksum. The source manifest placeholder is
versioned through the normal packaging stage, not by substituting later
helper/feature source. This optional route is not required for the prebuilt ZIP.

### Samsung TV profile and device setup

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

Before an update, compare the candidate author with the known installed
author and verify the distributor covers the exact target. A Samsung TV
**Public privilege** certificate is still device-bound, not a universal
public installer. Private target-bound CI packages and profile directories
must never be published with the unsigned public prebuilt.

If needed, install permission is a separate authorized operation using
Device Manager or the saved profile directory containing `device-profile.xml`:

```sh
tizen install-permit -s TV_SERIAL -- PROFILE_DIRECTORY
```

Verify the exact target and require the literal **`Install Permitted`**
response. Keep the profile directory private. Native error118 is generic,
not proof that permission is missing; a permit pass is not an install pass.

**If the newly signed package changes an existing Vemm installation's author,
uninstall and reinstall it; an in-place update will not work across that
author change.** Settings and saved sign-in may be lost;
expect to reconfigure and relink Plex. Fresh installs are unaffected by this
migration.

For an explicitly authorized Vemm-only migration, use the full application ID:

```sh
tizen uninstall -p VemmTvApp0.Vemm -t VERIFIED_DEVICE_NAME
```

Do not substitute package `VemmTvApp0`: a no-effect "package is not exist"
response is not successful removal. Verify native absence, install the exact
candidate, read back its actual app/version, and verify normal launch
separately. After a clean migration, genuine owner Plex relinking may be
required; never replay saved tokens or credentials. Stop at sign-in or any
other owner-requested boundary rather than starting playback.

Downloading source alone does not require uninstalling anything.
This documentation does not authorize an agent to uninstall, reset or operate
on a TV. The preserved private test packages are not public downloads. Generic signed
candidates failed installation; a later device-bound private install/launch
does not establish full playback or universal public-package acceptance.

Intermittent 2017/Tizen 3 playback and seek crashes remain under investigation.
The earlier narrow UE55MU6172 journey is not an all-regressions-fixed claim.
Later private test installations/launches are not a new public release or
evidence that those intermittent failures are resolved.

Certificate Manager recovery and bounded app diagnostics are documented in
the [developer runbook](samsung-getting-started.md). Owner MFA stays in the
normal SDK browser. Retail SDB system/crash logs are unsupported; app-layer
screenshots and cached clocks are not video-plane/audio or pending-operation
settlement proof.

Vemm is a **separate install**, with package `VemmTvApp0`, application
`VemmTvApp0.Vemm` and `vemm-tizen-*` local data. It does not update, uninstall
or import credentials/preferences from the historical Plx app. You must link
Plex again. Preserve an existing app and its author certificate; do not
uninstall the historical Plx app to simulate a Vemm migration. The explicit
conditional Vemm author-change reinstall above is a separate case.

## Add Vemm to Home and check Recents

After installing Vemm, use the **TV remote in Samsung's system menus**, not
Vemm's Account menu:

1. Press **Home**, then select **Apps**.
2. Open **Settings** or **App Settings**, highlight **Vemm**, and choose
   **Add to Home** if it is available.
3. Where placement is offered, use the directional pad to choose a position
   and press **Select/OK**. Open Vemm from that shortcut to check that it
   launches the intended app.

These are Samsung's [documented Add to Home instructions](https://www.samsung.com/us/support/answer/ANS10005205/).
On the 2016-2018 launcher described in Samsung's
[prelaunch guide](https://developer.samsung.com/smarttv/develop/guides/fundamentals/prelaunching-applications.html),
highlight the app in **Apps**, then press **Up** to reach **Add to Home**.
Menu names and layout vary by model, region and firmware. The prelaunch
guide's reboot step concerns background prelaunch testing; it is not needed
for these shortcut instructions.

**If Add to Home is absent or disabled**, record which case you see. That
does not by itself establish a Vemm source bug or that all developer-installed
apps are ineligible. The consumer guide describes App Store apps, while the
older developer guide also describes adding a test app to Home; neither
guarantees pinning for every sideloaded build. Do not change privileges, icons,
certificates or reinstall/reset the TV merely to obtain a shortcut.

Home placement and **Recents** are separate Samsung-managed behaviors.
After an ordinary Vemm launch and return to Home, check each surface
separately. A successful install or launch is not proof of either, and
Vemm's app-only screenshots cannot show the system launcher.

If it still fails, report the TV's full model suffix/region, firmware/Tizen
version, installed Vemm version and download, and installer name/version in
[issue #11](https://github.com/dragoshont/vemm/issues/11). Include whether
**Add to Home** was absent, disabled or selectable, what happened when selected,
and whether the icon appeared in Home or Recents. A cropped photo of that
menu is useful; omit account details, server addresses, DUIDs and certificates.
Missing reporter details do not prevent trying the documented menu route.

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

## Verify the published release assets

Use the published versioned unsigned prebuilt and its checksum, or the
complete-source archive and its own checksum, from the canonical release.
The unsigned prebuilt must be signed before installation. Follow the release's
instructions and the current
[Tizen TV Builder documentation](https://github.com/dragoshont/tizen-tv-builder).
The toolkit is separate software; its installed plugin and current checkout may
offer different commands. Do not substitute a historical package or use an
unverified download URL.

Developer installation needs Samsung Developer Mode, an authorized target and
the appropriate author/distributor signing profile. Retain the Vemm author for
future updates; a one-time migration applies only if you change author. An SDK acknowledgement or app-list entry is not proof of
installed version, successful playback or Samsung Store approval.

## Historical Plx users

The [historical Plx 0.2.7 installation guide](install-samsung-historical.md)
retains the old package URL, identity and update cautions. Those assets are not
Vemm and do not establish Vemm compatibility.

Report Vemm problems to
[dragoshont/vemm Issues](https://github.com/dragoshont/vemm/issues), with the
source/release and model/runtime, using synthetic or redacted evidence.
For sensitive reports, follow the [security policy](../SECURITY.md).
