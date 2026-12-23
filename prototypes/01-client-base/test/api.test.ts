import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/server.ts";
import { ClientBaseStore } from "../src/store.ts";

describe("HTTP API прототипа 1", () => {
  const store = new ClientBaseStore();
  const server = createApp(store);
  let base = "";

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    base = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("GET /api/state возвращает карточки, совпадения и сводку", async () => {
    const res = await fetch(`${base}/api/state`);
    assert.equal(res.status, 200);
    const state = (await res.json()) as {
      cards: unknown[];
      matches: { id: string; status: string }[];
      summary: Record<string, number>;
    };
    assert.equal(state.cards.length, 8);
    assert.equal(state.matches.length, 20);
    assert.equal(state.summary.totalCards, 8);
    assert.equal(state.summary.autoMatches, 17);
    assert.equal(state.summary.reviewMatches, 3);
    assert.equal(state.summary.unmatchedMatches, 0);
    assert.equal(state.summary.pendingReview, 3);
    assert.equal(state.summary.approvedPrices, 0);
  });

  it("GET / отдаёт страницу прототипа", async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes("Клиентская база"));
  });

  it("подтверждение спорного матча и выбор другого артикула", async () => {
    const bad = await fetch(`${base}/api/matches/s10/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ skuId: "NOPE" }),
    });
    assert.equal(bad.status, 400);

    const ok = await fetch(`${base}/api/matches/s10/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ skuId: "KB-01" }),
    });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { match: { resolvedSkuId: string; decision: { by: string } } };
    assert.equal(body.match.resolvedSkuId, "KB-01");
    assert.equal(body.match.decision.by, "Менеджер продаж (демо)");

    const state = (await (await fetch(`${base}/api/state`)).json()) as {
      summary: { pendingReview: number };
      matches: { id: string; resolvedSkuId: string | null }[];
    };
    assert.equal(state.summary.pendingReview, 2);
    assert.equal(state.matches.find((m) => m.id === "s10")?.resolvedSkuId, "KB-01");
  });

  it("нельзя утвердить цену до подтверждения артикула", async () => {
    const res = await fetch(`${base}/api/prices/s13/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ price: 500 }),
    });
    assert.equal(res.status, 409);
  });

  it("утверждение цены: сохраняет цену, маржу и предупреждение", async () => {
    const low = await fetch(`${base}/api/prices/s01/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ price: 300 }),
    });
    assert.equal(low.status, 200);
    const lowBody = (await low.json()) as {
      match: { priceDecision: { price: number; marginPct: number; belowMinMargin: boolean; by: string } };
    };
    assert.equal(lowBody.match.priceDecision.price, 300);
    assert.equal(lowBody.match.priceDecision.marginPct, 6.7);
    assert.equal(lowBody.match.priceDecision.belowMinMargin, true);
    assert.equal(lowBody.match.priceDecision.by, "Руководитель продаж (демо)");

    const ok = await fetch(`${base}/api/prices/s01/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ price: 600 }),
    });
    assert.equal(ok.status, 200);
    const okBody = (await ok.json()) as {
      match: { priceDecision: { price: number; marginPct: number; belowMinMargin: boolean } };
    };
    assert.equal(okBody.match.priceDecision.price, 600);
    assert.equal(okBody.match.priceDecision.marginPct, 53.3);
    assert.equal(okBody.match.priceDecision.belowMinMargin, false);

    const invalid = await fetch(`${base}/api/prices/s01/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ price: "abc" }),
    });
    assert.equal(invalid.status, 400);
  });

  it("изменение конфига пересчитывает рекомендации и валидируется", async () => {
    const bad = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelFactors: { retail: 2, wholesale: 0.85, both: 0.7 }, undercut: -1, minMargin: 1, rounding: 0 }),
    });
    assert.equal(bad.status, 400);
    const badBody = (await bad.json()) as { error: string };
    assert.ok(badBody.error.length > 0);

    const good = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        channelFactors: { retail: 0.5, wholesale: 0.85, both: 0.5 },
        undercut: 0.05,
        minMargin: 0.2,
        rounding: 10,
      }),
    });
    assert.equal(good.status, 200);
    const state = (await (await fetch(`${base}/api/state`)).json()) as {
      config: { channelFactors: { retail: number; both: number } };
      matches: {
        id: string;
        pricing: { estimatedPurchasePrice: number; recommendedPrice: number; marginPct: number } | null;
      }[];
    };
    assert.equal(state.config.channelFactors.retail, 0.5);
    assert.equal(state.config.channelFactors.both, 0.5);
    const s01 = state.matches.find((m) => m.id === "s01");
    assert.equal(s01?.pricing?.estimatedPurchasePrice, 495);
    assert.equal(s01?.pricing?.recommendedPrice, 480);
    assert.equal(s01?.pricing?.marginPct, 41.67);
  });

  it("меняет артикул и сбрасывает утверждённую цену", async () => {
    await fetch(`${base}/api/prices/s10/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ price: 500 }),
    });
    const res = await fetch(`${base}/api/matches/s10/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ skuId: "KB-02" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { match: { priceDecision: unknown; resolvedSkuId: string } };
    assert.equal(body.match.resolvedSkuId, "KB-02");
    assert.equal(body.match.priceDecision, null);
  });

  it("неизвестный матч - 404, некорректный JSON - 400", async () => {
    const notFound = await fetch(`${base}/api/matches/nope/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(notFound.status, 404);
    const badJson = await fetch(`${base}/api/prices/s01/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    });
    assert.equal(badJson.status, 400);
  });
});
