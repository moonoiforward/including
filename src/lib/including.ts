import { applyReplacements } from "./flat";
import MyObject from "./my-object";
import { logDirectory, RequestLog } from "./request-log";
import MyString from "./my-string";
import { HttpClient } from "./http-client";
import { Identity } from "../models/Identity";
import { Include, IncludeInterface, IncludingErrorCallback, IncludingErrorRequest } from "../models/Include";
import { validateIncluding } from "./validate";
import { throwIfAborted } from "./cancellation";
import { Session } from "../models/Session";
import {
  createIdentities,
  createQuery,
  isEmptyValue,
  mapDataFromList,
  mapIdentities,
  mapKeynameForIncludes,
  mapParams,
  replaceUrl,
} from "./mapping";

export interface IIncludingParam {
  replaces?: any;
  headers?: any;
  list: IncludeInterface[];
  timeout?: number;
  /** Cancels this call and any HTTP requests it starts. */
  signal?: AbortSignal;
  /** Called for every failed request in this call, top-level or nested. */
  onError?: IncludingErrorCallback;
  /**
   * A folder to write a JSON log of this call to: the order and timing of
   * every request, one file per call. Logging is on when this has a value and
   * off when it is missing or empty. Meant for development: URLs (with their
   * query) are written, headers and bodies are not.
   */
  log?: string;
}
type RequestOutcome =
  | { ok: true; data: unknown; error: null }
  | { ok: false; data: { error: unknown; isError?: true }; error: unknown };

// Keep the session available until every sibling has finished, even on failure.
async function settleRequests<T>(requests: Promise<T>[]): Promise<T[]> {
  const outcomes = await Promise.allSettled(requests);
  return outcomes.map((outcome) => {
    if (outcome.status === "rejected") {
      throw outcome.reason;
    }
    return outcome.value;
  });
}

function notify(callback: () => void) {
  try {
    // Observational callbacks do not control request completion.
    void Promise.resolve(callback()).catch(() => {});
  } catch {
    // A callback's synchronous exception is also isolated from the request.
  }
}

// Report a failed request to the entry's onError, then to the call's.
function reportError(inc: Include, sessionId: string, error: any, request: any) {
  const info: IncludingErrorRequest = { model: inc.model, ...request };
  notify(() => inc.onError?.(error, info));
  const onError = Session.getOnError(sessionId);
  notify(() => onError?.(error, info));
}

// The result is keyed by each entry's `model`, and the shape of each value
// comes from the API, so it is typed `any` for callers to index and map freely.
export async function including(param: IIncludingParam): Promise<any> {
  validateIncluding(param);
  const { signal } = param;
  throwIfAborted(signal);
  const list = param.list.map((item) => Include.fromJSON(item));
  const id = MyString.generateId();
  Session.initSession(id, {
    headers: param.headers,
    replaces: param.replaces,
    timeout: param.timeout,
    signal,
    onError: param.onError,
    log: createLog(param.log, "including", id),
  });

  try {
    const results: Record<string, unknown> = {};
    await settleRequests(list.map(async (item) => {
      let outcome: RequestOutcome;
      try {
        outcome = await request(item, { sessionId: id });
      } catch (error) {
        notify(() => item.onDone?.(error, null));
        throw error;
      }

      results[item.model] = outcome.data;
      notify(() => item.onDone?.(outcome.error, outcome.ok ? outcome.data : null));
    }));

    throwIfAborted(signal);
    return results;
  } finally {
    await Session.getLog(id)?.write();
    Session.clearSession(id);
  }
}

export function createLog(option: string | undefined, call: "including" | "combining", id: string) {
  const dir = logDirectory(option);
  return dir ? new RequestLog(dir, call, id) : undefined;
}

function skipRequest(
  inc: Include,
  isBranch: boolean,
  value: unknown,
  { identity, identities }: { identity?: Identity; identities: Identity[] }
) {
  if (isBranch) {
    return { [inc.model]: value };
  }
  const result: any = {};
  for (const key of mapKeynameForIncludes({ inc, identity, identities, flatData: {} })) {
    result[key] = value;
  }
  return result;
}

