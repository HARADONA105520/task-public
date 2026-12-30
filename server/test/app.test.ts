import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db-node.ts";

const app = createApp(openDb(":memory:"));
app.listen(0, "127.0.0.1");
await once(app, "listening");
const { port } = app.address() as AddressInfo;
after(() => app.close());

const post = async (body: string, type = "application/json") => {
  const res = await fetch(`http://127.0.0.1:${port}/actions`, { method: "POST", headers: { "content-type": type }, body });
  return { status: res.status, body: (await res.json()) as { result?: any; error?: { code: string } } };
};

test("操作を呼び出せる", async () => {
  const { status, body } = await post(JSON.stringify({ action: "getState", args: {}, viewerId: null }));
  assert.equal(status, 200);
  assert.deepEqual(body.result.tasks, []);
});

test("JSON以外・壊れたJSON・形の違う内容・大きすぎる内容を断る", async () => {
  const valid = JSON.stringify({ action: "getState", args: {}, viewerId: null });
  assert.equal((await post(valid, "text/plain")).status, 400);
  assert.equal((await post("{")).status, 400);
  assert.equal((await post("{}")).status, 400);
  assert.equal((await post(JSON.stringify({ action: "x".repeat(200_000), args: {}, viewerId: null }))).status, 400);
});

test("知らないドメイン名でのアクセスと、決めたファイル以外を断る", async () => {
  const status = (path: string, host: string) =>
    new Promise<number>((resolve, reject) => {
      request({ port, host: "127.0.0.1", path, headers: { host } }, (res) => {
        res.resume();
        resolve(res.statusCode as number);
      }).on("error", reject).end();
    });
  assert.equal(await status("/", "evil.example"), 403);
  assert.equal(await status("/unknown", "192.168.1.5:5178"), 404);
  assert.equal(await status("/../../package.json", "localhost"), 404);
});

test("同時に送っても、渡せるのは1人だけ、次回分は1つだけ", async () => {
  const act = (viewerId: number | null, action: string, args: object) => post(JSON.stringify({ action, args, viewerId }));
  const [a, b] = (await act(null, "setup", { names: ["A", "B"], withSamples: false })).body.result.memberIds;
  const task = { title: "x", holderId: null, dueOn: "2027-01-10", repeat: { unit: "week", every: 1 } };
  const { id } = (await act(a, "createTask", task)).body.result;

  const passes = await Promise.all([a, b, a, b].map((toId) => act(toId, "passTask", { id, version: 1, toId })));
  assert.deepEqual(passes.map((r) => r.status).sort(), [200, 409, 409, 409]);

  const completes = await Promise.all([a, b, a, b, a].map((v) => act(v, "completeTask", { id, dueOn: "2027-01-10" })));
  assert.equal(completes.filter((r) => r.body.result.already === false).length, 1);
  assert.equal(new Set(completes.map((r) => r.body.result.nextDueOn)).size, 1);

  // 取り消しと、次回分の完了がぶつかっても、終わっていない回は1つだけ残る
  const next = (await act(a, "getState", {})).body.result.tasks.find((t: { status: string }) => t.status !== "done");
  await Promise.all([act(a, "reopenTask", { id }), act(b, "completeTask", { id: next.id, dueOn: next.dueOn })]);
  const { tasks } = (await act(a, "getState", {})).body.result;
  assert.equal(tasks.filter((t: { status: string }) => t.status !== "done").length, 1);
});
