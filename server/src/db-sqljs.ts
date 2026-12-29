import type { Database } from "sql.js";
import type { Db } from "./runtime.ts";

/** お試し版で使う sql.js を、node:sqlite と同じ使い方にそろえる */
export function adapt(raw: Database): Db {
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
