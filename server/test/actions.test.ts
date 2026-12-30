import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { runAction } from "../src/dispatch.ts";
import type { Actions, Task } from "../src/actions.ts";
import initSqlJs from "sql.js";
import { openDb } from "../src/db-node.ts";
import { adapt } from "../src/db-sqljs.ts";
import { type Db, prepareDb } from "../src/runtime.ts";

type Name = keyof typeof Actions;
type Result<K extends Name> = ReturnType<(typeof Actions)[K]["handler"]>;

const SQL = await initSqlJs();
const backends: Record<string, () => Db> = {
  "通常版（node:sqlite）": () => openDb(":memory:"),
  "お試し版（sql.js）": () => {
    const db = adapt(new SQL.Database());
    prepareDb(db);
    return db;
  },
};

const V2_SQL = readFileSync(new URL("./fixtures/schema-v2.sql", import.meta.url), "utf8");
/** 版2の表が入ったDB */
const oldBackends: Record<string, () => Db> = {
  "通常版（node:sqlite）": () => new DatabaseSync(":memory:"),
  "お試し版（sql.js）": () => adapt(new SQL.Database()),
};

for (const [backend, newDb] of Object.entries(backends)) {
  const oldDb = () => {
    const db = oldBackends[backend]!();
    db.exec(V2_SQL);
    return db;
  };

  function setup(now = "2027-01-10T09:00:00+09:00") {
    const db = newDb();
    const clock = { now: new Date(now) };
    const as = (viewerId: number | null) =>
      <K extends Name>(action: K, args: unknown = {}) =>
        runAction({ db, viewerId, now: () => clock.now }, action, args) as Result<K>;
    const { memberIds } = as(null)("setup", { names: ["A", "B"], withSamples: false });
    const [a, b] = memberIds;
    const callA = as(a);
    const tasks = () => callA("getState").tasks;
    const task = (id: number) => tasks().find((t) => t.id === id) as Task;
    const nursery = callA("getState").holders.find((h) => h.name === "保育園")!.id;
    return { a, b, callA, callB: as(b), callNobody: as(null), tasks, task, nursery, clock };
  }

  test(`${backend}: ` + "タマを渡すと、持ち主・ひとこと・履歴が変わる", () => {
    const { a, b, callA, task } = setup();
    const { id } = callA("createTask", { title: "申請", holderId: a });
    callA("passTask", { id, version: 1, toId: b, message: "確認お願い" });
    const t = task(id);
    assert.equal(t.holderId, b);
    assert.deepEqual(t.lastNote, { by: a, message: "確認お願い" });
    assert.equal(t.status, "doing");
    assert.equal(t.watcherId, null);
    const [latest] = callA("getHistory", { taskId: id }).events;
    assert.deepEqual([latest!.type, latest!.fromId, latest!.toId], ["passed", a, b]);
  });

  test(`${backend}: ` + "外に渡すと渡した人が見守り役になり、戻すと消える", () => {
    const { a, b, callA, callB, task, nursery } = setup();
    const { id } = callA("createTask", { title: "申請", holderId: b });
    callB("passTask", { id, version: 1, toId: nursery, message: "返事待ち", followUpOn: "2027-01-15" });
    assert.equal(task(id).watcherId, b);
    assert.equal(task(id).followUpOn, "2027-01-15");
    callA("passTask", { id, version: 2, toId: a });
    assert.equal(task(id).watcherId, null);
    assert.equal(task(id).followUpOn, null);
  });

  test(`${backend}: ` + "新しい渡し先をその場で作れる。同じ名前なら増えない", () => {
    const { a, callA } = setup();
    const one = callA("createTask", { title: "1", holderId: a }).id;
    const two = callA("createTask", { title: "2", holderId: a }).id;
    callA("passTask", { id: one, version: 1, newExternalName: "工務店", newExternalIcon: "🔧" });
    callA("passTask", { id: two, version: 1, newExternalName: "工務店" });
    assert.equal(callA("getState").holders.filter((h) => h.name === "工務店").length, 1);
    assert.equal(callA("getState").holders.find((h) => h.name === "工務店")!.icon, "🔧");
  });

  test(`${backend}: ` + "相手が先に更新していたら、上書きせずに止まる", () => {
    const { a, b, callA, callB, task, nursery } = setup();
    const { id } = callA("createTask", { title: "申請", holderId: a });
    callB("passTask", { id, version: 1, toId: b });
    assert.throws(() => callA("passTask", { id, version: 1, toId: nursery }), { code: "conflict" });
    assert.throws(() => callA("updateTask", { id, version: 1, title: "x", steps: [] }), { code: "conflict" });
    assert.equal(task(id).holderId, b);
  });

  test(`${backend}: ` + "手順にチェックすると進行中になり、編集してもチェックは残る", () => {
    const { a, callA, task } = setup();
    const { id } = callA("createTask", { title: "申請", holderId: a, steps: [{ title: "書く" }, { title: "出す" }] });
    const [first, second] = task(id).steps;
    callA("setStep", { stepId: first!.id, done: true });
    assert.equal(task(id).status, "doing");
    callA("updateTask", {
      id, version: task(id).version, title: "申請", steps: [{ title: "もらう" }, { id: first!.id, title: "記入" }],
    });
    assert.deepEqual(task(id).steps.map((s) => [s.title, s.done]), [["もらう", false], ["記入", true]]);
    assert.throws(() => callA("setStep", { stepId: second!.id, done: true }), { code: "not_found" });
  });

  test(`${backend}: ` + "他のタスクの手順は書き換えられず、途中の変更も残らない", () => {
    const { a, callA, task } = setup();
    const one = callA("createTask", { title: "1", holderId: a, steps: [{ title: "x" }] }).id;
    const two = callA("createTask", { title: "2", holderId: a }).id;
    assert.throws(() =>
      callA("updateTask", { id: two, version: 1, title: "変更", steps: [{ id: task(one).steps[0]!.id, title: "y" }] }),
    );
    assert.equal(task(two).title, "2");
    assert.equal(task(one).steps[0]!.title, "x");
  });

  test(`${backend}: ` + "繰り返し：完了すると次回分が1つだけでき、最初の人・未チェックの手順で始まる", () => {
    const { a, b, callA, callB, tasks, task } = setup();
    const { id } = callA("createTask", {
      title: "ごみ", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 }, steps: [{ title: "まとめる" }],
    });
    callA("setStep", { stepId: task(id).steps[0]!.id, done: true });
    callA("passTask", { id, version: task(id).version, toId: b });
    assert.equal(callB("completeTask", { id }).nextDueOn, "2027-01-17");
    callA("completeTask", { id });
    const open = tasks().filter((t) => t.status !== "done");
    assert.equal(open.length, 1);
    assert.equal(open[0]!.holderId, a);
    assert.equal(open[0]!.steps[0]!.done, false);
  });

  test(`${backend}: ` + "完了の取り消し：次回分が動き出していても1つに戻り、次回分のひとことは残る", () => {
    const { a, b, callA, tasks, task } = setup();
    const { id } = callA("createTask", { title: "ごみ", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callA("completeTask", { id });
    const next = tasks().find((t) => t.id !== id)!;
    callA("passTask", { id: next.id, version: 1, toId: b, message: "次はお願い" });
    callA("reopenTask", { id });
    assert.deepEqual(tasks().map((t) => t.id), [id]);
    assert.ok(task(id).repeat);
    assert.ok(callA("getHistory", { taskId: id }).events.some((e) => e.message === "次はお願い"));
    assert.equal(callA("completeTask", { id }).nextDueOn, "2027-01-17");
    assert.equal(tasks().length, 2);
  });

  test(`${backend}: ` + "次の回も完了していたら先にそちらを取り消してもらい、次回分を削除していたら繰り返しは復活しない", () => {
    const { a, callA, tasks, task } = setup();
    const { id } = callA("createTask", { title: "ごみ", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callA("completeTask", { id });
    const second = tasks().find((t) => t.id !== id)!.id;
    callA("completeTask", { id: second });
    assert.throws(() => callA("reopenTask", { id }), /次の回/);
    callA("reopenTask", { id: second });
    callA("deleteTask", { id: second, version: task(second).version });
    callA("reopenTask", { id });
    assert.equal(tasks().length, 1);
    assert.equal(task(id).repeat, null);
  });

  test(`${backend}: ` + "繰り返しの次回分から、前の回の経緯をたどれる", () => {
    const { a, b, callA, callB, tasks } = setup();
    const { id } = callA("createTask", { title: "ごみ", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callA("passTask", { id, version: 1, toId: b, message: "お願い" });
    callB("completeTask", { id });
    const next = tasks().find((t) => t.id !== id)!;
    const { events } = callA("getHistory", { taskId: next.id });
    assert.deepEqual(events.map((e) => [e.type, e.dueOn]), [
      ["repeated", "2027-01-17"], ["done", "2027-01-10"], ["passed", "2027-01-10"], ["created", "2027-01-10"],
    ]);
    assert.equal(next.createdBy, a);
    assert.equal(callA("getHistory", { taskId: id }).events.length, 3);
  });

  test(`${backend}: ` + "未定で作り、拾って、未定に戻せる", () => {
    const { a, callA, task } = setup();
    const { id } = callA("createTask", { title: "換気扇" });
    assert.equal(task(id).holderId, null);
    callA("passTask", { id, version: 1, toId: a });
    assert.deepEqual([task(id).holderId, task(id).status], [a, "todo"]);
    callA("passTask", { id, version: 2, toId: null });
    assert.equal(task(id).holderId, null);
    assert.throws(() => callA("passTask", { id, version: 3, toId: null }), /未定/);
    callA("completeTask", { id });
    callA("reopenTask", { id });
  });

  test(`${backend}: ` + "未定の繰り返しは、次回分も未定で始まる", () => {
    const { a, callA, tasks } = setup();
    const { id } = callA("createTask", { title: "ごみ", dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callA("passTask", { id, version: 1, toId: a });
    callA("completeTask", { id });
    assert.equal(tasks().find((t) => t.status !== "done")!.holderId, null);
  });

  test(`${backend}: ` + "作った人・持っている人・完了した人を分けて残す", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b });
    assert.deepEqual([task(id).createdBy, task(id).holderId, task(id).doneBy], [a, b, null]);
    callB("passTask", { id, version: 1, toId: a });
    callB("completeTask", { id });
    assert.deepEqual([task(id).createdBy, task(id).holderId, task(id).doneBy], [a, a, b]);
  });

  test(`${backend}: ` + "外に渡しても様子を聞く家族が残り、交代もできる。家族以外は選べない", () => {
    const { a, b, callA, callB, task, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    assert.throws(() => callA("passTask", { id, version: 1, toId: nursery, watcherId: nursery }), /家族/);
    callA("passTask", { id, version: 1, toId: nursery, watcherId: b, waitKind: "estimate", waitFor: "見積書" });
    assert.deepEqual([task(id).watcherId, task(id).waitKind, task(id).waitFor], [b, "estimate", "見積書"]);
    callB("setWatch", { id, version: 2, watcherId: a, followUpOn: "2027-01-20", message: "明日届くそう" });
    assert.equal(task(id).watcherId, a);
    assert.equal(task(id).lastNote!.message, "明日届くそう");
    callA("passTask", { id, version: 3, toId: a });
    assert.deepEqual([task(id).watcherId, task(id).waitKind, task(id).waitFor], [null, null, ""]);
  });

  test(`${backend}: ` + "外に渡して聞く日を決めていなくても、7日たつと様子を聞くお知らせに出る", () => {
    const { callA, clock, nursery } = setup();
    callA("createTask", { title: "x", holderId: nursery });
    const digest = () => callA("getDigest").people[0]!;
    clock.now = new Date("2027-01-16T09:00:00+09:00");
    assert.equal(digest().count, 0);
    clock.now = new Date("2027-01-17T09:00:00+09:00");
    assert.match(digest().text, /様子を聞く\n・x（保育園）/);
  });

  test(`${backend}: ` + "ひとことは消えずに積み重なり、編集・手順のチェックも履歴に残る", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, message: "一", steps: [{ title: "書く" }] });
    callA("passTask", { id, version: 1, toId: b, message: "二" });
    callB("addComment", { id, message: "三" });
    callB("passTask", { id, version: 2, toId: a });
    assert.deepEqual(task(id).lastNote, { by: b, message: "三" });
    callA("setStep", { stepId: task(id).steps[0]!.id, done: true });
    callA("setStep", { stepId: task(id).steps[0]!.id, done: true });
    callA("updateTask", { id, version: task(id).version, title: "y", note: "z", steps: task(id).steps.map(({ id, title }) => ({ id, title })) });
    const events = callA("getHistory", { taskId: id }).events;
    assert.deepEqual(events.map((e) => [e.type, e.message]), [
      ["edited", "名前・メモ"], ["step_done", "書く"], ["passed", ""], ["comment", "三"], ["passed", "二"], ["created", "一"],
    ]);
  });

  test(`${backend}: ` + "新着：相手がしたことだけが届き、見たら消える", () => {
    const { a, b, callA, callB, callNobody } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b, message: "お願い" });
    assert.equal(callA("getState").news.length, 0);
    const [news] = callB("getState").news;
    assert.match(news!.text, /Aからタマが届きました：x/);
    assert.equal(news!.message, "お願い");
    assert.equal(news!.toMe, true);
    callB("markSeen", { eventId: news!.id });
    assert.equal(callB("getState").news.length, 0);
    callB("addComment", { id, message: "了解" });
    assert.match(callA("getState").news[0]!.text, /Bのひとこと/);
    assert.deepEqual(callNobody("getState").news, []);
    assert.ok(a);
  });

  test(`${backend}: ` + "外への通知用：前回の続きだけを人ごとに返し、お知らせの時刻は持っている人に1回だけ届く", () => {
    const { a, b, callA, callNobody, clock } = setup();
    callA("createTask", { title: "x", holderId: b, remindAt: "2027-01-10T18:00" });
    const first = callNobody("getNotices", { afterId: 0, after: "2027-01-10T08:00" });
    assert.deepEqual(first.people.map((p) => [p.holderId, p.notices.length, p.reminders.length]), [[a, 0, 0], [b, 1, 0]]);
    clock.now = new Date("2027-01-10T18:00:30+09:00");
    const second = callNobody("getNotices", { afterId: first.lastId, after: first.now });
    assert.deepEqual(second.people.map((p) => [p.notices.length, p.reminders.length]), [[0, 0], [0, 1]]);
    const third = callNobody("getNotices", { afterId: second.lastId, after: second.now });
    assert.equal(third.people[1]!.reminders.length, 0);
  });

  test(`${backend}: ` + "朝のまとめ：未定は2人に、期限の時刻が過ぎたら期限切れになる", () => {
    const { a, callA, clock } = setup();
    callA("createTask", { title: "未定の用事", dueOn: "2027-01-10", dueTime: "10:00" });
    callA("createTask", { title: "Aの用事", holderId: a, doOn: "2027-01-10", dueOn: "2027-01-30" });
    const texts = () => callA("getDigest").people.map((p) => p.text);
    assert.match(texts()[0]!, /今日やる\n・Aの用事/);
    assert.match(texts()[1]!, /3日以内\n・未定の用事（持つ人は未定）/);
    assert.doesNotMatch(texts()[1]!, /Aの用事/);
    clock.now = new Date("2027-01-10T10:01:00+09:00");
    assert.match(texts()[1]!, /期限切れ\n・未定の用事/);
  });

  test(`${backend}: ` + "やる日・時刻・お知らせ・手順の期限は、次の回へ同じ間隔でずれる", () => {
    const { a, b, callA, tasks } = setup();
    const { id } = callA("createTask", {
      title: "x", holderId: a, doOn: "2027-01-08", doTime: "20:00", dueOn: "2027-01-10", dueTime: "12:00", remindAt: "2027-01-08T19:00",
      repeat: { unit: "week", every: 1 }, steps: [{ title: "y", holderId: b, dueOn: "2027-01-09" }],
      links: [{ label: "予約", value: "https://example.com" }],
    });
    callA("completeTask", { id });
    const next = tasks().find((t) => t.id !== id)!;
    assert.deepEqual(
      [next.doOn, next.doTime, next.dueOn, next.dueTime, next.remindAt, next.steps[0]!.dueOn, next.steps[0]!.holderId],
      ["2027-01-15", "20:00", "2027-01-17", "12:00", "2027-01-15T19:00", "2027-01-16", b],
    );
    assert.deepEqual(next.links, [{ label: "予約", value: "https://example.com" }]);
  });

  test(`${backend}: ` + "曜日の繰り返し：期限を曜日に合わせ、終わりの回の次はできない", () => {
    const { a, callA, tasks, task } = setup();
    // 2027-01-10 は日曜。火・金の繰り返しなので、最初は火曜の12日
    const { id } = callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1, weekdays: [5, 2], remaining: 2 } });
    assert.equal(task(id).dueOn, "2027-01-12");
    assert.equal(callA("completeTask", { id }).nextDueOn, "2027-01-15");
    const last = tasks().find((t) => t.status !== "done")!;
    assert.equal(last.repeat!.remaining, 1);
    assert.throws(() => callA("skipTask", { id: last.id, version: 1 }), /最後/);
    assert.equal(callA("completeTask", { id: last.id }).nextDueOn, null);
    assert.equal(tasks().length, 2);
  });

  test(`${backend}: ` + "1回だけ飛ばすと、同じタスクが次の回になり、チェックは外れる", () => {
    const { a, callA, tasks, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 }, steps: [{ title: "y" }] });
    callA("setStep", { stepId: task(id).steps[0]!.id, done: true });
    callA("skipTask", { id, version: 2 });
    assert.deepEqual([tasks().length, task(id).dueOn, task(id).steps[0]!.done, task(id).status], [1, "2027-01-17", false, "todo"]);
  });

  test(`${backend}: ` + "日付のつじつまが合わない入力を断る", () => {
    const { callA } = setup();
    const create = (extra: object) => () => callA("createTask", { title: "x", ...extra });
    assert.throws(create({ doOn: "2027-01-12", dueOn: "2027-01-10" }), /やる日/);
    assert.throws(create({ dueTime: "10:00" }), /期限の日付/);
    assert.throws(create({ dueOn: "2027-01-10", dueTime: "25:00" }), /時刻/);
    assert.throws(create({ remindAt: "2027-01-10 10:00" }), /お知らせ/);
    assert.throws(create({ dueOn: "2027-01-10", repeat: { unit: "week", every: 1, until: "2027-01-05" } }), /終わり/);
  });

  test(`${backend}: ` + "60日より前の完了も、すべて見る指定なら返す", () => {
    const { a, callA, clock } = setup();
    callA("completeTask", { id: callA("createTask", { title: "x", holderId: a }).id });
    clock.now = new Date("2027-06-01T09:00:00+09:00");
    assert.equal(callA("getState").tasks.length, 0);
    assert.equal(callA("getState", { allDone: true }).tasks.length, 1);
  });

  test(`${backend}: ` + "毎月31日のタスクは、2月をはさんで編集しても31日に戻る", () => {
    const { a, callA, tasks, clock } = setup("2027-01-31T09:00:00+09:00");
    const { id } = callA("createTask", { title: "支払い", holderId: a, dueOn: "2027-01-31", repeat: { unit: "month", every: 1 } });
    assert.equal(callA("completeTask", { id }).nextDueOn, "2027-02-28");
    const feb = tasks().find((t) => t.status !== "done")!;
    callA("updateTask", { id: feb.id, version: 1, title: "支払い（改）", dueOn: feb.dueOn, repeat: { unit: "month", every: 1 }, steps: [] });
    clock.now = new Date("2027-02-28T09:00:00+09:00");
    assert.equal(callA("completeTask", { id: feb.id }).nextDueOn, "2027-03-31");
  });

  test(`${backend}: ` + "完了したタスクは直せない。取り消せば直せる", () => {
    const { a, b, callA } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    callA("completeTask", { id });
    assert.throws(() => callA("passTask", { id, version: 2, toId: b }), /完了/);
    callA("reopenTask", { id });
    callA("passTask", { id, version: 3, toId: b });
  });

  test(`${backend}: ` + "入力の検査", () => {
    const { a, callA, callNobody, nursery } = setup();
    assert.throws(() => callNobody("createTask", { title: "x", holderId: a }), { code: "no_viewer" });
    assert.throws(() => callA("createTask", { title: "  ", holderId: a }), /タスク名/);
    assert.throws(() => callA("createTask", { title: "x", holderId: a, dueOn: "2027-02-30" }), /日付/);
    assert.throws(() => callA("createTask", { title: "x", holderId: a, repeat: { unit: "week", every: 1 } }), /期限/);
    assert.throws(() => callA("setup", { names: ["C", "D"], withSamples: false }), { code: "conflict" });
    assert.throws(() => callA("archiveHolder", { id: a }), /家族/);
    callA("createTask", { title: "x", holderId: nursery });
    assert.throws(() => callA("archiveHolder", { id: nursery }), /タマ/);
    assert.throws(() => callA("toString" as Name), { code: "not_found" });
  });

  test(`${backend}: ` + "見本のタスク入りでも始められる", () => {
    const db = newDb();
    const ctx = { db, viewerId: null, now: () => new Date() };
    runAction(ctx, "setup", { names: ["A", "B"], withSamples: true });
    assert.ok((runAction(ctx, "getState", {}) as Result<"getState">).tasks.length >= 8);
  });

  test(`${backend}: ` + "毎週から毎月に変えたら、いまの期限の「日」で繰り返す", () => {
    const { a, callA, tasks } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callA("completeTask", { id });
    const next = tasks().find((t) => t.status !== "done")!;
    callA("updateTask", { id: next.id, version: 1, title: "x", dueOn: next.dueOn, repeat: { unit: "month", every: 1 }, steps: [] });
    assert.equal(callA("completeTask", { id: next.id }).nextDueOn, "2027-02-17");
  });

  test(`${backend}: ` + "2週間ごと・毎年の次回", () => {
    const { a, callA } = setup();
    const next = (repeat: object) =>
      callA("completeTask", { id: callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10", repeat }).id }).nextDueOn;
    assert.equal(next({ unit: "week", every: 2 }), "2027-01-24");
    assert.equal(next({ unit: "year", every: 1 }), "2028-01-10");
  });

  test(`${backend}: ` + "最初の渡し先が外されていたら、次回分は完了した人から始まる", () => {
    const { a, callA, tasks, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: nursery, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callA("passTask", { id, version: 1, toId: a });
    callA("archiveHolder", { id: nursery });
    callA("completeTask", { id });
    assert.equal(tasks().find((t) => t.status !== "done")!.holderId, a);
  });

  test(`${backend}: ` + "完了したタスクは、手順のチェックも内容の編集もできない", () => {
    const { a, callA, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, steps: [{ title: "y" }] });
    callA("completeTask", { id });
    assert.throws(() => callA("setStep", { stepId: task(id).steps[0]!.id, done: true }), /完了/);
    assert.throws(() => callA("updateTask", { id, version: 2, title: "z", steps: [] }), /完了/);
  });

  test(`${backend}: ` + "削除：相手が更新していたら止まり、消したら一覧から消える", () => {
    const { a, b, callA, callB, tasks } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    callB("passTask", { id, version: 1, toId: b });
    assert.throws(() => callA("deleteTask", { id, version: 1 }), { code: "conflict" });
    callA("deleteTask", { id, version: 2 });
    assert.equal(tasks().length, 0);
    assert.throws(() => callA("completeTask", { id }), { code: "not_found" });
  });

  test(`${backend}: ` + "完了したタスクは60日だけ返す", () => {
    const { a, callA, tasks, clock } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    callA("completeTask", { id });
    clock.now = new Date("2027-03-10T09:00:00+09:00");
    assert.equal(tasks().length, 1);
    clock.now = new Date("2027-03-13T09:00:00+09:00");
    assert.equal(tasks().length, 0);
  });

  test(`${backend}: ` + "様子を聞く日を変えられる。家族がタマを持っているときは変えられない", () => {
    const { a, callA, task, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: nursery });
    callA("setWatch", { id, version: 1, watcherId: a, followUpOn: "2027-01-20" });
    assert.equal(task(id).followUpOn, "2027-01-20");
    callA("passTask", { id, version: 2, toId: a });
    assert.throws(() => callA("setWatch", { id, version: 3, watcherId: a, followUpOn: null }), { code: "conflict" });
  });

  test(`${backend}: ` + "期限を変えると履歴に残る", () => {
    const { a, callA } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10" });
    callA("updateTask", { id, version: 1, title: "x", dueOn: "2027-01-12", steps: [] });
    assert.equal(callA("getHistory", { taskId: id }).events[0]!.message, "2027-01-10 → 2027-01-12");
  });

  test(`${backend}: ` + "名前の重複を断る", () => {
    const { a, callA, nursery } = setup();
    assert.throws(() => callA("saveHolder", { id: nursery, name: "業者" }), /同じ名前/);
    assert.throws(() => callA("saveHolder", { name: "B" }), /家族と同じ/);
    const { id } = callA("createTask", { title: "x", holderId: a });
    assert.throws(() => callA("passTask", { id, version: 1, newExternalName: "B" }), /家族と同じ/);
    callA("archiveHolder", { id: nursery });
    const contractor = callA("getState").holders.find((h) => h.name === "業者")!.id;
    callA("saveHolder", { id: contractor, name: "保育園" });
    assert.equal(callA("saveHolder", { name: "保育園" }).id, contractor);
    assert.throws(() => callA("saveCategory", { name: "育児", color: "#112233" }), /同じ名前/);
  });

  test(`${backend}: ` + "完了中に外された渡し先は、完了を取り消すと選択肢に戻る", () => {
    const { a, callA, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: nursery });
    callA("completeTask", { id });
    callA("archiveHolder", { id: nursery });
    callA("reopenTask", { id });
    callA("setWatch", { id, version: 3, watcherId: a, followUpOn: "2027-01-20" });
  });

  test(`${backend}: ` + "完了した人を返し、取り消すと消える", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    callB("completeTask", { id });
    assert.equal(task(id).doneBy, b);
    callA("reopenTask", { id });
    assert.equal(task(id).doneBy, null);
  });

  test(`${backend}: ` + "絵文字は決めた中からだけ選べる", () => {
    const { a, callA } = setup();
    callA("saveHolder", { id: a, name: "A", icon: "🦊" });
    callA("saveHolder", { id: a, name: "A2" });
    assert.equal(callA("getState").holders.find((h) => h.id === a)!.icon, "🦊");
    assert.throws(() => callA("saveHolder", { id: a, name: "A", icon: "<b>" }), /絵文字/);
  });

  for (const version of [1, 2]) {
    test(`${backend}: ` + `版${version}のDBを、データを残したまま新しくする`, () => {
      const db = oldDb();
      db.exec(`INSERT INTO holders (id, kind, name, icon) VALUES (1,'member','A','🐻'), (2,'member','B','🐰'), (3,'external','保育園','🏫');
        INSERT INTO categories (id, name, color, icon) VALUES (1,'育児','#d9486e','🧸');
        INSERT INTO tasks (id, title, category_id, due_on, status, holder_id, first_holder_id, ball_note, ball_since, watcher_id, follow_up_on,
          repeat_unit, repeat_every, repeat_anchor_day, version, created_at, updated_at, done_at) VALUES
          (1,'ごみ',1,'2027-01-31','done',1,1,'',1,NULL,NULL,'month',1,31,2,1,1,1),
          (2,'ごみ',1,'2027-02-28','todo',1,1,'',1,NULL,NULL,'month',1,31,1,1,1,NULL),
          (3,'申請',NULL,NULL,'doing',3,1,'返事待ち',1,2,'2027-01-20',NULL,NULL,NULL,2,1,1,NULL);
        UPDATE tasks SET next_task_id = 2 WHERE id = 1;
        INSERT INTO steps (task_id, title, done, sort) VALUES (3,'書く',1,0);
        INSERT INTO events (task_id, type, actor_id, to_id, message, at) VALUES (1,'created',2,1,'',1), (1,'done',2,NULL,'',1), (2,'created',2,1,'',1),
          (3,'created',1,1,'',1), (3,'passed',2,3,'返事待ち',1);`);
      if (version === 1) db.exec("ALTER TABLE holders DROP COLUMN icon; ALTER TABLE categories DROP COLUMN icon;");
      db.exec(`PRAGMA user_version = ${version};`);
      prepareDb(db);
      const call = <K extends Name>(action: K, args: unknown = {}) =>
        runAction({ db, viewerId: 1, now: () => new Date("2027-01-10T09:00:00+09:00") }, action, args) as Result<K>;
      const state = call("getState", { allDone: true });
      assert.deepEqual(state.holders.map((h) => h.icon), ["🐻", "🐰", "🏫"]);
      assert.equal(state.news.length, 0);
      const task = (id: number) => state.tasks.find((t) => t.id === id)!;
      assert.deepEqual([task(1).doneBy, task(1).createdBy], [2, 2]);
      assert.deepEqual([task(3).watcherId, task(3).followUpOn, task(3).waitKind, task(3).lastNote!.message], [2, "2027-01-20", "reply", "返事待ち"]);
      assert.equal(task(3).steps[0]!.done, true);
      assert.deepEqual(new Set(call("getHistory", { taskId: 2 }).events.map((e) => e.taskId)), new Set([1, 2]));
      assert.equal(call("completeTask", { id: 2 }).nextDueOn, "2027-03-31");
      assert.throws(() => db.exec("INSERT INTO steps (task_id, title, sort) VALUES (999, 'x', 0)"), /FOREIGN KEY/);
    });
  }
}
