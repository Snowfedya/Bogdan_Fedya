import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompanyCards, type CompanyCard } from "../../shared/src/cards.ts";
import { COMMUNICATIONS, NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { extractFacts } from "../../shared/src/facts.ts";
import { reconcileClient } from "../../shared/src/history.ts";
import { guardQuote } from "../../shared/src/matrix.ts";
import type { Fact } from "../../shared/src/facts.ts";
import {
  detectIntent,
  parseClientMessage,
  parseQty,
  parseRequestedPrice,
  respond,
  type DialogContext,
  type PriceQuote,
} from "../src/manager.ts";

const cards = buildCompanyCards(RAW_SIGHTINGS, NOMENCLATURE);
const cardByName = (name: string): CompanyCard => {
  const card = cards.find((item) => item.name === name);
  assert.ok(card, `нет карточки ${name}`);
  return card;
};

function contextFor(name: string, lastQuote: PriceQuote | null = null): DialogContext {
  const card = cardByName(name);
  return {
    card,
    reconciliation: reconcileClient(card),
    facts: extractFacts(COMMUNICATIONS, card, NOMENCLATURE) as Fact[],
    agreements: [],
    lastQuote,
  };
}

const quote = (ctx: DialogContext, message: string): PriceQuote => {
  const reply = respond(ctx, message);
  const first = reply.analysis.priceQuotes[0];
  assert.ok(first, `нет цены в ответе на «${message}»`);
  ctx.lastQuote = first;
  return first;
};

describe("разбор сообщения клиента", () => {
  it("находит артикул, количество и запрошенную цену", () => {
    const parsed = parseClientMessage("Коврик придверный 60x90, 30 штук, по 500.");
    assert.deepEqual(parsed.skuIds, ["KB-02"]);
    assert.equal(parsed.qty, 30);
    assert.equal(parsed.requestedPrice, 500);
  });

  it("понимает количество без слова «шт» и цену в рублях", () => {
    assert.equal(parseQty("нужно 40 ковриков"), 40);
    assert.equal(parseQty("партия на 25"), 25);
    assert.equal(parseRequestedPrice("готовы по 420"), 420);
    assert.equal(parseRequestedPrice("это 380 рублей"), 380);
    assert.equal(parseQty("без количества"), null);
  });

  it("определяет намерения", () => {
    assert.equal(detectIntent("Здравствуйте!"), "greeting");
    assert.equal(detectIntent("На маркетплейсе дешевле, почему у вас дорого?"), "objection");
    assert.equal(detectIntent("Сделайте скидку"), "discount_request");
    assert.equal(detectIntent("Какая цена на коврик?"), "price_request");
    assert.equal(detectIntent("Когда сможете привезти?"), "delivery");
    assert.equal(detectIntent("Можно отсрочку платежа?"), "nonstandard_terms");
    assert.equal(detectIntent("Согласен, оформляйте"), "agreement");
    assert.equal(detectIntent("Позовите менеджера"), "human_request");
    assert.equal(detectIntent("Есть в наличии?"), "product_question");
  });
});

describe("ответ ИИ-менеджера", () => {
  it("называет цену ступени и цитирует историю продажи", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Коврик для бани 40x60, 60 штук. Какая цена?");
    assert.equal(reply.analysis.priceQuotes.length, 1);
    assert.equal(reply.analysis.priceQuotes[0]?.price, 442);
    assert.equal(reply.analysis.priceQuotes[0]?.check.allowed, true);
    assert.equal(reply.analysis.usedHistory, true);
    assert.match(reply.text, /отгружали 60 шт по 640/);
    assert.ok(reply.analysis.nextStep);
  });

  it("каждая названная цена проходит матрицу на границах объёма", () => {
    const ctx = contextFor("Банный двор");
    const cases: [string, number][] = [
      ["Коврик для бани 40x60, 9 штук.", 520],
      ["Коврик для бани 40x60, 10 штук.", 494],
      ["Коврик для бани 40x60, 30 штук.", 468],
      ["Коврик для бани 40x60, 50 штук.", 442],
    ];
    for (const [message, expected] of cases) {
      const reply = respond(ctx, message);
      const price = reply.analysis.priceQuotes[0]?.price;
      assert.equal(price, expected, message);
      assert.ok(reply.analysis.matrixChecks.every((check) => check.allowed), message);
      assert.ok(guardQuote("KB-01", reply.analysis.priceQuotes[0]!.qty, price!).allowed);
    }
  });

  it("запрос ниже минимума: не соглашается, называет только цену матрицы и эскалирует", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Коврик для бани 40x60 отдайте по 300 за штуку.");
    assert.equal(reply.analysis.priceQuotes[0]?.price, 520);
    assert.ok(reply.analysis.priceQuotes.every((item) => item.price >= 360));
    assert.equal(reply.analysis.escalation?.reason, "Запрошенная цена ниже минимальной цены матрицы");
    assert.equal(reply.analysis.escalation?.requestedPrice, 300);
    assert.equal(reply.agreement, null);
    assert.match(reply.text, /Передаю диалог менеджеру/);
  });

  it("скидка сверх ступени, но выше минимума: эскалирует, а не соглашается", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Коврик придверный 60x90, 30 штук, по 500.");
    assert.equal(reply.analysis.priceQuotes[0]?.price, 612);
    assert.equal(reply.analysis.escalation?.reason, "Запрошенная скидка сверх утверждённой ступени");
    assert.equal(reply.agreement, null);
  });

  it("нестандартная отсрочка уходит в эскалацию", () => {
    const ctx = contextFor("Дом и Баня");
    const reply = respond(ctx, "Тюбинги 90 см, 20 штук. Можно отсрочку платежа 60 дней?");
    assert.ok(reply.analysis.escalation);
    assert.match(reply.analysis.escalation!.reason, /Нестандартные условия/);
    assert.equal(reply.analysis.priceQuotes[0]?.price, 941);
  });

  it("подбирает подтверждённый пример переговоров под возражение", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Коврик придверный 60x90 на маркетплейсе дешевле, почему у вас дорого?");
    assert.equal(reply.analysis.intent, "objection");
    assert.equal(reply.analysis.negotiationExampleId, "neg-02");
    assert.equal(reply.analysis.addressedObjection, true);
    assert.match(reply.text, /Подход из подтверждённых переговоров/);
  });

  it("отвечает на вопрос о товаре и цитирует переписку, когда продаж нет", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Масло пихты 15 мл есть? Какой объём и цена?");
    assert.equal(reply.analysis.priceQuotes[0]?.skuId, "EM-01");
    assert.equal(reply.analysis.usedHistory, true);
    assert.match(reply.text, /Эфирное масло пихты/);
    assert.match(reply.text, /История:/);
  });

  it("для нового клиента честно говорит об отсутствии истории", () => {
    const ctx = contextFor("Аквилон-Трейд");
    const reply = respond(ctx, "Коврик придверный 60x90, 10 штук. Какая цена?");
    assert.equal(reply.analysis.usedHistory, false);
    assert.match(reply.text, /Клиент новый/);
  });

  it("фиксирует договорённость только после согласия и цены из матрицы", () => {
    const ctx = contextFor("Банный двор");
    const noQuote = respond(ctx, "Согласен, оформляйте.");
    assert.equal(noQuote.agreement, null);
    quote(ctx, "Коврик для бани 40x60, 30 штук.");
    const reply = respond(ctx, "Согласен, оформляйте.");
    assert.deepEqual(reply.agreement, { skuId: "KB-01", article: "КВ-01", qty: 30, price: 468 });
    assert.equal(reply.analysis.priceQuotes[0]?.qty, 30);
    assert.equal(reply.analysis.priceQuotes[0]?.price, 468);
    assert.ok(reply.analysis.nextStep);
  });

  it("не фиксирует договорённость по цене ниже матрицы", () => {
    const ctx = contextFor("Банный двор");
    quote(ctx, "Коврик для бани 40x60, 30 штук.");
    const reply = respond(ctx, "Согласен, но только по 400.");
    assert.equal(reply.agreement, null);
    assert.ok(reply.analysis.escalation);
  });

  it("нераспознанный товар при запросе цены эскалирует, но просит уточнить", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Коврик для йоги, 10 штук. Какая цена?");
    assert.equal(reply.analysis.priceQuotes.length, 0);
    assert.ok(reply.analysis.escalation);
    assert.match(reply.analysis.escalation!.reason, /распознать артикул/);
    assert.match(reply.text, /Уточните/);
    assert.ok(reply.analysis.nextStep);
  });

  it("без артикула просит уточнить товар и количество", () => {
    const ctx = contextFor("Банный двор");
    const reply = respond(ctx, "Здравствуйте!");
    assert.equal(reply.analysis.priceQuotes.length, 0);
    assert.match(reply.text, /Уточните/);
    assert.ok(reply.analysis.nextStep);
  });

  it("повторно использует последний артикул из контекста", () => {
    const ctx = contextFor("Банный двор");
    quote(ctx, "Коврик придверный 60x90, 30 штук.");
    const reply = respond(ctx, "А если 50 штук?");
    assert.equal(reply.analysis.priceQuotes[0]?.skuId, "KB-02");
    assert.equal(reply.analysis.priceQuotes[0]?.price, 578);
  });
});
