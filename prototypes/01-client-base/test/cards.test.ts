import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompanyCards } from "../../shared/src/cards.ts";
import { NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import type { RawSighting } from "../../shared/src/types.ts";

function sighting(overrides: Partial<RawSighting> & { id: string }): RawSighting {
  return {
    source: "site",
    siteName: "example.ru",
    url: "https://example.ru/catalog",
    companyName: "Пример",
    domain: "example.ru",
    country: "RU",
    region: "Москва",
    productText: "Коврик войлочный для бани 40х60",
    publicPrice: 1000,
    channel: "retail",
    emails: [],
    ...overrides,
  };
}

describe("карточки компаний", () => {
  const cards = buildCompanyCards(RAW_SIGHTINGS, NOMENCLATURE);
  const byName = (name: string) => {
    const card = cards.find((c) => c.name === name);
    assert.ok(card, `нет карточки ${name}`);
    return card;
  };

  it("склеивает 20 находок в 8 карточек", () => {
    assert.equal(RAW_SIGHTINGS.length, 20);
    assert.equal(cards.length, 8);
    assert.deepEqual(
      cards.map((c) => c.name).sort(),
      [
        "Аквилон-Трейд",
        "Банный двор",
        "Баня и Сад",
        "Домашний Уют",
        "Дом и Баня",
        "СибБаня",
        "ТоргСнаб-Гомель",
        "Тюбинг-Центр",
      ].sort(),
    );
  });

  it("склеивает сайт и маркетплейс Банного двора по ИНН", () => {
    const card = byName("Банный двор");
    assert.equal(card.country, "RU");
    assert.deepEqual(card.regions, ["Москва"]);
    assert.equal(card.channel, "both");
    assert.equal(card.sites.length, 2);
    assert.ok(card.sites.some((s) => s.source === "marketplace"));
    assert.equal(card.identifier?.kind, "INN");
    assert.equal(card.identifier?.value, "7701234567");
    assert.deepEqual(card.productGroups, ["bath"]);
    assert.equal(card.revenue?.amount, 48_500_000);
    assert.equal(card.revenue?.period, "2025");
    assert.equal(card.revenue?.source, "ГИР БО ФНС");
  });

  it("хранит контакты с источником и выбирает основной", () => {
    const card = byName("Банный двор");
    const emails = card.contacts.map((c) => c.email);
    assert.ok(emails.includes("opt@bannyidvor.ru"));
    assert.ok(emails.includes("info@bannyidvor.ru"));
    for (const contact of card.contacts) {
      assert.ok(contact.source.length > 0, "у контакта нет источника");
      assert.equal(contact.valid, true);
    }
    assert.equal(card.contacts.filter((c) => c.primary).length, 1);
    assert.equal(card.contacts.find((c) => c.primary)?.email, "opt@bannyidvor.ru");
    assert.deepEqual(card.phones, ["+7 (495) 120-45-67"]);
  });

  it("предпочитает sales@post для Бани и Сада", () => {
    const card = byName("Баня и Сад");
    const primary = card.contacts.find((c) => c.primary);
    assert.equal(primary?.email, "sales@banya-sad.ru");
    assert.equal(card.revenue, null);
    assert.ok(card.revenueNote?.includes("нет данных"));
  });

  it("помечает невалидный email и не делает его основным", () => {
    const card = byName("Домашний Уют");
    const invalid = card.contacts.find((c) => c.email === "bad-email@");
    assert.ok(invalid);
    assert.equal(invalid.valid, false);
    assert.equal(invalid.primary, false);
    assert.equal(card.contacts.find((c) => c.primary)?.email, "hello@domashniy-uyut.kz");
    assert.equal(card.country, "KZ");
    assert.equal(card.revenue, null);
  });

  it("объединяет витрины Дома и Бани по УНП", () => {
    const card = byName("Дом и Баня");
    assert.equal(card.country, "BY");
    assert.equal(card.channel, "both");
    assert.equal(card.sites.length, 2);
    assert.equal(card.identifier?.kind, "УНП");
    assert.deepEqual(card.productGroups, ["winter"]);
  });

  it("выводит товарные группы из найденных товаров", () => {
    const card = byName("СибБаня");
    assert.equal(card.sightings.length, 3);
    assert.deepEqual(card.productGroups, ["bath", "household"]);
    assert.equal(card.channel, "retail");
  });

  it("Тюбинг-Центр: опт и розница, выручка из ГИР БО", () => {
    const card = byName("Тюбинг-Центр");
    assert.equal(card.channel, "both");
    assert.deepEqual(card.productGroups, ["winter"]);
    assert.equal(card.revenue?.amount, 22_000_000);
  });

  it("Аквилон-Трейд и ТоргСнаб-Гомель без выручки", () => {
    for (const name of ["Аквилон-Трейд", "ТоргСнаб-Гомель"]) {
      const card = byName(name);
      assert.equal(card.revenue, null);
      assert.ok(card.revenueNote?.includes("нет данных"));
    }
    assert.equal(byName("Аквилон-Трейд").channel, "wholesale");
    assert.equal(byName("ТоргСнаб-Гомель").country, "BY");
  });

  it("не склеивает разные ИНН на одном домене", () => {
    const cards = buildCompanyCards(
      [
        sighting({ id: "a", identifier: { kind: "INN", value: "1111111111" } }),
        sighting({ id: "b", identifier: { kind: "INN", value: "2222222222" } }),
      ],
      NOMENCLATURE,
    );
    assert.equal(cards.length, 2);
  });

  it("не использует домен маркетплейса как ключ компании", () => {
    const cards = buildCompanyCards(
      [
        sighting({
          id: "a",
          source: "marketplace",
          siteName: "Ozon",
          domain: "ozon.ru",
          companyName: "Альфа",
          identifier: { kind: "INN", value: "1111111111" },
        }),
        sighting({
          id: "b",
          source: "marketplace",
          siteName: "Ozon",
          domain: "ozon.ru",
          companyName: "Бета",
          identifier: { kind: "INN", value: "2222222222" },
        }),
      ],
      NOMENCLATURE,
    );
    assert.equal(cards.length, 2);
  });

  it("не склеивает два разных ИНН с одинаковым именем и регионом", () => {
    const cards = buildCompanyCards(
      [
        sighting({ id: "a", identifier: { kind: "INN", value: "1111111111" } }),
        sighting({ id: "b", identifier: { kind: "INN", value: "2222222222" } }),
      ],
      NOMENCLATURE,
    );
    assert.equal(cards.length, 2);
  });

  it("склеивает находки без идентификатора по имени и региону", () => {
    const cards = buildCompanyCards(
      [sighting({ id: "a" }), sighting({ id: "b", url: "https://example.ru/opt" })],
      NOMENCLATURE,
    );
    assert.equal(cards.length, 1);
    assert.equal(cards[0]?.sightings.length, 2);
  });
});
