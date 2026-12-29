import { diffDays, todayInTokyo, weekday } from "../../shared/dates.ts";
import type { Task } from "./api.ts";

const WEEKDAYS = "日月火水木金土";

export function dateLabel(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d}（${WEEKDAYS[weekday(date)]}）`;
}

export type DueTone = "over" | "soon" | "normal";

export function dueInfo(due: string, today: string): { label: string; tone: DueTone } {
  const days = diffDays(today, due);
  if (days < 0) return { label: `${-days}日超過`, tone: "over" };
  if (days === 0) return { label: "今日まで", tone: "over" };
  if (days === 1) return { label: "明日まで", tone: "soon" };
  return { label: `あと${days}日`, tone: days <= 3 ? "soon" : "normal" };
}

/** タマが同じところに長くあるときだけ出す日数 */
export function stuckDays(at: number, today: string): number | null {
  const days = diffDays(todayInTokyo(new Date(at)), today);
  return days >= 3 ? days : null;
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

export const ALERTS = [
  { key: "over", icon: "🔥", label: "期限切れ" },
  { key: "soon", icon: "⏰", label: "3日以内" },
  { key: "follow", icon: "👂", label: "様子を聞く" },
] as const;
export type AlertKey = (typeof ALERTS)[number]["key"];

/** お知らせの対象かどうか。1つのタスクが「3日以内」と「様子を聞く」の両方になることもある */
export function alertsOf(task: Task, today: string): AlertKey[] {
  if (task.status === "done") return [];
  const result: AlertKey[] = [];
  if (task.dueOn) {
    const days = diffDays(today, task.dueOn);
    if (days < 0) result.push("over");
    else if (days <= 3) result.push("soon");
  }
  if (task.followUpOn && task.followUpOn <= today) result.push("follow");
  return result;
}
