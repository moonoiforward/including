import { Include, IncludeInterface, IncludingErrorCallback, Session } from "../models";
import { createLog, processResponse } from "./including";
import MyString from "./my-string";
import { validateCombining } from "./validate";
import { throwIfAborted } from "./cancellation";

/**
 * Including data by starting data
 * @param include IncludeInterface
 * @returns data after combined
 */
export async function combining(
  data: any,
  param: {
    headers?: any;
    replaces?: any;
    timeout?: number;
    /** Cancels this call and any HTTP requests it starts. */
    signal?: AbortSignal;
    includes: IncludeInterface[];
    /** Called for every failed request in this call. */
    onError?: IncludingErrorCallback;
    /** A folder to write a JSON log of this call's requests to. On when set, off when missing or empty. */
    log?: string;
  }
) {
  validateCombining(param);
  const { signal } = param;
  throwIfAborted(signal);
  const id = MyString.generateId();
  Session.initSession(id, {
    headers: param.headers,
    replaces: param.replaces,
    timeout: param.timeout,
    signal,
    onError: param.onError,
    log: createLog(param.log, "combining", id),
  });
  try {
    const result = await processResponse({
      sessionId: id,
      data,
      inc: new Include({ includes: param.includes }),
      dimension: 1,
    });
    throwIfAborted(signal);
    return result;
  } finally {
    await Session.getLog(id)?.write();
    Session.clearSession(id);
  }
}
