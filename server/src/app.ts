import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { runAction } from "./dispatch.ts";
import { type Ctx, type Db, UserError } from "./runtime.ts";

const DIST = join(import.meta.dirname, "../../client/dist");
const FILES: Record<string, [file: string, type: string]> = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/main.js": ["main.js", "text/javascript; charset=utf-8"],
  "/main.css": ["main.css", "text/css; charset=utf-8"],
};
const MAX_BODY = 100_000;

const envelope = z.object({
  action: z.string(),
  args: z.unknown(),
  viewerId: z.number().int().nullable(),
});

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new UserError("送った内容が大きすぎます");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function handleAction(req: IncomingMessage, res: ServerResponse, db: Db) {
  try {
    // JSON 以外を断る。よそのサイトからフォームなどで勝手に操作されるのを防ぐため
    if (!req.headers["content-type"]?.startsWith("application/json")) throw new UserError("JSONで送ってください");
    let json: unknown;
    try {
      json = JSON.parse(await readBody(req));
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError("JSONが正しくありません");
    }
    const body = envelope.safeParse(json);
    if (!body.success) throw new UserError("リクエストの形が正しくありません");
    const ctx: Ctx = { db, viewerId: body.data.viewerId, now: () => new Date() };
    sendJson(res, 200, { result: runAction(ctx, body.data.action, body.data.args) });
  } catch (error) {
    // 読み切らずに断った接続を使い回すと、次の操作が巻き添えで失敗する
    if (!req.complete) res.setHeader("connection", "close");
    if (error instanceof UserError) {
      sendJson(res, error.code === "conflict" ? 409 : 400, { error: { code: error.code, message: error.message } });
    } else {
      console.error(error);
      sendJson(res, 500, { error: { code: "internal", message: "サーバーで問題が起きました" } });
    }
  }
}

export function createApp(db: Db): Server {
  return createServer(async (req, res) => {
    // localhost か IP アドレスでのアクセスだけ受ける。よそのサイトが自分のドメイン名をこのPCに向けて操作する手口（DNS rebinding）を防ぐため
    const hostname = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (hostname !== "localhost" && !isIP(hostname)) {
      res.writeHead(403).end();
      return;
    }
    const path = (req.url ?? "/").split("?")[0] as string;
    if (req.method === "POST" && path === "/actions") return handleAction(req, res, db);
    const file = FILES[path];
    if (req.method !== "GET" || !file) {
      res.writeHead(404).end();
      return;
    }
    try {
      const content = await readFile(join(DIST, file[0]));
      res.writeHead(200, { "content-type": file[1], "cache-control": "no-cache", "x-content-type-options": "nosniff" });
      res.end(content);
    } catch {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("画面がまだ作られていません。npm run build を実行してください。");
    }
  });
}
