// 画面の検査：読み上げやすさ・スマホ表示・2台で同時に触ったときの見え方。
// PC に入っている Edge を使う。別のブラウザーにするときは BROWSER=chrome のように指定する。先に npm run build が必要。

import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, describe, test } from "node:test";
import { chromium } from "playwright-core";
import { createApp } from "../../server/src/app.ts";
import { openDb } from "../../server/src/db-node.ts";
import { runAction } from "../../server/src/dispatch.ts";

const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await chromium.launch({ channel: process.env.BROWSER ?? "msedge" });
after(() => browser.close());

/** 見本入りのアプリを立ち上げ、人ごとの端末を開けるようにする */
async function start(t) {
  const db = openDb(":memory:");
  const call = (viewerId, action, args = {}) => runAction({ db, viewerId, now: () => new Date() }, action, args);
  const [a, b] = call(null, "setup", { names: ["ひなた", "あおい"], withSamples: true }).memberIds;
  const app = createApp(db).listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => {
    app.close();
    app.closeAllConnections();
  });
  const open = async (viewerId, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, locale: "ja-JP", reducedMotion: "reduce", ...options });
    t.after(() => context.close());
    await context.addInitScript((id) => localStorage.setItem("tama-doko:viewer", String(id)), viewerId);
    const page = await context.newPage();
    page.on("pageerror", (error) => assert.fail(`画面のエラー：${error.message}`));
    await page.goto(`http://127.0.0.1:${app.address().port}/`);
    await page.locator(".lane").first().waitFor();
    return page;
  };
  return { a, b, call, open, task: (id) => call(a, "getState", { allDone: true }).tasks.find((x) => x.id === id) };
}

const card = (page, title) => page.locator(".card", { hasText: title });
/** 10秒待たずに、相手の操作を取り込む */
const refresh = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

/** 主な画面を順に開いて check を呼ぶ */
async function eachScreen(page, check) {
  await check("タマ");
  await page.getByRole("button", { name: "一覧" }).click();
  await page.getByLabel("完了も見る").check();
  await check("一覧");
  await page.getByRole("button", { name: "カレンダー" }).click();
  await check("カレンダー");
  await page.getByRole("button", { name: "追加", exact: true }).click();
  await page.getByLabel("期限の日付").fill("2030-02-10");
  await page.getByLabel("繰り返しの単位").selectOption("month");
  await page.getByRole("button", { name: "＋ 手順を足す" }).click();
  await page.getByLabel("担当と期限も決める").check();
  await page.locator("summary").click();
  await check("追加");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "設定" }).click();
  await check("設定");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "タマ", exact: true }).click();
  await page.locator(".card-main", { hasText: "エアコンの修理" }).click();
  await page.locator(".history li").first().waitFor();
  await check("詳細");
}

