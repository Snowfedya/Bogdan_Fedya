import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompanyCards } from "../../shared/src/cards.ts";
import { NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { DEMO_DATE, reconcileClient } from "../../shared/src/history.ts";

const cards = buildCompanyCards(RAW_SIGHTINGS, NOMENCLATURE);
const cardByName = (name: string) => {
  const card = cards.find((c) => c.name === name);
  assert.ok(card, `нет карточки ${name}`);
  return card;
};

describe("сверка клиента с 1С", () => {
  it("Банный двор есть в 1С с продажами за два года", () => {
    const reconciliation = reconcileClient(cardByName("Банный двор"));
    assert.equal(reconciliation.status, "in_1c_with_sales");
    assert.equal(reconciliation.counterparty?.name, "ООО «Банный двор»");
    assert.equal(reconciliation.windowStart, "2024-12-24");
    assert.equal(reconciliation.windowEnd, DEMO_DATE);
    assert.equal(reconciliation.documents.length, 2);
    assert.deepEqual(reconciliation.documents.map((d) => d.number), ["Р-2990", "Р-2051"]);
  });

  it("документ старше двух лет не попадает в историю", () => {
    const reconciliation = reconcileClient(cardByName("Банный двор"));
    assert.ok(!reconciliation.documents.some((d) => d.date === "2024-03-14"));
    assert.ok(reconciliation.documents.every((d) => d.date >= "2024-12-24"));
  });

  it("в документах видны товары, количество, цена и сумма", () => {
    const reconciliation = reconcileClient(cardByName("Банный двор"));
    const doc = reconciliation.documents.find((d) => d.number === "Р-2051");
    assert.ok(doc);
    assert.deepEqual(
      doc.items.map((i) => ({ skuId: i.skuId, qty: i.qty, price: i.price, sum: i.sum })),
      [
        { skuId: "KB-01", qty: 60, price: 640, sum: 38400 },
        { skuId: "VSH-01", qty: 20, price: 250, sum: 5000 },
      ],
    );
    assert.equal(doc.total, 43400);
    assert.equal(doc.items[0]?.article, "КВ-01");
    assert.equal(doc.items[0]?.name, "Коврик для бани войлочный 40x60");
  });

  it("СибБаня есть в 1С без движений", () => {
    const reconciliation = reconcileClient(cardByName("СибБаня"));
    assert.equal(reconciliation.status, "in_1c_no_sales");
    assert.equal(reconciliation.counterparty?.name, "ООО «СибБаня»");
    assert.deepEqual(reconciliation.documents, []);
  });

  it("Дом и Баня в 1С отсутствует", () => {
    const reconciliation = reconcileClient(cardByName("Дом и Баня"));
    assert.equal(reconciliation.status, "not_in_1c");
    assert.equal(reconciliation.counterparty, null);
    assert.deepEqual(reconciliation.documents, []);
  });
});
