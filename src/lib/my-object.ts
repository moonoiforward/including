import { flatten, unflatten } from './flat';
export default class MyObject {
  static filterDuplicate(arr: any[]) {
    return arr.filter(function (item, pos) {
      return arr.indexOf(item) == pos;
    });
  }
  static unflatten(data: any) {
    return unflatten(data);
  }
  static get(key: string, data: any) {
    const keyR = key.split(".");
    for (let keyInR of keyR) {
      if (keyInR !== "") {
        data = data?.[keyInR] ?? null;
      }
    }
    return data;
  }
  static flatten(data: any) {
    return flatten(data, true);
  }
}
