// ローカルで動かすための、Space SDK（defineAction / ctx）の小さな代わり。
// Space へ移すときは、このファイルの代わりに @hatch/space-sdk を使う想定。
// お試し版ではブラウザーの中でも動くので、Node の機能はここで使わない（db-node.ts に分けてある）。

import type { z } from "zod";
import { MIGRATE_1_TO_2, SCHEMA_SQL, SCHEMA_VERSION } from "./schema.ts";

type Param = string | number | null;
type Row = Record<string, unknown>;

/** node:sqlite と、お試し版の sql.js の共通部分 */
export type Db = {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...params: Param[]): Row | undefined;
    all(...params: Param[]): Row[];
    run(...params: Param[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
};

export type Ctx = {
  db: Db;
  /** 操作している家族（holders.id）。初期設定の前は null */
  viewerId: number | null;
  now: () => Date;
};

export type Action<Req extends z.ZodType, Res> = {
  description: string;
  request: Req;
  handler: (ctx: Ctx, args: z.output<Req>) => Res;
};

export function defineAction<Req extends z.ZodType, Res>(action: Action<Req, Res>): Action<Req, Res> {
  return action;
}

/** 画面にそのまま見せてよいエラー */
export class UserError extends Error {
  code: string;
  constructor(message: string, code = "invalid") {
    super(message);
    this.code = code;
  }
}

/** 外部キーを有効にし、新しいDBなら表を作る。古い版のDBなら新しい形に直す */
export function prepareDb(db: Db) {
  db.exec("PRAGMA foreign_keys = ON;");
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  if (version === 0) {
    transaction(db, () => db.exec(`${SCHEMA_SQL}; PRAGMA user_version = ${SCHEMA_VERSION};`));
  } else if (version === 1) {
    transaction(db, () => db.exec(`${MIGRATE_1_TO_2}; PRAGMA user_version = 2;`));
  } else if (version !== SCHEMA_VERSION) {
    throw new Error(`DBのバージョン(${version})が、アプリの想定(${SCHEMA_VERSION})と違います`);
  }
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
