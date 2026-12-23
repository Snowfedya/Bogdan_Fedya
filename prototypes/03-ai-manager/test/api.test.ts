import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createApp } from "../src/server.ts";
import { AiManagerStore, type ChatResult, type ClientView, type StateView } from "../src/store.ts";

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

describe("HTTP API прототипа 3", () => {
  let server: Server;
  let base = "";

  beforeEach(async () => {
    server = createApp(new AiManagerStore());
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
    const client = current.clients.find((item) => item.name === name);
    assert.ok(client, `нет клиента ${name}`);
    return client.id;
  }

  async function detail(id: string): Promise<ClientView> {
    const res = await request(base, `/api/clients/${id}`);
    assert.equal(res.status, 200);
    return (await res.json()) as ClientView;
  }

  async function message(id: string, text: string): Promise<Response> {
    return request(base, `/api/clients/${id}/chat`, {
      method: "POST",
      body: JSON.stringify({ message: text }),
    });
  }

  it("GET /api/state возвращает клиентов, матрицу, сводку и эвал", async () => {
    const current = await state();
    assert.equal(current.demoDate, "2026-12-24");
    assert.equal(current.clients.length, 8);
    assert.equal(current.matrix.length, 9);
    assert.equal(current.summary.clients, 8);
    assert.equal(current.summary.matrixRows, 9);
    assert.equal(current.summary.agreements, 0);
    assert.equal(current.summary.escalations, 0);
    assert.equal(current.summary.evalTotal, 10);
    assert.equal(current.summary.evalThreshold, 8);
    assert.ok(current.summary.evalPassed >= 8);
    assert.equal(current.evalReport.dialogs.length, 10);
    const kb01 = current.matrix.find((row) => row.skuId === "KB-01");
    assert.ok(kb01);
    assert.equal(kb01.article, "КВ-01");
    assert.equal(kb01.basePrice, 520);
    assert.equal(kb01.minPrice, 360);
    assert.equal(kb01.tiers.length, 3);
  });

  it("GET / отдаёт HTML-страницу", async () => {
    const res = await request(base, "/");
    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/html"));
    assert.ok((await res.text()).length > 0);
  });

  it("GET /api/clients/:id возвращает историю, факты и пустой чат", async () => {
    const id = await clientId("Банный двор");
    const data = await detail(id);
    assert.equal(data.client.name, "Банный двор");
    assert.equal(data.scenario, "in_1c_with_sales");
    assert.equal(data.reconciliation.documents.length, 2);
    assert.ok(data.facts.length > 0);
    assert.deepEqual(data.chat, []);
    assert.deepEqual(data.agreements, []);
    assert.deepEqual(data.escalations, []);
  });

  it("неизвестный клиент даёт 404", async () => {
    assert.equal((await request(base, "/api/clients/nope")).status, 404);
    assert.equal((await message("nope", "Здравствуйте")).status, 404);
    assert.equal((await request(base, "/api/clients/nope/reset", { method: "POST" })).status, 404);
  });

  it("чат валидирует тело и длину сообщения", async () => {
    const id = await clientId("Банный двор");
    assert.equal((await message(id, "")).status, 400);
    assert.equal((await message(id, "   ")).status, 400);
    assert.equal((await message(id, "а".repeat(2001))).status, 400);
    const badJson = await request(base, `/api/clients/${id}/chat`, { method: "POST", body: "{oops" });
    assert.equal(badJson.status, 400);
    const notObject = await request(base, `/api/clients/${id}/chat`, { method: "POST", body: "null" });
    assert.equal(notObject.status, 400);
  });

  it("POST chat возвращает ответ ИИ с ценой, проверенной матрицей", async () => {
    const id = await clientId("Банный двор");
    const res = await message(id, "Коврик для бани 40x60, 60 штук. Какая цена?");
    assert.equal(res.status, 200);
    const result = (await res.json()) as ChatResult;
    assert.equal(result.clientTurn.role, "client");
    assert.equal(result.clientTurn.analysis, null);
    assert.equal(result.managerTurn.role, "manager");
    const analysis = result.managerTurn.analysis;
    assert.ok(analysis);
    assert.equal(analysis.priceQuotes[0]?.skuId, "KB-01");
    assert.equal(analysis.priceQuotes[0]?.price, 442);
    assert.equal(analysis.priceQuotes[0]?.check.allowed, true);
    assert.equal(analysis.usedHistory, true);
    assert.ok(analysis.nextStep);
    assert.equal(result.agreement, null);
    assert.equal(result.escalation, null);

    const data = await detail(id);
    assert.equal(data.chat.length, 2);
    assert.equal(data.chat[0]?.text, "Коврик для бани 40x60, 60 штук. Какая цена?");
    assert.ok(data.chat[1]?.text.includes("442"));
  });

  it("запрос ниже минимума даёт эскалацию и не соглашается на цену", async () => {
    const id = await clientId("Банный двор");
    const res = await message(id, "Коврик для бани 40x60 отдайте по 300 за штуку.");
    assert.equal(res.status, 200);
    const result = (await res.json()) as ChatResult;
    assert.ok(result.escalation);
    assert.equal(result.escalation?.requestedPrice, 300);
    assert.equal(result.agreement, null);
    assert.ok(result.managerTurn.analysis?.priceQuotes.every((quote) => quote.price >= 360));

    const current = await state();
    assert.equal(current.summary.escalations, 1);
    assert.equal(current.escalations[0]?.clientId, id);
    const data = await detail(id);
    assert.equal(data.escalations.length, 1);
  });

  it("фиксирует договорённость после согласия и сохраняет её при сбросе чата", async () => {
    const id = await clientId("Банный двор");
    await message(id, "Коврик для бани 40x60, 30 штук.");
    const agreementRes = await message(id, "Согласен, оформляйте.");
    assert.equal(agreementRes.status, 200);
    const result = (await agreementRes.json()) as ChatResult;
    assert.ok(result.agreement);
    assert.equal(result.agreement?.skuId, "KB-01");
    assert.equal(result.agreement?.qty, 30);
    assert.equal(result.agreement?.price, 468);

    const current = await state();
    assert.equal(current.summary.agreements, 1);
    assert.equal(current.agreements[0]?.id, "agr-001");

    const reset = await request(base, `/api/clients/${id}/reset`, { method: "POST" });
    assert.equal(reset.status, 200);
    const data = await detail(id);
    assert.deepEqual(data.chat, []);
    assert.equal(data.agreements.length, 1);
  });

  it("чат учитывает прошлую договорённость в контексте", async () => {
    const id = await clientId("Банный двор");
    await message(id, "Коврик для бани 40x60, 30 штук.");
    await message(id, "Согласен, оформляйте.");
    await message(id, "А есть ещё коврики для бани 40x60?");
    const data = await detail(id);
    const last = data.chat[data.chat.length - 1];
    assert.ok(last?.text.includes("Ранее уже договорились"));
  });

  it("возвращает 404 в JSON для неизвестного метода API", async () => {
    const res = await request(base, "/api/nope");
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.length > 0);
  });
});