async function resolveChildRequests(
  inc: Include,
  {
    sessionId,
    flatData,
    keys,
    dimension,
    isBranch,
  }: {
    sessionId: string;
    keys: string[];
    flatData: any;
    dimension: number;
    isBranch: boolean;
  }
) {
  const identities = createIdentities({ keys, inc, flatData });
  if (inc.each || inc.params) {
    const results = await settleRequests(identities.map(async (identity) => {
      const values = inc.params?.length ? identity.params : [identity.value];
      if (values.some(isEmptyValue)) {
        const empty = inc.default ?? (Array.isArray(identity.value) ? [] : null);
        return skipRequest(inc, isBranch, empty, { identity, identities });
      }
      const url = inc.params ? mapParams(inc.url, identity) : inc.url;
      const where = !inc.params && inc.foreign
        ? { [inc.foreign]: identity.value }
        : {};
      return requestForChildren({
        sessionId,
        identity,
        identities,
        inc: inc.copyWith({ url }),
        where,
        dimension,
        isBranch,
      });
    }));
    if (isBranch) {
      return { [inc.model]: results.map((result) => result[inc.model]) };
    }
    // สร้าง merged ใหม่ต่อการเรียกครั้งนี้ แล้วเขียนผลตามลำดับเดิมของแต่ละแถว
    // Object.assign แก้เฉพาะ merged จึงไม่ต้องคัดลอกผลสะสมทั้งหมดซ้ำทุกรอบ
    const merged: Record<string, unknown> = Object.create(null);
    for (const result of results) Object.assign(merged, result);
    return merged;
  }

  let values = mapIdentities(identities);
  if (values.length === 0 && (!isBranch || inc.on)) {
    // Skip empty joins. A branch without a join field uses its configured request.
    if (isBranch) {
      return skipRequest(inc, isBranch, inc.default ?? null, { identities });
    }
    const keyNames = mapKeynameForIncludes({ inc, identities, flatData: {} });
    return mapBatch(inc, keyNames, identities, []);
  }
  if (!inc.duplicate) {
    values = MyObject.filterDuplicate(values);
  }
  const where = {
    [inc.foreign || "identities"]: inc.delimiter && inc.foreign
      ? values.join(inc.delimiter)
      : values,
  };
  return requestForChildren({ sessionId, identities, inc, where, dimension, isBranch });
}

function mergeHeaders(...sources: Record<string, unknown>[]) {
  // Preserve the winning spelling for callbacks while matching HTTP names case-insensitively.
  const fields = new Map<string, [string, unknown]>();
  for (const source of sources) {
    for (const entry of Object.entries(source)) {
      fields.set(entry[0].toLowerCase(), entry);
    }
  }
  return Object.fromEntries(fields.values());
}

