"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || function (mod) {
    if (mod && mod.__esModule) return mod;
    var result = {};
    if (mod != null) for (var k in mod) if (k !== "default" && Object.prototype.hasOwnProperty.call(mod, k)) __createBinding(result, mod, k);
    __setModuleDefault(result, mod);
    return result;
};
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RequestLog = exports.logDirectory = void 0;
const fs_1 = require("fs");
const path = __importStar(require("path"));
const perf_hooks_1 = require("perf_hooks");
const MAX_ENTRIES = 1000;
/** The folder to write logs to, or undefined when logging is off (no value, or an empty string). */
function logDirectory(option) {
    return typeof option === "string" && option.trim() ? option : undefined;
}
exports.logDirectory = logDirectory;
/** Collects the requests of one including() or combining() call. */
class RequestLog {
    constructor(dir, call, id) {
        this.dir = dir;
        this.call = call;
        this.id = id;
        this.startedAt = new Date();
        this.start = perf_hooks_1.performance.now();
        this.entries = [];
        this.seq = 0;
        this.dropped = 0;
    }
    /** Record a request as it starts; call the returned function when it ends. */
    begin(model, method, url) {
        const seq = ++this.seq;
        const startedAt = perf_hooks_1.performance.now();
        const entry = { seq, model, method, url, startMs: Math.round(startedAt - this.start) };
        if (this.entries.length < MAX_ENTRIES)
            this.entries.push(entry);
        else
            this.dropped++;
        return (result) => {
            entry.durationMs = Math.round(perf_hooks_1.performance.now() - startedAt);
            entry.ok = result.ok;
            if (result.status !== undefined)
                entry.status = result.status;
            if (result.kind)
                entry.kind = result.kind;
            if (result.code)
                entry.code = result.code;
        };
    }
    /** Write the log file. A failure to write never changes the call's result. */
    write() {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield fs_1.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
                const stamp = this.startedAt.toISOString().replace(/[:.]/g, "-");
                const file = path.join(this.dir, `${stamp}_${this.call}_${this.id}.json`);
                const content = {
                    call: this.call,
                    startedAt: this.startedAt.toISOString(),
                    totalMs: Math.round(perf_hooks_1.performance.now() - this.start),
                    requestCount: this.seq,
                    droppedEntries: this.dropped,
                    requests: this.entries,
                };
                yield fs_1.promises.writeFile(file, JSON.stringify(content, null, 2), { mode: 0o600 });
            }
            catch (_a) {
                // Diagnostics must not change the result of the operation.
            }
        });
    }
}
exports.RequestLog = RequestLog;
