"use strict";
var assert = require("assert");
var av = require("../../samsung/Vemm/js/avplay.js");

function fake() {
    var state = "NONE";
    var listener;
    var time = 0;
    var calls = [];
    return {
        calls: calls,
        getState: function () { return state; },
        open: function () { calls.push("open"); state = "IDLE"; },
        close: function () { calls.push("close"); state = "NONE"; },
        stop: function () { calls.push("stop"); state = "IDLE"; },
        setDisplayRect: function (x, y, width, height) { assert.strictEqual(width, 1920); assert.strictEqual(height, 1080); },
        setDisplayMethod: function (method) { assert.strictEqual(method, "PLAYER_DISPLAY_MODE_LETTER_BOX"); },
        setBufferingParam: function (option, unit, amount) { assert.strictEqual(state, "IDLE", "Buffering is only valid in IDLE"); calls.push(["buffer", option, unit, amount].join(":")); },
        setListener: function (value) { listener = value; },
        prepareAsync: function (success) { calls.push("prepareAsync"); state = "READY"; success(); },
        getDuration: function () { return 100000; },
        getCurrentTime: function () { return time; },
        seekTo: function (target, success) { time = Math.floor(target / 1000) * 1000; success(); },
        play: function () { calls.push("play"); state = "PLAYING"; },
        pause: function () { calls.push("pause"); state = "PAUSED"; },
        getTotalTrackInfo: function () { return [{ type: "AUDIO", index: 0 }]; },
        setSelectTrack: function (type, index) { calls.push(type + index); },
        setSilentSubtitle: function (silent) { calls.push("silent:" + silent); },
        send: function (type, value) { listener[type](value); }
    };
}

// The adapter calls the native seek after the screen has painted (a timer in Node).
function tick(ms) { return new Promise(function (done) { setTimeout(done, ms || 0); }); }
function blockFor(ms) { var until = Date.now() + ms; while (Date.now() < until) { /* the native call holds the page */ } }