async function requestForChildren({
  sessionId,
  identity,
  identities,
  inc,
  where,
  dimension,
  isBranch,
}: {
  sessionId: string;
  isBranch: boolean;
  identity?: Identity;
  identities: Identity[];
  inc: Include;
  where: any;
  dimension: number;
}) {
  let flatData: any = {};
  const httpClient = new HttpClient({ sessionId: sessionId });
  const keyNames = mapKeynameForIncludes({
    inc,
    identities,
    identity,
    flatData,
  });
  let query: any;
  let body: any;
  query = createQuery({
    query: inc.query,
    sessionId,
  });
  body = createQuery({
    query: inc.body,
    sessionId,
  });
  if (["GET", "DELETE"].includes(inc.method.toLocaleUpperCase())) {
    body = null;
    query = {
      ...where,
      ...query,
    };
  } else {
    body = {
      ...body,
      ...where,
    };
  }
  const requestOption = {
    method: inc.method,
    headers: inc._headers ? mergeHeaders(inc._headers) : mergeHeaders(Session.getHeaders(sessionId), inc.headers),
    query: inc._query || query,
    body: inc._body || body,
    timeout: inc.timeout || Session.getTimeout(sessionId),
    ...(inc.acceptStatusCodes && { acceptStatusCodes: inc.acceptStatusCodes }),
  };
  const url = replaceUrl(inc.url, Session.getReplaces(sessionId));

  const signal = Session.getSignal(sessionId);
  throwIfAborted(signal);
  let data: any;
  try {
    data = await httpClient.request(url, requestOption, inc.model);
  } catch (error) {
    throwIfAborted(signal);
    reportError(inc, sessionId, error, { url, ...requestOption });
    if (isBranch) {
      return { [inc.model]: { error } };
    }
    // หนึ่ง batch อาจมีหลายแถว แต่เกิดข้อผิดพลาดจาก request เดียว
    const fallback = inc.buildError ? inc.buildError() : inc.default;
    for (const key of keyNames) {
      flatData[key] = fallback;
    }
    return flatData;
  }

  throwIfAborted(signal);
  notify(() => inc.onSuccess?.(null, { url, ...requestOption }, data));
  if (inc.frame?.length) {
    data = { [inc.frame]: data };
  } else if (inc.isShouldHaveFrame(data)) {
    data = { data };
  }
  if (data != null && !inc.whole && inc.at && inc.at !== "_") {
    data = MyObject.get(inc.at, data);
  }
  if (data != null && (inc.includes?.length || inc.branches?.length)) {
    const processInc = inc.selects || inc.excludes
      ? inc.copyWith({ selects: undefined, excludes: undefined })
      : inc;
    data = await processResponse({ inc: processInc, sessionId, data, dimension: dimension + 1 });
  }
  if (data == null && inc.buildDefault && inc.on && !inc.each && !isBranch) {
    return mapBatch(inc, keyNames, identities, []);
  }
  if (isBranch || inc.each || inc.params || data == null || typeof data !== "object") {
    if (data != null && typeof data === "object" && (inc.selects || inc.excludes)) {
      data = selectsAndExcludes(data, inc);
    }
    if (isBranch) {
      return { [inc.model]: data };
    }
    for (const key of keyNames) {
      flatData[key] = data;
    }
    return flatData;
  }
  return mapBatch(inc, keyNames, identities, data);
}

// ตรวจผลจับคู่ก่อน projection เพื่อแยกแถวที่หาไม่เจอออกจากแถวที่เลือกแล้วเหลือ {}
function mapBatch(inc: Include, keyNames: string[], identities: Identity[], data: any[]) {
  const result = mapDataFromList({ inc, keyNames, identities, flatData: {}, data });
  if (!inc.buildDefault && !inc.selects && !inc.excludes) return result;
  for (const key of keyNames) {
    if (!Object.prototype.hasOwnProperty.call(result, key)) continue;
    const match = result[key];
    if (inc.on && inc.buildDefault && (match == null || (Array.isArray(match) && match.length === 0))) {
      result[key] = inc.buildDefault();
    } else if (inc.selects || inc.excludes) {
      result[key] = selectsAndExcludes(match, inc);
    }
  }
  return result;
}

export async function processResponse({
  sessionId,
  inc,
  data,
  dimension,
}: {
  sessionId: string;
  inc: Include;
  data: any;
  dimension: number;
}): Promise<unknown> {
  const signal = Session.getSignal(sessionId);
  throwIfAborted(signal);
  if (data == null || typeof data !== "object") {
    return data;
  }
  // เมื่อไม่มีงานชั้นถัดไป ก็ไม่ต้องไล่ทุกฟิลด์เพื่อสร้างดัชนีสำหรับ join
  if (!inc.includes?.length && !inc.branches?.length) return data;
  const flatData = MyObject.flatten(data);
  const keys = Object.keys(flatData);
  const children = [
    ...(inc.branches ?? []).map((child) => ({ child, isBranch: true })),
    ...(inc.includes ?? []).map((child) => ({ child, isBranch: false })),
  ];

  // เมื่อข้อมูลของ parent นี้พร้อม ให้เริ่มงานลูกในระดับเดียวกันพร้อมกัน
  // settleRequests คืนผลตามลำดับใน children แม้แต่ละ request จะเสร็จคนละเวลา
  const results = await settleRequests(children.map(async ({ child, isBranch }) => {
    throwIfAborted(signal);
    if (child.buildQuery) {
      child._query = child.buildQuery(data);
    }
    if (child.buildBody) {
      child._body = child.buildBody(data);
    }
    if (child.buildHeaders) {
      child._headers = child.buildHeaders(data);
    }
    return resolveChildRequests(child, { sessionId, flatData, keys, dimension, isBranch });
  }));
  const replacements = Object.assign(Object.create(null), ...results);
  if (Array.isArray(data) && inc.branches?.length) {
    // path เช่น 0.user เขียนลงในแถว ส่วน branch อยู่ระดับเดียวกับ data
    // แยกไว้เพื่อป้องกันชื่อ branch เช่น length หรือ slice ชนกับสมาชิกของอาร์เรย์
    const rows = Object.create(null);
    const branches = Object.create(null);
    for (const [key, value] of Object.entries(replacements)) {
      const target = /^\d+([.]|$)/.test(key) ? rows : branches;
      target[key] = value;
    }
    return { data: applyReplacements(data, rows), ...applyReplacements({}, branches) };
  }
  return applyReplacements(data, replacements);
}

