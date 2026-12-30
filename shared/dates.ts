// 日付の計算。日付は "YYYY-MM-DD" の文字列で扱い、時刻やサーバーのタイムゾーンの影響を受けないようにする。

export const TIME_ZONE = "Asia/Tokyo";

export const REPEAT_UNITS = ["day", "week", "month", "year"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];
export type Repeat = {
  unit: RepeatUnit;
  every: number;
  /** 毎月31日 → 2月28日 → 3月31日 と戻れるように、もともとの「日」を覚えておく */
  anchorDay: number;
  /** 毎週のとき：繰り返す曜日（0 = 日曜）。空なら期限と同じ曜日 */
  weekdays: number[];
  /** 毎月のとき：「第2土曜」のような決め方。week の -1 は最後の週 */
  nth: { week: number; weekday: number } | null;
  /** この日を過ぎたら終わる */
  until: string | null;
  /** いまの回を含む、残りの回数 */
  remaining: number | null;
};

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 実在する日付か。打ち間違い（9999年など）で計算が終わらなくなるのを防ぐため、2000〜2099年に限る */
export function isValidDate(date: string): boolean {
  return /^20\d{2}-\d{2}-\d{2}$/.test(date) && fromUtc(toUtc(date)) === date;
}

export function todayInTokyo(now: Date = new Date()): string {
  // sv-SE は YYYY-MM-DD 形式で返る
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE }).format(now);
}

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

/** to - from（日数） */
export function diffDays(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

export function dayOfMonth(date: string): number {
  return Number(date.slice(8));
}

/** 0 = 日曜 */
export function weekday(date: string): number {
  return new Date(toUtc(date)).getUTCDay();
}

export function addMonths(date: string, months: number, anchorDay = dayOfMonth(date)): string {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const lastDay = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return fromUtc(Date.UTC(y, m - 1 + months, Math.min(anchorDay, lastDay)));
}

/** その月の第n何曜日。week が -1 なら最後 */
function nthWeekday(month: string, nth: { week: number; weekday: number }): string {
  const first = `${month.slice(0, 8)}01`;
  if (nth.week === -1) {
    const last = addDays(addMonths(first, 1), -1);
    return addDays(last, -((weekday(last) - nth.weekday + 7) % 7));
  }
  return addDays(first, ((nth.weekday - weekday(first) + 7) % 7) + (nth.week - 1) * 7);
}

function step(date: string, repeat: Repeat): string {
  switch (repeat.unit) {
    case "day":
      return addDays(date, repeat.every);
    case "week": {
      const later = repeat.weekdays.filter((w) => w > weekday(date));
      if (later.length > 0) return addDays(date, Math.min(...later) - weekday(date));
      const first = repeat.weekdays.length > 0 ? Math.min(...repeat.weekdays) : weekday(date);
      return addDays(date, repeat.every * 7 + first - weekday(date));
    }
    case "month":
      if (repeat.nth) return nthWeekday(addMonths(`${date.slice(0, 8)}01`, repeat.every), repeat.nth);
      return addMonths(date, repeat.every, repeat.anchorDay);
    case "year":
      return addMonths(date, repeat.every * 12, repeat.anchorDay);
  }
}

/** 入力された期限を、繰り返しの決まりに合う最初の日にそろえる（火曜の繰り返しなのに期限が月曜、を直す） */
export function alignDue(due: string, repeat: Pick<Repeat, "unit" | "weekdays" | "nth">): string {
  if (repeat.unit === "week" && repeat.weekdays.length > 0) {
    let d = due;
    while (!repeat.weekdays.includes(weekday(d))) d = addDays(d, 1);
    return d;
  }
  if (repeat.unit === "month" && repeat.nth) {
    const same = nthWeekday(due, repeat.nth);
    return same >= due ? same : nthWeekday(addMonths(`${due.slice(0, 8)}01`, 1), repeat.nth);
  }
  return due;
}

/**
 * 毎月・毎年の繰り返しで基準にする「日」。
 * 期限も単位も変えていないなら、もともとの日を保つ（31日始まりのタスクを2月に直しても、28日に固定されないように）。
 * 「第2土曜」から日付の繰り返しに変えたときは、前の基準は使わず、いまの期限の日にする。
 */
export function anchorDayFor(due: string, unit: RepeatUnit, before?: { dueOn: string | null; repeat: Repeat | null }): number {
  const old = before?.repeat;
  const keep = old && (unit === "month" || unit === "year") && before.dueOn === due && old.unit === unit && !old.nth;
  return keep ? old.anchorDay : dayOfMonth(due);
}

/** いまの回より後の回を、順に返す。終わりの条件が来たら止まる */
function* occurrences(due: string, repeat: Repeat): Generator<{ date: string; repeat: Repeat }> {
  let current = repeat;
  for (let date = step(due, repeat); isValidDate(date); date = step(date, repeat)) {
    if (current.remaining !== null) current = { ...current, remaining: current.remaining - 1 };
    if ((current.remaining !== null && current.remaining < 1) || (repeat.until && date > repeat.until)) return;
    yield { date, repeat: current };
  }
}

/** 次の回。長く放置されていた場合は、過ぎた回を飛ばして今日以降の回にする。もう終わりなら null */
export function nextOccurrence(due: string, repeat: Repeat, today: string): { date: string; repeat: Repeat } | null {
  for (const next of occurrences(due, repeat)) if (next.date >= today) return next;
  return null;
}

/** due より後で、from〜to に入る今後の回（カレンダーの予告表示用） */
export function futureOccurrences(due: string, repeat: Repeat, from: string, to: string): string[] {
  const result: string[] = [];
  for (const { date } of occurrences(due, repeat)) {
    if (date > to) break;
    if (date >= from) result.push(date);
  }
  return result;
}

export const WEEKDAYS = "日月火水木金土";

export function repeatLabel(repeat: Repeat): string {
  const { unit, every, weekdays, nth, until, remaining } = repeat;
  const base =
    every === 1
      ? { day: "毎日", week: "毎週", month: "毎月", year: "毎年" }[unit]
      : unit === "week" && every === 2
        ? "隔週"
        : `${every}${{ day: "日", week: "週間", month: "か月", year: "年" }[unit]}ごと`;
  let on = "";
  if (unit === "week" && weekdays.length > 0) on = [...weekdays].sort().map((w) => WEEKDAYS[w]).join("・");
  if (unit === "month" && nth) on = `${nth.week === -1 ? "最後の" : `第${nth.week}`}${WEEKDAYS[nth.weekday]}曜`;
  const [, m, d] = (until ?? "").split("-").map(Number);
  return base + on + (until ? `（${m}/${d}まで）` : remaining !== null ? `（残り${remaining}回）` : "");
}

/** 日本時間の "YYYY-MM-DDTHH:MM"。文字列のまま大小を比べられる */
export function nowInTokyo(now: Date = new Date()): string {
  const time = new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(now);
  return `${todayInTokyo(now)}T${time}`;
}

export function isValidTime(time: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}