async function run() {
    var native = fake();
    var events = [];
    var adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    assert.strictEqual(native.calls.length, 0, "Constructing the adapter must not play");
    await adapter.open("https://synthetic.invalid/stream", 5000, false, null,
        { subtitles: { enabled: false, index: null } });
    assert(native.calls.indexOf("silent:true") > native.calls.indexOf("play"),
        "Native captions are silenced as soon as the ordinary stream can accept the setting");
    assert.strictEqual(adapter.snapshot().state, "playing");
    assert.strictEqual(adapter.snapshot().position, 5000, "The first timeline must use the native resume position");
    adapter.pause();
    assert.strictEqual(adapter.snapshot().state, "paused");
    assert.strictEqual(await adapter.seek(12555), 12000, "Seek must report native landed time, not requested time");
    adapter.play();
    adapter.selectTrack("AUDIO", 0);
    native.send("onsubtitlechange", 1500);
    assert.strictEqual(adapter.tracks().length, 1);
    native.send("oncurrentplaytime", 30000);
    assert.strictEqual(adapter.snapshot().position, 30000);
    native.send("onstreamcompleted");
    assert.strictEqual(adapter.snapshot().state, "ended");
    assert.strictEqual(adapter.snapshot().position, 100000, "Native completion must report the full clip, not the last cached callback");
    adapter.close();
    assert.strictEqual(adapter.snapshot().state, "idle");
    await assert.rejects(adapter.seek(10), /Cannot seek/);
    await assert.rejects(av.create({}).open("https://synthetic.invalid"), /unavailable/);

    native = fake();
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/buffering", 0);
    native.send("onbufferingstart");
    native.send("onbufferingstart");
    native.send("oncurrentplaytime", 0);
    assert.deepStrictEqual(events.filter(function (event) { return event.type === "buffering"; }).map(function (event) {
        return event.detail;
    }), [true], "Duplicate fill callbacks and a non-advancing clock are not new transitions");
    native.send("oncurrentplaytime", 1000);
    native.send("onbufferingcomplete");
    native.send("onbufferingcomplete");
    native.send("onbufferingstart");
    adapter.pause();
    native.send("oncurrentplaytime", 1500);
    assert.deepStrictEqual(events.filter(function (event) { return event.type === "buffering"; }).map(function (event) {
        return event.detail;
    }), [true, false, true], "An advancing clock recovers a missed completion once, but not while paused");
    adapter.play();
    native.send("oncurrentplaytime", 2000);
    native.send("onbufferingcomplete");
    assert.deepStrictEqual(events.filter(function (event) { return event.type === "buffering"; }).map(function (event) {
        return event.detail;
    }), [true, false, true, false]);
    adapter.close();

    native = fake();
    var prepare;
    native.prepareAsync = function (success) { prepare = success; };
    adapter = av.create({ avplay: native });
    var pending = adapter.open("https://synthetic.invalid");
    var pendingClose = adapter.close();
    await assert.rejects(pending, /cancelled/);
    assert(!native.calls.includes("close") && !native.calls.includes("stop"),
        "Logical cancellation must not close an outstanding native prepare");
    prepare();
    await pendingClose;
    assert(!native.calls.includes("play"), "Stale prepare callback must not start playback");

    for (var settlement of ["success", "failure"]) {
        native = fake();
        var prepareNow = native.prepareAsync;
        var prepares = [];
        var listeners = [];
        var listen = native.setListener;
        native.setListener = function (value) { listeners.push(value); listen(value); };
        native.prepareAsync = function (success, failure) {
            prepares.push({ success: function () { prepareNow(success); },
                failure: function () { failure({ name: "PLAYER_ERROR_CONNECTION_FAILED" }); } });
        };
        var firstAdapter = av.create({ avplay: native });
        var secondAdapter = av.create({ avplay: native });
        var firstOpen = firstAdapter.open("https://synthetic.invalid/old", 0).catch(function () {});
        var pausedReplacement = settlement === "failure";
        var secondOpen = secondAdapter.open("https://synthetic.invalid/new", 0, pausedReplacement);
        assert.strictEqual(prepares.length, 1, "Two adapters over one AVPlay must share its prepare owner");
        assert.strictEqual(listeners.length, 1, "A waiting adapter must not steal the current native listener");
        assert(!native.calls.includes("close") && !native.calls.includes("stop"));
        prepares[0][settlement]();
        await tick();
        assert.strictEqual(prepares.length, 2, "Replacement opens only after actual native prepare settlement and cleanup");
        assert.strictEqual(native.calls.filter(function (call) { return call === "close"; }).length, 1);
        listeners[0].onerror("PLAYER_ERROR_CONNECTION_FAILED");
        prepares[1].success();
        if (pausedReplacement) { native.send("oncurrentplaytime", 1000); }
        await secondOpen;
        await firstOpen;
        assert.strictEqual(native.calls.filter(function (call) { return call === "play"; }).length, 1);
        firstAdapter.close();
        assert.strictEqual(secondAdapter.snapshot().state, pausedReplacement ? "paused" : "playing",
            "A cross-adapter replacement preserves pause intent, and a retired adapter cannot close it");
        assert.strictEqual(native.getState(), pausedReplacement ? "PAUSED" : "PLAYING");
        await secondAdapter.close();
    }

    native = fake();
    native.prepareAsync = function () {};
    firstAdapter = av.create({ avplay: native, closeTimeout: 5 });
    secondAdapter = av.create({ avplay: native, closeTimeout: 5 });
    firstOpen = firstAdapter.open("https://synthetic.invalid/lost", 0).catch(function () {});
    pendingClose = firstAdapter.close();
    secondOpen = secondAdapter.open("https://synthetic.invalid/new", 0);
    await assert.rejects(pendingClose, /prepare-close-timeout/);
    await assert.rejects(secondOpen, /prepare-close-timeout/);
    await firstOpen;
    assert.strictEqual(firstAdapter.snapshot().state, "error", "A lost callback retains unsafe native ownership visibly");
    assert.deepStrictEqual(native.calls, ["open"], "No forced native close or second open is safe after a lost callback");

    native = fake();
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid/stopped", 0);
    native.close = function () { throw new Error("Synthetic close refusal"); };
    assert.throws(function () { adapter.close(); }, /close/);
    assert.strictEqual(native.getState(), "IDLE", "Stop may succeed while native destruction is refused");
    assert.strictEqual(adapter.snapshot().state, "error", "Stopped IDLE must not be reported as destroyed/idle");
    secondAdapter = av.create({ avplay: native });
    await assert.rejects(secondAdapter.open("https://synthetic.invalid/blocked", 0), /close/);
    assert.strictEqual(native.calls.filter(function (call) { return call === "open"; }).length, 1);

    native = fake();
    prepareNow = native.prepareAsync;
    native.prepareAsync = function (success) { prepare = function () { prepareNow(success); }; };
    firstAdapter = av.create({ avplay: native });
    secondAdapter = av.create({ avplay: native });
    firstOpen = firstAdapter.open("https://synthetic.invalid/old", 0).catch(function () {});
    secondOpen = secondAdapter.open("https://synthetic.invalid/cancelled", 0);
    var cancelledReplacement = assert.rejects(secondOpen, /cancelled/);
    secondAdapter.close();
    prepare();
    await firstOpen;
    await cancelledReplacement;
    assert.strictEqual(native.calls.filter(function (call) { return call === "open"; }).length, 1,
        "Cancelling a queued adapter retires its intention without releasing the other adapter's cleanup");
    assert.strictEqual(native.getState(), "NONE");

    native = fake();
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid/refused", 0);
    native.close = function () {};
    assert.throws(function () { adapter.close(); }, /close/, "A close with no NONE readback is a visible cleanup failure");
    assert.strictEqual(adapter.snapshot().state, "error");

    native = fake();
    native.prepareAsync = function () {};
    adapter = av.create({ avplay: native, prepareTimeout: 5 });
    await assert.rejects(adapter.open("https://synthetic.invalid"), /prepare-timeout/);
    await assert.rejects(adapter.close(), /prepare-close-timeout/);

    var completeSeek;
    var seeking;
    for (var seekSettlement of ["success", "failure"]) {
        native = fake();
        adapter = av.create({ avplay: native });
        await adapter.open("https://synthetic.invalid", 0);
        var failSeek;
        completeSeek = undefined;
        native.seekTo = function (target, success, failure) { completeSeek = success; failSeek = failure; };
        seeking = adapter.seek(50000);
        var seekFailure = assert.rejects(seeking, /cancelled/);
        assert.strictEqual(completeSeek, undefined, "The native seek waits for the new position to be painted");
        await tick();
        assert.throws(function () { adapter.pause(); }, /seek.*progress/,
            "Pause cannot call native AVPlay during the outstanding asynchronous seek");
        assert.throws(function () { adapter.tracks(); }, /seek.*progress/);
        assert.throws(function () { adapter.subtitles(false); }, /seek.*progress/);
        var seekClose = adapter.close();
        await seekFailure;
        assert(!native.calls.includes("stop") && !native.calls.includes("close"),
            "Cancelling a JavaScript seek must not stop/close its still-outstanding native operation");
        assert.strictEqual(adapter.close(), seekClose, "Repeated close joins one retained seek cleanup");
        secondAdapter = av.create({ avplay: native });
        secondOpen = secondAdapter.open("https://synthetic.invalid/reentry", 0);
        assert.strictEqual(native.calls.filter(function (call) { return call === "open"; }).length, 1,
            "A different adapter cannot open over the outstanding native seek");
        if (seekSettlement === "success") { completeSeek(); } else { failSeek("PLAYER_ERROR_SEEK_FAILED"); }
        await seekClose;
        await secondOpen;
        assert.strictEqual(adapter.snapshot().position, 0, "Retired seek results do not restore the old playhead");
        var replacementState = secondAdapter.snapshot();
        completeSeek(); failSeek("PLAYER_ERROR_SEEK_FAILED");
        assert.deepStrictEqual(secondAdapter.snapshot(), replacementState, "Duplicate late callbacks cannot own the replacement");
        await secondAdapter.close();
    }

    native = fake();
    adapter = av.create({ avplay: native, seekTimeout: 5, closeTimeout: 5 });
    await adapter.open("https://synthetic.invalid/missing-seek", 0);
    native.seekTo = function (target, success) { completeSeek = success; };
    seeking = adapter.seek(50000);
    await assert.rejects(seeking, /seek-timeout/);
    await assert.rejects(adapter.seek(60000), /already/, "A logical timeout does not admit a second native seek");
    seekClose = adapter.close();
    await assert.rejects(seekClose, /seek-close-timeout/);
    secondAdapter = av.create({ avplay: native });
    await assert.rejects(secondAdapter.open("https://synthetic.invalid/blocked-seek", 0), /seek-close-timeout/);
    assert(!native.calls.includes("stop") && !native.calls.includes("close"),
        "A logical seek timeout cannot authorize forced native teardown");
    completeSeek();
    await tick();
    assert.strictEqual(native.getState(), "NONE", "Actual late settlement releases retained native cleanup safely");
    await secondAdapter.open("https://synthetic.invalid/explicit-retry", 0);
    await secondAdapter.close();

    for (var resumeSettlement of ["success", "failure"]) {
        native = fake();
        native.seekTo = function (target, success, failure) { completeSeek = success; failSeek = failure; };
        adapter = av.create({ avplay: native });
        var opening = adapter.open("https://synthetic.invalid/pending-ready-resume", 5000);
        var resumeCancelled = assert.rejects(opening, /cancelled/);
        seekClose = adapter.close();
        assert(!native.calls.includes("stop") && !native.calls.includes("close"),
            "READY resume seeking retains native ownership through Back too");
        if (resumeSettlement === "success") { completeSeek(); } else { failSeek("PLAYER_ERROR_SEEK_FAILED"); }
        await resumeCancelled;
        await seekClose;
        assert(!native.calls.includes("play"), "A retired READY resume callback must not start playback");
    }

    native = fake();
    adapter = av.create({ avplay: native, seekTimeout: 5 });
    await adapter.open("https://synthetic.invalid", 0);
    native.seekTo = function (target, success) { completeSeek = success; };
    seeking = adapter.seek(50000);
    var timeoutFailure = assert.rejects(seeking, /seek-timeout/);
    await assert.rejects(adapter.seek(10000), /already/);
    await tick();
    await timeoutFailure;
    completeSeek();
    assert.strictEqual(adapter.snapshot().position, 0, "A timed-out seek must not later mutate the playhead");
    adapter.close();
    // An actual READY seek error permits the supported PLAYING retry; silence does not.
    native = fake();
    var seeks = [];
    native.seekTo = function (target, success, failure) {
        seeks.push(native.getState());
        if (native.getState() === "PLAYING") { success(); } else { failure("PLAYER_ERROR_SEEK_FAILED"); }
    };
    adapter = av.create({ avplay: native, resumeSeekTimeout: 5 });
    await adapter.open("https://synthetic.invalid/stream", 6690000);
    assert.strictEqual(adapter.snapshot().state, "playing", "An acknowledged READY failure can retry after playback starts");
    assert.deepStrictEqual(seeks, ["READY", "PLAYING"], "The resume seek must be retried once playback has started");
    assert.strictEqual(native.getState(), "PLAYING");
    adapter.close();

    native = fake();
    native.seekTo = function (target, success) { completeSeek = success; };
    adapter = av.create({ avplay: native, resumeSeekTimeout: 5, closeTimeout: 5 });
    await assert.rejects(adapter.open("https://synthetic.invalid/missing-ready", 6690000), /resume/);
    assert(!native.calls.includes("play"), "Missing READY callback is not permission to play or issue another seek");
    await assert.rejects(adapter.close(), /seek-close-timeout/);
    assert(!native.calls.includes("stop") && !native.calls.includes("close"));
    completeSeek();
    await tick();
    assert.strictEqual(native.getState(), "NONE", "A late READY callback can finally release teardown");

    native = fake();
    native.seekTo = function (target, success, failure) {
        if (native.getState() === "READY") { failure("PLAYER_ERROR_SEEK_FAILED"); }
        else { completeSeek = success; }
    };
    events = [];
    adapter = av.create({ avplay: native, resumeSeekTimeout: 5, closeTimeout: 5,
        onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 6690000);
    assert.strictEqual(adapter.snapshot().state, "playing");
    await new Promise(function (done) { setTimeout(done, 30); });
    assert.strictEqual(adapter.snapshot().state, "error", "A missing PLAYING callback is a visible bounded failure");
    assert(events.some(function (event) { return event.type === "error" && event.code === "avplay-resume"; }));
    assert(!events.some(function (event) { return event.type === "resume-failed"; }),
        "An unsettled native seek must not claim playback resumed from the start");
    await assert.rejects(adapter.close(), /seek-close-timeout/);
    completeSeek();
    await tick();
    assert.strictEqual(native.getState(), "NONE");

    native = fake();
    native.seekTo = function (target, success, failure) { failure("PLAYER_ERROR_SEEK_FAILED"); };
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/acknowledged-resume-errors", 5000);
    assert(events.some(function (event) { return event.type === "resume-failed"; }),
        "Actual failed callbacks may retain the existing play-from-start fallback");
    await adapter.close();
    // On direct play a 2018 TV held the page inside seekTo for up to ten seconds, then the seek
    // landed; a timeout armed before the call fired as soon as the page was free again.
    native = fake();
    adapter = av.create({ avplay: native, seekTimeout: 20 });
    await adapter.open("https://synthetic.invalid", 0);
    native.seekTo = function (target, success) { blockFor(40); setTimeout(success, 5); };
    assert.strictEqual(await adapter.seek(50000), 0, "A seek that held the page and then landed is not a timeout");
    adapter.close();
    native = fake();
    var readySeekDone = null;
    native.seekTo = function (target, success) { blockFor(40); readySeekDone = success; setTimeout(success, 5); };
    events = [];
    adapter = av.create({ avplay: native, resumeSeekTimeout: 20, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 6690000);
    await tick(30);
    assert(readySeekDone && !events.some(function (event) { return event.type === "resume-failed"; }),
        "A resume seek that held the page and then landed is not lost");
    adapter.close();

    native = fake();
    adapter = av.create({ avplay: native });
    var configured = { play: 1, resume: 3 };
    await adapter.open("https://synthetic.invalid/stream", 0, false, configured);
    assert.deepStrictEqual(native.calls.slice(0, 4), ["open", "buffer:PLAYER_BUFFER_FOR_PLAY:PLAYER_BUFFER_SIZE_IN_SECOND:1",
        "buffer:PLAYER_BUFFER_FOR_RESUME:PLAYER_BUFFER_SIZE_IN_SECOND:3", "prepareAsync"],
        "Both buffers are set after open and before prepare, including values under 4 s");
    assert.strictEqual(configured.playApplied, true);
    assert.strictEqual(configured.resumeApplied, true);
    adapter.close();

    // Under a second the seconds unit cannot say it, so the play buffer goes in bytes.
    native = fake();
    adapter = av.create({ avplay: native });
    var tiny = { play: 0.5, resume: 1, playBytes: 506813 };
    await adapter.open("https://synthetic.invalid/stream", 0, false, tiny);
    assert.deepStrictEqual(native.calls.slice(1, 3), ["buffer:PLAYER_BUFFER_FOR_PLAY:PLAYER_BUFFER_SIZE_IN_BYTE:506813",
        "buffer:PLAYER_BUFFER_FOR_RESUME:PLAYER_BUFFER_SIZE_IN_SECOND:1"]);
    assert.strictEqual(tiny.fallback, undefined, "An accepted value needs no fallback");
    assert.strictEqual(tiny.playApplied, true, "The fractional setting's byte amount was accepted");
    adapter.close();
    // A refused value would leave the TV's own, much larger buffer: 1 s instead.
    [{ play: 0.5, resume: 1, playBytes: 506813 }, { play: 0.5, resume: 3, playBytes: 0 }, { play: 15, resume: 15 }].forEach(function (refused) {
        native = fake();
        var accept = native.setBufferingParam;
        native.setBufferingParam = function (option, unit, amount) {
            if (option === "PLAYER_BUFFER_FOR_PLAY" && amount !== 1) { throw new Error("rejected"); }
            accept(option, unit, amount);
        };
        adapter = av.create({ avplay: native });
        adapter.open("https://synthetic.invalid/stream", 0, false, refused);
        assert(native.calls.indexOf("buffer:PLAYER_BUFFER_FOR_PLAY:PLAYER_BUFFER_SIZE_IN_SECOND:1") !== -1,
            "A refused " + refused.play + " s play buffer falls back to 1 s");
        assert.strictEqual(refused.fallback, true, "and records that for the stats");
        adapter.close();
    });

    for (var skipped of [null, undefined, {}, { play: 0, resume: "8" }]) {
        native = fake();
        adapter = av.create({ avplay: native });
        await adapter.open("https://synthetic.invalid/stream", 0, false, skipped);
        assert(!native.calls.some(function (call) { return /^buffer/.test(call); }), "No buffer call for " + JSON.stringify(skipped));
        adapter.close();
    }

    native = fake();
    native.setBufferingParam = function () { throw new Error("unsupported"); };
    adapter = av.create({ avplay: native });
    var refusedBuffer = { play: 15, resume: 15 };
    await adapter.open("https://synthetic.invalid/stream", 0, false, refusedBuffer);
    assert.strictEqual(adapter.snapshot().state, "playing", "An unsupported buffering API must not break playback");
    assert.strictEqual(refusedBuffer.playApplied, false, "A rejected fallback must not report the requested play buffer as applied");
    assert.strictEqual(refusedBuffer.resumeApplied, false, "Resume-buffer refusal must be visible separately");
    adapter.close();

    native = fake();
    var acceptBuffer = native.setBufferingParam;
    native.setBufferingParam = function (option, unit, amount) {
        if (option === "PLAYER_BUFFER_FOR_RESUME") { throw new Error("rejected"); }
        acceptBuffer(option, unit, amount);
    };
    adapter = av.create({ avplay: native });
    configured = { play: 1, resume: 3 };
    await adapter.open("https://synthetic.invalid/stream", 0, false, configured);
    assert.strictEqual(configured.playApplied, true);
    assert.strictEqual(configured.resumeApplied, false, "An accepted play buffer does not imply an accepted resume buffer");
    adapter.close();

    native = fake();
    acceptBuffer = native.setBufferingParam;
    var rejectSmallBuffer = true;
    native.setBufferingParam = function (option, unit, amount) {
        if (rejectSmallBuffer && option === "PLAYER_BUFFER_FOR_PLAY" && amount !== 1) { throw new Error("rejected"); }
        acceptBuffer(option, unit, amount);
    };
    adapter = av.create({ avplay: native });
    configured = { play: 0.5, resume: 1, playBytes: 506813 };
    await adapter.open("https://synthetic.invalid/stream", 0, false, configured);
    assert.strictEqual(configured.fallback, true);
    rejectSmallBuffer = false;
    await adapter.open("https://synthetic.invalid/stream", 0, false, configured);
    assert.strictEqual(configured.fallback, undefined, "A reopened buffer cannot retain a previous attempt's fallback");
    assert.strictEqual(configured.playApplied, true);
    adapter.close();

    for (var invalidBuffer of [Infinity, NaN, -1, "8", 4294967296, 1.5]) {
        native = fake();
        adapter = av.create({ avplay: native });
        configured = { play: invalidBuffer, resume: invalidBuffer };
        await adapter.open("https://synthetic.invalid/stream", 0, false, configured);
        assert(!native.calls.some(function (call) {
            return /^buffer/.test(call) && call !== "buffer:PLAYER_BUFFER_FOR_PLAY:PLAYER_BUFFER_SIZE_IN_SECOND:1";
        }), "Invalid values must never reach the unsigned-integer native buffer API");
        assert.strictEqual(configured.resumeApplied, false);
        adapter.close();
    }
    // A resume prepares at the offset (PREBUFFER_MODE, set in IDLE before prepare); a background start holds in READY.
    native = fake();
    native.setStreamingProperty = function (name, value) {
        assert.strictEqual(native.getState(), "IDLE", "The mode is set before prepare");
        native.calls.push(name + "=" + value);
    };
    native.getDuration = function () { return native.getState() === "PLAYING" ? 100000 : 0; };
    native.seekTo = function (target, success) { success(); };
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid/stream", 45000, false, null,
        { prebuffer: true, hold: true, subtitles: { enabled: false, index: null } });
    assert.deepStrictEqual(native.calls.slice(0, 3), ["open", "PREBUFFER_MODE=45000", "prepareAsync"]);
    assert(!native.calls.includes("play"), "A held start does not play");
    assert.deepStrictEqual(adapter.snapshot(), { state: "ready", position: 45000, duration: 0 },
        "It reports the resume point, not the 0 AVPlay reports before playing");
    adapter.play();
    assert(native.calls.includes("silent:true"), "Activating a held stream must also apply native subtitle ownership");
    assert.strictEqual(adapter.snapshot().state, "playing", "play() starts the held stream");
    native.send("oncurrentplaytime", 45500);
    assert.strictEqual(adapter.snapshot().duration, 100000, "The duration is read once AVPlay has one");
    adapter.close();
    native = fake();
    native.setStreamingProperty = function () { throw new Error("unsupported"); };
    adapter = av.create({ avplay: native });
    await assert.rejects(adapter.open("https://synthetic.invalid/stream", 45000, false, null, { prebuffer: true }),
        function (error) { return error.code === "avplay-prebuffer"; }, "A refused mode fails the open with its own code");
    assert(!native.calls.includes("prepareAsync"));
    adapter.close();
    assert.strictEqual(native.getState(), "NONE", "and the player still closes");
    native = fake();
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid/stream", 0, false, null, { prebuffer: true });
    assert.strictEqual(adapter.snapshot().state, "playing", "A start from the beginning sets no mode");
    adapter.close();
    native = fake();
    native.setStreamingProperty = function () {};
    native.seekTo = function (target, success) { success(); };
    adapter = av.create({ avplay: native });
    var settled = false;
    var reopening = adapter.open("https://synthetic.invalid/stream", 90000, false, null, { prebuffer: true, moving: true })
        .then(function () { settled = true; });
    await tick();
    assert(native.calls.includes("play") && !settled, "A reopen standing in for a seek plays, but settles only when the picture moves");
    native.send("oncurrentplaytime", 90000);
    await tick();
    assert.strictEqual(settled, false, "A stationary resume clock is not startup movement");
    native.send("oncurrentplaytime", 89000);
    await tick();
    assert.strictEqual(settled, false, "A backward clock correction is not startup movement");
    native.send("oncurrentplaytime", 90500);
    await reopening;
    assert.strictEqual(adapter.snapshot().position, 90500);
    adapter.close();
    native = fake();
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid/stream", 0, false, null,
        { subtitles: { enabled: true, index: 7 } });
    assert(native.calls.includes("TEXT7") && native.calls.includes("silent:false"),
        "A replacement restores the actual explicit device index before accepting its captions");
    adapter.close();
    native = fake();
    native.setStreamingProperty = function () {};
    native.seekTo = function (target, success, failure) { failure(); };
    adapter = av.create({ avplay: native });
    await assert.rejects(adapter.open("https://synthetic.invalid/stream", 45000, false, null, { prebuffer: true, hold: true }), /resume/,
        "A held start whose resume seek fails cannot retry while playing, so it fails");
    assert(!native.calls.includes("play"));
    adapter.close();

    native = fake();
    native.setStreamingProperty = function () {};
    adapter = av.create({ avplay: native });
    var waitingPause = adapter.open("https://synthetic.invalid/stream", 45000, true, null, { prebuffer: true });
    await tick();
    native.send("oncurrentplaytime", 45000);
    await tick();
    assert(!native.calls.includes("pause"), "A paused startup must not pause on a stationary first callback");
    native.send("oncurrentplaytime", 45500);
    await waitingPause;
    assert.strictEqual(native.calls.filter(function (call) { return call === "pause"; }).length, 1);
    adapter.close();

    // A 2018 TV starts its clock 30-250 ms after play(), throws on a pause before that, and sends its first time
    // event only 0.5 s into playback.
    function clocked() {
        var native = fake();
        var playedAt = 0;
        var play = native.play;
        var pause = native.pause;
        native.play = function () { play(); playedAt = Date.now(); };
        native.getCurrentTime = function () { return playedAt && Date.now() - playedAt >= 30 ? 45000 + Date.now() - playedAt - 30 : 0; };
        native.pause = function () {
            if (Date.now() - playedAt < 30) { native.calls.push("refused pause"); throw new Error("PLAYER_ERROR_INVALID_STATE"); }
            pause();
            playedAt = 0;
        };
        native.setStreamingProperty = function () {};
        native.seekTo = function (target, success) { success(); };
        return native;
    }
    native = clocked();
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    var startedAt = Date.now();
    await adapter.open("https://synthetic.invalid/stream", 45000, true, null, { prebuffer: true });
    assert.deepStrictEqual(native.calls.filter(function (call) { return /play|pause/.test(call); }), ["play", "pause"],
        "A paused start plays and pauses only once the clock runs, never right after play()");
    assert.strictEqual(adapter.snapshot().state, "paused", "and settles paused");
    assert(adapter.snapshot().position > 45000, "at the first frame");
    assert(Date.now() - startedAt < 400, "well before AVPlay's first time event");
    adapter.close();

    native = clocked();
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 0);
    assert(!events.some(function (event) { return event.type === "time"; }), "Nothing moves at play()");
    await tick(200);
    var first = events.filter(function (event) { return event.type === "time"; });
    assert.strictEqual(first.length, 1, "The clock's first rise is reported once, as a time event");
    assert(first[0].position > 45000);
    adapter.pause();
    await tick(100);
    assert.strictEqual(events.filter(function (event) { return event.type === "time"; }).length, 1, "and the clock is read no longer");
    adapter.close();

    native = clocked();
    native.pause = function () { native.calls.push("refused pause"); throw new Error("PLAYER_ERROR_INVALID_STATE"); };
    adapter = av.create({ avplay: native });
    await assert.rejects(adapter.open("https://synthetic.invalid/stream", 45000, true, null, { prebuffer: true }),
        function (failure) { return failure.code === "avplay-pause"; },
        "A refused paused replacement must fail explicitly, not resolve playing");
    assert.strictEqual(adapter.snapshot().state, "error");
    assert.strictEqual(native.getState(), "IDLE", "A failed paused replacement must stop unintended native playback");
    adapter.close();

    native = fake();
    native.pause = function () { native.calls.push("refused pause"); throw new Error("PLAYER_ERROR_INVALID_STATE"); };
    adapter = av.create({ avplay: native });
    await assert.rejects(adapter.open("https://synthetic.invalid/stream", 0, true),
        function (failure) { return failure.code === "avplay-pause"; },
        "The bounded movement deadline must also reject a refused pause");
    assert.strictEqual(native.calls.filter(function (call) { return call === "refused pause"; }).length, 1,
        "A pause refusal must not start an unbounded retry");
    assert.strictEqual(native.getState(), "IDLE");
    adapter.close();

    native = fake();
    var oldListener;
    var setListener = native.setListener;
    native.setListener = function (value) { oldListener = oldListener || value; setListener(value); };
    adapter = av.create({ avplay: native });
    var pausedOpening = adapter.open("https://synthetic.invalid/old", 0, true);
    var replacedPause = assert.rejects(pausedOpening, /cancelled/);
    await adapter.open("https://synthetic.invalid/new", 0);
    oldListener.oncurrentplaytime(1000);
    await replacedPause;
    assert.strictEqual(adapter.snapshot().state, "playing", "A cancelled paused open cannot pause its replacement");
    assert(!native.calls.includes("pause"));
    adapter.close();

    native = fake();
    native.pause = function () { throw new Error("PLAYER_ERROR_INVALID_STATE"); };
    native.stop = function () { throw new Error("Synthetic stop refusal"); };
    adapter = av.create({ avplay: native });
    pausedOpening = adapter.open("https://synthetic.invalid/stream", 0, true);
    var stopRefused = assert.rejects(pausedOpening, function (failure) { return failure.code === "avplay-stop"; },
        "A native stop refusal must remain an explicit actionable failure");
    native.send("oncurrentplaytime", 1000);
    await stopRefused;
    native.stop = function () { native.close(); };
    adapter.close();
    // A stream error after the start tells why (the native error name) and keeps the last position for a reopen.
    native = fake();
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 0);
    native.send("oncurrentplaytime", 61000);
    native.send("onerror", "PLAYER_ERROR_CONNECTION_FAILED");
    var failure = events.filter(function (event) { return event.type === "error"; })[0];
    assert(failure, "A stream error is reported");
    assert.strictEqual(failure.reason, "PLAYER_ERROR_CONNECTION_FAILED", "with the native error name");
    assert.strictEqual(failure.position, 61000, "and the position it had reached");
    assert.strictEqual(adapter.snapshot().state, "error");
    adapter.close();

    // A failed open says why when AVPlay does: a lost connection can be waited out, an unsupported file cannot.
    native = fake();
    native.prepareAsync = function (success, failure) { failure({ name: "PLAYER_ERROR_CONNECTION_FAILED" }); };
    adapter = av.create({ avplay: native });
    await assert.rejects(adapter.open("https://synthetic.invalid/stream", 0),
        function (failure) { return failure.code === "avplay-prepare" && failure.reason === "PLAYER_ERROR_CONNECTION_FAILED"; });
    native = fake();
    native.prepareAsync = function () { setTimeout(function () { native.send("onerror", "PLAYER_ERROR_NOT_SUPPORTED_FILE"); }, 0); };
    adapter = av.create({ avplay: native });
    await assert.rejects(adapter.open("https://synthetic.invalid/stream", 0),
        function (failure) { return failure.code === "avplay-prepare" && failure.reason === "PLAYER_ERROR_NOT_SUPPORTED_FILE"; });
    console.log("Tizen AVPlay state/cancellation/seek tests: passed");
}
run().catch(function (error) { console.error(error); process.exitCode = 1; });
