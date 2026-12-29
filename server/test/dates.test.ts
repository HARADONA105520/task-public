import assert from "node:assert/strict";
import { test } from "node:test";
import { addMonths, diffDays, futureOccurrences, isValidDate, nextDue, todayInTokyo } from "../../shared/dates.ts";

const weekly = { unit: "week", every: 1, anchorDay: 1 } as const;

test("今日は、サーバーの場所によらず日本の日付", () => {
  assert.equal(todayInTokyo(new Date("2027-01-01T14:59:00Z")), "2027-01-01");
  assert.equal(todayInTokyo(new Date("2027-01-01T15:00:00Z")), "2027-01-02");
});

test("存在しない日付を断る", () => {
  assert.equal(isValidDate("2028-02-29"), true);
  assert.equal(isValidDate("2027-02-29"), false);
  assert.equal(isValidDate("2027-1-1"), false);
  assert.equal(isValidDate("9999-12-31"), false);
});

test("月をまたぐ計算は月末に合わせる", () => {
  assert.equal(addMonths("2027-12-31", 2), "2028-02-29");
  assert.equal(addMonths("2027-02-28", 1, 31), "2027-03-31");
  assert.equal(addMonths("2027-01-15", -1), "2026-12-15");
});

test("次回の期限：早めに終えても次の回、放置していたら今日以降の回", () => {
  assert.equal(nextDue("2027-01-10", weekly, "2027-01-08"), "2027-01-17");
  assert.equal(nextDue("2027-01-10", weekly, "2027-01-26"), "2027-01-31");
  assert.equal(nextDue("2027-01-10", weekly, "2027-01-24"), "2027-01-24");
});

test("カレンダーの予告は、範囲内で、いまの回を含まない", () => {
  assert.deepEqual(futureOccurrences("2027-01-10", weekly, "2027-01-10", "2027-01-25"), ["2027-01-17", "2027-01-24"]);
  assert.equal(diffDays("2026-12-31", "2027-01-02"), 2);
});
