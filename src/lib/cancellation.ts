export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason !== undefined) throw signal.reason;

  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  throw error;
}

export function createRequestSignal(signal?: AbortSignal): AbortSignal | undefined {
  if (!signal || typeof AbortSignal === "undefined" || !(signal instanceof AbortSignal)) {
    return signal;
  }

  // A dependent signal avoids attaching every fetch listener to the caller's signal.
  const native = AbortSignal as typeof AbortSignal & {
    any?: (signals: AbortSignal[]) => AbortSignal;
  };
  return native.any?.([signal]) ?? signal;
}
