import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createApp } from "../src/server.ts";
import { ClientBaseStore } from "../src/store.ts";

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

interface StateResponse {
  config: { channelFactors: { retail: number; wholesale: number; both: number } };
  cards: unknown[];
  matches: {
    id: string;
    status: string;
    resolvedSkuId: string | null;
    decision: { by: string; skuId: string } | null;
    priceDecision: { price: number; marginPct: number; belowMinMargin: boolean; by: string } | null;
    pricing: { estimatedPurchasePrice: number; recommendedPrice: number; marginPct: number } | null;
  }[];
  summary: {
    totalCards: number;
    autoMatches: number;
    reviewMatches: number;
    pendingReview: number;
    unmatchedMatches: number;
    approvedPrices: number;
    pendingPrices: number;
    avgMarginPct: number | null;
  };
}

describe("HTTP API прототипа 1", () => {
  let server: Server;
  let base = "";

  beforeEach(async () => {
    server = createApp(new ClientBaseStore());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("GET /api/state возвращает карточки, матчи и сводку", async () => {
    const res = await request(base, "/api/state");
    assert.equal(res.status, 200);
    const state = (await res.json()) as StateResponse;
    assert.equal(state.cards.length, 8);
    assert.equal(state.matches.length, 20);
    assert.equal(state.summary.totalCards, 8);
    assert.equal(state.summary.autoMatches, 16);
    assert.equal(state.summary.reviewMatches, 3);
    assert.equal(state.summary.unmatchedMatches, 1);
    assert.equal(state.summary.pendingReview, 3);
    assert.equal(state.summary.approvedPrices, 0);
    assert.equal(state.summary.pendingPrices, 16);
    assert.equal(state.summary.avgMarginPct, 50.9);
  });

  it("GET / отдаёт HTML-страницу прототипа", async () => {
    const res = await request(base, "/");
    assert.equal(res.status, 200);
    assert.ok(res.headers.get("content-type")?.includes("text/html"));
    const html = await res.text();
    assert.ok(html.length > 0);
  });

  it("отклоняет подтверждение матча с неизвестным артикулом", async () => {
    const res = await request(base, "/api/matches/s10/approve", {
      method: "POST",
      body: JSON.stringify({ skuId: "NOPE" }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.includes("NOPE"));
  });

  it("подтверждает спорный матч и сохраняет выбранный артикул", async () => {
    const res = await request(base, "/api/matches/s10/approve", {
      method: "POST",
      body: JSON.stringify({ skuId: "KB-01" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { match: StateResponse["matches"][number] };
    assert.equal(body.match.resolvedSkuId, "KB-01");
    assert.equal(body.match.decision?.by, "Менеджер продаж (демо)");

    const state = (await (await request(base, "/api/state")).json()) as StateResponse;
    assert.equal(state.summary.pendingReview, 2);
    assert.equal(state.matches.find((m) => m.id === "s10")?.resolvedSkuId, "KB-01");
  });

  it("не даёт утвердить цену до подтверждения артикула", async () => {
    const res = await request(base, "/api/prices/s13/approve", {
      method: "POST",
      body: JSON.stringify({ price: 500 }),
    });
    assert.equal(res.status, 409);
  });

  it("при утверждении цены ниже минимальной маржи ставит предупреждение", async () => {
    const res = await request(base, "/api/prices/s01/approve", {
      method: "POST",
      body: JSON.stringify({ price: 300 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { match: StateResponse["matches"][number] };
    assert.equal(body.match.priceDecision?.price, 300);
    assert.equal(body.match.priceDecision?.marginPct, 6.7);
    assert.equal(body.match.priceDecision?.belowMinMargin, true);
    assert.equal(body.match.priceDecision?.by, "Руководитель продаж (демо)");
  });

  it("утверждает цену с достаточной маржой без предупреждения", async () => {
    const res = await request(base, "/api/prices/s01/approve", {
      method: "POST",
      body: JSON.stringify({ price: 600 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { match: StateResponse["matches"][number] };
    assert.equal(body.match.priceDecision?.price, 600);
    assert.equal(body.match.priceDecision?.marginPct, 53.3);
    assert.equal(body.match.priceDecision?.belowMinMargin, false);
  });

  it("отклоняет нечисловую цену", async () => {
    const res = await request(base, "/api/prices/s01/approve", {
      method: "POST",
      body: JSON.stringify({ price: "abc" }),
    });
    assert.equal(res.status, 400);
  });

  it("отклоняет невалидный конфиг ценообразования", async () => {
    const res = await request(base, "/api/config", {
      method: "PUT",
      body: JSON.stringify({
        channelFactors: { retail: 2, wholesale: 0.85, both: 0.7 },
        undercut: -1,
        minMargin: 1,
        rounding: 0,
      }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.length > 0);
  });

  it("меняет конфиг и пересчитывает рекомендованные цены", async () => {
    const res = await request(base, "/api/config", {
      method: "PUT",
      body: JSON.stringify({
        channelFactors: { retail: 0.5, wholesale: 0.85, both: 0.5 },
        undercut: 0.05,
        minMargin: 0.2,
        rounding: 10,
      }),
    });
    assert.equal(res.status, 200);
    const state = (await (await request(base, "/api/state")).json()) as StateResponse;
    assert.equal(state.config.channelFactors.retail, 0.5);
    assert.equal(state.config.channelFactors.both, 0.5);
    const s01 = state.matches.find((m) => m.id === "s01");
    assert.equal(s01?.pricing?.estimatedPurchasePrice, 495);
    assert.equal(s01?.pricing?.recommendedPrice, 470);
    assert.equal(s01?.pricing?.marginPct, 40.43);
  });

  it("при смене артикула матча сбрасывает утверждённую цену", async () => {
    await request(base, "/api/prices/s10/approve", {
      method: "POST",
      body: JSON.stringify({ price: 500 }),
    });
    const res = await request(base, "/api/matches/s10/approve", {
      method: "POST",
      body: JSON.stringify({ skuId: "KB-02" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { match: StateResponse["matches"][number] };
    assert.equal(body.match.resolvedSkuId, "KB-02");
    assert.equal(body.match.priceDecision, null);
  });

  it("возвращает 404 для неизвестного матча", async () => {
    const res = await request(base, "/api/matches/nope/approve", {
      method: "POST",
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 404);
  });

  it("возвращает 400 на некорректный JSON", async () => {
    const res = await request(base, "/api/prices/s01/approve", {
      method: "POST",
      body: "{oops",
    });
    assert.equal(res.status, 400);
  });

  it("возвращает 400, если тело запроса не JSON-объект", async () => {
    const res = await request(base, "/api/matches/s10/approve", {
      method: "POST",
      body: "null",
    });
    assert.equal(res.status, 400);
  });

  it("возвращает 400 на массив вместо конфига", async () => {
    const res = await request(base, "/api/config", {
      method: "PUT",
      body: "[]",
    });
    assert.equal(res.status, 400);
  });

  it("возвращает 404 в JSON для неизвестного метода API", async () => {
    const res = await request(base, "/api/nope");
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: string };
    assert.ok(body.error.length > 0);
  });

  it("учитывает утверждённую цену в средней марже", async () => {
    await request(base, "/api/prices/s01/approve", {
      method: "POST",
      body: JSON.stringify({ price: 300 }),
    });
    const state = (await (await request(base, "/api/state")).json()) as StateResponse;
    assert.equal(state.summary.avgMarginPct, 47.7);
  });
});
