import type { AlertKey } from "../../shared/alerts.ts";
import { diffDays, todayInTokyo, WEEKDAYS, weekday } from "../../shared/dates.ts";

export function dateLabel(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}（${WEEKDAYS[weekday(date)]}）`;
}

export type DueTone = "over" | "soon" | "normal";

/** now は日本時間の YYYY-MM-DDTHH:MM */
export function dueInfo(due: string, time: string | null, now: string): { label: string; tone: DueTone } {
  const days = diffDays(now.slice(0, 10), due);
  if (days < 0) return { label: `${-days}日超過`, tone: "over" };
  if (days === 0 && time && time < now.slice(11)) return { label: "時刻を過ぎました", tone: "over" };
  if (days === 0) return { label: "今日まで", tone: "over" };
  if (days === 1) return { label: "明日まで", tone: "soon" };
  return { label: `あと${days}日`, tone: days <= 3 ? "soon" : "normal" };
}

/** タマが同じところに長くあるときだけ出す日数 */
export function stuckDays(at: number, today: string): number | null {
  const days = diffDays(todayInTokyo(new Date(at)), today);
  return days >= 7 ? days : null;
}

export function sinceLabel(at: number, today: string): string {
  const days = diffDays(todayInTokyo(new Date(at)), today);
  return days <= 0 ? "今日から" : `${days}日前から`;
}

export function dateTimeLabel(at: number): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(at);
}

/** "2027-01-10T18:00" → 1/10（日） 18:00 */
export function localDateTimeLabel(value: string): string {
  return `${dateLabel(value.slice(0, 10))} ${value.slice(11)}`;
}

export const ALERTS: { key: AlertKey; icon: string; label: string }[] = [
  { key: "over", icon: "🔥", label: "期限切れ" },
  { key: "today", icon: "👟", label: "今日やる" },
  { key: "soon", icon: "⏰", label: "3日以内" },
  { key: "follow", icon: "👂", label: "様子を聞く" },
];
