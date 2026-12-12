import { promises as fs } from "fs";
import * as path from "path";
import { performance } from "perf_hooks";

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

const MAX_ENTRIES = 1_000;

/** The folder to write logs to, or undefined when logging is off (no value, or an empty string). */
export function logDirectory(option: string | undefined | null): string | undefined {
  return typeof option === "string" && option.trim() ? option : undefined;
}

/** Collects the requests of one including() or combining() call. */
export class RequestLog {
  private readonly startedAt = new Date();
  private readonly start = performance.now();
  private readonly entries: IncludingLogEntry[] = [];
  private seq = 0;
  private dropped = 0;

  constructor(private readonly dir: string, private readonly call: "including" | "combining", private readonly id: string) {}

  /** Record a request as it starts; call the returned function when it ends. */
  begin(model: string, method: string, url: string) {
    const seq = ++this.seq;
    const startedAt = performance.now();
    const entry: IncludingLogEntry = { seq, model, method, url, startMs: Math.round(startedAt - this.start) };
    if (this.entries.length < MAX_ENTRIES) this.entries.push(entry);
    else this.dropped++;
    return (result: { status?: number; ok: boolean; kind?: string; code?: string }) => {
      entry.durationMs = Math.round(performance.now() - startedAt);
      entry.ok = result.ok;
      if (result.status !== undefined) entry.status = result.status;
      if (result.kind) entry.kind = result.kind;
      if (result.code) entry.code = result.code;
    };
  }

  /** Write the log file. A failure to write never changes the call's result. */
  async write() {
    try {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      const stamp = this.startedAt.toISOString().replace(/[:.]/g, "-");
      const file = path.join(this.dir, `${stamp}_${this.call}_${this.id}.json`);
      const content = {
        call: this.call,
        startedAt: this.startedAt.toISOString(),
        totalMs: Math.round(performance.now() - this.start),
        requestCount: this.seq,
        droppedEntries: this.dropped,
        requests: this.entries,
      };
      await fs.writeFile(file, JSON.stringify(content, null, 2), { mode: 0o600 });
    } catch {
      // Diagnostics must not change the result of the operation.
    }
  }
}
