// 操作の呼び出し口。Space へ移すときは、このファイルを createActionClient（@hatch/space-sdk/client）に置き換える。
// #transport は、通常版ではサーバーへの通信、お試し版ではブラウザー内のDBになる（package.json の imports）。

import { send } from "#transport";
import type { z } from "zod";
import type { Actions } from "../../server/src/actions.ts";

export type { Category, Holder, Link, Step, Task, TaskEvent } from "../../server/src/actions.ts";

type ActionMap = typeof Actions;
export type ActionName = keyof ActionMap;
export type ActionArgs<K extends ActionName> = z.input<ActionMap[K]["request"]>;
export type ActionResult<K extends ActionName> = ReturnType<ActionMap[K]["handler"]>;
export type AppState = ActionResult<"getState">;

export class ApiError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export async function callAction<K extends ActionName>(
  viewerId: number | null,
  action: K,
  args: ActionArgs<K>,
): Promise<ActionResult<K>> {
  let body: { result?: ActionResult<K>; error?: { code: string; message: string } };
  try {
    body = (await send({ action, args, viewerId })) as typeof body;
  } catch {
    throw new ApiError("サーバーにつながりません。つながりしだい、自動で更新します", "offline");
  }
  if (body.error) throw new ApiError(body.error.message, body.error.code);
  // 空の返事で画面を作り直すと、入力の途中でも最初の画面に戻ってしまう
  if (body.result === undefined) throw new ApiError("サーバーの返事を読み取れませんでした。少し待つと、自動で更新します", "offline");
  return body.result;
}
