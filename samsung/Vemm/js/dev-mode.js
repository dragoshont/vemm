(function (root, factory) {
    var api = factory();
    if (typeof module === "object" && module.exports) { module.exports = api; }
    else { root.VemmDevMode = api; }
}(this, function () {
    "use strict";
    // Developer mode reveals technical readouts and a bounded log of allowlisted diagnostic fields.
    var modeKey = "vemm-tizen-dev-mode";
    var logKey = "vemm-tizen-error-log";
    var code = "2580";
    var cap = 50;
    var maxBytes = 16384;
    var events = ["app-error", "status-error", "uncaught-error", "unhandled-rejection"];
    var codes = ["cancelled", "unavailable", "identity-mismatch", "bad-language", "network", "http", "timeout",
        "no-data", "no-media", "unsupported", "redirect", "response-limit", "cancel-failed",
        "avplay-open", "avplay-close", "avplay-prebuffer", "avplay-prepare", "avplay-prepare-timeout", "avplay-prepare-close-timeout",
        "avplay-resume", "avplay-play", "avplay-pause", "avplay-stop", "avplay-stream", "avplay-seek",
        "avplay-seek-timeout", "avplay-seek-close-timeout", "avplay-tracks", "avplay-track-selection", "avplay-subtitles",
        "avplay-suspend", "avplay-restore"];
    var reasons = ["PLAYER_ERROR_CONNECTION_FAILED", "PLAYER_ERROR_NOT_SUPPORTED_FILE",
        "PLAYER_ERROR_NOT_SUPPORTED_FORMAT", "PLAYER_ERROR_INVALID_STATE", "PLAYER_ERROR_INVALID_OPERATION",
        "PLAYER_ERROR_INVALID_PARAMETER", "PLAYER_ERROR_INVALID_URI", "PLAYER_ERROR_NO_SUCH_FILE",
        "PLAYER_ERROR_SEEK_FAILED", "PLAYER_ERROR_GENEREIC", "TypeMismatchError", "NotSupportedError",
        "InvalidValuesError", "InvalidAccessError", "InvalidStateError", "UnknownError"];
    var scopes = ["account", "server"];
    var fields = ["at", "event", "code", "status", "scope", "reason"];

    function storageError(operation) {
        var failure = new Error(operation === "delete" ?
            "The diagnostic log could not be deleted. Clear this app's data on the TV and retry." :
            "Diagnostic storage is unavailable. Check app storage permissions and retry.");
        failure.code = "diagnostics-storage-" + operation;
        return failure;
    }
    function timestamp(value) {
        return typeof value === "number" && isFinite(value) && value >= 0 &&
            value <= 8640000000000000 && Math.floor(value) === value;
    }
    function httpStatus(value) {
        return typeof value === "number" && value >= 100 && value <= 599 && Math.floor(value) === value;
    }
    function diagnostic(value, now) {
        value = value && typeof value === "object" ? value : {};
        var entry = { at: timestamp(now) ? now : new Date().getTime(),
            event: events.indexOf(value.event) !== -1 ? value.event : "app-error" };
        if (codes.indexOf(value.code) !== -1) { entry.code = value.code; }
        if (httpStatus(value.status)) { entry.status = value.status; }
        if (scopes.indexOf(value.scope) !== -1) { entry.scope = value.scope; }
        if (reasons.indexOf(value.reason) !== -1) { entry.reason = value.reason; }
        return entry;
    }
    function valid(entry) {
        return entry && typeof entry === "object" && timestamp(entry.at) && events.indexOf(entry.event) !== -1 &&
            Object.keys(entry).every(function (key) { return fields.indexOf(key) !== -1; }) &&
            (!Object.prototype.hasOwnProperty.call(entry, "code") || codes.indexOf(entry.code) !== -1) &&
            (!Object.prototype.hasOwnProperty.call(entry, "status") || httpStatus(entry.status)) &&
            (!Object.prototype.hasOwnProperty.call(entry, "scope") || scopes.indexOf(entry.scope) !== -1) &&
            (!Object.prototype.hasOwnProperty.call(entry, "reason") || reasons.indexOf(entry.reason) !== -1);
    }
    function enabled(storage) {
        try { return storage.getItem(modeKey) === "1"; }
        catch (failure) { throw storageError("read"); }
    }
    function setEnabled(storage, on) {
        if (on) { list(storage); }
        try {
            if (on) { storage.setItem(modeKey, "1"); }
            else { storage.removeItem(modeKey); }
            if (storage.getItem(modeKey) !== (on ? "1" : null)) { throw storageError("mode"); }
        } catch (failure) { throw storageError("mode"); }
    }
    function list(storage) {
        var text;
        try { text = storage.getItem(logKey); } catch (failure) { throw storageError("read"); }
        if (text === null) { return []; }
        if (typeof text !== "string" || text.length > maxBytes) { clear(storage); return []; }
        var entries;
        try { entries = JSON.parse(text); } catch (failure) { clear(storage); return []; }
        // Old messages cannot be made privacy-safe by text redaction. Delete, do not migrate them.
        if (!Array.isArray(entries) || entries.length > cap || !entries.every(valid)) { clear(storage); return []; }
        return entries;
    }
    function record(storage, value, now) {
        var entries = list(storage);
        if (!enabled(storage)) { return; }
        entries.push(diagnostic(value, now));
        entries = entries.slice(-cap);
        var text = JSON.stringify(entries);
        while (text.length > maxBytes) { entries.shift(); text = JSON.stringify(entries); }
        try { storage.setItem(logKey, text); } catch (failure) { throw storageError("write"); }
    }
    function clear(storage) {
        try {
            storage.removeItem(logKey);
            if (storage.getItem(logKey) !== null) { throw storageError("delete"); }
        } catch (failure) { throw storageError("delete"); }
    }
    // The digits typed so far, with a new key (48-57 or the keypad's 96-105) appended; keeps only the code's length.
    function typed(buffer, keyCode) {
        var digit = keyCode >= 48 && keyCode <= 57 ? keyCode - 48 : keyCode >= 96 && keyCode <= 105 ? keyCode - 96 : -1;
        if (digit < 0) { return buffer; }
        return (buffer + digit).slice(-code.length);
    }
    return { code: code, cap: cap, enabled: enabled, setEnabled: setEnabled, list: list,
        record: record, clear: clear, typed: typed,
        matches: function (buffer) { return buffer === code; } };
}));
