"use strict";
// Developer mode, its unlock code and bounded, structured diagnostics. Everything here is synthetic.
var assert = require("assert");
var dev = require("../../samsung/Vemm/js/dev-mode.js");
var rows = require("../../samsung/Vemm/js/home-rows.js");

function memoryStorage() {
    var data = {};
    return { getItem: function (key) { return key in data ? data[key] : null; },
        setItem: function (key, value) { data[key] = String(value); }, removeItem: function (key) { delete data[key]; } };
}

var storage = memoryStorage();
assert.strictEqual(dev.enabled(storage), false, "Developer mode is off by default");
dev.record(storage, "ignored while off", 1);
assert.deepStrictEqual(dev.list(storage), [], "Nothing is logged while off");
dev.setEnabled(storage, true);
assert.strictEqual(dev.enabled(storage), true);

dev.record(storage, "https://pms.synthetic.invalid/media/SyntheticTitle?X-Plex-Token=synthetic-secret", 123);
assert(!/pms\.synthetic\.invalid|SyntheticTitle|synthetic-secret/.test(JSON.stringify(dev.list(storage))),
    "Developer diagnostics must not persist private-origin/title-shaped raw error text");
dev.clear(storage);

var buffer = "";
"9992580".split("").forEach(function (digit) { buffer = dev.typed(buffer, 48 + Number(digit)); });
assert(dev.matches(buffer), "The code is the last four digits typed");
assert.strictEqual(dev.typed("12", 37), "12", "Other keys are ignored");
assert.strictEqual(dev.typed("", 98), "2", "Keypad digits count");

var privateText = "https://pms.synthetic.invalid/media/SyntheticTitle?X-Plex-Token=synthetic-secret";
dev.record(storage, { event: "uncaught-error", code: "avplay-pause", status: 503, scope: "server",
    reason: "PLAYER_ERROR_INVALID_STATE", message: privateText, stack: privateText, filename: privateText }, 1000);
assert.deepStrictEqual(dev.list(storage), [{ at: 1000, event: "uncaught-error", code: "avplay-pause",
    status: 503, scope: "server", reason: "PLAYER_ERROR_INVALID_STATE" }], "Only useful allowlisted fields survive");
dev.record(storage, { event: privateText, code: privateText, reason: privateText, scope: privateText, status: privateText,
    toString: function () { assert.fail("Arbitrary errors must never be converted to text"); } }, 2000);
assert.deepStrictEqual(dev.list(storage)[1], { at: 2000, event: "app-error" });
assert(!/synthetic\.invalid|SyntheticTitle|synthetic-secret/.test(storage.getItem("vemm-tizen-error-log")));
dev.record(storage, { event: "status-error", code: "avplay-prepare-close-timeout", reason: "InvalidStateError",
    message: privateText, nativeCode: privateText }, 2100);
assert.deepStrictEqual(dev.list(storage)[2], { at: 2100, event: "status-error",
    code: "avplay-prepare-close-timeout", reason: "InvalidStateError" },
    "Bounded native cleanup and exact WebAPI codes remain useful without storing raw native records");
dev.record(storage, { event: "status-error", code: "avplay-seek-close-timeout", message: privateText }, 2200);
assert.deepStrictEqual(dev.list(storage)[3], { at: 2200, event: "status-error", code: "avplay-seek-close-timeout" });
for (var i = 0; i < 80; i += 1) {
    dev.record(storage, { event: "unhandled-rejection", code: "avplay-track-selection", status: 599,
        scope: "account", reason: "PLAYER_ERROR_NOT_SUPPORTED_FORMAT" }, 3000 + i);
}
var list = dev.list(storage);
assert.strictEqual(list.length, 50, "Only the newest 50 are kept");
assert.strictEqual(list[49].at, 3079);
assert.strictEqual(list[0].at, 3030);
assert(Buffer.byteLength(storage.getItem("vemm-tizen-error-log"), "utf8") <= 16384, "Stored diagnostics fit within 16 KiB");
dev.clear(storage);
assert.deepStrictEqual(dev.list(storage), []);

