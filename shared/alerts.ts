// 「誰が、何に気づくべきか」の決まり。画面と、通知用のまとめ（server/src/notices.ts）の両方で使う。

import type { Task } from "../server/src/actions.ts";
import { diffDays, todayInTokyo } from "./dates.ts";

export type AlertKey = "over" | "today" | "soon" | "follow";

/** 外に渡したまま聞く日を決めていないとき、この日数で「様子を聞く」に出す */
export const FOLLOW_UP_FALLBACK_DAYS = 7;

/** now は日本時間の YYYY-MM-DDTHH:MM。1つのタスクが複数に当てはまることもある */
export function alertsOf(task: Task, now: string): AlertKey[] {
  if (task.status === "done") return [];
  const today = now.slice(0, 10);
  const result = new Set<AlertKey>();
  const due = (date: string | null, time: string | null = null) => {
    if (!date) return;
    if (`${date}T${time ?? "99"}` < now) result.add("over");
    else if (diffDays(today, date) <= 3) result.add("soon");
  };
  due(task.dueOn, task.dueTime);
  for (const s of task.steps) if (!s.done) due(s.dueOn);
  if ((task.doOn && task.doOn <= today) || (task.remindAt && task.remindAt <= now)) result.add("today");
  if (task.watcherId !== null) {
    const waited = diffDays(todayInTokyo(new Date(task.ballSince)), today);
    if (task.followUpOn ? task.followUpOn <= today : waited >= FOLLOW_UP_FALLBACK_DAYS) result.add("follow");
  }
  return [...result];
}

/** 気づくべき家族。未定なら全員、外にあるなら様子を聞く人、手順に担当がいればその人も */
export function concerns(task: Task, memberId: number): boolean {
  if (task.steps.find((s) => !s.done)?.holderId === memberId) return true;
  return task.holderId === null || (task.watcherId ?? task.holderId) === memberId;
}
