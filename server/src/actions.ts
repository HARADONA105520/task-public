// アプリの操作はすべてここにある。画面は POST ./actions に { action, args } を送って呼び出す。

import { z } from "zod";
import {
  addDays,
  alignDue,
  anchorDayFor,
  dayOfMonth,
  diffDays,
  isValidDate,
  isValidTime,
  nextOccurrence,
  nowInTokyo,
  REPEAT_UNITS,
  todayInTokyo,
  type Repeat,
} from "../../shared/dates.ts";
import { CATEGORY_ICONS, EXTERNAL_ICONS, MEMBER_ICONS } from "../../shared/icons.ts";
import { WAIT_KINDS, type WaitKind } from "../../shared/waits.ts";
import { concerns } from "../../shared/alerts.ts";
import { digestFor, noticesFor } from "./notices.ts";
import { type Ctx, type Db, defineAction, transaction, UserError } from "./runtime.ts";
import { DEFAULT_CATEGORIES, DEFAULT_EXTERNALS } from "./schema.ts";

// ---- 型 --------------------------------------------------------------------

export type Holder = { id: number; kind: "member" | "external"; name: string; icon: string; contact: string; archived: boolean };
export type Category = { id: number; name: string; color: string; icon: string; archived: boolean };
export type Step = { id: number; title: string; done: boolean; holderId: number | null; dueOn: string | null };
export type Link = { label: string; value: string };
export type TaskStatus = "todo" | "doing" | "done";
export type Task = {
  id: number;
  title: string;
  note: string;
  links: Link[];
  categoryId: number | null;
  doOn: string | null;
  doTime: string | null;
  dueOn: string | null;
  dueTime: string | null;
  remindAt: string | null;
  status: TaskStatus;
  /** いまタマを持っている人。null は未定（どちらでも） */
  holderId: number | null;
  ballSince: number;
  /** 配達中のとき、渡した家族。持っている人が受け取ると null になる */
  deliveringFrom: number | null;
  /** 様子を聞く家族。タマが外にある間は必ずいて、それ以外は null */
  watcherId: number | null;
  followUpOn: string | null;
  waitKind: WaitKind | null;
  waitFor: string;
  /** いちばん新しいひとこと */
  lastNote: { by: number | null; message: string } | null;
  repeat: Repeat | null;
  steps: Step[];
  version: number;
  createdBy: number | null;
  createdAt: number;
  doneAt: number | null;
  doneBy: number | null;
  lastEventId: number;
};
export type EventType =
  | "created"
  | "repeated" // 前の回の完了で、次回分としてできた
  | "passed"
  | "received" // 渡されたタマを、相手が受け取った
  | "comment"
  | "step_done"
  | "step_undone"
  | "due_changed"
  | "edited"
  | "watch_changed"
  | "skipped"
  | "done"
  | "reopened";
export type TaskEvent = {
  id: number;
  taskId: number;
  /** その回の期限。繰り返しの履歴を、回ごとに分けて見せるため */
  dueOn: string | null;
  type: EventType;
  actorId: number | null;
  fromId: number | null;
  toId: number | null;
  message: string;
  at: number;
};

type TaskRow = {
  id: number;
  series_id: number;
  title: string;
  note: string;
  links: string;
  category_id: number | null;
  do_on: string | null;
  do_time: string | null;
  due_on: string | null;
  due_time: string | null;
  remind_at: string | null;
  status: TaskStatus;
  holder_id: number | null;
  first_holder_id: number | null;
  ball_since: number;
  delivering_from: number | null;
  watcher_id: number | null;
  follow_up_on: string | null;
  wait_kind: WaitKind | null;
  wait_for: string;
  repeat: string | null;
  next_task_id: number | null;
  version: number;
  created_by: number | null;
  created_at: number;
  done_by: number | null;
  done_at: number | null;
  deleted_at: number | null;
};
type StepInput = { title: string; holderId: number | null; dueOn: string | null };

// ---- 入力の検査 ------------------------------------------------------------

