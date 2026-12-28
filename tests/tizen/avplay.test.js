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
        setListener: function (value) { listener = value; },
        prepareAsync: function (success) { state = "READY"; success(); },
        getDuration: function () { return 100000; },
        getCurrentTime: function () { return time; },
        seekTo: function (target, success) { time = Math.floor(target / 1000) * 1000; success(); },
        play: function () { calls.push("play"); state = "PLAYING"; },
        pause: function () { calls.push("pause"); state = "PAUSED"; },
        getTotalTrackInfo: function () { return [{ type: "AUDIO", index: 0 }]; },
        setSelectTrack: function (type, index) { calls.push(type + index); },
        setSilentSubtitle: function () {},
        send: function (type, value) { listener[type](value); }
    };
}

async function run() {
    var native = fake();
    var events = [];
    var adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    assert.strictEqual(native.calls.length, 0, "Constructing the adapter must not play");
    await adapter.open("https://synthetic.invalid/stream", 5000);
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
    var prepare;
    var preparingNative = false;
    var nativeClose = native.close;
    native.prepareAsync = function (success) {
        preparingNative = true;
        prepare = function () { preparingNative = false; success(); };
    };
    native.close = function () {
        assert.strictEqual(preparingNative, false, "Native close must wait until prepareAsync settles");
        nativeClose();
    };
    adapter = av.create({ avplay: native });
    var pending = adapter.open("https://synthetic.invalid");
    var cancelledPrepare = assert.rejects(pending, /cancelled/);
    var closing = adapter.close();
    assert.strictEqual(adapter.snapshot().state, "closing");
    assert(!native.calls.includes("close"), "Back must cancel logical preparation without native teardown in flight");
    await cancelledPrepare;
    prepare();
    await closing;
    assert.strictEqual(adapter.snapshot().state, "idle");
    assert(!native.calls.includes("play"), "Stale prepare callback must not start playback");

    native = fake();
    var prepares = [];
    native.prepareAsync = function (success) { prepares.push(success); };
    adapter = av.create({ avplay: native });
    var oldOpen = adapter.open("https://synthetic.invalid/old", 0);
    var oldCancelled = assert.rejects(oldOpen, /cancelled/);
    var firstReplacement = adapter.open("https://synthetic.invalid/first", 0);
    var firstCancelled = assert.rejects(firstReplacement, /cancelled/);
    var latestReplacement = adapter.open("https://synthetic.invalid/latest", 0);
    assert.strictEqual(prepares.length, 1, "Multiple replacement requests cannot overlap the native prepare");
    prepares[0]();
    for (var replacementTick = 0; replacementTick < 8; replacementTick += 1) { await Promise.resolve(); }
    assert.strictEqual(prepares.length, 2, "Only the latest queued replacement may open");
    prepares[1]();
    await latestReplacement;
    await oldCancelled;
    await firstCancelled;
    adapter.close();

    native = fake();
    prepares = [];
    native.prepareAsync = function (success) { prepares.push(success); };
    adapter = av.create({ avplay: native });
    oldOpen = adapter.open("https://synthetic.invalid/old", 0);
    oldCancelled = assert.rejects(oldOpen, /cancelled/);
    var queuedOpen = adapter.open("https://synthetic.invalid/cancelled", 0);
    var queuedCancelled = assert.rejects(queuedOpen, /cancelled/);
    closing = adapter.close();
    prepares[0]();
    await closing;
    await oldCancelled;
    await queuedCancelled;
    assert.strictEqual(prepares.length, 1, "Back must cancel a replacement waiting on native teardown");
    assert.strictEqual(adapter.snapshot().state, "idle");

    native = fake();
    var failPrepare;
    native.prepareAsync = function (success, failure) { failPrepare = failure; };
    adapter = av.create({ avplay: native, prepareTimeout: 5 });
    await assert.rejects(adapter.open("https://synthetic.invalid"), /prepare-timeout/);
    await assert.rejects(adapter.close(), /prepare-close-timeout/);
    assert(!native.calls.includes("close"), "A lost prepare callback must not authorize native close");
    failPrepare();
    assert.strictEqual(adapter.snapshot().state, "idle", "Late native settlement releases the retained prepare owner");

    native = fake();
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid", 0);
    native.getState = function () { return "IDLE"; };
    native.close = function () { throw new Error("Synthetic IDLE close refusal"); };
    assert.throws(function () { adapter.close(); }, function (failure) { return failure.code === "avplay-close-stopped"; },
        "An observed stopped native player can be left, but unconfirmed close must still be reported");
    assert(native.calls.includes("stop"), "Completion in IDLE still needs the documented stop operation");
    assert.strictEqual(adapter.snapshot().state, "idle");

    native = fake();
    adapter = av.create({ avplay: native });
    await adapter.open("https://synthetic.invalid", 0);
    var completeSeek;
    native.seekTo = function (target, success) { completeSeek = success; };
    var seeking = adapter.seek(50000);
    var seekFailure = assert.rejects(seeking, /cancelled/);
    adapter.close();
    completeSeek();
    await seekFailure;
    assert.strictEqual(adapter.snapshot().position, 0, "An old seek callback must not change a closed player");

    native = fake();
    adapter = av.create({ avplay: native, seekTimeout: 5 });
    await adapter.open("https://synthetic.invalid", 0);
    native.seekTo = function (target, success) { completeSeek = success; };
    seeking = adapter.seek(50000);
    var timeoutFailure = assert.rejects(seeking, /seek-timeout/);
    await assert.rejects(adapter.seek(10000), /already/);
    await timeoutFailure;
    completeSeek();
    assert.strictEqual(adapter.snapshot().position, 0, "A timed-out seek must not later mutate the playhead");
    adapter.close();
    // Tizen 3.0 (UE55MU6172): reopening a transcode at 6690 s after an audio switch left AVPlay
    // READY forever, because a READY-state seekTo on HLS never called back.
    native = fake();
    var seeks = [];
    native.seekTo = function (target, success) {
        seeks.push(native.getState());
        if (native.getState() === "PLAYING") { success(); }
    };
    adapter = av.create({ avplay: native, resumeSeekTimeout: 5 });
    await adapter.open("https://synthetic.invalid/stream", 6690000);
    assert.strictEqual(adapter.snapshot().state, "playing", "A silent READY seek must not strand the player in READY");
    assert.deepStrictEqual(seeks, ["READY", "PLAYING"], "The resume seek must be retried once playback has started");
    assert.strictEqual(native.getState(), "PLAYING");
    adapter.close();

    native = fake();
    native.seekTo = function () {};
    events = [];
    adapter = av.create({ avplay: native, resumeSeekTimeout: 5, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 6690000);
    assert.strictEqual(adapter.snapshot().state, "playing", "A resume that never lands still plays rather than hanging");
    await new Promise(function (done) { setTimeout(done, 30); });
    assert(events.some(function (event) { return event.type === "resume-failed"; }), "A lost resume position must be reported");
    adapter.close();

    native = fake();
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 0);
    native.send("onbufferingstart");
    native.send("onbufferingstart");
    native.send("oncurrentplaytime", 1000);
    native.send("oncurrentplaytime", 2000);
    native.send("onbufferingcomplete");
    native.send("onbufferingcomplete");
    assert.deepStrictEqual(events.filter(function (event) { return event.type === "buffering"; }).map(function (event) {
        return event.detail;
    }), [true, false], "A moving clock can end a missed fill once; automatic ticks cannot repeatedly reveal the HUD");
    native.send("onbufferingstart");
    native.send("oncurrentplaytime", 2000);
    assert.strictEqual(events.filter(function (event) { return event.type === "buffering"; }).length, 3,
        "An unchanged playhead cannot prove that a new buffer fill finished");
    native.send("oncurrentplaytime", 3000);
    assert.strictEqual(events.filter(function (event) { return event.type === "buffering"; }).length, 4);
    adapter.close();

    native = fake();
    events = [];
    adapter = av.create({ avplay: native, onEvent: function (event) { events.push(event); } });
    await adapter.open("https://synthetic.invalid/stream", 0);
    native.send("onerror", "PLAYER_ERROR_NOT_SUPPORTED_FORMAT");
    var streamError = events.filter(function (event) { return event.type === "error"; })[0];
    assert.strictEqual(streamError.nativeCode, "PLAYER_ERROR_NOT_SUPPORTED_FORMAT",
        "An asynchronous native error must reach the real UI event path with its safe code");
    assert.strictEqual(adapter.snapshot().state, "error");
    adapter.close();
    console.log("Tizen AVPlay state/cancellation/seek tests: passed");
}
run().catch(function (error) { console.error(error); process.exitCode = 1; });
