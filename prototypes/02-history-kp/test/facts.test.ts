import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompanyCards } from "../../shared/src/cards.ts";
import { COMMUNICATIONS, NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { extractFacts, FACT_TYPE_LABELS } from "../../shared/src/facts.ts";
import type { CommunicationMessage } from "../../shared/src/types.ts";

const cards = buildCompanyCards(RAW_SIGHTINGS, NOMENCLATURE);
const cardByName = (name: string) => {
  const card = cards.find((c) => c.name === name);
  assert.ok(card, `нет карточки ${name}`);
  return card;
};

describe("факты общения клиента", () => {
  it("Банный двор: все пять типов фактов", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Банный двор"), NOMENCLATURE);
    const types = new Set(facts.map((f) => f.type));
    assert.deepEqual([...types].sort(), ["agreement", "objection", "open_question", "product", "request"]);
    assert.deepEqual(Object.keys(FACT_TYPE_LABELS).sort(), [...types].sort());
  });

  it("каждая цитата - точная подстрока исходного сообщения, а источник совпадает", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Банный двор"), NOMENCLATURE);
    assert.ok(facts.length > 0);
    for (const fact of facts) {
      const message = COMMUNICATIONS.find((m) => m.id === fact.messageId);
      assert.ok(message, `нет сообщения ${fact.messageId}`);
      assert.ok(message.text.includes(fact.quote), `цитата не из сообщения: ${fact.quote}`);
      assert.equal(fact.kind, message.kind);
      assert.equal(fact.direction, message.direction);
      assert.equal(fact.date, message.date);
      assert.equal(fact.author, message.author);
      assert.equal(fact.subject, message.subject ?? null);
    }
  });

  it("распознаёт запрос, возражение, договорённость, открытый вопрос и товар", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Банный двор"), NOMENCLATURE);
    const byQuote = (part: string) => {
      const fact = facts.find((f) => f.quote.includes(part));
      assert.ok(fact, `нет факта с цитатой «${part}»`);
      return fact;
    };
    const request = byQuote("Нам нужны коврики придверные резиновые 60х90");
    assert.equal(request.type, "request");
    assert.deepEqual(request.skuIds, ["KB-02"]);
    const objection = byQuote("У конкурентов на маркетплейсе дешевле");
    assert.equal(objection.type, "objection");
    const agreement = byQuote("Договорились: отгружаем 25 шт по 870");
    assert.equal(agreement.type, "agreement");
    const question = byQuote("Когда сможете привезти ещё 40 ковриков войлочных для бани?");
    assert.equal(question.type, "open_question");
    assert.deepEqual(question.skuIds, ["KB-01"]);
    const product = byQuote("Коврик придверный 60х90 есть на складе");
    assert.equal(product.type, "product");
    assert.deepEqual(product.skuIds, ["KB-02"]);
  });

  it("приоритет типов: возражение важнее договорённости, запрос важнее открытого вопроса", () => {
    const messages: CommunicationMessage[] = [
      {
        id: "t01",
        clientIdentifier: "7701234567",
        kind: "email",
        direction: "inbound",
        date: "2025-12-20",
        author: "Тест",
        text: "Дорого, но договорились о скидке. Нужен прайс, когда пришлёте?",
      },
    ];
    const facts = extractFacts(messages, cardByName("Банный двор"), NOMENCLATURE);
    const byPart = (part: string) => facts.find((f) => f.quote.includes(part));
    assert.equal(byPart("Дорого")?.type, "objection");
    assert.equal(byPart("прайс")?.type, "request");
  });

  it("слабое совпадение не привязывает артикул", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Дом и Баня"), NOMENCLATURE);
    assert.ok(!facts.some((f) => f.quote === "Видели ваши тюбинги на сайте."));
  });

  it("факты отсортированы по дате, сначала новые", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Банный двор"), NOMENCLATURE);
    const dates = facts.map((f) => f.date);
    assert.deepEqual(dates, [...dates].sort((a, b) => b.localeCompare(a)));
  });

  it("Дом и Баня: переписка привязана по УНП", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Дом и Баня"), NOMENCLATURE);
    assert.ok(facts.length > 0);
    assert.ok(facts.every((f) => ["m08", "m09"].includes(f.messageId)));
    assert.ok(facts.some((f) => f.skuIds.includes("TB-090")));
  });

  it("Тюбинг-Центр: письмо про тюбинги 110 см распознаёт артикул", () => {
    const facts = extractFacts(COMMUNICATIONS, cardByName("Тюбинг-Центр"), NOMENCLATURE);
    const request = facts.find((f) => f.quote.includes("Хотим обсудить закупку тюбингов 110 см"));
    assert.equal(request?.type, "request");
    assert.deepEqual(request?.skuIds, ["TB-110"]);
    assert.equal(facts.find((f) => f.quote.includes("Какие условия"))?.type, "open_question");
  });

  it("у клиента без переписки фактов нет", () => {
    assert.deepEqual(extractFacts(COMMUNICATIONS, cardByName("Аквилон-Трейд"), NOMENCLATURE), []);
  });
});
