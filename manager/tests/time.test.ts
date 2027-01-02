import { test, expect } from "vitest";
import { shopTime } from "../src/common";
import { actionFor } from "../src/Refunds";
import type { Model, SettingsData } from "../src/api";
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
const at = (time: string, s: SettingsData = settings) =>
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

test("특별 영업이 요일을 대체하고 휴무일이 우선한다", () => {
  const s = {
    ...settings,
    specialHours: [
      { date: "2027-01-01", hours: [["21:00", "04:00"]] },
      { date: "2027-01-02", hours: [["10:00", "15:00"]] },
    ],
  };
  expect(at("03:59", s).reason).toBe("");
  expect(at("09:59", s).reason).toBeTruthy();
  expect(at("12:00", s).reason).toBe("");
  expect(at("12:00", { ...s, closedDates: ["2027-01-02"] }).reason).toContain(
    "쉬는 날",
  );
});
test("중지 해제 시각에도 영업시간을 적용한다", () => {
  const s = {
    ...settings,
    paused: true,
    pausedUntil: "2027-01-02T12:00:00+09:00",
  };
  expect(at("11:59", s).reason).toContain("멈췄");
  expect(at("12:00", s).reason).toContain("영업시간");
  expect(at("13:00", s).reason).toBe("");
});
test("수령 후 자정을 지나 영업일 경계까지 환불", () => {
  const order = {
    status: "PICKED_UP",
    orderId: "test",
    createdAt: "2027-01-01T23:00:00+09:00",
    totalWon: 1000,
    payment: { orderId: "test", status: "SUCCEEDED", amountWon: 1000 },
  } as Model["Order"];
  expect(
    actionFor(order, settings, Date.parse("2027-01-02T04:59:59+09:00")),
  ).toBe("refund");
  expect(
    actionFor(order, settings, Date.parse("2027-01-02T05:00:00+09:00")),
  ).toBeUndefined();
});