[
    JSON.stringify([{ at: 1, message: privateText }]),
    JSON.stringify([{ at: 1, event: "uncaught-error", message: privateText }]),
    JSON.stringify([{ at: -1, event: "uncaught-error" }]),
    JSON.stringify([{ at: null, event: "uncaught-error" }]),
    JSON.stringify([{ at: 1, event: privateText }]),
    JSON.stringify([{ at: 1, event: "uncaught-error", code: privateText }]),
    JSON.stringify(new Array(52).fill({ at: 1, event: "uncaught-error" })),
    " ".repeat(16385),
    "{broken"
].forEach(function (legacy) {
    var saved = memoryStorage();
    saved.setItem("vemm-tizen-error-log", legacy);
    assert.deepStrictEqual(dev.list(saved), []);
    assert.strictEqual(saved.getItem("vemm-tizen-error-log"), null, "Legacy/invalid data is deleted even while developer mode is off");
});

var broken = { getItem: function () { throw new Error("blocked"); }, setItem: function () { throw new Error("full"); }, removeItem: function () { throw new Error("blocked"); } };
function storageFailure(operation) {
    return function (failure) { return failure.code === "diagnostics-storage-" + operation && !/blocked|full/.test(failure.message); };
}
assert.throws(function () { dev.enabled(broken); }, storageFailure("read"));
assert.throws(function () { dev.setEnabled(broken, true); }, storageFailure("read"));
assert.throws(function () { dev.clear(broken); }, storageFailure("delete"));
assert.throws(function () { dev.list(broken); }, storageFailure("read"));

var retained = memoryStorage();
retained.setItem("vemm-tizen-error-log", JSON.stringify([{ at: 1, message: privateText }]));
retained.removeItem = function () {};
assert.throws(function () { dev.list(retained); }, storageFailure("delete"), "A no-op deletion is not an empty log");
assert.throws(function () { dev.record(retained, { event: "app-error" }); }, storageFailure("delete"),
    "Unsafe legacy data cannot be silently retained alongside a new entry");
assert(retained.getItem("vemm-tizen-error-log").includes("SyntheticTitle"));

var full = memoryStorage();
dev.setEnabled(full, true);
full.setItem = function () { throw new Error(privateText); };
assert.throws(function () { dev.record(full, { event: "status-error" }); }, storageFailure("write"));
assert.throws(function () { dev.setEnabled(full, true); }, storageFailure("mode"));
assert.strictEqual(full.getItem("vemm-tizen-error-log"), null, "A failed write is never reported as a saved diagnostic");
var ignored = memoryStorage();
ignored.setItem = function () {};
assert.throws(function () { dev.setEnabled(ignored, true); }, storageFailure("mode"), "A no-op mode write cannot enable diagnostics");

// Home rows: unseen shelves show, after the placed ones; a hidden shelf is dropped.
var hubs = ["a", "b", "c", "d"].map(function (id) { return { hubIdentifier: id, title: id.toUpperCase() }; });
assert.deepStrictEqual(rows.visible(hubs, { order: [], hidden: [] }).map(rows.idOf), ["a", "b", "c", "d"]);
var choice = { order: ["c", "a"], hidden: ["a"] };
assert.deepStrictEqual(rows.arrange(hubs, choice).map(function (row) { return row.id + (row.shown ? "" : "-"); }), ["c", "a-", "b", "d"]);
assert.deepStrictEqual(rows.visible(hubs, choice).map(rows.idOf), ["c", "b", "d"]);
assert.strictEqual(rows.idOf({ title: "No Identifier" }), "No Identifier", "A title identifies a shelf without an identifier");
var arranged = rows.arrange(hubs, choice);
arranged.reverse();
var next = rows.choose(arranged, { order: ["gone", "c"], hidden: ["gone"] });
assert.deepStrictEqual(next.order, ["d", "b", "a", "c", "gone"], "Shelves not shown today keep their saved place");
assert.deepStrictEqual(next.hidden, ["a", "gone"]);
var rowStore = memoryStorage();
var rowKey = rows.key("profile-1", "server-1");
assert.notStrictEqual(rowKey, rows.key("profile-2", "server-1"), "Choices are per profile");
assert.notStrictEqual(rowKey, rows.key("profile-1", "server-2"), "Choices are per server");
assert(rows.save(rowStore, rowKey, next));
assert.deepStrictEqual(rows.load(rowStore, rowKey), next);
rowStore.setItem(rowKey, "{broken");
assert.deepStrictEqual(rows.load(rowStore, rowKey), { order: [], hidden: [] }, "A damaged choice shows everything");
console.log("Tizen developer mode, error log and Home rows tests: passed");
