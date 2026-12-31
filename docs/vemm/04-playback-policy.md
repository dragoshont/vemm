# Vemm playback policy

## Priority

1. Reliable and correct playback.
2. Original-quality Direct Play when supported by evidence and accepted by PMS
   and AVPlay.
3. Direct Stream when the video can be copied and only container/audio changes
   are needed.
4. Server transcode for unsupported codec, resolution, bitrate, bit depth,
   frame rate, HDR, subtitle burn-in, multipart join or user quality limit.
5. Clear failure when Force Direct Play forbids the required conversion.

Original quality is not an instruction to ignore subtitle, audio, container or
decoder constraints.

## Inputs

`js/playback.js` evaluates:

- selected media version and Part/Stream facts;
- selected audio and subtitle streams;
- app-rendered versus burned subtitle mode;
- multipart media;
- quality rung and Direct Play preference;
- capability profile from `js/capabilities.js`;
- PMS decision response;
- AVPlay open/prepare result.

A file lacking playable Part stream facts fails before PMS or AVPlay calls.

## Explainable result

Every plan records:

| Field | Meaning |
|---|---|
| `selected` | predicted/current `direct`, `directstream` or `transcode` |
| `reason` | stable machine reason such as `supported`, `audio-codec`, `quality`, `subtitle`, `server` or `decoder` |
| `fallback` | server transcode on refusal, stop on refusal, or no additional fallback |
| `capability.status` | `observed`, `documented` or `unknown` |
| `capability.measured` | whether the profile matched an exact registered TV tuple |
| `capability.source` | source document/register reference, not private device data |

The explanation is diagnostic output, not a new negotiation input. Existing PMS
queries, fallback behavior and AVPlay lifecycle remain authoritative.

## Fallback behavior

```mermaid
flowchart TD
    A["Evaluate media + preference + capability"] --> B{"Original predicted safe?"}
    B -->|No| C["Request Direct Stream or transcode"]
    B -->|Yes| D["Ask PMS for original"]
    D --> E{"PMS returns Direct Play?"}
    E -->|No, Auto| C
    E -->|No, Force| F["Stop with clear error"]
    E -->|Yes| G["Open with AVPlay"]
    G --> H{"AVPlay accepts?"}
    H -->|Yes| I["Play original"]
    H -->|No, Auto| C
    H -->|No, Force| F
```

Decoder refusal is stronger evidence for the current attempt than the profile
prediction, but it is not automatically persisted as a universal model rule.

