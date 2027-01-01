import { test, expect } from "vitest";
import { shopTime } from "../src/common";
import type { Model } from "../src/api";
const settings: Model["StoreSettings"] = {
  businessDayStart: "05:00",
  paused: false,
  hours: {
    fri: [["18:00", "02:00"]],
    sat: [
      ["09:00", "11:00"],
      ["13:00", "17:00"],
    ],
  },
  closedDates: [],
  pickupLabel: null,
  baseLevel: 1,
  revision: 1,
  appPaymentEnabled: true,
  preorderEnabled: false,
  cashEnabled: true,
  flags: { voice: true, handoff: true, camera: true, newLayout: true },
};
const at = (time: string, s = settings) =>
  shopTime(s, Date.parse("2027-01-02T" + time + ":00+09:00"));
test("영업일과 자정 이후 영업", () => {
  expect(at("01:59")).toEqual({ businessDate: "2027-01-01", reason: "" });
  expect(at("02:00").reason).toBeTruthy();
  expect(at("05:00").businessDate).toBe("2027-01-02");
});
test("휴게 시간과 재개", () => {
  expect(at("11:30").reason).toBeTruthy();
  expect(at("13:00").reason).toBe("");
});
test("휴무일과 정지 우선순위", () => {
  const day = { ...settings, closedDates: ["2027-01-02"] };
  expect(at("01:00", day).reason).toContain("쉬는 날");
  expect(at("13:00", { ...day, paused: true }).reason).toContain("멈췄");
});
