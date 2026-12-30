// 配達中と受け取りの確認

import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareDb } from "../src/runtime.ts";
import { backends, setupWith } from "./helper.ts";

for (const [backend, newDb] of Object.entries(backends)) {
  const setup = () => setupWith(newDb);
  const check = (name: string, fn: () => void) => test(`${backend}: ${name}`, fn);

  check("配達：家族へ渡すと配達中になり、受け取ると消えて、渡した人にだけ知らせる", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: a });
    assert.equal(task(id).deliveringFrom, null);
    callA("passTask", { id, version: 1, toId: b });
    assert.deepEqual([task(id).holderId, task(id).deliveringFrom], [b, a]);
    const { version } = task(id);
    callB("receiveTask", { id });
    assert.deepEqual([task(id).deliveringFrom, task(id).version], [null, version]);
    assert.match(callA("getState").news[0]!.text, /Bが受け取りました：x/);
    assert.equal(callA("getState").news[0]!.toMe, false);
    // 2回押しても、知らせは1回だけ
    callB("receiveTask", { id });
    assert.equal(callA("getState").news.length, 1);
  });

  check("配達：相手を持つ人にして作ったときも配達中。自分・未定・家族の外・自分で取ったときはならない", () => {
    const { a, b, callA, callB, task, nursery } = setup();
    const make = (holderId: number | null) => callA("createTask", { title: "x", holderId }).id;
    assert.deepEqual([b, a, null, nursery].map((h) => task(make(h)).deliveringFrom), [a, null, null, null]);
    const id = make(a);
    callB("passTask", { id, version: 1, toId: b });
    assert.equal(task(id).deliveringFrom, null);
  });

  check("配達：受け取る人が手を付けたら、受け取ったことになる", () => {
    const { a, b, callA, callB, task } = setup();
    const actions: ((id: number) => unknown)[] = [
      (id) => callB("addComment", { id, message: "了解" }),
      (id) => callB("setStep", { stepId: task(id).steps[0]!.id, done: true }),
      (id) => callB("setStatus", { id, status: "doing" }),
      (id) => callB("updateTask", { id, version: 1, title: "y", steps: [] }),
      (id) => callB("completeTask", { id }),
      (id) => callB("passTask", { id, version: 1, toId: null }),
    ];
    for (const act of actions) {
      const { id } = callA("createTask", { title: "x", holderId: b, steps: [{ title: "s" }] });
      assert.equal(task(id).deliveringFrom, a);
      act(id);
      assert.equal(task(id).deliveringFrom, null);
    }
  });

  check("配達：渡した人が触っても配達中のまま。呼び戻すと消え、行き違いの受け取りは止まる", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b });
    callA("addComment", { id, message: "急がないよ" });
    callA("updateTask", { id, version: 1, title: "y", steps: [] });
    assert.equal(task(id).deliveringFrom, a);
    assert.throws(() => callA("receiveTask", { id }), { code: "conflict" });
    callA("passTask", { id, version: 2, toId: a });
    assert.equal(task(id).deliveringFrom, null);
    assert.throws(() => callB("receiveTask", { id }), { code: "conflict" });
  });

  check("配達：相手が受け取ったあとに、古い画面から呼び戻すことはできない", () => {
    const { a, b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b });
    callB("receiveTask", { id });
    assert.throws(() => callA("passTask", { id, version: 1, toId: a, recall: true }), { code: "conflict" });
    assert.equal(task(id).holderId, b);
  });

  check("配達：受け取らずに完了・渡す・呼び戻すをしても、「届きました」は出ない", () => {
    const { a, b, callA, callB } = setup();
    const acts: ((id: number) => unknown)[] = [
      (id) => callB("completeTask", { id }),
      (id) => callA("completeTask", { id }),
      (id) => callB("passTask", { id, version: 1, toId: null }),
      (id) => callA("passTask", { id, version: 1, toId: a, recall: true }),
    ];
    for (const act of acts) {
      const { id } = callA("createTask", { title: "x", holderId: b });
      assert.equal(callB("getState").news.filter((n) => n.taskId === id && n.toMe).length, 1);
      act(id);
      assert.equal(callB("getState").news.filter((n) => n.taskId === id && n.toMe).length, 0);
    }
  });

  check("配達：受け取りは、渡した人の編集を止めない", () => {
    const { b, callA, callB, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b });
    callB("receiveTask", { id });
    callA("updateTask", { id, version: 1, title: "y", steps: [] });
    assert.deepEqual([task(id).title, task(id).deliveringFrom], ["y", null]);
  });

  check("配達：自動でできた次回分と、取り消して戻した回は、配達中にならない", () => {
    const { b, callA, callB, tasks, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } });
    callB("completeTask", { id });
    assert.deepEqual(tasks().map((t) => t.deliveringFrom), [null, null]);
    callB("reopenTask", { id });
    assert.equal(task(id).deliveringFrom, null);
  });

  check("配達：朝のまとめで、受け取る人にはその日から、渡した人には翌日から知らせる", () => {
    const { b, callA, clock } = setup();
    callA("createTask", { title: "x", holderId: b });
    const texts = () => callA("getDigest").people.map((p) => p.text);
    assert.doesNotMatch(texts()[0]!, /受け取られていない/);
    assert.match(texts()[1]!, /まだ受け取っていないタマ 1個/);
    assert.deepEqual(callA("getDigest").people.map((p) => p.count), [0, 1]);
    clock.now = new Date("2027-01-11T07:00:00+09:00");
    assert.match(texts()[0]!, /まだ受け取られていないタマ\n・x/);
  });

  check("配達：版3のDBは、渡し済みのタマを受け取り済みとして引き継ぐ", () => {
    const { db, b, callA, task } = setup();
    const { id } = callA("createTask", { title: "x", holderId: b });
    db.exec("ALTER TABLE tasks DROP COLUMN delivering_from; PRAGMA user_version = 3;");
    prepareDb(db);
    assert.equal(task(id).deliveringFrom, null);
  });
}
