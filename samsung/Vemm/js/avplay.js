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
    function nativeErrorCode(value) {
        var name = typeof value === "string" ? value : value && typeof value.name === "string" ? value.name : "";
        return nativeErrors.indexOf(name) !== -1 ? name : "";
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
        var prepareOwner = null;
        var closing = null;
        var buffering = false;

        function notify(type, detail, nativeCode) {
            var event = { type: type, state: state, position: position, duration: duration, detail: detail };
            if (nativeCode) { event.nativeCode = nativeCode; }
            emit(event);
        }
        function transition(next) { state = next; notify("state"); }
        function setBuffering(active) {
            if (buffering === active) { return; }
            buffering = active;
            notify("buffering", active);
        }
        function error(operation, cause) {
            var failure = new Error("Samsung playback failed during " + operation + ". Stop and retry this title.");
            failure.code = "avplay-" + operation;
            var nativeCode = nativeErrorCode(cause);
            if (nativeCode) { failure.nativeCode = nativeCode; }
            return failure;
        }
        function requireState(allowed, operation) {
            if (!avplay) { throw new Error("Samsung AVPlay is not available in this runtime."); }
            if (allowed.indexOf(state) === -1) { throw new Error("Cannot " + operation + " while playback is " + state + "."); }
        }
        function cancelPending() {
            if (timer !== null) { clearTimeout(timer); timer = null; }
            if (pending) { var reject = pending; pending = null; reject(new Error("Playback preparation was cancelled.")); }
        }
        function closeNative() {
            if (avplay && state !== "idle") {
                try {
                    var nativeState = avplay.getState();
                    if (nativeState !== "NONE") { avplay.stop(); }
                    avplay.close();
                } catch (failure) {
                    // IDLE is stopped and can accept open(), even if this TV refused close().
                    try { nativeState = avplay.getState(); }
                    catch (stateFailure) { transition("error"); throw error("close"); }
                    if (nativeState === "IDLE") {
                        position = 0;
                        duration = 0;
                        buffering = false;
                        transition("idle");
                        throw error("close-stopped");
                    }
                    transition("error");
                    throw error("close");
                }
            }
            position = 0;
            duration = 0;
            buffering = false;
            transition("idle");
        }
        function close() {
            generation += 1;
            if (closing) { return closing.promise; }
            cancelPending();
            if (pendingSeek) { pendingSeek(new Error("Seek cancelled.")); }
            if (!prepareOwner) { closeNative(); return; }
            // Retire callbacks immediately, but never stop/close a native prepare in flight.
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
                ownClose.reject(error("prepare-close-timeout"));
            }, options.prepareTimeout || 25000);
            return promise;
        }
        function prepared(owner) {
            if (prepareOwner !== owner) { return false; }
            prepareOwner = null;
            if (!closing) { return true; }
            var ownClose = closing;
            closing = null;
            if (ownClose.timer !== null) { clearTimeout(ownClose.timer); }
            try { closeNative(); ownClose.resolve(); }
            catch (failure) { ownClose.reject(failure); }
            return false;
        }
        function open(url, offset, paused) {
            if (!avplay) { return Promise.reject(new Error("Samsung AVPlay is unavailable. Use an authorized Samsung TV runtime.")); }
            var closingNative = close();
            if (closingNative) {
                var queuedGeneration = generation;
                return closingNative.then(function () {
                    if (queuedGeneration !== generation) { throw new Error("Playback preparation was cancelled."); }
                    return open(url, offset, paused);
                });
            }
            if (!/^https?:\/\//.test(url) || /[\r\n]/.test(url)) {
                return Promise.reject(new Error("The playback URL is invalid."));
            }
            var ownGeneration = generation;
            transition("preparing");
            return new Promise(function (resolve, reject) {
                pending = reject;
                var ownPrepare = null;
                function failed(operation, cause) {
                    if (ownGeneration !== generation || !pending) { return; }
                    clearTimeout(timer);
                    timer = null;
                    pending = null;
                    generation += 1;
                    transition("error");
                    reject(error(operation, cause));
                }
                try {
                    avplay.open(url);
                    avplay.setDisplayRect(0, 0, 1920, 1080);
                    avplay.setDisplayMethod("PLAYER_DISPLAY_MODE_LETTER_BOX");
                    avplay.setListener({
                        onbufferingstart: function () {
                            if (ownGeneration === generation) { setBuffering(true); }
                        },
                        onbufferingprogress: function (percent) {
                            if (ownGeneration === generation) { notify("buffer-progress", percent); }
                        },
                        onbufferingcomplete: function () {
                            if (ownGeneration === generation) { setBuffering(false); }
                        },
                        oncurrentplaytime: function (time) {
                            if (ownGeneration === generation && typeof time === "number" && isFinite(time)) {
                                var previous = position;
                                position = Math.max(0, Math.round(time));
                                notify("time");
                                if (state === "playing" && position > previous) { setBuffering(false); }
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
                        onerror: function (cause) {
                            if (ownGeneration !== generation) { return; }
                            if (pending) { failed("prepare", cause); }
                            else {
                                generation += 1;
                                if (pendingSeek) { pendingSeek(new Error("Seek cancelled.")); }
                                var failure = error("stream", cause);
                                transition("error"); notify("error", failure.message, failure.nativeCode);
                            }
                        }
                    });
                    timer = setTimeout(function () { failed("prepare-timeout"); }, options.prepareTimeout || 25000);
                    ownPrepare = {};
                    prepareOwner = ownPrepare;
                    avplay.prepareAsync(function () {
                        if (!prepared(ownPrepare)) { return; }
                        if (ownGeneration !== generation || !pending) { return; }
                        try {
                            duration = Math.max(0, Number(avplay.getDuration()) || 0);
                            transition("ready");
                            var resumeWait = options.resumeSeekTimeout || 8000;
                            function play(resumed) {
                                if (ownGeneration !== generation || !pending) { return; }
                                try {
                                    avplay.play();
                                    if (paused) { avplay.pause(); }
                                    position = Math.max(0, Math.round(Number(avplay.getCurrentTime()) || 0));
                                    clearTimeout(timer);
                                    timer = null;
                                    pending = null;
                                    transition(paused ? "paused" : "playing");
                                    resolve();
                                } catch (failure) { failed("play", failure); return; }
                                if (!resumed) { seekWhilePlaying(); }
                            }
                            // A READY-state seek is unreliable for HLS on Tizen: on a UE55MU6172 it never
                            // called back. Retry the resume from PLAYING, which Samsung documents as safe.
                            function seekWhilePlaying() {
                                var done = false;
                                function lost() {
                                    if (done || ownGeneration !== generation) { return; }
                                    done = true;
                                    notify("resume-failed", offset);
                                }
                                var guard = setTimeout(lost, resumeWait);
                                try {
                                    avplay.seekTo(offset, function () {
                                        if (done || ownGeneration !== generation) { return; }
                                        done = true;
                                        clearTimeout(guard);
                                        position = offset;
                                        notify("time");
                                    }, function () { clearTimeout(guard); lost(); });
                                } catch (failure) { clearTimeout(guard); lost(); }
                            }
                            if (offset > 0) {
                                var readySettled = false;
                                var readyGuard = setTimeout(function () {
                                    if (readySettled) { return; }
                                    readySettled = true;
                                    play(false);
                                }, resumeWait);
                                var settleReady = function (resumed) {
                                    if (readySettled) { return; }
                                    readySettled = true;
                                    clearTimeout(readyGuard);
                                    play(resumed);
                                };
                                try {
                                    avplay.seekTo(offset, function () { settleReady(true); }, function () { settleReady(false); });
                                } catch (failure) { settleReady(false); }
                            } else { play(true); }
                        } catch (failure) { failed("prepare", failure); }
                    }, function (cause) {
                        if (prepared(ownPrepare)) { failed("prepare", cause); }
                    });
                } catch (failure) {
                    if (prepareOwner === ownPrepare) { prepareOwner = null; }
                    failed("open", failure);
                }
            });
        }
        function seek(target) {
            try { requireState(["playing", "paused", "ready"], "seek"); }
            catch (failure) { return Promise.reject(failure); }
            if (typeof target !== "number" || !isFinite(target)) { return Promise.reject(new Error("Invalid seek position.")); }
            if (pendingSeek) { return Promise.reject(new Error("A seek is already in progress. Wait before seeking again.")); }
            var ownGeneration = generation;
            target = Math.max(0, Math.min(duration || target, Math.round(target)));
            return new Promise(function (resolve, reject) {
                var settled = false;
                var timeout = setTimeout(function () { finish(error("seek-timeout")); }, options.seekTimeout || 10000);
                function finish(failure, landed) {
                    if (settled) { return; }
                    settled = true;
                    clearTimeout(timeout);
                    pendingSeek = null;
                    if (failure) { reject(failure); }
                    else { resolve(landed); }
                }
                pendingSeek = finish;
                try {
                    avplay.seekTo(target, function () {
                        if (settled) { return; }
                        if (ownGeneration !== generation) { finish(new Error("Seek cancelled.")); return; }
                        try {
                            position = Math.max(0, Math.round(Number(avplay.getCurrentTime()) || 0));
                            finish(null, position);
                            notify("time");
                        } catch (failure) { finish(error("seek")); }
                    }, function () { finish(error("seek")); });
                } catch (failure) { finish(error("seek")); }
            });
        }
        return {
            open: open, close: close, seek: seek,
            snapshot: function () { return { state: state, position: position, duration: duration }; },
            pause: function () {
                requireState(["playing"], "pause");
                try { avplay.pause(); transition("paused"); } catch (failure) { throw error("pause"); }
            },
            play: function () {
                requireState(["paused", "ready"], "play");
                try { avplay.play(); transition("playing"); } catch (failure) { throw error("play"); }
            },
            tracks: function () {
                requireState(["ready", "playing", "paused"], "list tracks");
                try { return avplay.getTotalTrackInfo(); } catch (failure) { throw error("tracks"); }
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
                    throw error("track-selection");
                }
            },
            subtitles: function (enabled) {
                requireState(["playing", "paused"], "change subtitles");
                try { avplay.setSilentSubtitle(!enabled); } catch (failure) { throw error("subtitles"); }
            },
            suspend: function () {
                requireState(["playing", "paused"], "suspend");
                try { avplay.suspend(); transition("suspended"); } catch (failure) { throw error("suspend"); }
            },
            restore: function () {
                requireState(["suspended"], "restore");
                try { avplay.restore(); transition("paused"); } catch (failure) { throw error("restore"); }
            }
        };
    }
    return { create: create, nativeErrorCode: nativeErrorCode };
}));