HLS/MPEG-TS requests keep AAC as the first conversion target and also permit
AC-3/E-AC-3 only when the TV capability profile already permits those codecs.
This lets PMS retain supported selected Dolby audio instead of converting it
solely because an AAC-only target excluded it. Unknown capabilities still use
AAC only. The request does not force stereo, change account track selection or
declare multichannel AAC unsupported. Samsung's
[2017 media table](https://developer.samsung.com/smarttv/develop/specifications/media-specifications/2017-tv-video-specifications.html)
and Plex's [Samsung format table](https://support.plex.tv/articles/203810286-what-media-formats-are-supported/)
document these TS audio codecs; neither proves output on a particular TV.

The HLS decision and start use the same explicit replacement target, so a
pre-existing Generic target cannot silently override it. Direct Play asks
remain uncapped HTTP requests and include the required subtitle-codec wildcard
in the direct-play augmentation. PMS selection remains separate from the
app/server rendering choice described below.
These fields follow Plex's
[profile-augmentation contract](https://developer.plex.tv/pms/#section/API-Info/Profile-Augmentations).
Successful request construction is not native decoding or rendering acceptance.

A paused startup or replacement settles only after AVPlay accepts the pause.
The first moving frame or the three-second movement deadline attempts that
pause once. Refusal stops native playback and rejects with `avplay-pause`;
a refused stop is reported as `avplay-stop`, never successful playback.
Cancellation retires the movement deadline with the owning open generation.

All adapters over the same native AVPlay share its owner, including focus
preloads. Stop cancels logical work immediately but joins an outstanding native
prepare until its actual success/error callback before stopping or closing.
A missing callback produces a bounded `avplay-prepare-close-timeout` failure;
the unsafe owner remains retained, with no forced close or second open.
Native close must read back `NONE`: stopped `IDLE` is not successful destruction.
Preload discard joins cleanup before another start and cannot replace a live
owner's listener. Later Stop, Back, background and pagehide retire queued
replacement/queue intentions without abandoning the native cleanup owner.
Foreground return restores details, never a cancelled playback intention.

READY resume, PLAYING retry and user seeks share the native seek owner.
Cancelling a JavaScript promise or reaching its deadline does not settle that
operation. Stop, Back and another adapter's open wait for its actual
success/error callback before native stop/close. Other native controls and
getters are not called while prepare/seek is outstanding; snapshots remain
cached. Missing settlement produces `avplay-seek-close-timeout` and retains the
unsafe owner without forced teardown; an actual late callback can release
cleanup. A seek cancelled before native dispatch needs no such wait.

A READY error callback may retry the resume from PLAYING. A missing READY
callback instead fails visibly within the resume deadline without playing or
issuing another seek. A missing PLAYING retry callback likewise reports a
bounded failure, not a claim that playback resumed from the start. Movement
and pause deadlines do not authorize native calls over an unsettled seek.
This replaces the historical missing-READY-callback workaround that violated
Samsung's callback-before-other-API constraint; it is not a 2017 acceptance
claim. Host ordering checks do not prove a particular TV freeze or its cause.

A source-only compatibility candidate routes a detected Tizen 3 nonzero HLS
start through standard async prepare and the callback-owned resume seek, without
optional `PREBUFFER_MODE`. Decision/start use offset zero; the seek retains the
original millisecond target. Other runtimes, unknown profiles, zero starts and
direct play keep their existing paths. This unqualified hypothesis is not a
claim that PREBUFFER is unsupported or caused the observed MU preparation stall.

Buffer fill notifications report transitions only. A single advancing playing
clock can recover a missing completion; stationary or paused clocks cannot.
Duplicate automatic callbacks neither reveal hidden controls nor restart their
five-second deadline. Startup still waits for movement, with the existing
buffer ring, stall/reconnect handling and buffer-size configuration unchanged.
Clock motion does not prove a decoded picture or repair audio-only output.

After a successful explicit start, the app uses the existing 25-second playback
budget to bound waiting for an advancing clock. A stationary start, including
a retained 99% buffer, shows the existing Retry/Stop recovery panel rather than
an endless spinner. Wanted pause and pending startup/seek suspend that guard;
movement, Stop, error, completion and replacement retire it. The deadline makes
no native call or automatic retry and does not diagnose decoder output.

Automatic intro/credits actions wait for an advancing clock after startup,
without consuming a marker during prepare or a stationary/backward callback.
A pending viewer pause takes precedence; the automatic marker remains available
when playback resumes. Native moving/paused starts likewise ignore stationary
and backward callbacks, retaining the existing bounded movement deadline.
These are host ordering guarantees, not proof of the first decoded video frame.

The credits Countdown retains its remaining seconds during buffering, pause
or a pending pause/seek/start and continues when playing. It cannot finish
an episode during a native buffer wait or explicit pause.
Failed startup retires that session's countdown; explicit recovery and clock
movement allow the replacement session's normal countdown.
Back/Watch Credits still cancels it, and native completion retires the old
countdown. Fresh installations default to **Play after credits**, so an early
final credits marker does not start an automatic countdown. Existing saved
Countdown/After credits/Off choices and explicit legacy `autoNext` intent are
preserved; older saved preferences are not silently migrated. Use Play after
credits or Watch Credits to avoid an early countdown on an existing install.
This default change does not repair the server's marker timing.

Buffer settings are attempted in native `IDLE`, before prepare. Each open records
play and resume acceptance separately and clears the preceding open's fallback.
A rejected play setting retains the existing one-second retry; if that or the
resume setting is refused, the buffer menu and developer stats say **TV default**,
not the requested seconds. Native refusal does not rewrite saved preferences.
The minimum-buffer helper describes a request, not a measured start or seek wait;
it allows for native fallback or defaults even when the configured value is larger.
Nonfinite, fractional or out-of-range native integer amounts are not submitted.

Samsung's [AVPlay reference](https://developer.samsung.com/smarttv/develop/api-references/samsung-product-api-references/avplay-api.html)
documents a four-second time minimum and deprecates byte units from Tizen 5.0.
The existing 0.5/1-second choices are historical configured/reported values to
investigate, not supported native API facts. A 0.5-second choice requests an
estimated byte amount with the existing 384 KiB floor; the readout shows those
bytes, not a subsecond native time promise. Refusal follows the visible fallback
above. A saved legacy
0.1-second choice loads as the displayed 0.5-second choice; 0.1 is not offered.
A successful API call is not a measurement of the native buffer or video output.
Actual settings, sustained seeks and resource pressure still need named-model
acceptance; defaults and buffer-sizing policy are unchanged.

The preference feeds `PLAYER_BUFFER_FOR_PLAY` directly: whole-second choices
use `PLAYER_BUFFER_SIZE_IN_SECOND`, and subsecond choices use the legacy byte
unit. `PLAYER_BUFFER_FOR_RESUME` uses the adaptive whole-second amount. Native
request readouts expose Play/Resume and their actual units, not a fill-time
guarantee. The advancing-clock application startup guard is separate; there is
no independent application timer implementing `minBuffer`. Validate the default
request and a documented five-second developer control before historical
subsecond cases. Five seconds is not a new UI choice or default.

BIF previews retain one index and one displayed JPEG. The existing transport
caps the index at 32 MiB and parsing at 20,000 frames; JPEG offsets must follow
the index table and timestamps must be ordered for binary search. Hide clears
the image source as well as its Blob URL. Close cancels only the preview's
network/FileReader work, ignores late results and prevents deferred downloads;
client-wide cancellation still includes that request.

Artwork storage limits are disk budgets, not decoded-image memory limits.
Cached-image failures belong to the view that started their decode. A retired
view's late error cannot evict or revoke an entry reused by the current view;
a current decode failure still releases its bad entry and shows unavailable art.
The existing in-memory compressed cache is capped at 1,500 downloaded entries,
1 MiB per entry and 32–128 MiB total (about five percent of reported TV memory).
The network download/decode queue has six active jobs; normal image admission
refuses a queue already holding 200 images. Cached and disk images use separate
paths, not that same concurrency gate. These source bounds do not
measure decoded pixels, native AVPlay buffers or GPU/whole-process memory.
Low-memory and sustained browsing/seeking acceptance remains hardware work.

Supported SRT/subrip/WebVTT subtitles selected by PMS render locally by default.
The exact numeric stream ID is fetched and parsed before native playback, with
no burn request or implicit PMS selection write. This includes embedded text
without a sidecar key; no native track-index mapping is guessed. Held preparation
reuses that text on explicit Play. Retry, quality and audio replacements retain
the app renderer; changing only audio preserves the selected subtitle/language.
The audio menu remains usable when PMS does not report a track language.

An unsupported selected format or a failed text read/parse (including HTTP 501)
stops before playback negotiation or native open. The existing recovery panel
offers **Use server-rendered subtitles** and **Subtitles off**, along with
Retry/Stop/Back. There is no automatic burn fallback or silent caption drop.
The explicit recovery choice uses the existing Part stream-selection contract:
server rendering preserves the selected subtitle ID; Off explicitly selects
zero. It does not rewrite saved app preferences or per-show track memory.
Retry, audio and quality changes retain the current title's chosen renderer.
A retired view/session cannot apply a stale recovery choice or text result.
ASS/PGS/VobSub are not claimed as locally supported; an explicit client subtitle
pick still authorizes the existing server-rendering path.

Native subtitle output belongs to the playback session. App-rendered captions
and explicitly server-rendered captions remain separate; default starts and
explicit Off silence AVPlay's
automatic text track. Only a successful Device TEXT choice enables native cues,
using its actual native index rather than a PMS stream ID. Opens, held-start
activation and converted seeks reapply that intent. Retry, reconnect, quality
and audio replacements retain an explicit device choice for the current title,
never in PMS selection or per-show track memory. Fresh plans with a validated
native choice suppress PMS burn-in in the decision/start query only
(`subtitles=none`, `subtitleStreamID=0`); the stored PMS/default selection is
unchanged. Choosing app/PMS output or Off clears the native override, and a new
title does not inherit it. A successful native handoff
retires app cues, timing and pending subtitle work; a refused handoff keeps them.

Connection-speed sampling uses the Plex transport's `redirect: "error"` and
`credentials: "omit"` rules, then verifies the exact final URL before reading.
It reads at most 32 MiB for at most eight seconds, discards chunks after counting,
and aborts on completion, failure or cancellation. A changed, missing or
redirected final URL is not a measurement. Runtimes without abortable fetch and
incremental body reads fail explicitly; there is no unrestricted XHR fallback.
Settings identifies that runtime limit rather than reporting a network outage.

## Diagnostics and privacy

Stats for nerds may show mode, reason, fallback and evidence class. It must not
show account/server tokens, private origins, titles in routine logs, DUIDs,
certificate paths or raw native exception strings.

Playback errors show the fixed `avplay-*` operation and, when recognized, the
exact allowlisted Samsung/WebAPI name as diagnostic data. Reconnect keeps that
cause for its eventual failure panel without changing connection-versus-file
classification or the localized reconnect/error copy. Native messages, unknown
names and title/origin/URL-shaped records are never copied into these fields.

Developer mode persists only fixed event codes, allowlisted app/native error
codes and scopes, numeric HTTP status and a timestamp. It never stores messages,
stacks, filenames, URLs or media names. The newest 50 records fit within 16 KiB
of ASCII JSON. Startup deletes legacy message logs even when developer mode is
off; it does not attempt regex-based redaction or text migration. Read, write,
mode-change and verified deletion failures are explicit UI errors, not an empty
log or a successful clear.

Host tests prove decision contracts and fallback state transitions. They do not
prove decoder output, HDR, audio, subtitle composition, panel quality or server
hardware transcoding.
