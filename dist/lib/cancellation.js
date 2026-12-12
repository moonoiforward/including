"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRequestSignal = exports.throwIfAborted = void 0;
function throwIfAborted(signal) {
    if (!(signal === null || signal === void 0 ? void 0 : signal.aborted))
        return;
    if (signal.reason !== undefined)
        throw signal.reason;
    const error = new Error("The operation was aborted");
    error.name = "AbortError";
    throw error;
}
exports.throwIfAborted = throwIfAborted;
function createRequestSignal(signal) {
    var _a, _b;
    if (!signal || typeof AbortSignal === "undefined" || !(signal instanceof AbortSignal)) {
        return signal;
    }
    // A dependent signal avoids attaching every fetch listener to the caller's signal.
    const native = AbortSignal;
    return (_b = (_a = native.any) === null || _a === void 0 ? void 0 : _a.call(native, [signal])) !== null && _b !== void 0 ? _b : signal;
}
exports.createRequestSignal = createRequestSignal;
