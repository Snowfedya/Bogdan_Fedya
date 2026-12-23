import { createServer, type Server } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AppError } from "../../shared/src/errors.ts";
import { decodeParam, readJsonObject, sendJson, serveStatic } from "../../shared/src/http.ts";
import { ClientBaseStore } from "./store.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));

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
        await serveStatic(res, PUBLIC_DIR, pathname);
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
