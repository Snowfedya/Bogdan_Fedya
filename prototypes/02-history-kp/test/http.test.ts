import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { serveStatic } from "../../shared/src/http.ts";

interface Captured {
  status: number;
  body: string;
}

function fakeResponse(): { res: ServerResponse; captured: Captured } {
  const captured: Captured = { status: 0, body: "" };
  const res = {
    writeHead(status: number) {
      captured.status = status;
      return res;
    },
    end(body?: string | Buffer) {
      if (body !== undefined) captured.body = String(body);
    },
  };
  return { res: res as unknown as ServerResponse, captured };
}

describe("раздача статики", () => {
  let root = "";
  let publicDir = "";

  before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "serve-static-"));
    publicDir = path.join(root, "public");
    await mkdir(publicDir);
    await mkdir(path.join(root, "public-evil"));
    await writeFile(path.join(publicDir, "index.html"), "домашняя страница");
    await writeFile(path.join(root, "public-evil", "secret.txt"), "секрет");
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("отдаёт файл из public", async () => {
    const { res, captured } = fakeResponse();
    await serveStatic(res, publicDir, "/");
    assert.equal(captured.status, 200);
    assert.equal(captured.body, "домашняя страница");
  });

  it("не отдаёт файл из соседнего каталога с похожим именем", async () => {
    const { res, captured } = fakeResponse();
    await serveStatic(res, publicDir, "/../public-evil/secret.txt");
    assert.equal(captured.status, 403);
    assert.ok(!captured.body.includes("секрет"));
  });

  it("не отдаёт несуществующий файл", async () => {
    const { res, captured } = fakeResponse();
    await serveStatic(res, publicDir, "/nope.html");
    assert.equal(captured.status, 404);
  });
});
