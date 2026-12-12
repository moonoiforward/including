import type { RequestLog } from "../lib/request-log";

export class Session {
  static data: {
    [sessionId: string]: {
      headers: any;
      session: any;
      replaces: any;
      timeout: number;
      signal?: AbortSignal;
      onError?: (error: unknown, request: any) => void;
      log?: RequestLog;
    };
  } = {};
  static getTimeout(id: string) {
    return Session.data[id].timeout;
  }
  static getSignal(id: string) {
    return Session.data[id]?.signal;
  }
  static getHeaders(id: string) {
    return Session.data[id].headers;
  }
  static getSessions(id: string) {
    return Session.data[id].session;
  }
  static getLog(id: string) {
    return Session.data[id]?.log;
  }
  static getOnError(id: string) {
    return Session.data[id].onError;
  }
  static getReplaces(id: string) {
    return Session.data[id].replaces;
  }
  static getSession(id: string, key: string) {
    return Session.data[id].session[key];
  }
  static setSession(id: string, key: string, value: any) {
    Session.data[id].session[key] = value;
  }
  static initSession(id: string, params: any) {
    const timeoutDefault = 1000 * 60 * 2;
    Session.data[id] = {
      headers: params?.headers || {},
      replaces: params?.replaces || {},
      timeout: params?.timeout || timeoutDefault,
      signal: params?.signal,
      onError: params?.onError,
      log: params?.log,
      session: {},
    };
  }
  static clearSession(id: string) {
    delete Session.data[id];
  }
}