/** @deprecated Use processResponse instead. */
export { processResponse as onSuccess };

async function request(
  inc: Include,
  { sessionId }: { sessionId: string }
): Promise<RequestOutcome> {
  const signal = Session.getSignal(sessionId);
  throwIfAborted(signal);
  if (typeof inc.url !== "string" || !inc.url.trim()) {
    throw new TypeError(`Expected a non-empty URL for model "${inc.model}"`);
  }
  const url = replaceUrl(inc.url, Session.getReplaces(sessionId));
  const httpClient = new HttpClient({ sessionId });
  const params = {
    query: inc.query,
    method: inc.method,
    headers: mergeHeaders(Session.getHeaders(sessionId), inc.headers),
    body: inc.body,
    timeout: inc.timeout || Session.getTimeout(sessionId),
    ...(inc.acceptStatusCodes && { acceptStatusCodes: inc.acceptStatusCodes }),
  };

  let data: any;
  try {
    data = await httpClient.request(url, params, inc.model);
  } catch (error) {
    throwIfAborted(signal);
    reportError(inc, sessionId, error, { url, ...params });
    // เปลี่ยนเฉพาะค่าที่ส่งกลับให้ผู้ใช้ โดย onDone ยังได้รับข้อผิดพลาดเดิม
    const fallback = inc.buildError ? inc.buildError() : { isError: true, error };
    return { ok: false, data: fallback, error };
  }
  throwIfAborted(signal);
  notify(() => inc.onSuccess?.(null, { url, ...params }, data));
  if ((data === null && !inc.frame) || typeof data !== "object") {
    return { ok: true, data, error: null };
  }

  try {
    if (inc.frame?.length) {
      data = { [inc.frame]: data };
    } else if (inc.isShouldHaveFrame(data)) {
      data = { data };
    }
    if (inc.at) {
      data = MyObject.get(inc.at, data);
    }
    if (inc.sessions && data != null) {
      for (const key of Object.keys(inc.sessions)) {
        Session.setSession(sessionId, inc.sessions[key], data[key]);
      }
    }
    data = await processResponse({ sessionId, inc, data, dimension: 1 });
    if (data != null && typeof data === "object" && (inc.selects || inc.excludes)) {
      data = selectsAndExcludes(data, inc);
    }
    return { ok: true, data, error: null };
  } catch (error) {
    throwIfAborted(signal);
    return { ok: false, data: { error }, error };
  }
}

// Project each array element independently. Flattening first would discard
// rows with no surviving fields and turn missing relations into empty objects.
function selectsAndExcludes(data: any, inc: Include): any {
  const selecting = inc.selects != null;
  const paths = inc.selects ?? inc.excludes ?? [];
  function project(value: any, prefix: string): any {
    if (value == null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((row) => project(row, prefix));
    const entries: [string, unknown][] = [];
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? prefix + "." + key : key;
      if (paths.includes(path)) {
        if (selecting) entries.push([key, child]);
      } else if (paths.some((field) => field.startsWith(path + "."))) {
        if (!selecting || child == null || typeof child === "object") {
          entries.push([key, project(child, path)]);
        }
      } else if (!selecting) {
        entries.push([key, child]);
      }
    }
    return Object.fromEntries(entries);
  }
  return project(data, "");
}
