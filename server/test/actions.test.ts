import assert from "node:assert/strict";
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

for (const [backend, newDb] of Object.entries(backends)) {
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
    assert.equal(t.ballNote, "確認お願い");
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
    const { id } = callA("createTask", { title: "申請", holderId: a, steps: ["書く", "出す"] });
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
    const one = callA("createTask", { title: "1", holderId: a, steps: ["x"] }).id;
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
      title: "ごみ", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 }, steps: ["まとめる"],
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

  test(`${backend}: ` + "完了の取り消し：手つかずの次回分は消え、動き出していれば残して繰り返しを外す", () => {
    const { a, b, callA, tasks, task } = setup();
    const input = { title: "ごみ", holderId: a, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } };
    const { id } = callA("createTask", input);
    callA("completeTask", { id });
    callA("reopenTask", { id });
    assert.equal(tasks().length, 1);
    assert.ok(task(id).repeat);

    callA("completeTask", { id });
    const next = tasks().find((t) => t.id !== id)!;
    callA("passTask", { id: next.id, version: 1, toId: b });
    callA("reopenTask", { id });
    assert.equal(tasks().length, 2);
    assert.equal(task(id).repeat, null);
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
    const { id } = callA("createTask", { title: "x", holderId: a, steps: ["y"] });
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
    callA("setFollowUp", { id, version: 1, followUpOn: "2027-01-20" });
    assert.equal(task(id).followUpOn, "2027-01-20");
    callA("passTask", { id, version: 2, toId: a });
    assert.throws(() => callA("setFollowUp", { id, version: 3, followUpOn: null }), { code: "conflict" });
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
    const { callA, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: nursery });
    callA("completeTask", { id });
    callA("archiveHolder", { id: nursery });
    callA("reopenTask", { id });
    callA("setFollowUp", { id, version: 3, followUpOn: "2027-01-20" });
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

  test(`${backend}: ` + "絵文字がなかった版のDBを、データを残したまま新しくする", () => {
    const db = newDb();
    const ctx = { db, viewerId: null, now: () => new Date() };
    runAction(ctx, "setup", { names: ["A", "B"], withSamples: true });
    db.exec("ALTER TABLE holders DROP COLUMN icon; ALTER TABLE categories DROP COLUMN icon; PRAGMA user_version = 1;");
    prepareDb(db);
    const state = runAction(ctx, "getState", {}) as Result<"getState">;
    assert.deepEqual(state.holders.map((h) => h.icon), ["🐻", "🐰", "🏫", "🔧", "🏛️"]);
    assert.equal(state.categories[0]!.icon, "🧸");
    assert.ok(state.tasks.length >= 8);
  });
}
