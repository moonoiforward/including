import { Identity } from "../models/Identity";
import { Include } from "../models/Include";
import { isNotNumber, isNumber } from "./regex";
import { Session } from "../models/Session";
export function replaceUrl(url: string, replaces: any) {
  Object.keys(replaces).forEach((key) => {
    url = url.replace(key, replaces[key]);
  });
  return url;
}
export function mapParams(item: string, identity: any) {
  const urlR = item.split("/");
  let index = 0;
  urlR.forEach((element, i) => {
    if (element.includes("$")) {
      const value = identity.params[index++];
      if (value != null) {
        urlR[i] = String(value);
      }
    }
  });
  return urlR.join("/");
}

export function createQuery({
  query,
  sessionId,
}: {
  query: any;
  sessionId: string;
}): any {
  const resolved = { ...query };
  for (const [key, value] of Object.entries(resolved)) {
    if (typeof value === "string" && value.startsWith("$")) {
      resolved[key] = Session.getSession(sessionId, value.slice(1));
    }
  }
  return resolved;
}
/**
 * A value that cannot select anything on its own: null, undefined, "",
 * or an array holding only such values. A per-row request built from it
 * would carry no filter (`/users`, `/users/`), so it is not sent.
 * 0 and false are real values.
 */
export function isEmptyValue(value: unknown): boolean {
  if (value == null || value === "") return true;
  return Array.isArray(value) && value.every(isEmptyValue);
}
export function mapIdentities(identities: Identity[]) {
  const identitiesValues = [];
  for (const { value } of identities) {
    for (const id of Array.isArray(value) ? value : [value]) {
      if (identityKey(id) !== undefined) {
        identitiesValues.push(id);
      }
    }
  }
  return identitiesValues;
}

/**
 * create key by inc.on for build query/body api
 * @param param0
 * @returns
 */
export function mapKeynameForIncludes({
  inc,
  identity,
  flatData,
  identities,
}: {
  flatData: any;
  identity?: Identity;
  identities: any[];
  inc: Include;
}) {
  const keyNames = [];
  if (identity) {
    let keyNameList = identity.key.split(".");
    let keyName = "";
    if (inc.params?.length) {
      // params keys mark the root with "_" when no array index leads them
      // ("_.author" for an object parent): drop it.
      keyName = identity.key.startsWith("_.") ? identity.key.slice(2) : identity.key;
    } else {
      // `each`: write the result next to the `on` field, as a batched
      // include does. (This used to drop one more segment when it was not
      // an array index. That rule removed the field name the old params keys
      // kept, e.g. "userId.author"; params keys no longer carry it, and on an
      // `each` key it dropped a real object level instead.)
      keyNameList.pop();
      keyName = keyNameList.length ? keyNameList.join(".") + "." + inc.model : inc.model;
    }
    keyNames.push(keyName);
    delete flatData[keyName];
  } else {
    for (let id of identities) {
      let keyNameList = id.key.split(".");
      let keyName = "";
      if (keyNameList.length > 1) {
        keyNameList.pop();
        keyName = keyNameList.join(".") + "." + inc.model;
      } else {
        keyName = inc.model;
      }
      keyNames.push(keyName);
      delete flatData[keyName];
    }
  }
  return keyNames;
}
export function createIdentities({
  inc,
  keys,
  flatData,
}: {
  flatData: any;
  keys: string[];
  inc: Include;
}): Identity[] {
  const identities: Identity[] = [];
  // `params` wins over `on`: the request is then sent per row with the
  // values in the URL, so the identities and their keys must come from params.
  if (inc.on && !inc.params?.length) {
    const onSplit = inc.on.split(".");
    if (onSplit.length >= 1) {
      for (let key of keys) {
        const keySplit = key.split(".").filter((inKey) => {
          return isNotNumber(inKey);
        });
        if (keySplit.length === onSplit.length && keySplit.every((part, i) => part === onSplit[i])) {
          identities.push({
            key: key,
            value: flatData[key],
            params: [],
          });
        }
      }
    }
  } else if (inc.params) {
    const params = inc.params;
    const parentPaths = params.map((param) => param.split(".").slice(0, -1));
    const sharedParent = [...(parentPaths[0] ?? [])];
    for (const parentPath of parentPaths.slice(1)) {
      while (sharedParent.length && !sharedParent.every((part, index) => part === parentPath[index])) {
        sharedParent.pop();
      }
    }
    const filterKeys = keys.filter((key) => {
      const keySplit = key.split(".").filter((inKey) => {
        return isNotNumber(inKey);
      });
      const findInParams = params.find((param) => param === keySplit.join("."));
      return findInParams;
    });
    const sameItem: any = {};
    for (let key of filterKeys) {
      const keySplit = key.split(".");
      let parentLength = 0;
      let namedSegments = 0;
      // Group at the shared object path, retaining the full path to any array
      // index so that items from different rows or nested arrays stay separate.
      for (let index = 0; index < keySplit.length - 1; index++) {
        if (isNumber(keySplit[index])) {
          parentLength = index + 1;
        } else if (++namedSegments <= sharedParent.length) {
          parentLength = index + 1;
        }
      }
      const parent = keySplit.slice(0, parentLength);
      if (!parent.some(isNumber)) parent.unshift("_");
      const keyForSame = parent.join(".");
      if (!sameItem[keyForSame]) {
        sameItem[keyForSame] = [];
      }
      sameItem[keyForSame].push({
        key: key,
        value: flatData[key],
      });
    }
    Object.keys(sameItem).forEach((key) => {
      const item = sameItem[key];
      const values: any[] = [];
      inc.params?.forEach((param) => {
        const find = item.find((inItem: any) =>
          inItem.key.split(".").filter((part: string) => isNotNumber(part)).join(".") === param
        );
        if (find) values.push(find.value);
      });
      if (values.length !== params.length) return;
      identities.push({
        key: key + "." + inc.model,
        value: null,
        params: values,
      });
    });
  }
  return identities;
}
function identityKey(value: unknown): string | undefined {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
}

