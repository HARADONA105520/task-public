// テストの共通部分：通常版とお試し版の、両方のDBで同じことを確かめる

import initSqlJs from "sql.js";
import type { Actions, Task } from "../src/actions.ts";
import { openDb } from "../src/db-node.ts";
import { adapt } from "../src/db-sqljs.ts";
import { runAction } from "../src/dispatch.ts";
import { type Db, prepareDb } from "../src/runtime.ts";

export type Name = keyof typeof Actions;
export type Result<K extends Name> = ReturnType<(typeof Actions)[K]["handler"]>;

export const SQL = await initSqlJs();
export const backends: Record<string, () => Db> = {
  "通常版（node:sqlite）": () => openDb(":memory:"),
  "お試し版（sql.js）": () => {
    const db = adapt(new SQL.Database());
    prepareDb(db);
    return db;
  },
};

/** 家族AとBがいて、時計を動かせる状態を作る */
export function setupWith(newDb: () => Db, now = "2027-01-10T09:00:00+09:00") {
  const db = newDb();
  const clock = { now: new Date(now) };
  const as = (viewerId: number | null) =>
    <K extends Name>(action: K, args: unknown = {}) =>
      runAction({ db, viewerId, now: () => clock.now }, action, args) as Result<K>;
  const { memberIds } = as(null)("setup", { names: ["A", "B"], withSamples: false });
  const [a, b] = memberIds;
  const callA = as(a);
  const tasks = () => callA("getState").tasks;
  const task = (id: number) => tasks().find((t) => t.id === id) as Task;
  const nursery = callA("getState").holders.find((h) => h.name === "保育園")!.id;
  return { db, a, b, callA, callB: as(b), callNobody: as(null), tasks, task, nursery, clock };
}
