import fetch, { FetchError, Headers } from 'node-fetch';
import { Session } from '../models';
import { toQueryString } from './query-string';
import type { IncludingRequestError } from '../models/Include';
import { createRequestSignal, throwIfAborted } from './cancellation';
interface RequestOption {
  body?: any;
  headers?: any;
  method?: string;
  query?: any;
  timeout?: number;
  acceptStatusCodes?: number[];
}

function appendQuery(url: string, query: string): string {
  if (!query) return url;

  const hashIndex = url.indexOf("#");
  const address = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
  const queryIndex = address.indexOf("?");
  if (queryIndex === -1) return `${address}?${query}${hash}`;

  const separator = queryIndex === address.length - 1 || address.endsWith("&") ? "" : "&";
  return `${address}${separator}${query}${hash}`;
}

function isJsonBody(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const prototype = Object.getPrototypeOf(body);
  return Array.isArray(body) || prototype === Object.prototype || prototype === null;
}

// node-fetch distinguishes timeouts before headers and while reading the body.
function toRequestError(failure: FetchError): IncludingRequestError {
  const timedOut = failure?.type === "request-timeout" || failure?.type === "body-timeout";
  return {
    kind: timedOut ? "timeout" : "network",
    code: timedOut ? "ETIMEDOUT" : failure?.code,
    message: failure?.message ?? String(failure),
    stack: failure?.stack,
  };
}

export class HttpClient {
  sessionId?: string;
  constructor(params?: { sessionId: string }) {
    if (params?.sessionId) {
      this.sessionId = params.sessionId;
    }
  }
  async request(url: string, { query, acceptStatusCodes, ...params }: RequestOption, model = "") {
    const sessionId = this.sessionId;
    const signal = sessionId ? Session.getSignal(sessionId) : undefined;
    throwIfAborted(signal);
    if (query) {
      url = appendQuery(url, toQueryString(query));
    }
    if (isJsonBody(params.body)) {
      const headers = new Headers(params.headers);
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
      params.headers = headers;
      params.body = JSON.stringify(params.body);
    }
    let status: number | undefined;
    let text: string;
    const finish = sessionId ? Session.getLog(sessionId)?.begin(model, params.method ?? "GET", url) : undefined;
    try {
      const response = await fetch(url, { ...params, signal: createRequestSignal(signal) });
      status = response.status;
      text = await response.text();
    } catch (error) {
      if (signal?.aborted) {
        finish?.({ ok: false, kind: "cancelled" });
        throwIfAborted(signal);
      }
      const failure = toRequestError(error as FetchError);
      finish?.({ ok: false, kind: failure.kind, code: failure.code });
      throw failure;
    }
    // สถานะที่กำหนดเพิ่มมีผลเฉพาะคำขอนี้ และยังรับ 2xx ตามเดิม
    const ok = (status >= 200 && status < 300) || acceptStatusCodes?.includes(status) === true;
    finish?.({ ok, status, kind: ok ? undefined : "http" });
    if (!ok) {
      const failure: IncludingRequestError = { kind: "http", status, message: `HTTP ${status}`, error: text };
      throw failure;
    }
    if (text === "") return null;

    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}
