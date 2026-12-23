import { createServer, type Server } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AppError } from "../../shared/src/errors.ts";
import { decodeParam, readJsonObject, sendJson, serveStatic } from "../../shared/src/http.ts";
import { HistoryKpStore } from "./store.ts";

const PUBLIC_DIR = fileURLToPath(new URL("../public/", import.meta.url));

export function createApp(store: HistoryKpStore): Server {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const pathname = url.pathname;
      const method = req.method ?? "GET";

      if (method === "GET" && pathname === "/api/state") {
        sendJson(res, 200, store.getState());
        return;
      }

      const clientKp = pathname.match(/^\/api\/clients\/([^/]+)\/kp$/);
      if (method === "POST" && clientKp) {
        const body = await readJsonObject(req);
        const kp = await store.generateKp(decodeParam(clientKp[1]!), body);
        sendJson(res, 200, { kp });
        return;
      }

      const clientSend = pathname.match(/^\/api\/clients\/([^/]+)\/send$/);
      if (method === "POST" && clientSend) {
        const body = await readJsonObject(req);
        const entry = store.send(decodeParam(clientSend[1]!), body);
        sendJson(res, 200, { entry });
        return;
      }

      const clientDetail = pathname.match(/^\/api\/clients\/([^/]+)$/);
      if (method === "GET" && clientDetail) {
        sendJson(res, 200, store.getClientDetail(decodeParam(clientDetail[1]!), url.searchParams.get("group")));
        return;
      }

      const kpDownload = pathname.match(/^\/api\/kp\/([^/]+)$/);
      if (method === "GET" && kpDownload) {
        const file = store.getKpFile(decodeParam(kpDownload[1]!));
        res.writeHead(200, {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="${file.meta.fileName}"`,
          "content-length": file.buffer.length,
        });
        res.end(file.buffer);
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
  const port = Number(process.env.PORT ?? 3002);
  const server = createApp(new HistoryKpStore());
  server.listen(port, () => {
    console.log(`Прототип 2: http://localhost:${port}`);
  });
}
