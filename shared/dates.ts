// 日付の計算。日付は "YYYY-MM-DD" の文字列で扱い、時刻やサーバーのタイムゾーンの影響を受けないようにする。

export const TIME_ZONE = "Asia/Tokyo";

export const REPEAT_UNITS = ["day", "week", "month", "year"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];
export type Repeat = {
  unit: RepeatUnit;
  every: number;
  /** 毎月31日 → 2月28日 → 3月31日 と戻れるように、もともとの「日」を覚えておく */
  anchorDay: number;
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

function step(date: string, repeat: Repeat): string {
  switch (repeat.unit) {
    case "day":
      return addDays(date, repeat.every);
    case "week":
      return addDays(date, repeat.every * 7);
    case "month":
      return addMonths(date, repeat.every, repeat.anchorDay);
    case "year":
      return addMonths(date, repeat.every * 12, repeat.anchorDay);
  }
}

/** 次回の期限。長く放置されていた場合は、過ぎた回を飛ばして今日以降の回にする。 */
export function nextDue(due: string, repeat: Repeat, today: string): string {
  let next = step(due, repeat);
  while (next < today) next = step(next, repeat);
  return next;
}

/** due より後で、from〜to に入る今後の回（カレンダーの予告表示用） */
export function futureOccurrences(due: string, repeat: Repeat, from: string, to: string): string[] {
  const result: string[] = [];
  for (let d = step(due, repeat); d <= to; d = step(d, repeat)) {
    if (d >= from) result.push(d);
  }
  return result;
}

export function repeatLabel(repeat: Pick<Repeat, "unit" | "every">): string {
  const { unit, every } = repeat;
  if (every === 1) return { day: "毎日", week: "毎週", month: "毎月", year: "毎年" }[unit];
  return `${every}${{ day: "日", week: "週間", month: "か月", year: "年" }[unit]}ごと`;
}
