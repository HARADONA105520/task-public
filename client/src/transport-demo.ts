// お試し版（GitHub Pages 用）：サーバーと同じ処理を、ブラウザーの中の SQLite で動かす。
// データはこの端末の localStorage にだけ保存され、どこにも送られない。

import initSqlJs, { type Database } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm";
import { runAction } from "../../server/src/dispatch.ts";
import { type Db, prepareDb, UserError } from "../../server/src/runtime.ts";
import type { Request } from "./transport-http.ts";

const DB_KEY = "tama-doko:demo-db";
const sqlReady = initSqlJs({ locateFile: () => wasmUrl });

function adapt(raw: Database): Db {
  return {
    exec: (sql) => void raw.exec(sql),
    prepare(sql) {
      const all = (params: (string | number | null)[]) => {
        const statement = raw.prepare(sql, params);
        const rows: Record<string, unknown>[] = [];
        while (statement.step()) rows.push(statement.getAsObject());
        statement.free();
        return rows;
      };
      return {
        get: (...params) => all(params)[0],
        all: (...params) => all(params),
        run(...params) {
          raw.run(sql, params);
          const changes = raw.getRowsModified();
          return { changes, lastInsertRowid: raw.exec("SELECT last_insert_rowid()")[0]?.values[0]?.[0] as number };
        },
      };
    },
  };
}

function encode(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

let current: { saved: string | null; raw: Database; db: Db } | null = null;

export async function send({ action, args, viewerId }: Request): Promise<unknown> {
  const SQL = await sqlReady;
  // 別のタブで変更されていたら、読み直す
  const saved = localStorage.getItem(DB_KEY);
  if (!current || current.saved !== saved) {
    current?.raw.close();
    const raw = new SQL.Database(saved ? Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)) : null);
    current = { saved, raw, db: adapt(raw) };
    prepareDb(current.db);
  }
  try {
    // 通常版と同じ条件になるように、JSON を通した値を渡す
    const result = runAction({ db: current.db, viewerId, now: () => new Date() }, action, JSON.parse(JSON.stringify(args)));
    if (!action.startsWith("get")) {
      current.saved = encode(current.raw.export());
      // export すると接続の設定が元に戻るので、付け直す
      current.db.exec("PRAGMA foreign_keys = ON;");
      localStorage.setItem(DB_KEY, current.saved);
    }
    return { result };
  } catch (error) {
    if (error instanceof UserError) return { error: { code: error.code, message: error.message } };
    current = null;
    console.error(error);
    return { error: { code: "internal", message: "保存できませんでした" } };
  }
}

export const resetDemo: (() => void) | null = () => {
  localStorage.removeItem(DB_KEY);
  localStorage.removeItem("tama-doko:viewer");
  location.reload();
};
