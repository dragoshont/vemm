(function (root, factory) {
    var api = factory();
    if (typeof module === "object" && module.exports) { module.exports = api; }
    else { root.VemmAvplay = api; }
}(this, function () {
    "use strict";

    var nativeErrors = [
        "PLAYER_ERROR_INVALID_PARAMETER", "PLAYER_ERROR_NO_SUCH_FILE", "PLAYER_ERROR_INVALID_OPERATION",
        "PLAYER_ERROR_SEEK_FAILED", "PLAYER_ERROR_INVALID_STATE", "PLAYER_ERROR_NOT_SUPPORTED_FILE",
        "PLAYER_ERROR_NOT_SUPPORTED_FORMAT", "PLAYER_ERROR_INVALID_URI", "PLAYER_ERROR_CONNECTION_FAILED",
        "PLAYER_ERROR_GENEREIC", "TypeMismatchError", "NotSupportedError", "InvalidValuesError",
        "InvalidAccessError", "InvalidStateError", "UnknownError"
    ];
    var operations = ["avplay-open", "avplay-close", "avplay-prebuffer", "avplay-prepare", "avplay-prepare-timeout",
        "avplay-prepare-close-timeout", "avplay-resume", "avplay-play", "avplay-pause", "avplay-stop", "avplay-stream",
        "avplay-seek", "avplay-seek-timeout", "avplay-seek-close-timeout", "avplay-tracks", "avplay-track-selection", "avplay-subtitles",
        "avplay-suspend", "avplay-restore"];
    function nativeErrorCode(value) {
        var name = typeof value === "string" ? value : value && typeof value.name === "string" ? value.name : "";
        return nativeErrors.indexOf(name) !== -1 ? name : "";
    }
    function operationCode(value) { return operations.indexOf(value) !== -1 ? value : ""; }

    var nativePlayers = [];
    function nativePlayer(avplay) {
        for (var i = 0; i < nativePlayers.length; i += 1) {
            if (nativePlayers[i].api === avplay) { return nativePlayers[i]; }
        }
        var shared = { api: avplay, owner: null };
        if (avplay) { nativePlayers.push(shared); }
        return shared;
    }

    function create(options) {
        options = options || {};
        var avplay = options.avplay;
        var emit = options.onEvent || function () {};
        var generation = 0;
        var state = "idle";
        var position = 0;
        var duration = 0;
        var pending = null;
        var pendingSeek = null;
        var timer = null;
        var listener = null;
        var clock = null;
        var subtitleOutput = null;
        var shared = nativePlayer(avplay);
        var nativeOwner = { close: close, prepare: null, seek: null };
        var closing = null;
        var buffering = false;

        function notify(type, detail, reason, code) {
            var event = { type: type, state: state, position: position, duration: duration, detail: detail };
            if (nativeErrorCode(reason)) { event.reason = reason; event.nativeCode = reason; }
            if (operationCode(code)) { event.code = code; }
            emit(event);
        }
        function transition(next) { state = next; notify("state"); }
        function bufferChanged(active) {
            if (buffering === active) { return; }
            buffering = active;
            notify("buffering", active);
        }
        function error(operation, cause) {
            var failure = new Error("Samsung playback failed during " + operation + ". Stop and retry this title.");
            failure.code = "avplay-" + operation;
            var nativeCode = nativeErrorCode(cause);
            if (nativeCode) { failure.nativeCode = nativeCode; failure.reason = nativeCode; }
            return failure;
        }
        function requireState(allowed, operation) {
            if (!avplay) { throw new Error("Samsung AVPlay is not available in this runtime."); }
            if (nativeOwner.seek) { throw new Error("A seek is already in progress. Wait before seeking again."); }
            if (allowed.indexOf(state) === -1) { throw new Error("Cannot " + operation + " while playback is " + state + "."); }
        }
        function cancelPending() {
            if (timer !== null) { clearTimeout(timer); timer = null; }
            if (nativeOwner.seek && nativeOwner.seek.timer !== undefined) {
                clearTimeout(nativeOwner.seek.timer);
                nativeOwner.seek.timer = null;
            }
            if (pending) { var reject = pending; pending = null; reject(new Error("Playback preparation was cancelled.")); }
        }
        function closeNative() {
            if (avplay && shared.owner === nativeOwner) {
                try {
                    var nativeState = avplay.getState();
                    if (nativeState === "PLAYING" || nativeState === "PAUSED" || nativeState === "READY") { avplay.stop(); }
                    if (nativeState !== "NONE") { avplay.close(); }
                    if (avplay.getState() !== "NONE") { throw error("close"); }
                } catch (failure) {
                    transition("error");
                    throw error("close", failure);
                }
                shared.owner = null;
            }
            position = 0;
            duration = 0;
            buffering = false;
            transition("idle");
        }
        function close() {
            generation += 1;
            stopClock();
            cancelPending();
            if (pendingSeek) { pendingSeek(new Error("Seek cancelled.")); }
            if (closing) { return closing.promise; }
            if (shared.owner !== nativeOwner || !nativeOwner.prepare && !nativeOwner.seek) { closeNative(); return; }
            var waitingSeek = !!nativeOwner.seek;
            transition("closing");
            var resolveClose;
            var rejectClose;
            var promise = new Promise(function (resolve, reject) { resolveClose = resolve; rejectClose = reject; });
            var ownClose = { promise: promise, resolve: resolveClose, reject: rejectClose, timer: null };
            closing = ownClose;
            ownClose.timer = setTimeout(function () {
                if (closing !== ownClose) { return; }
                ownClose.timer = null;
                transition("error");
                rejectClose(error(waitingSeek ? "seek-close-timeout" : "prepare-close-timeout"));
            }, options.closeTimeout || options.prepareTimeout || 25000);
            return promise;
        }
        function nativeSettled(owner, operation) {
            if (nativeOwner[operation] !== owner) { return false; }
            if (owner.timer !== undefined) { clearTimeout(owner.timer); owner.timer = null; }
            nativeOwner[operation] = null;
            if (!closing) { return true; }
            if (nativeOwner.prepare || nativeOwner.seek) { return false; }
            var ownClose = closing;
            closing = null;
            if (ownClose.timer !== null) { clearTimeout(ownClose.timer); }
            try { closeNative(); ownClose.resolve(); }
            catch (failure) { ownClose.reject(failure); }
            return false;
        }
        function seekNative(target, success, failure) {
            if (nativeOwner.seek) { throw new Error("A seek is already in progress. Wait before seeking again."); }
            var owner = {};
            nativeOwner.seek = owner;
            stopClock();
            try {
                avplay.seekTo(target, function () {
                    if (nativeSettled(owner, "seek")) { success(); }
                }, function (cause) {
                    if (nativeSettled(owner, "seek")) { failure(cause); }
                });
            } catch (cause) {
                if (nativeSettled(owner, "seek")) { failure(cause); }
            }
            return owner;
        }
        // AVPlay accepts buffering parameters only in IDLE: after open and before prepare. buffer is
        // { play, resume } in seconds, with playBytes for a play value under a second (see
        // VemmPlayback.buffering); without one the TV decides. A refused play value falls back to 1 s.
        // Record both outcomes on every open: refusal of that fallback or the resume value leaves TV defaults.
        function setBuffering(buffer) {
            if (!buffer) { return; }
            delete buffer.fallback;
            function set(option, unit, amount) {
                if (typeof amount !== "number" || !isFinite(amount) || amount <= 0 ||
                        Math.floor(amount) !== amount || amount > 4294967295) { return false; }
                try { avplay.setBufferingParam(option, unit, amount); return true; } catch (failure) { return false; }
            }
            var validPlay = typeof buffer.play === "number" && isFinite(buffer.play) && buffer.play > 0;
            buffer.playApplied = validPlay && (buffer.play < 1 ?
                set("PLAYER_BUFFER_FOR_PLAY", "PLAYER_BUFFER_SIZE_IN_BYTE", buffer.playBytes) :
                set("PLAYER_BUFFER_FOR_PLAY", "PLAYER_BUFFER_SIZE_IN_SECOND", buffer.play));
            if (!buffer.playApplied && validPlay && buffer.play !== 1) {
                buffer.fallback = set("PLAYER_BUFFER_FOR_PLAY", "PLAYER_BUFFER_SIZE_IN_SECOND", 1);
                buffer.playApplied = buffer.fallback;
            }
            buffer.resumeApplied = set("PLAYER_BUFFER_FOR_RESUME", "PLAYER_BUFFER_SIZE_IN_SECOND", buffer.resume);
        }
        function stopClock() {
            if (clock !== null) { clearInterval(clock); clock = null; }
        }
        function applySubtitleOutput() {
            if (!subtitleOutput) { return; }
            if (subtitleOutput.enabled && subtitleOutput.index !== null) {
                avplay.setSelectTrack("TEXT", subtitleOutput.index);
            }
            avplay.setSilentSubtitle(!subtitleOutput.enabled);
        }
        // AVPlay's first time event comes about 0.5 s after its clock starts (2018 TV: the clock ran 33 ms after
        // play() on a direct MP4 and 250 ms after it on a conversion), and a pause before the clock runs throws.
        // So after play() the clock is read every 40 ms; its first rise is reported as that first time event.
        function watchClock() {
            stopClock();
            var ownGeneration = generation;
            var last = 0;
            var reads = 0;
            clock = setInterval(function () {
                reads += 1;
                if (ownGeneration !== generation || state !== "playing" || nativeOwner.prepare || nativeOwner.seek ||
                        reads > 75) { stopClock(); return; }
                var now = 0;
                try { now = Number(avplay.getCurrentTime()) || 0; } catch (failure) { stopClock(); return; }
                if (last > 0 && now > last) { listener.oncurrentplaytime(now); return; }
                last = now;
            }, 40);
        }
        // Runs after the screen has painted. On direct play the native seek holds the page for up to
        // ten seconds on a 2018 TV, so the new position and the spinner must be on screen first.
        function afterPaint(run) {
            if (typeof requestAnimationFrame !== "function") { setTimeout(run, 0); return; }
            var done = false;
            function once() { if (!done) { done = true; run(); } }
            requestAnimationFrame(function () { setTimeout(once, 0); });
            setTimeout(once, 100);
        }
        // mode.prebuffer prepares AVPlay at the offset (PREBUFFER_MODE) instead of at the start, so it never
        // fetches the opening; a TV that refuses it fails the open with code "avplay-prebuffer" (the caller
        // asks again without). The READY seek stays: it lands the resume where the TV ignores the mode.
        // mode.hold stops in READY without playing (a background start); play() then starts it.
        // mode.moving settles only once the picture moves (at most 3 s after play), for a reopen that stands in
        // for a seek: its spinner then covers the wait for the first frame. paused plays until the picture moves,
        // then pauses there (this TV refuses a pause sooner) and settles paused.
        function open(url, offset, paused, buffer, mode) {
            mode = mode || {};
            if (!avplay) { return Promise.reject(new Error("Samsung AVPlay is unavailable. Use an authorized Samsung TV runtime.")); }
            if (!/^https?:\/\//.test(url) || /[\r\n]/.test(url)) {
                return Promise.reject(new Error("The playback URL is invalid."));
            }
            var cleanup;
            try { cleanup = close(); }
            catch (failure) { return Promise.reject(failure); }
            var queuedGeneration = generation;
            function begin() {
                if (queuedGeneration !== generation) { throw new Error("Playback preparation was cancelled."); }
                // Ordinary sessions and focus preloads use different adapters over one native singleton.
                if (shared.owner && shared.owner !== nativeOwner) {
                    var previous;
                    try { previous = shared.owner.close(); }
                    catch (failure) { return Promise.reject(failure); }
                    return Promise.resolve(previous).then(begin);
                }
                return beginOpen(url, offset, paused, buffer, mode);
            }
            return cleanup ? Promise.resolve(cleanup).then(begin) : begin();
        }
        function beginOpen(url, offset, paused, buffer, mode) {
            shared.owner = nativeOwner;
            subtitleOutput = mode.subtitles || null;
            var ownGeneration = generation;
            transition("preparing");
            return new Promise(function (resolve, reject) {
                pending = reject;
                var moved = null;
                var ownPrepare = null;
                function failed(operation, cause) {
                    if (ownGeneration !== generation || !pending) { return; }
                    clearTimeout(timer);
                    timer = null;
                    stopClock();
                    pending = null;
                    generation += 1;
                    transition("error");
                    reject(error(operation, cause));
                }
                try {
                    avplay.open(url);
                    if (mode.prebuffer && offset > 0) {
                        try { avplay.setStreamingProperty("PREBUFFER_MODE", String(offset)); }
                        catch (failure) { failed("prebuffer", failure); return; }
                    }
                    setBuffering(buffer);
                    avplay.setDisplayRect(0, 0, 1920, 1080);
                    avplay.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX");
                    listener = {
                        onbufferingstart: function () {
                            if (ownGeneration === generation) { bufferChanged(true); }
                        },
                        onbufferingprogress: function (percent) {
                            if (ownGeneration === generation) { notify("buffer-progress", percent); }
                        },
                        onbufferingcomplete: function () {
                            if (ownGeneration === generation) { bufferChanged(false); }
                        },
                        oncurrentplaytime: function (time) {
                            if (ownGeneration === generation && typeof time === "number" && isFinite(time)) {
                                stopClock();
                                var previous = position;
                                position = Math.max(0, Math.round(time));
                                if (nativeOwner.prepare || nativeOwner.seek) { return; }
                                // Prepared at an offset, AVPlay reports no duration until it plays.
                                if (!duration) {
                                    try { duration = Math.max(0, Number(avplay.getDuration()) || 0); } catch (failure) { duration = 0; }
                                }
                                notify("time");
                                if (state === "playing" && position > previous) { bufferChanged(false); }
                                if (moved && state === "playing" && position > previous) { moved(); }
                            }
                        },
                        onsubtitlechange: function (length, text) {
                            if (ownGeneration === generation) { notify("subtitle", { text: String(text || ""), duration: length }); }
                        },
                        onstreamcompleted: function () {
                            if (ownGeneration === generation) {
                                generation += 1;
                                cancelPending();
                                if (pendingSeek) { pendingSeek(new Error("Seek cancelled.")); }
                                position = Math.max(position, duration);
                                transition("ended");
                                notify("ended");
                            }
                        },
                        onerror: function (type) {
                            if (ownGeneration !== generation) { return; }
                            if (pending) { failed("prepare", type); }
                            else {
                                generation += 1;
                                if (pendingSeek) { pendingSeek(new Error("Seek cancelled.")); }
                                var failure = error("stream", type);
                                transition("error"); notify("error", failure.message, failure.nativeCode, failure.code);
                            }
                        }
                    };
                    avplay.setListener(listener);
                    timer = setTimeout(function () { failed("prepare-timeout"); }, options.prepareTimeout || 25000);
                    ownPrepare = {};
                    nativeOwner.prepare = ownPrepare;
                    avplay.prepareAsync(function () {
                        if (!nativeSettled(ownPrepare, "prepare")) { return; }
                        if (ownGeneration !== generation || !pending) { return; }
                        clearTimeout(timer);
                        timer = null;
                        try {
                            duration = Math.max(0, Number(avplay.getDuration()) || 0);
                            transition("ready");
                            var resumeWait = options.resumeSeekTimeout || 8000;
                            function play(resumed, cause) {
                                if (ownGeneration !== generation || !pending) { return; }
                                // A held start cannot fix a missed resume after playing; it fails, and
                                // the caller starts again in the ordinary way.
                                if (mode.hold && !resumed) { failed("resume", cause); return; }
                                try {
                                    if (!mode.hold) { avplay.play(); applySubtitleOutput(); }
                                    // Prepared at the offset, AVPlay reports 0 until it plays.
                                    position = Math.max(resumed ? offset : 0, Math.round(Number(avplay.getCurrentTime()) || 0));
                                    clearTimeout(timer);
                                    timer = null;
                                    if (!mode.hold) { transition("playing"); watchClock(); }
                                    if ((mode.moving || paused) && !mode.hold) {
                                        moved = function () {
                                            if (ownGeneration !== generation || !pending) { return; }
                                            clearTimeout(timer);
                                            timer = null;
                                            moved = null;
                                            if (paused && state !== "paused") {
                                                try { avplay.pause(); }
                                                catch (failure) {
                                                    try { avplay.stop(); } catch (stopFailure) { failed("stop", stopFailure); return; }
                                                    failed("pause", failure);
                                                    return;
                                                }
                                                if (ownGeneration !== generation || !pending) { return; }
                                                transition("paused");
                                            }
                                            pending = null;
                                            resolve();
                                        };
                                        timer = setTimeout(function () {
                                            if (!moved) { return; }
                                            if (nativeOwner.seek) { failed("resume"); return; }
                                            moved();
                                        }, 3000);
                                    } else { pending = null; resolve(); }
                                } catch (failure) { failed("play", failure); return; }
                                if (!resumed) { seekWhilePlaying(); }
                            }
                            // Retry an acknowledged READY seek failure from PLAYING, never an unsettled seek.
                            function seekWhilePlaying() {
                                var done = false;
                                function lost(timedOut) {
                                    if (done || ownGeneration !== generation) { return; }
                                    done = true;
                                    if (!timedOut) { notify("resume-failed", offset); return; }
                                    if (pending) { failed("resume"); }
                                    else {
                                        var failure = error("resume");
                                        generation += 1;
                                        transition("error");
                                        notify("error", failure.message, failure.nativeCode, failure.code);
                                    }
                                }
                                var guard = null;
                                try {
                                    var ownResumeSeek = seekNative(offset, function () {
                                        clearTimeout(guard);
                                        if (done || ownGeneration !== generation) { return; }
                                        done = true;
                                        position = offset;
                                        notify("time");
                                        watchClock();
                                    }, function () {
                                        clearTimeout(guard);
                                        lost(false);
                                        if (ownGeneration === generation) { watchClock(); }
                                    });
                                } catch (failure) { lost(false); return; }
                                // Counted from the call's return: the native seek may block until it lands.
                                if (!done) {
                                    guard = setTimeout(function () { lost(true); }, resumeWait);
                                    ownResumeSeek.timer = guard;
                                }
                            }
                            if (offset > 0) {
                                var readySettled = false;
                                var settleReady = function (resumed, cause) {
                                    if (readySettled) { return; }
                                    readySettled = true;
                                    clearTimeout(timer);
                                    timer = null;
                                    play(resumed, cause);
                                };
                                try {
                                    seekNative(offset, function () { settleReady(true); }, function (cause) { settleReady(false, cause); });
                                } catch (failure) { settleReady(false, failure); }
                                if (!readySettled) {
                                    timer = setTimeout(function () {
                                        if (readySettled) { return; }
                                        readySettled = true;
                                        failed("resume");
                                    }, resumeWait);
                                }
                            } else { play(true); }
                        } catch (failure) { failed("prepare", failure); }
                    }, function (cause) {
                        if (nativeSettled(ownPrepare, "prepare")) { failed("prepare", cause); }
                    });
                } catch (failure) {
                    if (nativeOwner.prepare === ownPrepare) { nativeOwner.prepare = null; }
                    failed("open", failure);
                }
            });
        }
        function seek(target) {
            try { requireState(["playing", "paused", "ready"], "seek"); }
            catch (failure) { return Promise.reject(failure); }
            if (typeof target !== "number" || !isFinite(target)) { return Promise.reject(new Error("Invalid seek position.")); }
            if (pendingSeek || nativeOwner.seek) { return Promise.reject(new Error("A seek is already in progress. Wait before seeking again.")); }
            var ownGeneration = generation;
            target = Math.max(0, Math.min(duration || target, Math.round(target)));
            return new Promise(function (resolve, reject) {
                var settled = false;
                var timeout = null;
                function finish(failure, landed) {
                    if (settled) { return; }
                    // Promise cancellation or timeout does not settle a dispatched native seek.
                    settled = true;
                    clearTimeout(timeout);
                    pendingSeek = null;
                    if (failure) { reject(failure); }
                    else { resolve(landed); }
                }
                pendingSeek = finish;
                afterPaint(function () {
                    if (settled) { return; }
                    if (ownGeneration !== generation) { finish(new Error("Seek cancelled.")); return; }
                    try {
                        seekNative(target, function () {
                            if (settled) { return; }
                            if (ownGeneration !== generation) { finish(new Error("Seek cancelled.")); return; }
                            try {
                                position = Math.max(0, Math.round(Number(avplay.getCurrentTime()) || 0));
                                finish(null, position);
                                notify("time");
                            } catch (failure) { finish(error("seek", failure)); }
                        }, function (cause) {
                            finish(error("seek", cause));
                        });
                    } catch (failure) {
                        finish(error("seek", failure));
                        return;
                    }
                    // Counted from the call's return, so time the page spent blocked in it is not a timeout.
                    if (!settled) { timeout = setTimeout(function () { finish(error("seek-timeout")); }, options.seekTimeout || 10000); }
                });
            });
        }
        return {
            open: open, close: close, seek: seek,
            snapshot: function () { return { state: state, position: position, duration: duration }; },
            pause: function () {
                requireState(["playing"], "pause");
                try { avplay.pause(); transition("paused"); } catch (failure) { throw error("pause", failure); }
            },
            play: function () {
                requireState(["paused", "ready"], "play");
                try {
                    var held = state === "ready";
                    avplay.play();
                    if (held) { applySubtitleOutput(); }
                } catch (failure) { throw error("play", failure); }
                transition("playing");
                watchClock();
            },
            tracks: function () {
                requireState(["ready", "playing", "paused"], "list tracks");
                try { return avplay.getTotalTrackInfo(); } catch (failure) { throw error("tracks", failure); }
            },
            selectTrack: function (type, index) {
                requireState(["playing", "paused"], "change track");
                if (["AUDIO", "TEXT"].indexOf(type) === -1 || typeof index !== "number" || index < 0) {
                    throw new Error("Invalid playback track.");
                }
                var resume = state === "playing";
                try {
                    if (resume) { avplay.pause(); }
                    avplay.setSelectTrack(type, index);
                    if (resume) { avplay.play(); }
                } catch (failure) {
                    if (resume && avplay.getState() === "PAUSED") {
                        try { avplay.play(); } catch (resumeFailure) { transition("error"); }
                    }
                    throw error("track-selection", failure);
                }
            },
            subtitles: function (enabled) {
                requireState(["playing", "paused"], "change subtitles");
                try {
                    avplay.setSilentSubtitle(!enabled);
                    if (subtitleOutput) { subtitleOutput.enabled = !!enabled; }
                } catch (failure) { throw error("subtitles", failure); }
            },
            suspend: function () {
                requireState(["playing", "paused"], "suspend");
                try { avplay.suspend(); transition("suspended"); } catch (failure) { throw error("suspend", failure); }
            },
            restore: function () {
                requireState(["suspended"], "restore");
                try { avplay.restore(); transition("paused"); } catch (failure) { throw error("restore", failure); }
            }
        };
    }
    return { create: create, nativeErrorCode: nativeErrorCode, operationCode: operationCode };
}));
