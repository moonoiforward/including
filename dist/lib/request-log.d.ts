/** One HTTP request, in the order it was sent. */
export interface IncludingLogEntry {
    /** 1 for the first request sent, 2 for the next, and so on. */
    seq: number;
    model: string;
    method: string;
    /** The final URL, query included. Headers and bodies are not logged. */
    url: string;
    /** Milliseconds from the start of the call to the start of this request. */
    startMs: number;
    durationMs?: number;
    ok?: boolean;
    status?: number;
    /** For a failed request: "http", "timeout", "network" or "cancelled". */
    kind?: string;
    code?: string;
}
/** The folder to write logs to, or undefined when logging is off (no value, or an empty string). */
export declare function logDirectory(option: string | undefined | null): string | undefined;
/** Collects the requests of one including() or combining() call. */
export declare class RequestLog {
    private readonly dir;
    private readonly call;
    private readonly id;
    private readonly startedAt;
    private readonly start;
    private readonly entries;
    private seq;
    private dropped;
    constructor(dir: string, call: "including" | "combining", id: string);
    /** Record a request as it starts; call the returned function when it ends. */
    begin(model: string, method: string, url: string): (result: {
        status?: number;
        ok: boolean;
        kind?: string;
        code?: string;
    }) => void;
    /** Write the log file. A failure to write never changes the call's result. */
    write(): Promise<void>;
}
