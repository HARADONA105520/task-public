import { join } from "node:path";
import { createApp } from "./app.ts";
import { openDb } from "./db-node.ts";

const port = Number(process.env.PORT ?? 5178);
const host = process.env.HOST ?? "127.0.0.1";
const dbPath = process.env.DB_PATH ?? join(import.meta.dirname, "../../data/tama-doko.sqlite");

const loopback = host === "127.0.0.1" || host === "localhost";
const app = createApp(openDb(dbPath), loopback ? ["127.0.0.1", "localhost"] : null);
app.listen(port, host, () => {
  console.log(`タマどこ: http://localhost:${port}`);
  if (!loopback) console.log("注意: 同じネットワークの誰でも、ログインなしで見たり操作したりできます。");
});
