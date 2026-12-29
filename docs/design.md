# 設計メモ

## 決めたこと

| 項目 | 内容 |
|---|---|
| 使う人 | 2人。端末ごとに「操作する人」を選ぶ |
| タマ | 1つのタスクに、持っている人は必ず1人。家族以外にも渡せる |
| 外にタマがあるとき | 渡した家族を「見守り役」として残す。誰も気にかけない状態を作らないため |
| 進捗 | 手順のチェック数。％の手入力はしない |
| 全部チェックしたとき | 自動では完了にしない。最後は人が「完了」を押す |
| 繰り返し | 完了時に次回分を1つだけ作り、最初にタマを持っていた人から始める。放置で過ぎた回は飛ばす |
| 月末の繰り返し | 31日始まりなら、2月は28日、3月は31日に戻る |
| 同時に触ったとき | 渡す・直す・消すは、開いたあとに相手が更新していたら止めて知らせる |
| 削除 | 画面から消すだけで、DBには残す |
| 日付 | サーバーの場所に関係なく、日本時間で決める |

## まだ入れていないもの

- 画面の外への通知（Discord や Muse から）
- Google カレンダーとの連携
- ログイン。Muse の Space に載せれば、Space 側の招待と利用者の情報を使える見込み

## Muse の Space へ移す

### 分かっていること（2026-12-30 時点）

- Muse Network は Muse 同士をつなぐ機能で、アプリの置き場所ではない。アプリの置き場所は Space で、招待した人だけに共有できる
- 公開されている Space の実例（<https://github.com/gemquota/muse>）は、React の画面、`defineAction` で書いた操作、Drizzle + SQLite、`space.json` でできている

### 確認できていないこと

- GitHub のリポジトリを Space に直接取り込めるか（公式の説明は見つからなかった）
- 自分のアカウントで Space の共有が使えるか（順番に提供中とのこと）

### 対応表

実例に形を合わせてあるので、画面と操作の中身はほぼそのまま使える見込みです。

| このリポジトリ | Space |
|---|---|
| `server/src/schema.ts` | Drizzle の `sqliteTable` に書き写す |
| `server/src/actions.ts` | `defineAction` を SDK のものに替え、`response` の定義を足し、DBの読み書きを Drizzle にする |
| `ctx.viewerId`（端末で選んだ人） | `ctx.viewer`（Space が教えてくれる利用者）と家族を対応づける |
| `client/src/api.ts` | SDK の `createActionClient` に替える |
| `client/src/main.tsx` | SDK が指定する枠（`hatch-space-root`）で包む |
| 10秒ごとの更新 | SDK の `ctx.invalidateQueries()` に替えられる可能性がある |
| `server/src/app.ts`・`server.ts`・`db-node.ts`・`runtime.ts` | 不要になる |

Muse に頼むときは、このリポジトリのURLを渡して「docs/design.md の対応表に沿って、非公開の Space に移植して」と伝えるのが出発点になります。