describe("画面", { concurrency: 6 }, () => {
  for (const [name, options] of [
    ["スマホ・明るい", { hasTouch: true, isMobile: true }],
    ["PC・暗い", { viewport: { width: 1280, height: 860 }, colorScheme: "dark" }],
    ["PC・明るい", { viewport: { width: 1280, height: 860 } }],
  ]) {
    test(`読み上げと文字の濃さに問題がない（${name}）`, async (t) => {
      const { a, call, open } = await start(t);
      call(a, "completeTask", { id: call(a, "createTask", { title: "終わった用事" }).id });
      const page = await open(a, options);
      await page.addScriptTag({ content: axe });
      await eachScreen(page, async (screen) => {
        const found = await page.evaluate(async () => (await axe.run()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(" / ")}`));
        assert.deepEqual(found, [], screen);
      });
    });
  }

  test("幅320pxでも横にはみ出さず、入力欄は拡大されない大きさ、ボタンは指で押せる大きさ", async (t) => {
    const { a, b, call, open } = await start(t);
    call(b, "createTask", { title: "とても長い名前のタスクでも折り返して読めるかどうかを確かめるための用事その一", holderId: a, message: "よろしくお願いします" });
    const page = await open(a, { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
    await eachScreen(page, async (screen) => {
      const bad = await page.evaluate(() => {
        const visible = [...(document.querySelector("dialog[open]") ?? document.body).querySelectorAll("*")].filter((e) => e.offsetParent && !e.closest(".sr-only"));
        const wide = visible.filter((e) => e.getBoundingClientRect().right > innerWidth + 1);
        const small = visible.filter((e) => e.matches("select, textarea, input:not([type=checkbox], [type=radio], [type=color])") && parseFloat(getComputedStyle(e).fontSize) < 16);
        // カレンダーの日と曜日は、幅を7つに分けるので高さだけを見る
        const low = visible.filter((e) => e.matches("button, select, summary") && e.getBoundingClientRect().height < 40);
        return [...wide, ...small, ...low].map((e) => e.outerHTML.slice(0, 120));
      });
      assert.deepEqual(bad, [], screen);
    });
  });

  test("カードが移っても、フォーカスは元の列に残る", async (t) => {
    const { a, open } = await start(t);
    const page = await open(a);
    const focused = () => page.evaluate(() => document.activeElement?.textContent);
    await card(page, "オムツを買い足す").getByRole("button", { name: /受け取る/ }).press("Enter");
    await page.locator(".lane", { hasText: "ひなた" }).first().getByText("オムツを買い足す").waitFor();
    await page.waitForFunction(() => document.activeElement?.matches("h2"));
    assert.match(await focused(), /あおい/);
    // 詳細から渡したときも同じ
    await page.locator(".card-main", { hasText: "オムツを買い足す" }).press("Enter");
    await page.getByRole("button", { name: "⚽ 渡す" }).press("Enter");
    await page.locator("dialog").waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.matches("h2"));
    assert.match(await focused(), /ひなた/);
  });

  test("相手が今回を飛ばしたあとに古い画面で完了を押すと、知らせて止まる", async (t) => {
    const { a, b, call, open, task } = await start(t);
    const page = await open(a);
    const before = call(a, "getState").tasks.find((x) => x.title === "可燃ごみを出す");
    call(b, "skipTask", { id: before.id, version: before.version });
    await card(page, "可燃ごみを出す").getByRole("button", { name: "✓ 完了" }).click();
    await page.locator(".toast-error", { hasText: "期限を変えていました" }).waitFor();
    assert.equal(task(before.id).status, "todo");
  });

  test("相手が先に完了していたら、取り消すボタンを出さない", async (t) => {
    const { a, b, call, open, task } = await start(t);
    const page = await open(a);
    const { id } = call(a, "getState").tasks.find((x) => x.title === "オムツを買い足す");
    call(b, "completeTask", { id });
    await card(page, "オムツを買い足す").getByRole("button", { name: "✓ 完了" }).click();
    await page.locator(".toast", { hasText: "相手が先に完了していました" }).waitFor();
    assert.equal(await page.locator(".toast button").count(), 0);
    assert.equal(task(id).doneBy, b);
  });

  test("編集中に相手が触ったら知らせ、ダイアログの中でも読み上げられる", async (t) => {
    const { a, b, call, open, task } = await start(t);
    const page = await open(a);
    const { id } = call(a, "getState").tasks.find((x) => x.title === "旅行の行き先を決める");
    await page.locator(".card-main", { hasText: "旅行の行き先" }).click();
    await page.getByRole("button", { name: "内容を直す" }).click();
    await page.getByLabel("タスク名").fill("旅行の計画");
    // まだ画面が知らないうちに保存すると、サーバーが止める
    call(b, "passTask", { id, version: task(id).version, toId: a });
    await page.getByRole("button", { name: "保存する" }).click();
    await page.locator("dialog [role=status]", { hasText: "相手が先に更新していました" }).waitFor({ state: "attached" });
    await page.getByRole("button", { name: "自分の内容を優先する" }).click();
    // 続けて相手が完了したら、優先する選択肢は出さない
    call(b, "completeTask", { id });
    await refresh(page);
    await page.getByRole("alert").filter({ hasText: "相手がこのタスクを完了しました" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "自分の内容を優先する" }).count(), 0);
    assert.ok(await page.getByRole("button", { name: "保存する" }).isDisabled());
    assert.equal(await page.getByLabel("タスク名").inputValue(), "旅行の計画");
  });

  test("渡すと配達中になり、相手が受け取ると渡した人に知らせる", async (t) => {
    const { a, b, open } = await start(t);
    const [mine, theirs] = [await open(a), await open(b)];
    await mine.locator(".card-main", { hasText: "保育園の延長申請" }).click();
    await mine.getByLabel("ひとこと（任意）").fill("勤務証明をお願い");
    await mine.getByRole("button", { name: "⚽ 渡す" }).click();
    await mine.locator(".scene-depart", { hasText: "ミュズ丸があおいへ届けに行きました" }).waitFor();
    await card(mine, "保育園の延長申請").getByText("配達中").waitFor();
    assert.ok(await mine.getByRole("button", { name: "保育園の延長申請、あおいへ配達中" }).count());
    await refresh(theirs);
    const arrived = theirs.getByRole("region", { name: "届いたタマ" });
    await arrived.getByText("勤務証明をお願い").waitFor();
    await theirs.addScriptTag({ content: axe });
    assert.deepEqual(await theirs.evaluate(async () => (await axe.run()).violations.map((v) => v.id)), []);
    await arrived.getByRole("button", { name: "保育園の延長申請を受け取る" }).click();
    await theirs.locator(".scene-receive").waitFor();
    await refresh(mine);
    await mine.locator(".news", { hasText: "あおいが受け取りました：保育園の延長申請" }).waitFor();
    assert.equal(await card(mine, "保育園の延長申請").getByText("配達中").count(), 0);
  });

  // 入力の途中で最初の画面に戻ってしまわないこと。reopen は、閉じたり読み直したりしたあとに続きを開く手順
  const TITLE = "入力途中の用事";
  const broken = (status, body) => async ({ page }) => {
    await page.route("**/actions", (route) => route.fulfill({ status, contentType: "application/json", body }));
    await refresh(page);
    await page.waitForTimeout(300);
    await page.unroute("**/actions");
    await refresh(page);
  };
  const addButton = ({ page }) => page.getByRole("button", { name: "追加", exact: true }).click();
  const interruptions = [
    ["追加", "自動更新が来る", ({ page }) => page.waitForTimeout(11_000)],
    ["追加", "相手が次々に操作する", async ({ page, call, b }) => {
      for (let i = 0; i < 5; i++) {
        call(b, "createTask", { title: `相手${i}` });
        await refresh(page);
      }
    }],
    ["追加", "通信が切れる", async ({ page }) => { await page.route("**/actions", (route) => route.abort()); await refresh(page); }],
    ["追加", "サーバーがエラーを返す", broken(500, '{"error":{"code":"internal","message":"x"}}')],
    ["追加", "空の返事が来る", broken(200, "{}")],
    ["追加", "キーボードや回転で大きさが変わる", async ({ page }) => { await page.setViewportSize({ width: 390, height: 380 }); await page.setViewportSize({ width: 780, height: 390 }); }],
    ["追加", "入力欄で Enter を押す", ({ page }) => page.keyboard.press("Enter")],
    ["追加", "戻る操作で閉じる", ({ page }) => page.keyboard.press("Escape"), addButton],
    ["追加", "閉じるを押す", ({ page }) => page.getByRole("button", { name: "閉じる" }).click(), addButton],
    ["追加", "ページが読み直される", ({ page }) => page.reload()],
    ["編集", "ページが読み直される", ({ page }) => page.reload()],
    ["編集", "相手が更新する", ({ call, b, id }) => call(b, "passTask", { id, version: 1, toId: b })],
    ["編集", "相手が完了する", ({ call, b, id }) => call(b, "completeTask", { id })],
    ["編集", "相手が削除する", ({ call, b, id }) => call(b, "deleteTask", { id, version: 1 })],
    ["編集", "相手が前の回の完了を取り消す", ({ call, b, first }) => call(b, "reopenTask", { id: first })],
  ];
  for (const [kind, name, act, reopen] of interruptions) {
    test(`入力の途中：${kind}中に${name}と、書いたものは残る`, async (t) => {
      const { a, b, call, open } = await start(t);
      const garbage = () => call(a, "getState").tasks.find((x) => x.title === "可燃ごみを出す" && x.status !== "done").id;
      const first = garbage();
      call(b, "completeTask", { id: first });
      const id = garbage();
      const page = await open(a);
      if (kind === "追加") await addButton({ page });
      else {
        await page.locator(".card-main", { hasText: "可燃ごみを出す" }).click();
        await page.getByRole("button", { name: "内容を直す" }).click();
      }
      await page.getByRole("button", { name: "＋ 手順を足す" }).click();
      await page.getByLabel("手順1", { exact: true }).fill("手順も書いた");
      await page.getByLabel("メモ").fill("長いメモ");
      await page.getByLabel("タスク名").fill(TITLE);
      await act({ page, call, a, b, id, first });
      if (!reopen) await refresh(page);
      await page.waitForTimeout(400);
      await reopen?.({ page });
      assert.deepEqual(
        [await page.getByLabel("タスク名").inputValue(), await page.getByLabel("メモ").inputValue(), await page.getByLabel("手順1", { exact: true }).inputValue()],
        [TITLE, "長いメモ", "手順も書いた"],
      );
      assert.equal(call(a, "getState").tasks.some((x) => x.title === TITLE), false, "まだ保存していない");
      // なくなったタスクは、新しいタスクとして残せる
      if (/削除|前の回/.test(name)) {
        await page.getByRole("button", { name: "新しいタスクとして追加する" }).click();
        await page.locator("dialog").waitFor({ state: "detached" });
        assert.equal(call(a, "getState").tasks.filter((x) => x.title === TITLE).length, 1);
      }
    });
  }

  test("入力の途中：保存したあとや、書きかけを消したあとは、まっさらで始まる", async (t) => {
    const { a, open } = await start(t);
    const page = await open(a);
    const title = page.getByLabel("タスク名");
    await addButton({ page });
    await title.fill("一つ目");
    await page.getByRole("button", { name: "追加する" }).click();
    await page.locator("dialog").waitFor({ state: "detached" });
    await addButton({ page });
    assert.equal(await title.inputValue(), "");
    await title.fill("二つ目");
    await page.reload();
    assert.equal(await title.inputValue(), "二つ目");
    await page.getByRole("button", { name: "書きかけを消す" }).click();
    assert.equal(await title.inputValue(), "");
    await page.reload();
    await page.locator(".lane").first().waitFor();
    assert.equal(await page.locator("dialog").count(), 0);
  });

  test("詳細で完了を取り消してから閉じても、フォーカスは一覧に残る", async (t) => {
    const { a, call, open } = await start(t);
    call(a, "completeTask", { id: call(a, "createTask", { title: "終わった用事" }).id });
    const page = await open(a);
    await page.getByRole("button", { name: "一覧" }).click();
    await page.getByLabel("完了も見る").check();
    await page.locator(".card-main", { hasText: "終わった用事" }).press("Enter");
    await page.getByRole("button", { name: "完了を取り消す" }).press("Enter");
    await page.getByRole("button", { name: "内容を直す" }).waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement !== document.body);
  });

  test("完了を取り消すと、次回分が消えて元の回に戻る", async (t) => {
    const { a, open } = await start(t);
    const page = await open(a);
    const due = () => card(page, "可燃ごみを出す").locator(".due").allTextContents();
    const before = await due();
    await card(page, "可燃ごみを出す").getByRole("button", { name: "✓ 完了" }).click();
    await page.locator(".toast", { hasText: "次回は" }).waitFor();
    assert.notDeepEqual(await due(), before);
    await page.getByRole("button", { name: "取り消す" }).click();
    await page.waitForFunction((text) => [...document.querySelectorAll(".card")].filter((c) => c.textContent.includes("可燃ごみ")).map((c) => c.querySelector(".due").textContent).join() === text, before.join());
  });
});
