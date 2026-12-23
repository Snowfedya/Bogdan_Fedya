import { createServer, type Server } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AppError } from "../../shared/src/errors.ts";
import { decodeParam, readJsonObject, sendJson, serveStatic } from "../../shared/src/http.ts";
import { AiManagerStore } from "./store.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));

export function createApp(store: AiManagerStore): Server {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;
      const method = req.method ?? "GET";

      if (method === "GET" && pathname === "/api/state") {
        sendJson(res, 200, store.getState());
        return;
      }

      const chat = pathname.match(/^\/api\/clients\/([^/]+)\/chat$/);
      if (method === "POST" && chat) {
        const body = await readJsonObject(req);
        sendJson(res, 200, store.chat(decodeParam(chat[1]!), body));
        return;
      }

      const reset = pathname.match(/^\/api\/clients\/([^/]+)\/reset$/);
      if (method === "POST" && reset) {
        sendJson(res, 200, store.reset(decodeParam(reset[1]!)));
        return;
      }

      const detail = pathname.match(/^\/api\/clients\/([^/]+)$/);
      if (method === "GET" && detail) {
        sendJson(res, 200, store.getClient(decodeParam(detail[1]!)));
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
  const port = Number(process.env.PORT ?? 3003);
  const server = createApp(new AiManagerStore());
  server.listen(port, () => {
    console.log(`Прототип 3: http://localhost:${port}`);
  });
}
