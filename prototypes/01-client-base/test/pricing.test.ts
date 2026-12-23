import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computePrice, DEFAULT_PRICING_CONFIG, validatePricingConfig } from "../../shared/src/pricing.ts";

describe("формула цены", () => {
  it("розница: КВ-02, публичная 1290, себестоимость 310", () => {
    const p = computePrice(310, 1290, "retail");
    assert.equal(p.publicPrice, 1290);
    assert.equal(p.estimatedPurchasePrice, 709.5);
    assert.equal(p.recommendedPrice, 670);
    assert.equal(p.minPriceFloor, 387.5);
    assert.equal(p.marginPct, 53.73);
    assert.equal(p.belowMinMargin, false);
    assert.equal(p.aboveEstimatedPurchase, false);
  });

  it("розница: КВ-01, публичная 990, себестоимость 280", () => {
    const p = computePrice(280, 990, "retail");
    assert.equal(p.estimatedPurchasePrice, 544.5);
    assert.equal(p.recommendedPrice, 520);
    assert.equal(p.marginPct, 46.15);
  });

  it("опт: ТБ-090, публичная 1690, себестоимость 620", () => {
    const p = computePrice(620, 1690, "wholesale");
    assert.equal(p.estimatedPurchasePrice, 1436.5);
    assert.equal(p.recommendedPrice, 1360);
    assert.equal(p.marginPct, 54.41);
  });

  it("если минимум по марже выше оценки, поднимает цену и помечает превышение оценки", () => {
    const p = computePrice(900, 1000, "retail");
    assert.equal(p.estimatedPurchasePrice, 550);
    assert.equal(p.minPriceFloor, 1125);
    assert.equal(p.recommendedPrice, 1130);
    assert.equal(p.marginPct, 20.35);
    assert.equal(p.belowMinMargin, false);
    assert.equal(p.aboveEstimatedPurchase, true);
  });

  it("учитывает изменённый конфиг", () => {
    const p = computePrice(300, 1000, "retail", {
      channelFactors: { retail: 0.55, wholesale: 0.85, both: 0.7 },
      undercut: 0,
      minMargin: 0.5,
      rounding: 10,
    });
    assert.equal(p.estimatedPurchasePrice, 550);
    assert.equal(p.recommendedPrice, 600);
    assert.equal(p.marginPct, 50);
    assert.equal(p.belowMinMargin, false);
  });

  it("валидирует конфиг ценообразования", () => {
    assert.deepEqual(validatePricingConfig(DEFAULT_PRICING_CONFIG), []);
    const errors = validatePricingConfig({
      channelFactors: { retail: 1.5, wholesale: 0.85, both: 0.7 },
      undercut: -0.1,
      minMargin: 1,
      rounding: 2.5,
    });
    assert.equal(errors.length, 4);
  });

  it("отклоняет не-объект в конфиге с русским сообщением", () => {
    assert.deepEqual(validatePricingConfig(null), ["Конфиг должен быть объектом"]);
  });
});
