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

## Subtitle output ownership

Each video session explicitly silences AVPlay's automatically selected text
track after preparation. PMS-selected subtitles remain server-rendered, or use
the exact selected stream's app-rendered text overlay. Native cue callbacks
cannot override Off, an overlay or a replacement session.

Device tracks is a separate explicit override: it uses the actual AVPlay
`TEXT` index, not a Plex stream ID, and enables native output only after the
selection succeeds. It retires the app cue renderer/timing controls and does
not present PMS Off or a PMS track as the active native choice. Off creates
a new session and retires that override.
Host regressions cover these transitions; embedded-track output still needs
the reporter's exact-model retest.

## Prepare and teardown

Back retires logical playback callbacks immediately. Native `prepareAsync`
ownership is retained until its success/error callback, so stop/close and a
replacement open cannot overlap that operation. A missing callback produces a
bounded cleanup error, not permission to close the in-flight native player.

A later Stop/Back, background or pagehide cancels a replacement waiting on that
cleanup. Repeated stops join the same teardown and update its continuation;
only the still-current session and view may continue after cleanup. Returning
to the foreground restores details, never a cancelled replacement. An explicit
foreground track/quality change still continues without another Play action.
A cleanup timeout remains a visible error; late native settlement alone does
not retry playback or discard the retained native owner.

After preparation, teardown calls the documented stop operation even when
completion left AVPlay in IDLE. If close then fails but a fresh native state
read confirms IDLE, playback can leave that stopped session and reuse AVPlay's
documented IDLE open path. Unconfirmed close is still surfaced after Plex
cleanup; it is not labelled successful native destruction.

Buffering notifications are transitions, not clock ticks. An advancing
PLAYING clock can finish a fill whose completion callback was missed, once.
That removes the stale buffering/HUD condition; it does not prove video-plane
output or resolve a model-specific audio-only decode failure.

## Diagnostics and privacy

Stats for nerds may show mode, reason, fallback and evidence class. It must not
show account/server tokens, private origins, titles in routine logs, DUIDs,
certificate paths or raw native exception strings.

Playback errors may additionally show an exact allowlisted Samsung AVPlay enum
or WebAPI error name, alongside the failed operation. Unrecognized values,
exception messages, URLs and detailed native records are never copied into
that code field. This works with the older `onerror`/prepare callbacks; it does
not require the Tizen 6+ `onerrormsg` API.

Host tests prove decision contracts and fallback state transitions. They do not
prove decoder output, HDR, audio, subtitle composition, panel quality or server
hardware transcoding.
