// ローカルで動かすための、Space SDK（defineAction / ctx）の小さな代わり。
// Space へ移すときは、このファイルの代わりに @hatch/space-sdk を使う想定。
// お試し版ではブラウザーの中でも動くので、Node の機能はここで使わない（db-node.ts に分けてある）。

import type { z } from "zod";
import { MIGRATE_1_TO_2, MIGRATE_2_TO_3, MIGRATE_3_TO_4, SCHEMA_SQL, SCHEMA_VERSION } from "./schema.ts";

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

/** 新しいDBなら表を作る。古い版のDBなら新しい形に直す。最後に外部キーを有効にする */
export function prepareDb(db: Db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  // 表を作り直す間は、外部キーの検査を止める（トランザクションの中では切り替えられない）
  db.exec("PRAGMA foreign_keys = OFF;");
  if (version === 0) {
    transaction(db, () => db.exec(`${SCHEMA_SQL}; PRAGMA user_version = ${SCHEMA_VERSION};`));
  } else if (version === 1 || version === 2) {
    transaction(db, () => {
      if (version === 1) db.exec(MIGRATE_1_TO_2);
      // 表はいまの形で作り直すので、版4の列もここで入る
      db.exec(`${MIGRATE_2_TO_3}; PRAGMA user_version = ${SCHEMA_VERSION};`);
      if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error("DBを新しい形に直せませんでした");
    });
  } else if (version === 3) {
    transaction(db, () => db.exec(`${MIGRATE_3_TO_4}; PRAGMA user_version = ${SCHEMA_VERSION};`));
  } else if (version !== SCHEMA_VERSION) {
    throw new Error(`DBのバージョン(${version})が、アプリの想定(${SCHEMA_VERSION})と違います`);
  }
  db.exec("PRAGMA foreign_keys = ON;");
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
