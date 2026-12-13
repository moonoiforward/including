import { flatten, unflatten } from './flat';
export default class MyObject {
  static filterDuplicate(arr: any[]) {
    // ใช้ Set ตรวจค่าซ้ำ แต่ยังใช้ filter เพื่อข้ามช่องว่างในอาร์เรย์
    // ตัด NaN ออกเหมือนเดิม เพราะ indexOf(NaN) คืน -1 เสมอ
    const seen = new Set();
    return arr.filter((item) => {
      if (Number.isNaN(item) || seen.has(item)) return false;
      seen.add(item);
      return true;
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
