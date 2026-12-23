import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AppError, ClientBaseStore } from "./store.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function readJsonObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) throw new AppError(413, "Слишком большое тело запроса");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AppError(400, "Некорректный JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AppError(400, "Тело запроса должно быть JSON-объектом");
  }
  return parsed as Record<string, unknown>;
}

function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new AppError(400, "Некорректный идентификатор в пути");
  }
}

async function serveStatic(res: ServerResponse, pathname: string): Promise<void> {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
    res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    res.end("Доступ запрещён");
    return;
  }
  try {
    const data = await readFile(resolved);
    const type = CONTENT_TYPES[path.extname(resolved)] ?? "application/octet-stream";
    res.writeHead(200, { "content-type": type });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Страница не найдена");
  }
}

export function createApp(store: ClientBaseStore): Server {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;
      const method = req.method ?? "GET";

      if (method === "GET" && pathname === "/api/state") {
        sendJson(res, 200, store.getState());
        return;
      }

      const matchApprove = pathname.match(/^\/api\/matches\/([^/]+)\/approve$/);
      if (method === "POST" && matchApprove) {
        const body = await readJsonObject(req);
        sendJson(res, 200, { match: store.approveMatch(decodeParam(matchApprove[1]!), body) });
        return;
      }

      const priceApprove = pathname.match(/^\/api\/prices\/([^/]+)\/approve$/);
      if (method === "POST" && priceApprove) {
        const body = await readJsonObject(req);
        sendJson(res, 200, { match: store.approvePrice(decodeParam(priceApprove[1]!), body) });
        return;
      }

      if (method === "PUT" && pathname === "/api/config") {
        const body = await readJsonObject(req);
        sendJson(res, 200, { config: store.updateConfig(body) });
        return;
      }

      if (pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "Метод API не найден" });
        return;
      }

      if (method === "GET") {
        await serveStatic(res, pathname);
        return;
      }

      sendJson(res, 405, { error: "Метод не поддерживается" });
    } catch (error) {
      if (error instanceof AppError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      console.error(error);
      sendJson(res, 500, { error: "Внутренняя ошибка сервера" });
    }
  });
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  const server = createApp(new ClientBaseStore());
  server.listen(port, () => {
    console.log(`Прототип 1: http://localhost:${port}`);
  });
}
