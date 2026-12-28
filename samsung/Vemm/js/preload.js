(function (root, factory) {
    var api = factory();
    if (typeof module === "object" && module.exports) { module.exports = api; }
    else { root.VemmPreload = api; }
}(this, function () {
    "use strict";

    // One background start at a time. arm(start) waits `delay` ms (a Play control keeping focus), then
    // start() returns (a promise of) { key, ready, discard } or null: key names exactly what it prepares,
    // ready settles once it is prepared, discard() undoes it. take(key) hands over a matching one, even
    // one still preparing; anything else is discarded, as on cancel(), a new arm(), a failed ready or
    // after `lifetime` ms (a forgotten details page must not keep a server conversion running).
    function create(options) {
        options = options || {};
        var wait = options.setTimeout || function (run, ms) { return setTimeout(run, ms); };
        var stopWaiting = options.clearTimeout || function (id) { clearTimeout(id); };
        var delay = options.delay || 600;
        var lifetime = options.lifetime || 120000;
        var timer = null;
        var current = null;
        var retiring = null;

        function joined(work) {
            var promise = retiring ? Promise.all([retiring, work]) : Promise.resolve(work);
            retiring = promise;
            promise.then(function () {
                if (retiring === promise) { retiring = null; }
            }, function (error) {
                if (retiring === promise) { retiring = null; }
                if (options.onError) { options.onError(error); }
            });
            return promise;
        }
        function discard(own, prepared) {
            if (!prepared) { return; }
            if (!own.discarding) {
                try { own.discarding = Promise.resolve(prepared.discard()); }
                catch (error) { own.discarding = Promise.reject(error); }
            }
            return own.discarding;
        }
        function cancel() {
            if (timer !== null) { stopWaiting(timer); timer = null; }
            var old = current;
            current = null;
            if (old && old.prepared) { return joined(discard(old, old.prepared)); }
            if (old && old.loading) {
                return joined(old.loading.then(function (prepared) { return discard(old, prepared); }));
            }
            return retiring || Promise.resolve();
        }
        function arm(start) {
            var cleanup = cancel();
            var own = { prepared: null, loading: null, discarding: null };
            current = own;
            timer = wait(function () {
                timer = wait(cancel, lifetime);
                own.loading = cleanup.then(function () {
                    if (current !== own) { return null; }
                    return start(function () { return current === own; });
                });
                own.loading.then(function (prepared) {
                    if (!prepared) {
                        if (current === own) {
                            current = null;
                            if (timer !== null) { stopWaiting(timer); timer = null; }
                        }
                        return;
                    }
                    own.prepared = prepared;
                    Promise.resolve(prepared.ready).then(null, function () { if (current === own) { cancel(); } });
                    if (current !== own) { joined(discard(own, prepared)); }
                }, function (error) {
                    if (current === own) {
                        current = null;
                        if (timer !== null) { stopWaiting(timer); timer = null; }
                        if (options.onError) { options.onError(error); }
                    }
                });
            }, delay);
        }
        function take(key) {
            var prepared = current && current.prepared;
            if (prepared && prepared.key === key) {
                if (timer !== null) { stopWaiting(timer); timer = null; }
                current = null;
                return prepared;
            }
            cancel();
            return null;
        }
        return { arm: arm, cancel: cancel, take: take, settled: function () { return retiring; } };
    }

    return { create: create };
}));
