// アプリの操作はすべてここにある。画面は POST ./actions に { action, args } を送って呼び出す。

import { z } from "zod";
import {
  addDays,
  dayOfMonth,
  isValidDate,
  nextDue,
  REPEAT_UNITS,
  todayInTokyo,
  type Repeat,
  type RepeatUnit,
} from "../../shared/dates.ts";
import { CATEGORY_ICONS, EXTERNAL_ICONS, MEMBER_ICONS } from "../../shared/icons.ts";
import { type Ctx, type Db, defineAction, transaction, UserError } from "./runtime.ts";
import { DEFAULT_CATEGORIES, DEFAULT_EXTERNALS } from "./schema.ts";

// ---- 型 --------------------------------------------------------------------

export type Holder = { id: number; kind: "member" | "external"; name: string; icon: string; archived: boolean };
export type Category = { id: number; name: string; color: string; icon: string; archived: boolean };
export type Step = { id: number; title: string; done: boolean };
export type TaskStatus = "todo" | "doing" | "done";
export type Task = {
  id: number;
  title: string;
  note: string;
  categoryId: number | null;
  dueOn: string | null;
  status: TaskStatus;
  holderId: number;
  ballNote: string;
  ballSince: number;
  watcherId: number | null;
  followUpOn: string | null;
  repeat: Repeat | null;
  steps: Step[];
  version: number;
  doneAt: number | null;
  doneBy: number | null;
};
export type TaskEvent = {
  id: number;
  type: "created" | "passed" | "done" | "reopened" | "due_changed";
  actorId: number | null;
  fromId: number | null;
  toId: number | null;
  message: string;
  at: number;
};

type TaskRow = {
  id: number;
  title: string;
  note: string;
  category_id: number | null;
  due_on: string | null;
  status: TaskStatus;
  holder_id: number;
  first_holder_id: number;
  ball_note: string;
  ball_since: number;
  watcher_id: number | null;
  follow_up_on: string | null;
  repeat_unit: RepeatUnit | null;
  repeat_every: number | null;
  repeat_anchor_day: number | null;
  next_task_id: number | null;
  version: number;
  done_at: number | null;
  done_by: number | null;
};

// ---- 入力の検査 ------------------------------------------------------------

