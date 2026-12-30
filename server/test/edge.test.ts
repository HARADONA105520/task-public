// 境界のケース：同時編集・繰り返し・完了の取り消し

import assert from "node:assert/strict";
import { test } from "node:test";
import { UserError } from "../src/runtime.ts";
import { backends, setupWith } from "./helper.ts";

const weekly = { unit: "week", every: 1 };

for (const [backend, newDb] of Object.entries(backends)) {
  const setup = (now?: string) => {
    const s = setupWith(newDb, now);
    const open = () => s.tasks().filter((t) => t.status !== "done");
    return { ...s, open };
  };
  const check = (name: string, fn: () => void) => test(`${backend}: ${name}`, fn);

  // ---- 同時編集 ----

  check("同時：2人が同時に渡しても、通るのは先の1人だけ。断られた側の新しい渡し先も残らない", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    callB("passTask", { id, version: 1, toId: b });
    assert.throws(() => callA("passTask", { id, version: 1, newExternalName: "工務店" }), { code: "conflict" });
    assert.equal(task(id).holderId, b);
    assert.equal(callA("getState").holders.some((h) => h.name === "工務店"), false);
  });

  check("同時：編集中に相手が手順をチェックしたら保存を止め、チェックを消さない", () => {
    const { callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", steps: [{ title: "書く" }] });
    const step = task(id).steps[0]!;
    callB("setStep", { stepId: step.id, done: true });
    const save = (version: number) => callA("updateTask", { id, version, title: "y", steps: [{ id: step.id, title: "書く（改）" }] });
    assert.throws(() => save(1), { code: "conflict" });
    save(task(id).version);
    assert.deepEqual([task(id).title, task(id).steps[0]!.done], ["y", true]);
  });

  check("同時：ひとことと、変わらない状態の押し直しは、相手の編集を止めない", () => {
    const { callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x" });
    callB("addComment", { id, message: "了解" });
    callB("setStatus", { id, status: "todo" });
    callA("updateTask", { id, version: 1, title: "y", steps: [] });
    assert.equal(task(id).title, "y");
  });

  check("同時：2人が完了を押しても次回分は1つ。後の人には完了済みと次回の日を返す", () => {
    const { a, b, callA, callB, open, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10", repeat: weekly });
    assert.deepEqual(callB("completeTask", { id, dueOn: "2027-01-10" }), { nextDueOn: "2027-01-17", already: false, doneBy: b });
    assert.deepEqual(callA("completeTask", { id, dueOn: "2027-01-10" }), { nextDueOn: "2027-01-17", already: true, doneBy: b });
    assert.equal(open().length, 1);
    assert.equal(task(id).doneBy, b);
  });

  check("同時：相手が今回を飛ばしたあと、古い画面から完了を押しても、次の回は完了にならない", () => {
    const { callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callB("skipTask", { id, version: 1 });
    assert.throws(() => callA("completeTask", { id, dueOn: "2027-01-10" }), { code: "conflict" });
    assert.deepEqual([task(id).status, task(id).dueOn], ["todo", "2027-01-17"]);
    assert.equal(callA("completeTask", { id, dueOn: "2027-01-17" }).nextDueOn, "2027-01-24");
  });

  check("同時：相手が今回を飛ばしたあと、古い画面から手順や状態を変えても、次の回には付かない", () => {
    const { callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly, steps: [{ title: "y" }] });
    const stepId = task(id).steps[0]!.id;
    callB("skipTask", { id, version: 1 });
    assert.throws(() => callA("setStep", { stepId, done: true, dueOn: "2027-01-10" }), { code: "conflict" });
    assert.throws(() => callA("setStatus", { id, status: "doing", dueOn: "2027-01-10" }), { code: "conflict" });
    assert.deepEqual([task(id).steps[0]!.done, task(id).status], [false, "todo"]);
    callA("setStep", { stepId, done: true, dueOn: "2027-01-17" });
  });

  check("同時：期限のないタスクは、期限なしのままなら完了でき、相手が期限を付けていたら止まる", () => {
    const { callA, callB } = setup();
    const one = callA("createTask", { title: "x" }).id;
    callA("completeTask", { id: one, dueOn: null });
    const two = callA("createTask", { title: "y" }).id;
    callB("updateTask", { id: two, version: 1, title: "y", dueOn: "2027-01-20", steps: [] });
    assert.throws(() => callA("completeTask", { id: two, dueOn: null }), { code: "conflict" });
  });

  check("同時：2人が今回を飛ばしても、進むのは1回分だけ", () => {
    const { callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("skipTask", { id, version: 1 });
    assert.throws(() => callB("skipTask", { id, version: 1 }), { code: "conflict" });
    assert.equal(task(id).dueOn, "2027-01-17");
  });

  check("同時：相手が消したタスクへの操作は、どれも見つからないと返す", () => {
    const { a, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", steps: [{ title: "y" }] });
    const stepId = task(id).steps[0]!.id;
    callB("deleteTask", { id, version: 1 });
    const gone = { code: "not_found" };
    assert.throws(() => callA("passTask", { id, version: 1, toId: a }), gone);
    assert.throws(() => callA("updateTask", { id, version: 1, title: "z", steps: [] }), gone);
    assert.throws(() => callA("addComment", { id, message: "z" }), gone);
    assert.throws(() => callA("setStep", { stepId, done: true }), gone);
    assert.throws(() => callA("completeTask", { id }), gone);
    assert.throws(() => callA("reopenTask", { id }), gone);
  });

  // ---- 繰り返し ----

  check("繰り返し：第2土曜から日付に変えたら、いまの期限の「日」で続く", () => {
    const { callA, open } = setup("2027-02-01T09:00:00+09:00");
    const { id } = callA("createTask", { title: "x", dueOn: "2027-02-01", repeat: { unit: "month", every: 1, nth: { week: 2, weekday: 6 } } });
    callA("completeTask", { id });
    callA("completeTask", { id: open()[0]!.id });
    const april = open()[0]!;
    assert.equal(april.dueOn, "2027-04-10");
    callA("updateTask", { id: april.id, version: 1, title: "x", dueOn: april.dueOn, repeat: { unit: "month", every: 1 }, steps: [] });
    assert.equal(callA("completeTask", { id: april.id }).nextDueOn, "2027-05-10");
  });

  check("繰り返し：うるう日の毎年は、平年は28日、うるう年は29日に戻る", () => {
    const { callA, open, clock } = setup("2028-02-29T09:00:00+09:00");
    callA("createTask", { title: "x", dueOn: "2028-02-29", repeat: { unit: "year", every: 1 } });
    const dates = [2028, 2029, 2030, 2031].map((year) => {
      clock.now = new Date(`${year}-02-28T09:00:00+09:00`);
      return callA("completeTask", { id: open()[0]!.id }).nextDueOn;
    });
    assert.deepEqual(dates, ["2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  check("繰り返し：日本の日付が変わる前後で、放置した毎日のタスクの次回が1日ずれる", () => {
    const at = (now: string) => {
      const { callA } = setup(now);
      return callA("completeTask", { id: callA("createTask", { title: "x", dueOn: "2027-01-05", repeat: { unit: "day", every: 1 } }).id }).nextDueOn;
    };
    assert.equal(at("2027-01-10T23:59:59+09:00"), "2027-01-10");
    assert.equal(at("2027-01-11T00:00:00+09:00"), "2027-01-11");
  });

  check("繰り返し：終わりの日ちょうどの回まで作り、その次は作らない", () => {
    const { callA, open } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: { ...weekly, until: "2027-01-17" } });
    assert.equal(callA("completeTask", { id }).nextDueOn, "2027-01-17");
    assert.equal(callA("completeTask", { id: open()[0]!.id }).nextDueOn, null);
    assert.equal(open().length, 0);
  });

  check("繰り返し：回数つきを放置すると、過ぎた回も数える。使い切ったら次は作らない", () => {
    const next = (now: string) => {
      const { callA, open } = setup(now);
      callA("completeTask", { id: callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: { ...weekly, remaining: 4 } }).id });
      return open().map((t) => [t.dueOn, t.repeat!.remaining]);
    };
    assert.deepEqual(next("2027-01-20T09:00:00+09:00"), [["2027-01-24", 2]]);
    assert.deepEqual(next("2027-03-01T09:00:00+09:00"), []);
  });

  check("繰り返し：外から始まるタスクの次回分も、同じ人が様子を聞く", () => {
    const { b, callA, open, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: nursery, watcherId: b, dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id });
    assert.deepEqual([open()[0]!.holderId, open()[0]!.watcherId], [nursery, b]);
  });

  check("繰り返し：飛ばしても、持っている人と待ちの状態はそのまま", () => {
    const { a, callA, task, nursery } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a, dueOn: "2027-01-10", repeat: weekly });
    callA("passTask", { id, version: 1, toId: nursery, waitKind: "reply" });
    callA("skipTask", { id, version: 2 });
    assert.deepEqual([task(id).holderId, task(id).watcherId, task(id).waitKind], [nursery, a, "reply"]);
  });

  // ---- 完了の取り消し ----

  check("取り消し：続けて取り消しても、その先で消した繰り返しは復活しない", () => {
    const { callA, open, task } = setup();
    const { id: one } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id: one });
    const two = open()[0]!.id;
    callA("completeTask", { id: two });
    callA("deleteTask", { id: open()[0]!.id, version: 1 });
    callA("reopenTask", { id: two });
    callA("reopenTask", { id: one });
    assert.deepEqual(open().map((t) => t.id), [one]);
    assert.equal(task(one).repeat, null);
    assert.equal(callA("completeTask", { id: one }).nextDueOn, null);
  });

  check("取り消し：後の回が完了していたら、その回を一覧から消していても取り消せない", () => {
    const { callA, open, task } = setup();
    const { id: one } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id: one });
    const two = open()[0]!.id;
    callA("completeTask", { id: two });
    callA("deleteTask", { id: two, version: task(two).version });
    assert.throws(() => callA("reopenTask", { id: one }), /後の回/);
    assert.deepEqual(open().map((t) => t.dueOn), ["2027-01-24"]);
  });

  check("取り消し：次回分の編集で繰り返しをやめていたら、復活しない", () => {
    const { callA, open, task } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id });
    callA("updateTask", { id: open()[0]!.id, version: 1, title: "x", dueOn: "2027-01-17", steps: [] });
    callA("reopenTask", { id });
    assert.equal(task(id).repeat, null);
  });

  check("取り消し：2人が同時に取り消しても、1回分だけ戻る", () => {
    const { callA, callB, open, task } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id });
    callA("reopenTask", { id });
    const { version } = task(id);
    callB("reopenTask", { id });
    assert.equal(task(id).version, version);
    assert.equal(open().length, 1);
    assert.equal(callA("getHistory", { taskId: id }).events.filter((e) => e.type === "reopened").length, 1);
  });

  check("取り消し：完了と取り消しを繰り返しても、次回分・日付・残り回数はずれない", () => {
    const { callA, open } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: { ...weekly, remaining: 5 } });
    for (let i = 0; i < 5; i++) {
      callA("completeTask", { id });
      assert.deepEqual(open().map((t) => [t.dueOn, t.repeat!.remaining]), [["2027-01-17", 4]]);
      callA("reopenTask", { id });
      assert.deepEqual(open().map((t) => [t.id, t.dueOn, t.repeat!.remaining]), [[id, "2027-01-10", 5]]);
    }
  });

  check("取り消し：手順のチェック・持ち主・見守り役・待ちの状態は、完了前のまま戻る", () => {
    const { b, callA, task, nursery } = setup();
    const { id } = callA("createTask", {
      title: "x", holderId: nursery, watcherId: b, followUpOn: "2027-01-12", waitKind: "result", waitFor: "審査", steps: [{ title: "一" }, { title: "二" }],
    });
    callA("setStep", { stepId: task(id).steps[0]!.id, done: true });
    const { version, lastEventId, ...before } = task(id);
    callA("completeTask", { id });
    callA("reopenTask", { id });
    const { version: v2, lastEventId: e2, ...after } = task(id);
    assert.deepEqual(after, before);
    assert.ok(v2 > version && e2 > lastEventId);
  });

  check("取り消し：次回分を飛ばしていても、元の回に戻る", () => {
    const { callA, open } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id });
    callA("skipTask", { id: open()[0]!.id, version: 1 });
    callA("reopenTask", { id });
    assert.deepEqual(open().map((t) => [t.id, t.dueOn]), [[id, "2027-01-10"]]);
  });

  check("取り消し：次回分を開いていた相手の操作は、見つからないと返る", () => {
    const { b, callA, callB, open } = setup();
    const { id } = callA("createTask", { title: "x", dueOn: "2027-01-10", repeat: weekly });
    callA("completeTask", { id });
    const next = open()[0]!.id;
    callA("reopenTask", { id });
    assert.throws(() => callB("passTask", { id: next, version: 1, toId: b }), { code: "not_found" });
    assert.throws(() => callB("completeTask", { id: next }), { code: "not_found" });
  });

  // ---- 手あたりしだいに操作しても、壊れないこと ----

  check("2人が古い画面のまま、手あたりしだいに操作しても、つじつまが合い続ける", () => {
    for (let seed = 1; seed <= 25; seed++) {
      // 失敗したときに同じ順番でやり直せるように、乱数は種から作る
      let x = seed * 7919;
      const random = (n: number) => {
        x = (x * 48271) % 2147483647;
        return x % n;
      };
      const { db, a, b, callA, callB, nursery, clock } = setup();
      for (const repeat of [weekly, { unit: "month", every: 1, remaining: 6 }, null]) {
        callA("createTask", { title: "x", holderId: [a, b, nursery, null][random(4)], dueOn: "2027-01-10", repeat, steps: [{ title: "一" }, { title: "二" }] });
      }
      const screens = [callA("getState").tasks, callB("getState").tasks];
      for (let n = 0; n < 60; n++) {
        const who = random(2);
        const call = who === 0 ? callA : callB;
        // 3回に1回だけ画面が新しくなる
        if (random(3) === 0) screens[who] = call("getState").tasks;
        const t = screens[who]![random(screens[who]!.length)];
        if (!t) continue;
        const { id, version } = t;
        const steps = t.steps.map((s) => ({ id: s.id, title: s.title }));
        const operations = [
          () => call("passTask", { id, version, toId: [a, b, nursery, null][random(4)] }),
          () => call("completeTask", { id, dueOn: t.dueOn }),
          () => call("completeTask", { id, dueOn: t.dueOn }),
          () => call("reopenTask", { id }),
          () => call("reopenTask", { id }),
          () => call("skipTask", { id, version }),
          () => call("receiveTask", { id }),
          () => call("setStep", { stepId: t.steps[random(t.steps.length)]?.id ?? 1, done: random(2) === 0 }),
          () => call("updateTask", { id, version, title: `x${n}`, dueOn: t.dueOn, repeat: t.repeat, steps: random(4) === 0 ? steps.slice(1) : steps }),
          () => call("addComment", { id, message: `${n}` }),
          () => random(6) === 0 && call("deleteTask", { id, version }),
          () => void (clock.now = new Date(clock.now.getTime() + random(5) * 86_400_000)),
        ];
        try {
          operations[random(operations.length)]!();
        } catch (error) {
          // 断るのはよい。予想外の失敗（DBの制約違反など）は許さない
          if (!(error instanceof UserError)) throw error;
        }
        const where = `種${seed} ${n}回目`;
        const rows = db.prepare("SELECT t.*, h.kind FROM tasks t LEFT JOIN holders h ON h.id = t.holder_id WHERE deleted_at IS NULL").all();
        const openSeries = rows.filter((r) => r.status !== "done").map((r) => r.series_id);
        assert.equal(new Set(openSeries).size, openSeries.length, `${where}：同じ繰り返しに、終わっていない回が2つある`);
        for (const r of rows) {
          assert.equal(r.watcher_id !== null, r.kind === "external", `${where}：外にあるときだけ見守り役がいる`);
          if (r.delivering_from !== null) {
            assert.ok(r.kind === "member" && r.holder_id !== r.delivering_from && r.status !== "done", `${where}：配達中は、家族から家族へ渡して、まだ終わっていないものだけ`);
          }
          assert.equal(r.done_at !== null, r.status === "done", `${where}：完了の印と完了日時がそろう`);
          assert.equal(r.done_by !== null, r.status === "done", `${where}：完了の印と完了した人がそろう`);
        }
      }
      assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
      for (const t of callA("getState", { allDone: true }).tasks) callA("getHistory", { taskId: t.id });
    }
  });
}
