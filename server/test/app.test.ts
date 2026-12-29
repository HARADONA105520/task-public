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