const id = z.number().int().positive();
const name = z.string().trim().min(1, "名前を入れてください").max(20, "名前は20文字までです");
const date = z.string().refine(isValidDate, "日付が正しくありません");
const color = z.string().regex(/^#[0-9a-f]{6}$/i, "色が正しくありません");
const iconIn = (icons: string[]) => z.string().refine((v) => icons.includes(v), "絵文字を選んでください");
const taskFields = {
  title: z.string().trim().min(1, "タスク名を入れてください").max(80, "タスク名は80文字までです"),
  note: z.string().trim().max(1000, "メモは1000文字までです").default(""),
  categoryId: id.nullable().default(null),
  dueOn: date.nullable().default(null),
  repeat: z
    .object({ unit: z.enum(REPEAT_UNITS), every: z.number().int().min(1).max(99) })
    .nullable()
    .default(null),
};
const stepTitle = z.string().trim().min(1, "手順の名前を入れてください").max(80, "手順は80文字までです");
const ballNote = z.string().trim().max(100, "ひとことは100文字までです").default("");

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

function touch(ctx: Ctx, taskId: number) {
  ctx.db
    .prepare("UPDATE tasks SET version = version + 1, updated_at = ? WHERE id = ?")
    .run(ctx.now().getTime(), taskId);
}

function addEvent(
  ctx: Ctx,
  taskId: number,
  type: TaskEvent["type"],
  extra: { fromId?: number; toId?: number; message?: string } = {},
) {
  ctx.db
    .prepare("INSERT INTO events (task_id, type, actor_id, from_id, to_id, message, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(taskId, type, ctx.viewerId, extra.fromId ?? null, extra.toId ?? null, extra.message ?? "", ctx.now().getTime());
}

function rowRepeat(row: TaskRow): Repeat | null {
  if (!row.repeat_unit || !row.repeat_every || !row.repeat_anchor_day) return null;
  return { unit: row.repeat_unit, every: row.repeat_every, anchorDay: row.repeat_anchor_day };
}

function checkRepeat(repeat: unknown, dueOn: string | null) {
  if (repeat && !dueOn) throw new UserError("繰り返しにするには、期限を決めてください");
}

function checkCategory(db: Db, categoryId: number | null) {
  if (categoryId !== null && !db.prepare("SELECT id FROM categories WHERE id = ?").get(categoryId)) {
    throw new UserError("カテゴリが見つかりません");
  }
}

type NewTask = {
  title: string;
  note: string;
  categoryId: number | null;
  dueOn: string | null;
  repeat: Repeat | null;
  holderId: number;
  ballNote: string;
  followUpOn: string | null;
  watcherId: number;
  steps: string[];
};

function insertTask(ctx: Ctx, input: NewTask): number {
  const now = ctx.now().getTime();
  const external = getHolder(ctx.db, input.holderId).kind === "external";
  const { lastInsertRowid } = ctx.db
    .prepare(
      `INSERT INTO tasks (title, note, category_id, due_on, holder_id, first_holder_id, ball_note, ball_since,
         watcher_id, follow_up_on, repeat_unit, repeat_every, repeat_anchor_day, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.title,
      input.note,
      input.categoryId,
      input.dueOn,
      input.holderId,
      input.holderId,
      input.ballNote,
      now,
      external ? input.watcherId : null,
      external ? input.followUpOn : null,
      input.repeat?.unit ?? null,
      input.repeat?.every ?? null,
      input.repeat?.anchorDay ?? null,
      now,
      now,
    );
  const taskId = Number(lastInsertRowid);
  const insertStep = ctx.db.prepare("INSERT INTO steps (task_id, title, sort) VALUES (?, ?, ?)");
  input.steps.forEach((title, i) => insertStep.run(taskId, title, i));
  addEvent(ctx, taskId, "created", { toId: input.holderId, message: input.ballNote });
  return taskId;
}

function passBall(ctx: Ctx, task: TaskRow, toId: number, message: string, followUpOn: string | null, watcherId: number) {
  const external = getHolder(ctx.db, toId).kind === "external";
  ctx.db
    .prepare(
      `UPDATE tasks SET holder_id = ?, ball_note = ?, ball_since = ?, watcher_id = ?, follow_up_on = ?,
         status = CASE status WHEN 'todo' THEN 'doing' ELSE status END WHERE id = ?`,
    )
    .run(toId, message, ctx.now().getTime(), external ? watcherId : null, external ? followUpOn : null, task.id);
  touch(ctx, task.id);
  addEvent(ctx, task.id, "passed", { fromId: task.holder_id, toId, message });
}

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

export const Actions = {
  getState: defineAction({
    description: "画面に必要なデータをまとめて返す。完了したタスクは直近60日分だけ。",
    request: z.object({}),
    handler(ctx) {
      const { db } = ctx;
      const bool = <T extends { archived: unknown }>(row: unknown) => ({ ...(row as T), archived: Boolean((row as T).archived) });
      const holders = db.prepare("SELECT * FROM holders ORDER BY id").all().map((r) => bool<Holder>(r));
      const categories = db.prepare("SELECT * FROM categories ORDER BY id").all().map((r) => bool<Category>(r));
      const since = ctx.now().getTime() - DONE_KEEP_DAYS * 86_400_000;
      const rows = db
        .prepare(
          `SELECT *, (SELECT actor_id FROM events WHERE task_id = tasks.id AND type = 'done' ORDER BY id DESC LIMIT 1) AS done_by
           FROM tasks WHERE deleted_at IS NULL AND (status != 'done' OR done_at >= ?)
           ORDER BY due_on IS NULL, due_on, id`,
        )
        .all(since) as unknown as TaskRow[];
      const stepsByTask = new Map<number, Step[]>();
      for (const s of db.prepare("SELECT id, task_id, title, done FROM steps ORDER BY task_id, sort, id").all()) {
        const list = stepsByTask.get(s.task_id as number) ?? [];
        list.push({ id: s.id as number, title: s.title as string, done: Boolean(s.done) });
        stepsByTask.set(s.task_id as number, list);
      }
      const tasks: Task[] = rows.map((r) => ({
        id: r.id,
        title: r.title,
        note: r.note,
        categoryId: r.category_id,
        dueOn: r.due_on,
        status: r.status,
        holderId: r.holder_id,
        ballNote: r.ball_note,
        ballSince: r.ball_since,
        watcherId: r.watcher_id,
        followUpOn: r.follow_up_on,
        repeat: rowRepeat(r),
        steps: stepsByTask.get(r.id) ?? [],
        version: r.version,
        doneAt: r.done_at,
        doneBy: r.done_at === null ? null : r.done_by,
      }));
      return { today: todayInTokyo(ctx.now()), holders, categories, tasks };
    },
  }),

  getHistory: defineAction({
    description: "1つのタスクの、受け渡しなどの履歴を返す。",
    request: z.object({ taskId: id }),
    handler(ctx, args) {
      const events = ctx.db
        .prepare(
          `SELECT id, type, actor_id AS actorId, from_id AS fromId, to_id AS toId, message, at
           FROM events WHERE task_id = ? ORDER BY id DESC`,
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
        if (args.withSamples) insertSamples({ ...ctx, viewerId: memberIds[0] }, memberIds, externalIds, categoryIds);
        return { memberIds };
      });
    },
  }),

  createTask: defineAction({
    description: "タスクを作る。",
    request: z.object({
      ...taskFields,
      holderId: id,
      ballNote,
      followUpOn: date.nullable().default(null),
      steps: z.array(stepTitle).max(30, "手順は30個までです").default([]),
    }),
    handler(ctx, args) {
      const watcherId = viewer(ctx);
      checkRepeat(args.repeat, args.dueOn);
      checkCategory(ctx.db, args.categoryId);
      const repeat = args.repeat && args.dueOn ? { ...args.repeat, anchorDay: dayOfMonth(args.dueOn) } : null;
      return transaction(ctx.db, () => ({ id: insertTask(ctx, { ...args, repeat, watcherId }) }));
    },
  }),

  updateTask: defineAction({
    description: "タスクの内容（名前・メモ・期限・手順など）を直す。",
    request: z.object({
      id,
      version: id,
      ...taskFields,
      steps: z.array(z.object({ id: id.optional(), title: stepTitle })).max(30, "手順は30個までです"),
    }),
    handler(ctx, args) {
      viewer(ctx);
      checkRepeat(args.repeat, args.dueOn);
      checkCategory(ctx.db, args.categoryId);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getFreshTask(db, args.id, args.version);
        requireOpen(task);
        // 期限も繰り返しの単位も同じなら、もともとの「日」を保つ（31日始まりの毎月タスクが28日に固定されるのを防ぐ）
        const sameCycle = args.dueOn === task.due_on && args.repeat?.unit === task.repeat_unit;
        const monthly = args.repeat?.unit === "month" || args.repeat?.unit === "year";
        const anchorDay = sameCycle && monthly ? task.repeat_anchor_day : args.dueOn && dayOfMonth(args.dueOn);
        db.prepare(
          `UPDATE tasks SET title = ?, note = ?, category_id = ?, due_on = ?,
             repeat_unit = ?, repeat_every = ?, repeat_anchor_day = ? WHERE id = ?`,
        ).run(
          args.title,
          args.note,
          args.categoryId,
          args.dueOn,
          args.repeat?.unit ?? null,
          args.repeat?.every ?? null,
          args.repeat ? anchorDay : null,
          task.id,
        );

        const current = db.prepare("SELECT id FROM steps WHERE task_id = ?").all(task.id) as { id: number }[];
        const kept = new Set(args.steps.map((s) => s.id));
        for (const s of current) if (!kept.has(s.id)) db.prepare("DELETE FROM steps WHERE id = ?").run(s.id);
        args.steps.forEach((s, i) => {
          if (s.id === undefined) {
            db.prepare("INSERT INTO steps (task_id, title, sort) VALUES (?, ?, ?)").run(task.id, s.title, i);
          } else {
            const r = db.prepare("UPDATE steps SET title = ?, sort = ? WHERE id = ? AND task_id = ?").run(s.title, i, s.id, task.id);
            if (r.changes === 0) throw new UserError("手順が見つかりません", "conflict");
          }
        });

        if (args.dueOn !== task.due_on) {
          addEvent(ctx, task.id, "due_changed", { message: `${task.due_on ?? "なし"} → ${args.dueOn ?? "なし"}` });
        }
        touch(ctx, task.id);
        return { ok: true };
      });
    },
  }),

  passTask: defineAction({
    description: "タマを渡す。家族以外に渡したときは、渡した人が見守り役になる。",
    request: z
      .object({
        id,
        version: id,
        toId: id.optional(),
        newExternalName: name.optional(),
        newExternalIcon: iconIn(EXTERNAL_ICONS).optional(),
        message: ballNote,
        followUpOn: date.nullable().default(null),
      })
      .refine((v) => (v.toId === undefined) !== (v.newExternalName === undefined), "渡し先を選んでください"),
    handler(ctx, args) {
      const watcherId = viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getFreshTask(ctx.db, args.id, args.version);
        requireOpen(task);
        const toId = args.toId ?? insertExternal(ctx.db, args.newExternalName as string, args.newExternalIcon);
        if (toId === task.holder_id) throw new UserError("すでにその人がタマを持っています");
        passBall(ctx, task, toId, args.message, args.followUpOn, watcherId);
        return { toId };
      });
    },
  }),

  setFollowUp: defineAction({
    description: "外にタマがあるタスクの、様子を聞く日を変える。",
    request: z.object({ id, version: id, followUpOn: date.nullable() }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getFreshTask(ctx.db, args.id, args.version);
        requireOpen(task);
        if (getHolder(ctx.db, task.holder_id).kind !== "external") throw new UserError("タマはもう家族に戻っています", "conflict");
        ctx.db.prepare("UPDATE tasks SET follow_up_on = ? WHERE id = ?").run(args.followUpOn, task.id);
        touch(ctx, task.id);
        return { ok: true };
      });
    },
  }),

  setStep: defineAction({
    description: "手順のチェックを付ける・外す。",
    request: z.object({ stepId: id, done: z.boolean() }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const step = ctx.db.prepare("SELECT task_id FROM steps WHERE id = ?").get(args.stepId) as { task_id: number } | undefined;
        if (!step) throw new UserError("この手順は見つかりません。変更された可能性があります", "not_found");
        requireOpen(getTask(ctx.db, step.task_id));
        ctx.db.prepare("UPDATE steps SET done = ? WHERE id = ?").run(args.done ? 1 : 0, args.stepId);
        ctx.db
          .prepare(
            `UPDATE tasks SET status = CASE WHEN EXISTS (SELECT 1 FROM steps WHERE task_id = tasks.id AND done = 1)
               THEN 'doing' ELSE status END WHERE id = ?`,
          )
          .run(step.task_id);
        touch(ctx, step.task_id);
        return { ok: true };
      });
    },
  }),

  setStatus: defineAction({
    description: "手順のないタスクの、未着手・進行中を切り替える。",
    request: z.object({ id, status: z.enum(["todo", "doing"]) }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        const task = getTask(ctx.db, args.id);
        requireOpen(task);
        ctx.db.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(args.status, task.id);
        touch(ctx, task.id);
        return { ok: true };
      });
    },
  }),

  completeTask: defineAction({
    description: "タスクを完了にする。繰り返しタスクなら、次回分を作る。",
    request: z.object({ id }),
    handler(ctx, args) {
      const viewerId = viewer(ctx);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getTask(db, args.id);
        // 2人が同時に押しても、次回分が2つできないようにする
        if (task.status === "done") return { nextDueOn: null };

        const repeat = rowRepeat(task);
        let nextId: number | null = null;
        let nextDueOn: string | null = null;
        if (repeat && task.due_on) {
          nextDueOn = nextDue(task.due_on, repeat, todayInTokyo(ctx.now()));
          const steps = db.prepare("SELECT title FROM steps WHERE task_id = ? ORDER BY sort, id").all(task.id);
          const first = db.prepare("SELECT archived FROM holders WHERE id = ?").get(task.first_holder_id);
          nextId = insertTask(ctx, {
            title: task.title,
            note: task.note,
            categoryId: task.category_id,
            dueOn: nextDueOn,
            repeat,
            holderId: first?.archived ? viewerId : task.first_holder_id,
            ballNote: "",
            followUpOn: null,
            watcherId: viewerId,
            steps: steps.map((s) => s.title as string),
          });
        }
        db.prepare("UPDATE tasks SET status = 'done', done_at = ?, next_task_id = ? WHERE id = ?").run(
          ctx.now().getTime(),
          nextId,
          task.id,
        );
        touch(ctx, task.id);
        addEvent(ctx, task.id, "done");
        return { nextDueOn };
      });
    },
  }),

  reopenTask: defineAction({
    description: "完了を取り消す。自動でできた次回分は、手つかずなら消す。",
    request: z.object({ id }),
    handler(ctx, args) {
      viewer(ctx);
      const { db } = ctx;
      return transaction(db, () => {
        const task = getTask(db, args.id);
        if (task.status !== "done") return { ok: true };
        if (task.next_task_id !== null) {
          const removed = db
            .prepare("UPDATE tasks SET deleted_at = ? WHERE id = ? AND version = 1 AND deleted_at IS NULL")
            .run(ctx.now().getTime(), task.next_task_id);
          // 次回分がもう動き出している場合は、二重に増えないように、こちらの繰り返しを外す
          if (removed.changes === 0) {
            db.prepare("UPDATE tasks SET repeat_unit = NULL, repeat_every = NULL, repeat_anchor_day = NULL WHERE id = ?").run(task.id);
          }
        }
        db.prepare("UPDATE tasks SET status = 'doing', done_at = NULL, next_task_id = NULL WHERE id = ?").run(task.id);
        // 完了している間に渡し先が選択肢から外されていたら、戻す
        db.prepare("UPDATE holders SET archived = 0 WHERE id = ?").run(task.holder_id);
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
    request: z.object({ id: id.optional(), name, icon: iconIn([...MEMBER_ICONS, ...EXTERNAL_ICONS]).optional() }),
    handler(ctx, args) {
      viewer(ctx);
      return transaction(ctx.db, () => {
        if (args.id === undefined) return { id: insertExternal(ctx.db, args.name, args.icon) };
        getHolder(ctx.db, args.id);
        if (ctx.db.prepare("SELECT 1 FROM holders WHERE name = ? AND id != ? AND archived = 0").get(args.name, args.id)) {
          throw new UserError("同じ名前がすでにあります");
        }
        ctx.db.prepare("UPDATE holders SET name = ?, icon = coalesce(?, icon) WHERE id = ?").run(args.name, args.icon ?? null, args.id);
        return { id: args.id };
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
      checkCategory(ctx.db, args.id);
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
  const add = (task: Partial<NewTask> & { title: string; holderId: number }, doneSteps = 0) => {
    const taskId = insertTask(ctx, {
      note: "", categoryId: null, dueOn: null, repeat: null, ballNote: "", followUpOn: null, watcherId: a, steps: [], ...task,
    });
    if (doneSteps > 0) {
      ctx.db.prepare("UPDATE steps SET done = 1 WHERE task_id = ? AND sort < ?").run(taskId, doneSteps);
      ctx.db.prepare("UPDATE tasks SET status = 'doing' WHERE id = ?").run(taskId);
    }
    return taskId;
  };
  const day = (n: number) => addDays(today, n);

  add({
    title: "保育園の延長申請", categoryId: childcare, holderId: a, dueOn: day(5),
    steps: ["申請書をもらう", "勤務証明を用意する", "記入する", "提出する"],
  }, 2);
  add({
    title: "エアコンの修理", categoryId: chores, holderId: contractor, dueOn: day(12), ballNote: "見積もり待ち", followUpOn: today,
    steps: ["症状を伝える", "見積もりをもらう", "日程を決める", "立ち会う"],
  }, 1);
  add({ title: "旅行の行き先を決める", categoryId: null, holderId: b, dueOn: day(9), ballNote: "候補を3つ送ったので、選んでほしい" });
  add({
    title: "可燃ごみを出す", categoryId: chores, holderId: a, dueOn: day(1),
    repeat: { unit: "week", every: 1, anchorDay: dayOfMonth(day(1)) },
  });
  const bill = day(3);
  add({
    title: "カードの引き落とし額を確認", categoryId: money, holderId: b, dueOn: bill,
    repeat: { unit: "month", every: 1, anchorDay: dayOfMonth(bill) },
  });
  add({ title: "医療費助成の更新", categoryId: paperwork, holderId: office, dueOn: day(20), ballNote: "審査待ち", followUpOn: day(7) });
  add({ title: "オムツを買い足す", categoryId: shopping, holderId: b, dueOn: day(-1) });
  add({ title: "発表会の衣装を確認", categoryId: childcare, holderId: nursery, dueOn: day(15), ballNote: "サイズの返事待ち", followUpOn: day(3) });
}