const id = z.number().int().positive();
const name = z.string().trim().min(1, "名前を入れてください").max(20, "名前は20文字までです");
const date = z.string().refine(isValidDate, "日付が正しくありません");
const color = z.string().regex(/^#[0-9a-f]{6}$/i, "色が正しくありません");
const iconIn = (icons: string[]) => z.string().refine((v) => icons.includes(v), "絵文字を選んでください");
const time = z.string().refine(isValidTime, "時刻が正しくありません");
const dateTime = z.string().refine((v) => v[10] === "T" && isValidDate(v.slice(0, 10)) && isValidTime(v.slice(11)), "お知らせの日時が正しくありません");
const weekdayNo = z.number().int().min(0).max(6);
const repeatInput = z.object({
  unit: z.enum(REPEAT_UNITS),
  every: z.number().int().min(1, "間隔は1以上にしてください").max(99, "間隔は99までです"),
  weekdays: z.array(weekdayNo).max(7).default([]),
  nth: z.object({ week: z.number().int().refine((w) => w === -1 || (w >= 1 && w <= 4), "第何週かを選んでください"), weekday: weekdayNo }).nullable().default(null),
  until: date.nullable().default(null),
  remaining: z.number().int().min(1, "回数は1以上にしてください").max(999, "回数は999までです").nullable().default(null),
});
const waitFields = {
  waitKind: z.enum(WAIT_KINDS).nullable().default(null),
  waitFor: z.string().trim().max(60, "待っているものは60文字までです").default(""),
};
const taskFields = {
  title: z.string().trim().min(1, "タスク名を入れてください").max(80, "タスク名は80文字までです"),
  note: z.string().trim().max(1000, "メモは1000文字までです").default(""),
  links: z
    .array(
      z.object({
        label: z.string().trim().max(30, "リンクの名前は30文字までです").default(""),
        value: z.string().trim().min(1, "URLや電話番号を入れてください").max(500, "URLは500文字までです"),
      }),
    )
    .max(10, "リンク・連絡先は10個までです")
    .default([]),
  categoryId: id.nullable().default(null),
  doOn: date.nullable().default(null),
  doTime: time.nullable().default(null),
  dueOn: date.nullable().default(null),
  dueTime: time.nullable().default(null),
  remindAt: dateTime.nullable().default(null),
  repeat: repeatInput.nullable().default(null),
  ...waitFields,
};
const stepFields = {
  title: z.string().trim().min(1, "手順の名前を入れてください").max(80, "手順は80文字までです"),
  holderId: id.nullable().default(null),
  dueOn: date.nullable().default(null),
};
const message = z.string().trim().max(300, "ひとことは300文字までです");

// ---- 共通の処理 ------------------------------------------------------------

function viewer(ctx: Ctx): number {
  const row =
    ctx.viewerId !== null &&
    ctx.db.prepare("SELECT id FROM holders WHERE id = ? AND kind = 'member' AND archived = 0").get(ctx.viewerId);
  if (!row) throw new UserError("操作する人を選んでください", "no_viewer");
  return ctx.viewerId as number;
}

function getHolder(db: Db, holderId: number): Holder {
  const row = db.prepare("SELECT * FROM holders WHERE id = ? AND archived = 0").get(holderId);
  if (!row) throw new UserError("渡し先が見つかりません");
  return { ...(row as unknown as Holder), archived: false };
}

function getTask(db: Db, taskId: number): TaskRow {
  const row = db.prepare("SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL").get(taskId);
  if (!row) throw new UserError("このタスクは見つかりません。削除された可能性があります", "not_found");
  return row as unknown as TaskRow;
}

/** 開いたあとに相手が更新していたら止める（同時に触って上書きしてしまうのを防ぐ） */
function getFreshTask(db: Db, taskId: number, version: number): TaskRow {
  const task = getTask(db, taskId);
  if (task.version !== version) {
    throw new UserError("相手が先に更新していました。最新の内容を確認してから、もう一度操作してください", "conflict");
  }
  return task;
}

function requireOpen(task: TaskRow) {
  if (task.status === "done") throw new UserError("完了したタスクです。先に「完了を取り消す」をしてください");
}

/**
 * 画面で見ていた回と同じかを、期限で確かめる。
 * 「今回だけ飛ばす」は同じタスクのまま次の回に変わるので、古い画面から押すと、まだやっていない回に付いてしまう。
 */
function checkRound(task: TaskRow, dueOn: string | null | undefined) {
  if (dueOn !== undefined && dueOn !== task.due_on) {
    throw new UserError("相手が先に期限を変えていました。最新の内容を確認してから、もう一度操作してください", "conflict");
  }
}

function touch(ctx: Ctx, taskId: number) {
  ctx.db
    .prepare("UPDATE tasks SET version = version + 1, updated_at = ? WHERE id = ?")
    .run(ctx.now().getTime(), taskId);
}

function addEvent(
  ctx: Ctx,
  taskId: number,
  type: EventType,
  extra: { fromId?: number | null; toId?: number | null; message?: string } = {},
) {
  ctx.db
    .prepare("INSERT INTO events (task_id, type, actor_id, from_id, to_id, message, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(taskId, type, ctx.viewerId, extra.fromId ?? null, extra.toId ?? null, extra.message ?? "", ctx.now().getTime());
}

/** 家族から家族へ渡したときだけ、相手が受け取るまで配達中にする。自分で取ったとき・未定・家族の外は確認がいらない */
function deliveringFrom(ctx: Ctx, toId: number | null): number | null {
  return toId !== null && toId !== ctx.viewerId && getHolder(ctx.db, toId).kind === "member" ? ctx.viewerId : null;
}

/** 受け取る人がそのタマに手を付けたら、ボタンを押していなくても受け取ったことにする。版は進めない（渡した人の編集を止めないため） */
function receive(ctx: Ctx, task: TaskRow) {
  if (task.delivering_from === null || task.holder_id !== ctx.viewerId) return;
  ctx.db.prepare("UPDATE tasks SET delivering_from = NULL WHERE id = ?").run(task.id);
  addEvent(ctx, task.id, "received", { fromId: task.holder_id, toId: task.delivering_from });
}

const rowRepeat = (row: TaskRow) => (row.repeat ? (JSON.parse(row.repeat) as Repeat) : null);

/** タマが外にある間は、様子を聞く家族を必ず1人決める */
function checkWatcher(db: Db, watcherId: number): number {
  if (getHolder(db, watcherId).kind !== "member") throw new UserError("様子を聞く人は、家族から選んでください");
  return watcherId;
}

type Schedule = Pick<z.output<z.ZodObject<typeof taskFields>>, "doOn" | "doTime" | "dueOn" | "dueTime" | "repeat">;

/** 日付どうしのつじつまを確かめ、期限を繰り返しの決まりに合う日にそろえる */
function checkSchedule<T extends Schedule>(input: T, before?: TaskRow): Omit<T, "repeat"> & { repeat: Repeat | null } {
  const { repeat } = input;
  if (repeat && !input.dueOn) throw new UserError("繰り返しにするには、期限を決めてください");
  if (input.dueTime && !input.dueOn) throw new UserError("期限の時刻を決めるには、期限の日付も入れてください");
  if (input.doTime && !input.doOn) throw new UserError("やる時刻を決めるには、やる日も入れてください");
  const dueOn = repeat && input.dueOn ? alignDue(input.dueOn, repeat) : input.dueOn;
  if (input.doOn && dueOn && input.doOn > dueOn) throw new UserError("やる日が、期限より後になっています");
  if (!repeat || !dueOn) return { ...input, repeat: null };
  if (repeat.until && repeat.until < dueOn) throw new UserError("繰り返しの終わりの日が、期限より前になっています");
  return {
    ...input,
    dueOn,
    repeat: {
      ...repeat,
      weekdays: repeat.unit === "week" ? [...new Set(repeat.weekdays)].sort() : [],
      nth: repeat.unit === "month" ? repeat.nth : null,
      anchorDay: anchorDayFor(dueOn, repeat.unit, before && { dueOn: before.due_on, repeat: rowRepeat(before) }),
    },
  };
}

function checkRefs(db: Db, categoryId: number | null, steps: StepInput[]) {
  if (categoryId !== null && !db.prepare("SELECT id FROM categories WHERE id = ?").get(categoryId)) {
    throw new UserError("カテゴリが見つかりません");
  }
  for (const s of steps) {
    if (s.holderId !== null && !db.prepare("SELECT id FROM holders WHERE id = ?").get(s.holderId)) {
      throw new UserError("手順の担当が見つかりません");
    }
  }
}

type NewTask = Omit<z.output<z.ZodObject<typeof taskFields>>, "repeat"> & {
  repeat: Repeat | null;
  holderId: number | null;
  message: string;
  followUpOn: string | null;
  watcherId: number;
  steps: StepInput[];
};

function insertTask(ctx: Ctx, input: NewTask, previous?: TaskRow): number {
  const { db } = ctx;
  const now = ctx.now().getTime();
  const external = input.holderId !== null && getHolder(db, input.holderId).kind === "external";
  const values = {
    series_id: previous?.series_id ?? null,
    title: input.title,
    note: input.note,
    links: JSON.stringify(input.links),
    category_id: input.categoryId,
    do_on: input.doOn,
    do_time: input.doTime,
    due_on: input.dueOn,
    due_time: input.dueTime,
    remind_at: input.remindAt,
    holder_id: input.holderId,
    first_holder_id: input.holderId,
    ball_since: now,
    // 自動でできた次回分は、渡されたものではないので確認を求めない
    delivering_from: previous ? null : deliveringFrom(ctx, input.holderId),
    watcher_id: external ? checkWatcher(db, input.watcherId) : null,
    follow_up_on: external ? input.followUpOn : null,
    wait_kind: input.waitKind,
    wait_for: input.waitFor,
    repeat: input.repeat && JSON.stringify(input.repeat),
    created_by: previous ? previous.created_by : ctx.viewerId,
    created_at: now,
    updated_at: now,
  };
  const columns = Object.keys(values);
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO tasks (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .run(...Object.values(values));
  const taskId = Number(lastInsertRowid);
  if (!previous) db.prepare("UPDATE tasks SET series_id = id WHERE id = ?").run(taskId);
  input.steps.forEach((s, i) => insertStep(db, taskId, s, i));
  addEvent(ctx, taskId, previous ? "repeated" : "created", { toId: input.holderId, message: input.message });
  return taskId;
}

function insertStep(db: Db, taskId: number, step: StepInput, sort: number) {
  db.prepare("INSERT INTO steps (task_id, title, holder_id, due_on, sort) VALUES (?, ?, ?, ?, ?)")
    .run(taskId, step.title, step.holderId, step.dueOn, sort);
}

const shiftDate = (value: string | null, days: number) => value && addDays(value.slice(0, 10), days) + value.slice(10);

const dateChange = (from: string | null, to: string | null) => `${from ?? "なし"} → ${to ?? "なし"}`;

function insertExternal(db: Db, externalName: string, icon = EXTERNAL_ICONS[0] as string): number {
  if (db.prepare("SELECT 1 FROM holders WHERE kind = 'member' AND name = ?").get(externalName)) {
    throw new UserError("家族と同じ名前は使えません");
  }
  const existing = db
    .prepare("SELECT id FROM holders WHERE kind = 'external' AND name = ? ORDER BY archived")
    .get(externalName) as { id: number } | undefined;
  if (existing) {
    db.prepare("UPDATE holders SET archived = 0 WHERE id = ?").run(existing.id);
    return existing.id;
  }
  return Number(db.prepare("INSERT INTO holders (kind, name, icon) VALUES ('external', ?, ?)").run(externalName, icon).lastInsertRowid);
}

// ---- 操作 ------------------------------------------------------------------

const DONE_KEEP_DAYS = 60;

function readHolders(db: Db): Holder[] {
  return db
    .prepare("SELECT id, kind, name, icon, contact, archived FROM holders ORDER BY id")
    .all()
    .map((r) => ({ ...(r as unknown as Holder), archived: Boolean(r.archived) }));
}

/** 終わっていないタスクと、doneSince 以降に完了したタスク */
function readTasks(db: Db, doneSince: number): Task[] {
  const rows = db
    .prepare(
      `SELECT * FROM tasks WHERE deleted_at IS NULL AND (status != 'done' OR done_at >= ?)
       ORDER BY due_on IS NULL, due_on, due_time IS NULL, due_time, id`,
    )
    .all(Number.isFinite(doneSince) ? doneSince : Number.MAX_SAFE_INTEGER) as unknown as TaskRow[];
  const steps = new Map<number, Step[]>();
  for (const s of db.prepare("SELECT * FROM steps ORDER BY task_id, sort, id").all()) {
    const list = steps.get(s.task_id as number) ?? [];
    list.push({
      id: s.id as number,
      title: s.title as string,
      done: Boolean(s.done),
      holderId: s.holder_id as number | null,
      dueOn: s.due_on as string | null,
    });
    steps.set(s.task_id as number, list);
  }
  const notes = new Map(
    db
      .prepare(
        `SELECT task_id, actor_id, message FROM events WHERE id IN
           (SELECT MAX(id) FROM events WHERE type IN ('created', 'passed', 'comment') AND message != '' GROUP BY task_id)`,
      )
      .all()
      .map((e) => [e.task_id as number, { by: e.actor_id as number | null, message: e.message as string }]),
  );
  const lastEvents = new Map(
    db.prepare("SELECT task_id, MAX(id) AS last FROM events GROUP BY task_id").all().map((e) => [e.task_id as number, e.last as number]),
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    note: r.note,
    links: JSON.parse(r.links) as Link[],
    categoryId: r.category_id,
    doOn: r.do_on,
    doTime: r.do_time,
    dueOn: r.due_on,
    dueTime: r.due_time,
    remindAt: r.remind_at,
    status: r.status,
    holderId: r.holder_id,
    ballSince: r.ball_since,
    deliveringFrom: r.delivering_from,
    watcherId: r.watcher_id,
    followUpOn: r.follow_up_on,
    waitKind: r.wait_kind,
    waitFor: r.wait_for,
    lastNote: notes.get(r.id) ?? null,
    repeat: rowRepeat(r),
    steps: steps.get(r.id) ?? [],
    version: r.version,
    createdBy: r.created_by,
    createdAt: r.created_at,
    doneAt: r.done_at,
    doneBy: r.done_by,
    lastEventId: lastEvents.get(r.id) ?? 0,
  }));
}

/** 履歴に「何を直したか」を残すときの名前。期限は別の記録（due_changed）に残す */
const FIELD_LABELS: Partial<Record<keyof TaskRow, string>> = {
  title: "名前", note: "メモ", links: "リンク・連絡先", category_id: "カテゴリ", do_on: "やる日", do_time: "やる日",
  due_time: "期限の時刻", remind_at: "お知らせ", wait_kind: "待ちの状態", wait_for: "待ちの状態", repeat: "繰り返し",
};

export const Actions = {
  getState: defineAction({
    description: "画面に必要なデータをまとめて返す。完了したタスクは、allDone でなければ直近60日分だけ。",
    request: z.object({ allDone: z.boolean().default(false) }),
    handler(ctx, args) {
      const { db } = ctx;
      const holders = readHolders(db);
      const categories = db
        .prepare("SELECT * FROM categories ORDER BY id")
        .all()
        .map((r) => ({ ...(r as unknown as Category), archived: Boolean(r.archived) }));
      const since = args.allDone ? 0 : ctx.now().getTime() - DONE_KEEP_DAYS * 86_400_000;
      const seen = ctx.viewerId !== null && db.prepare("SELECT seen_event_id FROM holders WHERE id = ? AND kind = 'member'").get(ctx.viewerId);
      return {
        now: nowInTokyo(ctx.now()),
        today: todayInTokyo(ctx.now()),
        holders,
        categories,
        tasks: readTasks(db, since),
        /** 前に見たあとに、相手がしたこと */
        news: seen ? noticesFor(db, ctx.viewerId as number, seen.seen_event_id as number) : [],
      };
    },
  }),

  markSeen: defineAction({
    description: "新着を、eventId のところまで見たことにする。",
    request: z.object({ eventId: id }),
    handler(ctx, args) {
      ctx.db.prepare("UPDATE holders SET seen_event_id = max(seen_event_id, ?) WHERE id = ?").run(args.eventId, viewer(ctx));
      return { ok: true };
    },
  }),

  getNotices: defineAction({
    description:
      "画面の外への通知用（Muse などが定期的に呼ぶ）。前回返した lastId と now を渡すと、その後の出来事とお知らせの時刻が来たタスクを、人ごとに返す。",
    request: z.object({ afterId: z.number().int().min(0), after: dateTime }),
    handler(ctx, args) {
      const { db } = ctx;
      const now = nowInTokyo(ctx.now());
      const tasks = readTasks(db, Infinity);
      const { last } = db.prepare("SELECT coalesce(MAX(id), 0) AS last FROM events").get() as { last: number };
      const people = readHolders(db)
        .filter((h) => h.kind === "member")
        .map((h) => ({
          holderId: h.id,
          name: h.name,
          notices: noticesFor(db, h.id, args.afterId),
          reminders: tasks
            .filter((t) => t.remindAt && t.remindAt > args.after && t.remindAt <= now && concerns(t, h.id))
            .map((t) => ({ taskId: t.id, text: `⏰ お知らせの時間です：${t.title}` })),
        }));
      return { lastId: last, now, people };
    },
  }),

  getDigest: defineAction({
    description: "朝のまとめ用（Muse などが1日1回呼ぶ）。期限・やる日・様子を聞く日が来たものを、人ごとの文章で返す。",
    request: z.object({}),
    handler(ctx) {
      const holders = readHolders(ctx.db);
      const tasks = readTasks(ctx.db, Infinity);
      const now = nowInTokyo(ctx.now());
      return { people: holders.filter((h) => h.kind === "member").map((h) => digestFor(h, tasks, holders, now)) };
    },
  }),

  getHistory: defineAction({
    description: "1つのタスクの履歴を返す。繰り返しなら、前の回の分も含む。",
    request: z.object({ taskId: id }),
    handler(ctx, args) {
      const events = ctx.db
        .prepare(
          `SELECT e.id, e.task_id AS taskId, t.due_on AS dueOn, e.type, e.actor_id AS actorId, e.from_id AS fromId,
             e.to_id AS toId, e.message, e.at
           FROM events e JOIN tasks t ON t.id = e.task_id
           WHERE t.series_id = (SELECT series_id FROM tasks WHERE id = ?1) AND t.id <= ?1 AND t.deleted_at IS NULL
           ORDER BY t.id DESC, e.id DESC LIMIT 300`,
        )
        .all(args.taskId) as unknown as TaskEvent[];
      return { events };
    },
  }),

  setup: defineAction({
    description: "最初の1回だけ：2人の名前を登録する。見本のタスクも入れられる。",
    request: z.object({
      names: z.tuple([name, name]),
      icons: z.tuple([iconIn(MEMBER_ICONS), iconIn(MEMBER_ICONS)]).default(["🐻", "🐰"]),
      withSamples: z.boolean(),
    }),
    handler(ctx, args) {
      const { db } = ctx;
      return transaction(db, () => {
        if (db.prepare("SELECT 1 FROM holders LIMIT 1").get()) throw new UserError("すでに設定済みです", "conflict");
        if (args.names[0] === args.names[1]) throw new UserError("2人の名前は、別々にしてください");
        const insertHolder = db.prepare("INSERT INTO holders (kind, name, icon) VALUES (?, ?, ?)");
        const memberIds = args.names.map((n, i) =>
          Number(insertHolder.run("member", n, args.icons[i] as string).lastInsertRowid),
        ) as [number, number];
        const externalIds = DEFAULT_EXTERNALS.map((e) => Number(insertHolder.run("external", e.name, e.icon).lastInsertRowid));
        const insertCategory = db.prepare("INSERT INTO categories (name, color, icon) VALUES (?, ?, ?)");
        const categoryIds = DEFAULT_CATEGORIES.map((c) => Number(insertCategory.run(c.name, c.color, c.icon).lastInsertRowid));
        if (args.withSamples) {
          insertSamples({ ...ctx, viewerId: memberIds[0] }, memberIds, externalIds, categoryIds);
          // 見本を「新着」として出さない
          db.exec("UPDATE holders SET seen_event_id = (SELECT MAX(id) FROM events)");
        }
        return { memberIds };
      });
    },
  }),

  createTask: defineAction({
    description: "タスクを作る。holderId が null なら、持つ人は未定。",
    request: z.object({
      ...taskFields,
      holderId: id.nullable().default(null),
      message: message.default(""),
      followUpOn: date.nullable().default(null),
      watcherId: id.optional(),
      steps: z.array(z.object(stepFields)).max(30, "手順は30個までです").default([]),
    }),
    handler(ctx, args) {
      const viewerId = viewer(ctx);
      checkRefs(ctx.db, args.categoryId, args.steps);
      const input = { ...checkSchedule(args), watcherId: args.watcherId ?? viewerId };
      return transaction(ctx.db, () => ({ id: insertTask(ctx, input) }));
    },
  }),

  updateTask: defineAction({
    description: "タスクの内容（名前・メモ・日付・待ちの状態・手順など）を直す。",
    request: z.object({
      id,
      version: id,
      ...taskFields,
      steps: z.array(z.object({ id: id.optional(), ...stepFields })).max(30, "手順は30個までです"),
    }),
    handler(ctx, args) {
      viewer(ctx);
      const { db } = ctx;
      checkRefs(db, args.categoryId, args.steps);
      return transaction(db, () => {
        const task = getFreshTask(db, args.id, args.version);
        requireOpen(task);
        receive(ctx, task);
        const input = checkSchedule(args, task);
        const values = {
          title: input.title,
          note: input.note,
          links: JSON.stringify(input.links),
          category_id: input.categoryId,
          do_on: input.doOn,
          do_time: input.doTime,
          due_on: input.dueOn,
          due_time: input.dueTime,
          remind_at: input.remindAt,
          wait_kind: input.waitKind,
          wait_for: input.waitFor,
          repeat: input.repeat && JSON.stringify(input.repeat),
        };
        const changed = (Object.keys(values) as (keyof typeof values)[]).filter((k) => values[k] !== task[k]);
        db.prepare(`UPDATE tasks SET ${Object.keys(values).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(
          ...Object.values(values),
          task.id,
        );

        const current = db
          .prepare("SELECT id, title, holder_id AS holderId, due_on AS dueOn FROM steps WHERE task_id = ? ORDER BY sort, id")
          .all(task.id) as unknown as (StepInput & { id: number })[];
        const shape = (steps: (StepInput & { id?: number | undefined })[]) => JSON.stringify(steps.map((s) => [s.id, s.title, s.holderId, s.dueOn]));
        const stepsChanged = shape(current) !== shape(args.steps);
        const kept = new Set(args.steps.map((s) => s.id));
        for (const s of current) if (!kept.has(s.id)) db.prepare("DELETE FROM steps WHERE id = ?").run(s.id);
        args.steps.forEach((s, i) => {
          if (s.id === undefined) {
            insertStep(db, task.id, s, i);
          } else {
            const r = db
              .prepare("UPDATE steps SET title = ?, holder_id = ?, due_on = ?, sort = ? WHERE id = ? AND task_id = ?")
              .run(s.title, s.holderId, s.dueOn, i, s.id, task.id);
            if (r.changes === 0) throw new UserError("手順が見つかりません", "conflict");
          }
        });

        if (input.dueOn !== task.due_on) addEvent(ctx, task.id, "due_changed", { message: dateChange(task.due_on, input.dueOn) });
        const labels = [...new Set(changed.map((k) => FIELD_LABELS[k]).filter(Boolean)), ...(stepsChanged ? ["手順"] : [])];
        if (labels.length > 0) addEvent(ctx, task.id, "edited", { message: labels.join("・") });
        touch(ctx, task.id);
        return { ok: true };
      });
    },
  }),

  passTask: defineAction({
    description: "タマを渡す。toId が null なら未定に戻す。家族の外に渡すときは、様子を聞く家族（省略時は渡した人）を残す。",
    request: z
      .object({
        id,
        version: id,
        toId: id.nullable().optional(),
        newExternalName: name.optional(),
        newExternalIcon: iconIn(EXTERNAL_ICONS).optional(),
        message: message.default(""),
        followUpOn: date.nullable().default(null),
        watcherId: id.optional(),
        /** 配達中のタマを呼び戻すとき。もう受け取られていたら止める */
        recall: z.boolean().default(false),
        ...waitFields,
      })
      .refine((v) => (v.toId === undefined) !== (v.newExternalName === undefined), "渡し先を選んでください"),
    handler(ctx, args) {
      const viewerId = viewer(ctx);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getFreshTask(db, args.id, args.version);
        requireOpen(task);
        // 受け取りでは版が進まないので、版だけでは行き違いに気づけない
        if (args.recall && task.delivering_from !== viewerId) throw new UserError("相手がもう受け取っていました", "conflict");
        receive(ctx, task);
        const toId = args.toId === undefined ? insertExternal(db, args.newExternalName as string, args.newExternalIcon) : args.toId;
        if (toId === task.holder_id) throw new UserError(toId === null ? "すでに未定です" : "すでにその人がタマを持っています");
        const external = toId !== null && getHolder(db, toId).kind === "external";
        // 未定から拾っただけ、未定に戻しただけなら、まだ「進行中」にはしない
        const status = task.status === "todo" && task.holder_id !== null && toId !== null ? "doing" : task.status;
        db.prepare(
          `UPDATE tasks SET holder_id = ?, ball_since = ?, delivering_from = ?, watcher_id = ?, follow_up_on = ?, wait_kind = ?, wait_for = ?, status = ?
           WHERE id = ?`,
        ).run(
          toId,
          ctx.now().getTime(),
          deliveringFrom(ctx, toId),
          external ? checkWatcher(db, args.watcherId ?? viewerId) : null,
          external ? args.followUpOn : null,
          args.waitKind,
          args.waitFor,
          status,
          task.id,
        );
        touch(ctx, task.id);
        addEvent(ctx, task.id, "passed", { fromId: task.holder_id, toId, message: args.message });
        return { toId };
      });
    },
  }),

  receiveTask: defineAction({
    description: "配達中のタマを受け取る。押せるのは、いま持っていることになっている人だけ。",
    request: z.object({ id }),
    handler(ctx, args) {
      const viewerId = viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getTask(ctx.db, args.id);
        if (task.holder_id !== viewerId) throw new UserError("このタマは、もうあなたのところにありません", "conflict");
        receive(ctx, task);
        return { ok: true };
      });
    },
  }),

  setWatch: defineAction({
    description: "外にタマがあるタスクの、様子を聞く人と日を変える。聞いてみた結果も一緒に残せる。",
    request: z.object({ id, version: id, watcherId: id, followUpOn: date.nullable(), message: message.default("") }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getFreshTask(ctx.db, args.id, args.version);
        requireOpen(task);
        if (task.watcher_id === null) throw new UserError("タマは、もう家族の外にはありません", "conflict");
        checkWatcher(ctx.db, args.watcherId);
        ctx.db.prepare("UPDATE tasks SET watcher_id = ?, follow_up_on = ? WHERE id = ?").run(args.watcherId, args.followUpOn, task.id);
        touch(ctx, task.id);
        if (args.message) addEvent(ctx, task.id, "comment", { message: args.message });
        const newWatcher = args.watcherId !== task.watcher_id;
        if (newWatcher || args.followUpOn !== task.follow_up_on) {
          addEvent(ctx, task.id, "watch_changed", {
            ...(newWatcher && { toId: args.watcherId }),
            message: args.followUpOn === task.follow_up_on ? "" : dateChange(task.follow_up_on, args.followUpOn),
          });
        }
        return { ok: true };
      });
    },
  }),

  addComment: defineAction({
    description: "タマを動かさずに、ひとことを残す。",
    request: z.object({ id, message: message.min(1, "ひとことを入れてください") }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getTask(ctx.db, args.id);
        receive(ctx, task);
        addEvent(ctx, task.id, "comment", { message: args.message });
        return { ok: true };
      });
    },
  }),

  setStep: defineAction({
    description: "手順のチェックを付ける・外す。dueOn に画面で見ていた期限を渡すと、別の回へ変わっていたら止める。",
    request: z.object({ stepId: id, done: z.boolean(), dueOn: date.nullable().optional() }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const step = ctx.db.prepare("SELECT task_id, title, done FROM steps WHERE id = ?").get(args.stepId) as
          | { task_id: number; title: string; done: number }
          | undefined;
        if (!step) throw new UserError("この手順は見つかりません。変更された可能性があります", "not_found");
        const task = getTask(ctx.db, step.task_id);
        requireOpen(task);
        checkRound(task, args.dueOn);
        receive(ctx, task);
        if (Boolean(step.done) === args.done) return { ok: true };
        ctx.db.prepare("UPDATE steps SET done = ? WHERE id = ?").run(args.done ? 1 : 0, args.stepId);
        ctx.db
          .prepare(
            `UPDATE tasks SET status = CASE WHEN EXISTS (SELECT 1 FROM steps WHERE task_id = tasks.id AND done = 1)
               THEN 'doing' ELSE status END WHERE id = ?`,
          )
          .run(step.task_id);
        touch(ctx, step.task_id);
        addEvent(ctx, step.task_id, args.done ? "step_done" : "step_undone", { message: step.title });
        return { ok: true };
      });
    },
  }),

  setStatus: defineAction({
    description: "手順のないタスクの、未着手・進行中を切り替える。",
    request: z.object({ id, status: z.enum(["todo", "doing"]), dueOn: date.nullable().optional() }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getTask(ctx.db, args.id);
        requireOpen(task);
        checkRound(task, args.dueOn);
        receive(ctx, task);
        // 変わらないのに版を進めると、編集中の相手を止めてしまう
        if (task.status === args.status) return { ok: true };
        ctx.db.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(args.status, task.id);
        touch(ctx, task.id);
        return { ok: true };
      });
    },
  }),

  completeTask: defineAction({
    description:
      "タスクを完了にする。繰り返しタスクなら、次回分を作る。dueOn に画面で見ていた期限を渡すと、その間に別の回へ変わっていたら止める。already は、もう完了していたとき。",
    request: z.object({ id, dueOn: date.nullable().optional() }),
    handler(ctx, args) {
      const viewerId = viewer(ctx);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getTask(db, args.id);
        // 2人が同時に押しても、次回分が2つできないようにする
        if (task.status === "done") {
          const made = db.prepare("SELECT due_on FROM tasks WHERE id = ? AND deleted_at IS NULL").get(task.next_task_id);
          return { nextDueOn: (made?.due_on ?? null) as string | null, already: true, doneBy: task.done_by };
        }
        checkRound(task, args.dueOn);
        receive(ctx, task);

        const repeat = rowRepeat(task);
        const next = repeat && task.due_on ? nextOccurrence(task.due_on, repeat, todayInTokyo(ctx.now())) : null;
        let nextId: number | null = null;
        if (next) {
          const days = diffDays(task.due_on as string, next.date);
          const steps = db.prepare("SELECT title, holder_id, due_on FROM steps WHERE task_id = ? ORDER BY sort, id").all(task.id);
          const first = task.first_holder_id;
          const gone = first !== null && db.prepare("SELECT 1 FROM holders WHERE id = ? AND archived = 1").get(first);
          nextId = insertTask(
            ctx,
            {
              title: task.title,
              note: task.note,
              links: JSON.parse(task.links) as Link[],
              categoryId: task.category_id,
              doOn: shiftDate(task.do_on, days),
              doTime: task.do_time,
              dueOn: next.date,
              dueTime: task.due_time,
              remindAt: shiftDate(task.remind_at, days),
              repeat: next.repeat,
              waitKind: null,
              waitFor: "",
              holderId: gone ? viewerId : first,
              message: "",
              followUpOn: null,
              watcherId: task.watcher_id ?? viewerId,
              steps: steps.map((s) => ({
                title: s.title as string,
                holderId: s.holder_id as number | null,
                dueOn: shiftDate(s.due_on as string | null, days),
              })),
            },
            task,
          );
        }
        db.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = ?, delivering_from = NULL, next_task_id = ? WHERE id = ?").run(
          ctx.now().getTime(),
          viewerId,
          nextId,
          task.id,
        );
        touch(ctx, task.id);
        addEvent(ctx, task.id, "done");
        return { nextDueOn: next?.date ?? null, already: false, doneBy: viewerId };
      });
    },
  }),

  skipTask: defineAction({
    description: "繰り返しタスクの、いまの回だけを飛ばして次の回にする。",
    request: z.object({ id, version: id }),
    handler(ctx, args) {
      viewer(ctx);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getFreshTask(db, args.id, args.version);
        requireOpen(task);
        receive(ctx, task);
        const repeat = rowRepeat(task);
        if (!repeat || !task.due_on) throw new UserError("繰り返しのタスクではありません");
        const next = nextOccurrence(task.due_on, repeat, todayInTokyo(ctx.now()));
        if (!next) throw new UserError("これが最後の回なので、飛ばせません。いらなければ削除してください");
        const days = diffDays(task.due_on, next.date);
        db.prepare("UPDATE tasks SET due_on = ?, do_on = ?, remind_at = ?, repeat = ?, status = 'todo' WHERE id = ?").run(
          next.date,
          shiftDate(task.do_on, days),
          shiftDate(task.remind_at, days),
          JSON.stringify(next.repeat),
          task.id,
        );
        for (const s of db.prepare("SELECT id, due_on FROM steps WHERE task_id = ?").all(task.id)) {
          db.prepare("UPDATE steps SET done = 0, due_on = ? WHERE id = ?").run(shiftDate(s.due_on as string | null, days), s.id as number);
        }
        touch(ctx, task.id);
        addEvent(ctx, task.id, "skipped", { message: dateChange(task.due_on, next.date) });
        return { nextDueOn: next.date };
      });
    },
  }),

  reopenTask: defineAction({
    description: "完了を取り消す。自動でできた次回分は必ず一緒に消し、次回分に残した履歴はこちらへ移す。",
    request: z.object({ id }),
    handler(ctx, args) {
      viewer(ctx);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getTask(db, args.id);
        if (task.status !== "done") return { ok: true };
        const next =
          task.next_task_id !== null &&
          (db.prepare("SELECT * FROM tasks WHERE id = ?").get(task.next_task_id) as unknown as TaskRow);
        if (next && next.deleted_at !== null && next.status === "done") {
          // 完了したあとに消しただけなら、その先の回がまだ続いている。ここで戻すと、終わっていない回が2つになる
          throw new UserError("この回より後の回がもう完了しているので、取り消せません");
        } else if (next && next.deleted_at !== null) {
          // 次回分を人が削除していたら、繰り返しをやめたということなので、復活させない
          db.prepare("UPDATE tasks SET repeat = NULL WHERE id = ?").run(task.id);
        } else if (next) {
          if (next.status === "done") throw new UserError("次の回がもう完了しています。先に、次の回の完了を取り消してください");
          // 次回分で繰り返しをやめていたら（編集でも、その先の回の削除でも）、こちらでも復活させない
          if (next.repeat === null) db.prepare("UPDATE tasks SET repeat = NULL WHERE id = ?").run(task.id);
          db.prepare("UPDATE events SET task_id = ? WHERE task_id = ? AND type != 'repeated'").run(task.id, next.id);
          db.prepare("UPDATE tasks SET deleted_at = ? WHERE id = ?").run(ctx.now().getTime(), next.id);
        }
        db.prepare("UPDATE tasks SET status = 'doing', done_at = NULL, done_by = NULL, next_task_id = NULL WHERE id = ?").run(task.id);
        // 完了している間に渡し先が選択肢から外されていたら、戻す
        if (task.holder_id !== null) db.prepare("UPDATE holders SET archived = 0 WHERE id = ?").run(task.holder_id);
        touch(ctx, task.id);
        addEvent(ctx, task.id, "reopened");
        return { ok: true };
      });
    },
  }),

  deleteTask: defineAction({
    description: "タスクを消す（DBには残し、画面に出さない）。",
    request: z.object({ id, version: id }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getFreshTask(ctx.db, args.id, args.version);
        ctx.db.prepare("UPDATE tasks SET deleted_at = ? WHERE id = ?").run(ctx.now().getTime(), task.id);
        return { ok: true };
      });
    },
  }),

  saveHolder: defineAction({
    description: "家族や渡し先の名前を直す。id がなければ、家族以外の渡し先を増やす。",
    request: z.object({
      id: id.optional(),
      name,
      icon: iconIn([...MEMBER_ICONS, ...EXTERNAL_ICONS]).optional(),
      contact: z.string().trim().max(200, "連絡先は200文字までです").optional(),
    }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const saveContact = (holderId: number) => {
          if (args.contact !== undefined) ctx.db.prepare("UPDATE holders SET contact = ? WHERE id = ?").run(args.contact, holderId);
          return { id: holderId };
        };
        if (args.id === undefined) return saveContact(insertExternal(ctx.db, args.name, args.icon));
        getHolder(ctx.db, args.id);
        if (ctx.db.prepare("SELECT 1 FROM holders WHERE name = ? AND id != ? AND archived = 0").get(args.name, args.id)) {
          throw new UserError("同じ名前がすでにあります");
        }
        ctx.db.prepare("UPDATE holders SET name = ?, icon = coalesce(?, icon) WHERE id = ?").run(args.name, args.icon ?? null, args.id);
        return saveContact(args.id);
      });
    },
  }),

  archiveHolder: defineAction({
    description: "家族以外の渡し先を、選択肢から外す。",
    request: z.object({ id }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        if (getHolder(ctx.db, args.id).kind !== "external") throw new UserError("家族は外せません");
        const holding = ctx.db
          .prepare("SELECT 1 FROM tasks WHERE holder_id = ? AND status != 'done' AND deleted_at IS NULL")
          .get(args.id);
        if (holding) throw new UserError("まだタマを持っているので外せません。先にタマを戻してください");
        ctx.db.prepare("UPDATE holders SET archived = 1 WHERE id = ?").run(args.id);
        return { ok: true };
      });
    },
  }),

  saveCategory: defineAction({
    description: "カテゴリを増やす・直す・隠す。",
    request: z.object({ id: id.optional(), name, color, icon: iconIn(CATEGORY_ICONS).default("✨"), archived: z.boolean().default(false) }),
    handler(ctx, args) {
      viewer(ctx);
      if (!args.archived && ctx.db.prepare("SELECT 1 FROM categories WHERE name = ? AND id != ?").get(args.name, args.id ?? 0)) {
        throw new UserError("同じ名前のカテゴリがすでにあります");
      }
      if (args.id === undefined) {
        const r = ctx.db.prepare("INSERT INTO categories (name, color, icon) VALUES (?, ?, ?)").run(args.name, args.color, args.icon);
        return { id: Number(r.lastInsertRowid) };
      }
      checkRefs(ctx.db, args.id, []);
      ctx.db
        .prepare("UPDATE categories SET name = ?, color = ?, icon = ?, archived = ? WHERE id = ?")
        .run(args.name, args.color, args.icon, args.archived ? 1 : 0, args.id);
      return { id: args.id };
    },
  }),
};

// ---- 見本 ------------------------------------------------------------------

function insertSamples(ctx: Ctx, [a, b]: [number, number], externals: number[], categories: number[]) {
  const today = todayInTokyo(ctx.now());
  const [nursery, contractor, office] = externals as [number, number, number];
  const [childcare, chores, money, paperwork, shopping] = categories as [number, number, number, number, number];
  const add = (task: Partial<Omit<NewTask, "repeat">> & { title: string; repeat?: Partial<Repeat> }, doneSteps = 0) => {
    const { repeat, ...rest } = task;
    const taskId = insertTask(ctx, {
      note: "", links: [], categoryId: null, doOn: null, doTime: null, dueOn: null, dueTime: null, remindAt: null,
      waitKind: null, waitFor: "", holderId: null, message: "", followUpOn: null, watcherId: a, steps: [], ...rest,
      repeat: repeat
        ? { unit: "week", every: 1, anchorDay: dayOfMonth(task.dueOn as string), weekdays: [], nth: null, until: null, remaining: null, ...repeat }
        : null,
    });
    // 見本では、ひとことを添えたものだけを配達中にする
    if (!task.message) ctx.db.prepare("UPDATE tasks SET delivering_from = NULL WHERE id = ?").run(taskId);
    if (doneSteps > 0) {
      ctx.db.prepare("UPDATE steps SET done = 1 WHERE task_id = ? AND sort < ?").run(taskId, doneSteps);
      ctx.db.prepare("UPDATE tasks SET status = 'doing' WHERE id = ?").run(taskId);
    }
  };
  const day = (n: number) => addDays(today, n);
  const step = (title: string, holderId: number | null = null, dueOn: string | null = null) => ({ title, holderId, dueOn });
  const garbage = { unit: "week" as const, weekdays: [2, 5], nth: null };

  add({
    title: "保育園の延長申請", categoryId: childcare, holderId: a, doOn: day(1), dueOn: day(5),
    steps: [step("申請書をもらう", a), step("勤務証明を用意する", b), step("記入する", a), step("提出する", b, day(5))],
  }, 2);
  add({
    title: "エアコンの修理", categoryId: chores, holderId: contractor, dueOn: day(12), waitKind: "estimate", waitFor: "修理代の見積もり",
    followUpOn: today, steps: [step("症状を伝える"), step("見積もりをもらう"), step("日程を決める"), step("立ち会う")],
  }, 1);
  add({ title: "旅行の行き先を決める", holderId: b, dueOn: day(9), waitKind: "confirm", message: "候補を3つ送ったので、選んでほしい" });
  add({ title: "可燃ごみを出す", categoryId: chores, dueOn: alignDue(day(1), garbage), dueTime: "08:00", repeat: garbage });
  add({ title: "カードの引き落とし額を確認", categoryId: money, holderId: b, dueOn: day(3), repeat: { unit: "month" } });
  add({ title: "医療費助成の更新", categoryId: paperwork, holderId: office, dueOn: day(20), waitKind: "result", waitFor: "審査の結果", followUpOn: day(7), watcherId: b });
  add({ title: "オムツを買い足す", categoryId: shopping, holderId: b, dueOn: day(-1) });
  add({ title: "発表会の衣装を確認", categoryId: childcare, holderId: nursery, dueOn: day(15), waitKind: "reply", waitFor: "サイズの返事", followUpOn: day(3) });
  add({ title: "換気扇のそうじ", categoryId: chores });
}
