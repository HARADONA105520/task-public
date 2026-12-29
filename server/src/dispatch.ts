import { Actions } from "./actions.ts";
import { type Ctx, UserError } from "./runtime.ts";

/** 操作の名前と入力を検査して、実行する */
export function runAction(ctx: Ctx, action: string, args: unknown): unknown {
  if (!Object.hasOwn(Actions, action)) throw new UserError("知らない操作です", "not_found");
  const { request, handler } = Actions[action as keyof typeof Actions];
  const parsed = request.safeParse(args);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? "入力が正しくありません");
  return (handler as (ctx: Ctx, args: unknown) => unknown)(ctx, parsed.data);
}
