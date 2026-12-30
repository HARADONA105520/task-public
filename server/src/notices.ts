// 相手に知らせる文章。画面の「新着」と、Muse などが画面の外へ通知するときの両方で使う。

import { alertsOf, concerns } from "../../shared/alerts.ts";
import type { EventType, Holder, Task } from "./actions.ts";
import { todayInTokyo } from "../../shared/dates.ts";
import type { Db } from "./runtime.ts";

/** toMe は、自分が動く番になった知らせ */
export type Notice = { id: number; toMe: boolean; taskId: number; icon: string; text: string; message: string; at: number };

type Row = {
  id: number;
  task_id: number;
  type: EventType;
  actor_id: number | null;
  from_id: number | null;
  to_id: number | null;
  message: string;
  at: number;
  title: string;
  holder_id: number | null;
  watcher_id: number | null;
};

/** afterId より後に起きた、memberId が知るべきこと。本人がしたことは含まない */
export function noticesFor(db: Db, memberId: number, afterId: number): Notice[] {
  const names = new Map(db.prepare("SELECT id, name FROM holders").all().map((h) => [h.id as number, h.name as string]));
  const rows = db
    .prepare(
      `SELECT e.*, t.title, t.holder_id, t.watcher_id FROM events e JOIN tasks t ON t.id = e.task_id
       WHERE e.id > ? AND e.actor_id != ? AND t.deleted_at IS NULL
         AND (e.type IN ('created', 'passed', 'comment', 'done', 'reopened') OR (e.type IN ('watch_changed', 'received') AND e.to_id = ?))
         -- もう受け取った・呼び戻された・終わったタマを、「届きました」として出さない
         AND NOT (e.type IN ('created', 'passed') AND e.to_id = ?
           AND EXISTS (SELECT 1 FROM events r WHERE r.task_id = e.task_id AND r.id > e.id
             AND (r.type = 'done' OR (r.type IN ('received', 'passed') AND r.from_id = ?))))
       ORDER BY e.id DESC LIMIT 50`,
    )
    .all(afterId, memberId, memberId, memberId, memberId) as unknown as Row[];
  return rows.map((e) => {
    const [icon, what] = describe(e, memberId, (id) => (id === null ? "未定" : (names.get(id) ?? "")));
    return { id: e.id, toMe: e.type !== "received" && e.to_id === memberId, taskId: e.task_id, icon, text: `${what}：${e.title}`, message: e.type === "watch_changed" ? "" : e.message, at: e.at };
  });
}

function describe(e: Row, me: number, name: (id: number | null) => string): [string, string] {
  const actor = name(e.actor_id);
  const watching = e.watcher_id === me && e.holder_id === e.to_id ? "（様子を聞くのはあなた）" : "";
  switch (e.type) {
    case "created":
      if (e.to_id === me) return ["🙌", `${actor}からタマが届きました`];
      return ["🆕", `${actor}が追加しました${e.to_id === null ? "（持つ人は未定）" : watching}`];
    case "passed":
      if (e.to_id === me) return ["🙌", `${actor}からタマが届きました`];
      if (e.to_id === e.actor_id) return ["🙋", `${actor}がタマを受け取りました`];
      return e.to_id === null ? ["❔", `${actor}が未定に戻しました`] : ["⚽", `${actor}が${name(e.to_id)}に渡しました${watching}`];
    case "received":
      return ["🤝", `${actor}が受け取りました`];
    case "comment":
      return ["💬", `${actor}のひとこと`];
    case "done":
      return ["🎉", `${actor}が完了しました`];
    case "reopened":
      return ["↩️", `${actor}が完了を取り消しました`];
    default:
      return ["👂", "様子を聞く人が、あなたになりました"];
  }
}

export type Digest = { holderId: number; name: string; count: number; text: string };

const SECTIONS = [
  ["over", "🔥 期限切れ"],
  ["today", "👟 今日やる"],
  ["follow", "👂 様子を聞く"],
  ["soon", "⏰ 3日以内"],
] as const;

/** 朝に送るまとめ。1つのタスクは、いちばん急ぐ見出しに1回だけ載せる */
export function digestFor(member: Holder, tasks: Task[], holders: Holder[], now: string): Digest {
  const mine = tasks.filter((t) => t.status !== "done" && concerns(t, member.id));
  const used = new Set<number>();
  const blocks: string[] = [];
  for (const [key, label] of SECTIONS) {
    const items = mine.filter((t) => !used.has(t.id) && alertsOf(t, now).includes(key));
    if (items.length === 0) continue;
    for (const t of items) used.add(t.id);
    const line = (t: Task) => {
      const holder = holders.find((h) => h.id === t.holderId);
      const where = t.holderId === null ? "（持つ人は未定）" : holder?.kind === "external" ? `（${holder.name}）` : "";
      return `・${t.title}${where}`;
    };
    blocks.push(`${label}\n${items.map(line).join("\n")}`);
  }
  const arrived = tasks.filter((t) => t.deliveringFrom !== null && t.holderId === member.id);
  if (arrived.length > 0) blocks.push(`📦 届いていて、まだ受け取っていないタマ ${arrived.length}個`);
  const waiting = tasks.filter((t) => t.deliveringFrom === member.id && todayInTokyo(new Date(t.ballSince)) < now.slice(0, 10));
  if (waiting.length > 0) blocks.push(`📦 渡したまま、まだ受け取られていないタマ\n${waiting.map((t) => `・${t.title}`).join("\n")}`);
  // 配達の知らせだけの日も、まとめが送られるように数える
  for (const t of [...arrived, ...waiting]) used.add(t.id);
  const undecided = tasks.filter((t) => t.status !== "done" && t.holderId === null).length;
  if (undecided > 0) blocks.push(`❔ 持つ人が未定のタマ ${undecided}個`);
  return { holderId: member.id, name: member.name, count: used.size, text: blocks.join("\n\n") };
}
