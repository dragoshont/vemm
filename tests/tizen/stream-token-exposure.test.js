"use strict";
// AVPlay cannot send request headers, so the PMS token must ride in the stream URL
// (as on LG). This guards the compensating control: the token-bearing URL never
// reaches an error, event or anything else the UI can render or log.
var assert = require("assert");
var av = require("../../samsung/Vemm/js/avplay.js");

var SECRET = "synthetic-token-7f3a";
var URL = "https://pms.synthetic.invalid/library/parts/1/file.mkv?X-Plex-Token=" + SECRET;

function leaks(value) { return JSON.stringify(value === undefined ? null : value).indexOf(SECRET) !== -1; }

function nativeThat(fail) {
    var listener;
    return {
        getState: function () { return "NONE"; },
        open: function (url) { if (fail === "open") { throw new Error("native open failed for " + url); } },
        close: function () {}, stop: function () {},
        setDisplayRect: function () {}, setDisplayMethod: function () {},
        setListener: function (value) { listener = value; },
        prepareAsync: function (success, failure) {
            if (fail === "prepare") { failure(new Error("prepare failed: " + URL)); return; }
            if (fail === "onerror") { listener.onerror("PLAYER_ERROR_CONNECTION_FAILED " + URL); return; }
            success();
        },
        getDuration: function () { return 1000; }, getCurrentTime: function () { return 0; },
        seekTo: function (t, ok) { ok(); }, play: function () {}, pause: function () {},
        sendError: function (cause) { listener.onerror(cause); },
        getTotalTrackInfo: function () { return []; }
    };
}

async function run() {
    for (var mode of ["open", "prepare", "onerror"]) {
        var events = [];
        var adapter = av.create({ avplay: nativeThat(mode), prepareTimeout: 50, onEvent: function (e) { events.push(e); } });
        var failure = null;
        try { await adapter.open(URL, 0); } catch (error) { failure = error; }
        assert(failure, mode + ": open must reject");
        assert(!leaks(failure.message) && !leaks(failure.code), mode + ": the rejection must not carry the token: " + failure.message);
        assert(!leaks(failure), mode + ": native reason/code data must not retain raw URLs or messages");
        assert(!leaks(events), mode + ": no emitted event may carry the token");
    }
    for (var code of ["PLAYER_ERROR_CONNECTION_FAILED", "PLAYER_ERROR_NOT_SUPPORTED_FILE", "InvalidStateError", "NotSupportedError"]) {
        var native = nativeThat();
        native.prepareAsync = function (success, reject) { reject({ name: code, message: URL, code: URL }); };
        var guarded = av.create({ avplay: native });
        await assert.rejects(guarded.open(URL, 0), function (failure) {
            return failure.code === "avplay-prepare" && failure.nativeCode === code && failure.reason === code && !leaks(failure);
        }, "Only the exact allowlisted native/WebAPI name is preserved, independently of raw exception data");
        guarded.close();
    }
    for (var cause of ["PLAYER_ERROR_CONNECTION_FAILED " + URL, { name: URL, message: URL },
        { name: "SyntheticTitle", message: URL }, { toString: function () { throw new Error("Must not stringify arbitrary native errors"); } }]) {
        var runtimeEvents = [];
        native = nativeThat();
        guarded = av.create({ avplay: native, onEvent: function (event) { runtimeEvents.push(event); } });
        await guarded.open(URL, 0);
        native.sendError(cause);
        var runtimeFailure = runtimeEvents.find(function (event) { return event.type === "error"; });
        assert(runtimeFailure && runtimeFailure.code === "avplay-stream");
        assert.strictEqual(runtimeFailure.nativeCode, undefined);
        assert(!leaks(runtimeEvents) && !JSON.stringify(runtimeEvents).includes("SyntheticTitle"));
        guarded.close();
    }
    console.log("Tizen stream-URL token exposure guard: passed");
}
run().catch(function (error) { console.error(error); process.exitCode = 1; });
