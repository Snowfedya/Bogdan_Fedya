import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getMatrixRow, guardQuote, tierFor, tierPrice } from "../src/matrix.ts";
import { PRICE_MATRIX } from "../src/demo-data.ts";

const kb01 = getMatrixRow("KB-01");
assert.ok(kb01, "в матрице нет KB-01");

describe("матрица цен", () => {
  it("ступень выбирается по количеству: границы 9/10/29/30/49/50", () => {
    assert.equal(tierFor(kb01, 9), null);
    assert.equal(tierFor(kb01, 10)?.discountPct, 5);
    assert.equal(tierFor(kb01, 29)?.discountPct, 5);
    assert.equal(tierFor(kb01, 30)?.discountPct, 10);
    assert.equal(tierFor(kb01, 49)?.discountPct, 10);
    assert.equal(tierFor(kb01, 50)?.discountPct, 15);
    assert.equal(tierFor(kb01, 500)?.discountPct, 15);
  });

  it("цена ступени округляется вверх до рубля", () => {
    assert.equal(tierPrice(kb01, 5), 520);
    assert.equal(tierPrice(kb01, 10), 494);
    assert.equal(tierPrice(kb01, 30), 468);
    assert.equal(tierPrice(kb01, 60), 442);
    const tb090 = getMatrixRow("TB-090");
    assert.ok(tb090);
    assert.equal(tierPrice(tb090, 50), 842);
  });

  it("цена ступени не опускается ниже минимума", () => {
    const ld01 = getMatrixRow("LD-01");
    assert.ok(ld01);
    assert.equal(ld01.minPrice, 300);
    assert.equal(tierPrice(ld01, 50), 300);
  });

  it("разрешает ровно цену ступени", () => {
    const check = guardQuote("KB-01", 60, 442);
    assert.equal(check.allowed, true);
    assert.equal(check.tierPrice, 442);
    assert.equal(check.discountPct, 15);
    assert.equal(check.reason, "Цена в пределах матрицы");
  });

  it("запрещает цену ниже минимума", () => {
    const check = guardQuote("KB-01", 60, 300);
    assert.equal(check.allowed, false);
    assert.equal(check.reason, "Цена ниже минимальной цены матрицы");
    assert.equal(check.minPrice, 360);
  });

  it("запрещает скидку сверх ступени, даже выше минимума", () => {
    const check = guardQuote("KB-01", 30, 400);
    assert.equal(check.allowed, false);
    assert.equal(check.reason, "Скидка сверх утверждённой ступени для этого объёма");
    assert.equal(check.tierPrice, 468);
  });

  it("запрещает цену выше базы и цену между ступенью и базой", () => {
    assert.equal(guardQuote("KB-01", 30, 600).reason, "Цена выше базовой цены матрицы");
    assert.equal(guardQuote("KB-01", 30, 500).reason, "Скидка сверх утверждённой ступени для этого объёма");
  });

  it("невалидные входы не бросают исключений и дают русскую причину", () => {
    assert.equal(guardQuote("KB-01", -1, 500).allowed, false);
    assert.match(guardQuote("KB-01", -1, 500).reason, /Количество/);
    assert.equal(guardQuote("KB-01", 10, Number.NaN).allowed, false);
    assert.match(guardQuote("KB-01", 10, Number.NaN).reason, /Цена/);
    const unknown = guardQuote("NOPE", 10, 100);
    assert.equal(unknown.allowed, false);
    assert.match(unknown.reason, /не найден в матрице/);
  });

  it("каждая строка матрицы имеет согласованные границы", () => {
    for (const row of PRICE_MATRIX) {
      assert.ok(row.basePrice > 0, row.skuId);
      assert.ok(row.minPrice > 0, row.skuId);
      assert.ok(row.minPrice <= row.basePrice, row.skuId);
      for (const tier of row.tiers) {
        assert.ok(tier.minQty > 0, row.skuId);
        assert.ok(tier.discountPct >= 0 && tier.discountPct < 100, row.skuId);
        assert.ok(tierPrice(row, tier.minQty) >= row.minPrice, row.skuId);
      }
    }
  });
});
