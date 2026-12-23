import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompanyBase, type CompanyBase } from "../../shared/src/cards.ts";
import { COMMUNICATIONS, NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { DEFAULT_PRICING_CONFIG } from "../../shared/src/pricing.ts";
import { extractFacts } from "../../shared/src/facts.ts";
import { reconcileClient } from "../../shared/src/history.ts";
import { buildKpPositions, getProductGroup } from "../src/kp.ts";
import { buildLetterDraft, primaryValidEmail } from "../src/letter.ts";

const base: CompanyBase = buildCompanyBase(RAW_SIGHTINGS, NOMENCLATURE);
const cardByName = (name: string) => {
  const card = base.cards.find((c) => c.name === name);
  assert.ok(card, `нет карточки ${name}`);
  return card;
};

function draftFor(name: string, groupId: "winter" | "bath" | "household", kpFileName: string | null = null) {
  const card = cardByName(name);
  const reconciliation = reconcileClient(card);
  const positions = buildKpPositions(card, groupId, base, reconciliation, DEFAULT_PRICING_CONFIG);
  const facts = extractFacts(COMMUNICATIONS, card, NOMENCLATURE);
  return buildLetterDraft({
    card,
    scenario: reconciliation.status,
    group: getProductGroup(groupId),
    positions,
    facts,
    kpFileName,
  });
}

describe("черновик письма", () => {
  it("Банный двор: повторное предложение с цитатами из истории и файлом КП", () => {
    const kpFileName = "KP_Bannyi_dvor_bath_2026-12-24.xlsx";
    const draft = draftFor("Банный двор", "bath", kpFileName);
    assert.equal(draft.scenario, "in_1c_with_sales");
    assert.equal(draft.to, "opt@bannyidvor.ru");
    assert.ok(draft.subject.includes("Повторное предложение"));
    assert.ok(draft.subject.includes("Баня и дом"));
    assert.ok(draft.body.includes("Клиент спрашивает про эфирное масло пихты, просит прислать прайс на 30 мл."));
    assert.ok(draft.body.includes("Когда сможете привезти ещё 40 ковриков войлочных для бани?"));
    assert.ok(!draft.body.includes("Нам нужны коврики придверные резиновые 60х90"));
    assert.equal((draft.body.match(/— «/g) ?? []).length, 2);
    assert.ok(draft.body.includes(kpFileName));
    assert.ok(draft.body.includes("КВ-01"));
    assert.ok(draft.body.includes("660"));
    assert.ok(draft.body.includes("Отдел продаж"));
  });

  it("Дом и Баня: первое коммерческое предложение с цитатой и без файла КП", () => {
    const draft = draftFor("Дом и Баня", "winter");
    assert.equal(draft.scenario, "not_in_1c");
    assert.equal(draft.to, "info@domibanya.by");
    assert.ok(draft.subject.includes("Коммерческое предложение"));
    assert.ok(!draft.subject.includes("Повторное"));
    assert.ok(draft.body.includes("Интересует ватрушка 90 см — какая минимальная цена при заказе 20 шт?"));
    assert.ok(draft.body.includes("1 260"));
    assert.ok(draft.body.includes("подготовим отдельным файлом"));
    assert.equal((draft.body.match(/— «/g) ?? []).length, 1);
  });

  it("СибБаня: есть в 1С без движений, письмо без цитат по группе", () => {
    const draft = draftFor("СибБаня", "household");
    assert.equal(draft.scenario, "in_1c_no_sales");
    assert.equal(draft.to, "zakaz@sib-banya.ru");
    assert.ok(draft.subject.includes("Коммерческое предложение"));
    assert.ok(draft.body.includes("Мы готовы предложить"));
    assert.ok(draft.body.includes("КП-01"));
    assert.ok(draft.body.includes("940"));
    assert.ok(!draft.body.includes("Из истории общения"));
  });

  it("получатель - основной валидный контакт карточки", () => {
    assert.equal(primaryValidEmail(cardByName("Баня и Сад")), "sales@banya-sad.ru");
    const draft = draftFor("Баня и Сад", "bath");
    assert.equal(draft.to, "sales@banya-sad.ru");
  });
});