export function mapDataFromList({
  inc,
  keyNames,
  identities,
  flatData,
  data,
}: {
  inc: Include;
  keyNames: string[];
  identities: Identity[];
  flatData: any;
  data: any[];
}) {
  if (!Array.isArray(data)) {
    const path = inc.at && !inc.whole ? ` at "${inc.at}"` : "";
    throw new TypeError(
      `[including] Model "${inc.model}" expected an array for batch mapping${path}, received ${typeof data}. Check the "at" option.`
    );
  }

  const local = inc.local;
  // สร้าง Map ครั้งเดียวเมื่อหลายแถวใช้ ID เดี่ยวและระบุฟิลด์ local
  // ถ้าค้นครั้งเดียว find() หยุดได้ทันทีที่เจอ ส่วนชุด ID ต้องเก็บทุกแถวที่ตรงตามลำดับจาก API
  if (local && identities.length > 1 && identities.every(({ value }) => !Array.isArray(value))) {
    const first = new Map<string, unknown>();
    for (const row of data) {
      if (row == null || typeof row !== "object") continue;
      const key = identityKey(row[local]);
      // ถ้า ID ซ้ำ ให้เก็บแถวแรกเหมือน find() รวมถึงกรณีที่ 1 กับ "1" ใช้คีย์เดียวกัน
      if (key !== undefined && !first.has(key)) first.set(key, row);
    }
    identities.forEach(({ value }, i) => {
      const key = identityKey(value);
      flatData[keyNames[i]] = key === undefined ? null : first.get(key) ?? null;
    });
    return flatData;
  }

  const matches = (row: any, keys: Set<string>) => {
    if (row == null || typeof row !== "object") return false;
    const hasKey = (value: unknown) => {
      const key = identityKey(value);
      return key !== undefined && keys.has(key);
    };
    return local ? hasKey(row[local]) : Object.values(row).some(hasKey);
  };

  identities.forEach(({ value }, index) => {
    const isList = Array.isArray(value);
    const keys = new Set<string>();
    for (const id of isList ? value : [value]) {
      const key = identityKey(id);
      if (key !== undefined) keys.add(key);
    }
    const keyName = keyNames[index];
    if (keys.size === 0) {
      flatData[keyName] = isList ? [] : null;
    } else if (isList) {
      flatData[keyName] = data.filter((row) => matches(row, keys));
    } else {
      flatData[keyName] = data.find((row) => matches(row, keys)) ?? null;
    }
  });
  return flatData;
}
