import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMonths, alignDue, anchorDayFor, diffDays, futureOccurrences, isValidDate, nextOccurrence, nowInTokyo, type Repeat, repeatLabel, todayInTokyo,
} from "../../shared/dates.ts";

const rule = (repeat: Partial<Repeat>): Repeat => ({
  unit: "week", every: 1, anchorDay: 1, weekdays: [], nth: null, until: null, remaining: null, ...repeat,
});
const weekly = rule({});
const nextDue = (due: string, repeat: Repeat, today: string) => nextOccurrence(due, repeat, today)?.date;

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

test("曜日を選んだ繰り返し・隔週・第2土曜・最後の金曜", () => {
  const dates = (due: string, repeat: Repeat, to = "2027-03-31") => futureOccurrences(due, repeat, due, to);
  // 2027-01-05 は火曜
  assert.deepEqual(dates("2027-01-05", rule({ weekdays: [2, 5] }), "2027-01-15"), ["2027-01-08", "2027-01-12", "2027-01-15"]);
  assert.deepEqual(dates("2027-01-08", rule({ every: 2, weekdays: [2, 5] }), "2027-02-05"), ["2027-01-19", "2027-01-22", "2027-02-02", "2027-02-05"]);
  assert.deepEqual(dates("2027-01-09", rule({ unit: "month", nth: { week: 2, weekday: 6 } })), ["2027-02-13", "2027-03-13"]);
  assert.deepEqual(dates("2027-01-29", rule({ unit: "month", nth: { week: -1, weekday: 5 } })), ["2027-02-26", "2027-03-26"]);
});

test("期限を、繰り返しの決まりに合う日にそろえる", () => {
  assert.equal(alignDue("2027-01-09", rule({ weekdays: [2] })), "2027-01-12");
  assert.equal(alignDue("2027-01-09", rule({ unit: "month", nth: { week: 2, weekday: 6 } })), "2027-01-09");
  assert.equal(alignDue("2027-01-10", rule({ unit: "month", nth: { week: 2, weekday: 6 } })), "2027-02-13");
  assert.equal(alignDue("2027-01-10", rule({ unit: "month" })), "2027-01-10");
});

test("繰り返しの終わり：日付まで・回数まで", () => {
  assert.deepEqual(futureOccurrences("2027-01-10", rule({ until: "2027-01-24" }), "2027-01-10", "2027-12-31"), ["2027-01-17", "2027-01-24"]);
  assert.deepEqual(futureOccurrences("2027-01-10", rule({ remaining: 2 }), "2027-01-10", "2027-12-31"), ["2027-01-17"]);
  assert.equal(nextOccurrence("2027-01-10", rule({ remaining: 1 }), "2027-01-10"), null);
});

test("繰り返しの呼び名と、日本時間のいま", () => {
  assert.equal(repeatLabel(rule({ weekdays: [2, 5] })), "毎週火・金");
  assert.equal(repeatLabel(rule({ every: 2, weekdays: [2] })), "隔週火");
  assert.equal(repeatLabel(rule({ unit: "month", nth: { week: 2, weekday: 6 }, remaining: 3 })), "毎月第2土曜（残り3回）");
  assert.equal(nowInTokyo(new Date("2027-01-01T15:05:00Z")), "2027-01-02T00:05");
});

test("毎月・毎年の基準の日：直していなければ保ち、期限・単位・決め方を変えたら期限の日にする", () => {
  const repeat = { unit: "month", every: 1, anchorDay: 31, weekdays: [], nth: null, until: null, remaining: null } as const;
  const before = { dueOn: "2027-02-28", repeat: { ...repeat, weekdays: [] } };
  assert.equal(anchorDayFor("2027-02-28", "month", before), 31);
  assert.equal(anchorDayFor("2027-02-27", "month", before), 27);
  assert.equal(anchorDayFor("2027-02-28", "year", before), 28);
  assert.equal(anchorDayFor("2027-02-28", "month", { ...before, repeat: { ...before.repeat, nth: { week: -1, weekday: 0 } } }), 28);
  assert.equal(anchorDayFor("2027-02-28", "month"), 28);
});
