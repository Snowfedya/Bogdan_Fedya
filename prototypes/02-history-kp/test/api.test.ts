import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import ExcelJS from "exceljs";
import { createApp } from "../src/server.ts";
import { HistoryKpStore, type ClientDetailView, type SendEntry, type StateView } from "../src/store.ts";

async function request(
  base: string,
  path: string,
  options: { method?: string; body?: string } = {},
): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: options.method ?? "GET",
    headers: options.body === undefined ? undefined : { "content-type": "application/json" },
    body: options.body,
  });
}

const KINDS = ["winter", "bath", "household"] as const;
type GroupId = (typeof KINDS)[number];

describe("HTTP API прототипа 2", () => {
  let server: Server;
  let base = "";

  beforeEach(async () => {
    server = createApp(new HistoryKpStore());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function state(): Promise<StateView> {
    return (await (await request(base, "/api/state")).json()) as StateView;
  }

  async function clientId(name: string): Promise<string> {
    const current = await state();
    const client = current.clients.find((c) => c.name === name);
    assert.ok(client, `нет клиента ${name}`);
    return client.id;
  }

  async function detail(id: string, group?: GroupId): Promise<ClientDetailView> {
    const res = await request(base, `/api/clients/${id}${group ? `?group=${group}` : ""}`);
    assert.equal(res.status, 200);
    return (await res.json()) as ClientDetailView;
  }

  async function generateKp(id: string, groupId: GroupId): Promise<void> {
    const res = await request(base, `/api/clients/${id}/kp`, {
      method: "POST",
      body: JSON.stringify({ groupId }),
    });
    assert.equal(res.status, 200);
  }

  it("GET /api/state возвращает 8 клиентов со статусами 1С и сводку", async () => {
    const current = await state();
    assert.equal(current.demoDate, "2026-12-24");
    assert.equal(current.clients.length, 8);
    assert.equal(current.summary.totalClients, 8);
    assert.equal(current.summary.in1cWithSales, 1);
    assert.equal(current.summary.in1cNoSales, 1);
    assert.equal(current.summary.notIn1c, 6);
    assert.equal(current.summary.kpFiles, 0);
    assert.equal(current.summary.sentTotal, 0);
    assert.equal(current.clients.find((c) => c.name === "Банный двор")?.scenario, "in_1c_with_sales");
    assert.equal(current.clients.find((c) => c.name === "СибБаня")?.scenario, "in_1c_no_sales");
    assert.equal(current.clients.find((c) => c.name === "Дом и Баня")?.scenario, "not_in_1c");
    assert.equal(current.clients.find((c) => c.name === "Банный двор")?.primaryEmail, "opt@bannyidvor.ru");
    assert.ok((current.clients.find((c) => c.name === "Банный двор")?.factsCount ?? 0) > 0);
  });

  it("GET / отдаёт HTML-страницу прототипа", async () => {
    const res = await request(base, "/");
    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/html"));
    assert.ok((await res.text()).length > 0);
  });

  it("GET /api/clients/:id возвращает историю, факты, позиции и черновик письма", async () => {
    const id = await clientId("Банный двор");
    const data = await detail(id);
    assert.equal(data.selectedGroup, "bath");
    assert.equal(data.reconciliation.status, "in_1c_with_sales");
    assert.equal(data.reconciliation.documents.length, 2);
    assert.ok(data.facts.length > 0);
    assert.deepEqual(data.positions.map((p) => [p.skuId, p.price]), [
      ["KB-01", 660],
      ["KB-02", 860],
      ["EM-01", 390],
      ["VSH-01", 250],
    ]);
    assert.equal(data.letterDraft?.to, "opt@bannyidvor.ru");
    assert.ok(data.letterDraft?.subject.includes("Повторное предложение"));
    assert.deepEqual(data.generatedKps, []);
    assert.deepEqual(data.journal, []);
  });

  it("GET /api/clients/:id?group= переключает товарную группу", async () => {
    const id = await clientId("Дом и Баня");
    const data = await detail(id, "winter");
    assert.equal(data.selectedGroup, "winter");
    assert.equal(data.reconciliation.status, "not_in_1c");
    assert.deepEqual(data.positions.map((p) => [p.skuId, p.price]), [
      ["TB-090", 1260],
      ["TB-110", 1790],
      ["LD-01", 390],
    ]);
    assert.ok(data.letterDraft?.subject.includes("Коммерческое предложение"));
  });

  it("неизвестный клиент даёт 404", async () => {
    const res = await request(base, "/api/clients/nope");
    assert.equal(res.status, 404);
  });

  it("неизвестная или чужая товарная группа даёт 400", async () => {
    const id = await clientId("Банный двор");
    const unknown = await request(base, `/api/clients/${id}?group=nope`);
    assert.equal(unknown.status, 400);
    const foreign = await request(base, `/api/clients/${id}?group=winter`);
    assert.equal(foreign.status, 400);
  });

  it("POST /api/clients/:id/kp формирует Excel-КП и отдаёт файл на скачивание", async () => {
    const id = await clientId("Банный двор");
    const res = await request(base, `/api/clients/${id}/kp`, {
      method: "POST",
      body: JSON.stringify({ groupId: "bath" }),
    });
    assert.equal(res.status, 200);
    const { kp } = (await res.json()) as {
      kp: { fileName: string; positionsCount: number; photosCount: number; downloadUrl: string; sizeBytes: number; groupName: string };
    };
    assert.equal(kp.fileName, "KP_Bannyi_dvor_bath_2026-12-24.xlsx");
    assert.equal(kp.positionsCount, 4);
    assert.equal(kp.photosCount, 4);
    assert.equal(kp.groupName, "Баня и дом");
    assert.ok(kp.sizeBytes > 0);
    assert.equal(kp.downloadUrl, `/api/kp/${kp.fileName}`);

    const download = await request(base, kp.downloadUrl);
    assert.equal(download.status, 200);
    assert.ok(download.headers.get("content-type")?.includes("spreadsheetml.sheet"));
    assert.ok(download.headers.get("content-disposition")?.includes(kp.fileName));
    const buffer = Buffer.from(await download.arrayBuffer());
    assert.equal(buffer.subarray(0, 2).toString("latin1"), "PK");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    assert.ok(sheet);
    assert.equal(sheet.getCell("B2").value, "Банный двор");
    assert.equal(sheet.getImages().length, 4);

    const current = await state();
    assert.equal(current.summary.kpFiles, 1);
    const data = await detail(id);
    assert.equal(data.generatedKps.length, 1);
    assert.ok(data.letterDraft?.body.includes(kp.fileName));
  });

  it("POST /api/clients/:id/kp отклоняет неизвестного клиента и группу", async () => {
    const unknownClient = await request(base, "/api/clients/nope/kp", {
      method: "POST",
      body: JSON.stringify({ groupId: "bath" }),
    });
    assert.equal(unknownClient.status, 404);
    const id = await clientId("Банный двор");
    const badGroup = await request(base, `/api/clients/${id}/kp`, {
      method: "POST",
      body: JSON.stringify({ groupId: "winter" }),
    });
    assert.equal(badGroup.status, 400);
  });

  it("отправка без сформированного КП отклоняется с 409", async () => {
    const id = await clientId("Банный двор");
    const res = await request(base, `/api/clients/${id}/send`, {
      method: "POST",
      body: JSON.stringify({
        groupId: "bath",
        to: "opt@bannyidvor.ru",
        subject: "Тест",
        body: "Текст письма",
      }),
    });
    assert.equal(res.status, 409);
  });

  it("отправка с некорректным email отклоняется с 400", async () => {
    const id = await clientId("Банный двор");
    const res = await request(base, `/api/clients/${id}/send`, {
      method: "POST",
      body: JSON.stringify({
        groupId: "bath",
        to: "bad-email@",
        subject: "Тест",
        body: "Текст письма",
      }),
    });
    assert.equal(res.status, 400);
  });

  it("отправляет письмо с КП, сохраняет запись в журнале и в свойстве клиента", async () => {
    const id = await clientId("Банный двор");
    await generateKp(id, "bath");
    const res = await request(base, `/api/clients/${id}/send`, {
      method: "POST",
      body: JSON.stringify({
        groupId: "bath",
        to: "opt@bannyidvor.ru",
        subject: "Индивидуальное предложение",
        body: "Текст письма с правками менеджера",
      }),
    });
    assert.equal(res.status, 200);
    const { entry } = (await res.json()) as { entry: SendEntry };
    assert.equal(entry.id, "send-001");
    assert.equal(entry.clientId, id);
    assert.equal(entry.clientName, "Банный двор");
    assert.equal(entry.groupId, "bath");
    assert.equal(entry.groupName, "Баня и дом");
    assert.equal(entry.to, "opt@bannyidvor.ru");
    assert.equal(entry.subject, "Индивидуальное предложение");
    assert.equal(entry.body, "Текст письма с правками менеджера");
    assert.equal(entry.kpFileName, "KP_Bannyi_dvor_bath_2026-12-24.xlsx");
    assert.equal(entry.status, "отправлено (демо)");
    assert.ok(!Number.isNaN(Date.parse(entry.sentAt)));

    const current = await state();
    assert.equal(current.summary.sentTotal, 1);
    assert.equal(current.journal.length, 1);
    const data = await detail(id);
    assert.equal(data.journal.length, 1);
    assert.equal(data.journal[0]?.id, "send-001");
  });

  it("повторная отправка не блокируется и фиксируется отдельно", async () => {
    const id = await clientId("Банный двор");
    await generateKp(id, "bath");
    const payload = JSON.stringify({
      groupId: "bath",
      to: "opt@bannyidvor.ru",
      subject: "Тест",
      body: "Текст",
    });
    const first = await request(base, `/api/clients/${id}/send`, { method: "POST", body: payload });
    const second = await request(base, `/api/clients/${id}/send`, { method: "POST", body: payload });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const current = await state();
    assert.equal(current.summary.sentTotal, 2);
    assert.equal(current.journal.length, 2);
  });

  it("отклоняет отправку без темы или текста", async () => {
    const id = await clientId("Банный двор");
    const res = await request(base, `/api/clients/${id}/send`, {
      method: "POST",
      body: JSON.stringify({ groupId: "bath", to: "opt@bannyidvor.ru", subject: "", body: "Текст" }),
    });
    assert.equal(res.status, 400);
  });

  it("возвращает 404 на неизвестный файл КП", async () => {
    const res = await request(base, "/api/kp/nope.xlsx");
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.length > 0);
  });

  it("возвращает 400 на битый JSON и не-объект", async () => {
    const id = await clientId("Банный двор");
    const badJson = await request(base, `/api/clients/${id}/kp`, { method: "POST", body: "{oops" });
    assert.equal(badJson.status, 400);
    const notObject = await request(base, `/api/clients/${id}/send`, { method: "POST", body: "null" });
    assert.equal(notObject.status, 400);
  });

  it("возвращает 404 в JSON для неизвестного метода API", async () => {
    const res = await request(base, "/api/nope");
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.length > 0);
  });
});
