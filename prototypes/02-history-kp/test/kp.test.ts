import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { buildCompanyBase, type CompanyBase, type CompanyCard } from "../../shared/src/cards.ts";
import { NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { DEFAULT_PRICING_CONFIG } from "../../shared/src/pricing.ts";
import { reconcileClient } from "../../shared/src/history.ts";
import {
  buildKpPositions,
  generateKpFile,
  kpFileName,
  transliterate,
  addDays,
} from "../src/kp.ts";

const base: CompanyBase = buildCompanyBase(RAW_SIGHTINGS, NOMENCLATURE);
const cardByName = (name: string): CompanyCard => {
  const card = base.cards.find((c) => c.name === name);
  assert.ok(card, `нет карточки ${name}`);
  return card;
};

describe("позиции КП", () => {
  it("Банный двор, Баня и дом: 4 позиции с ценами и последней продажей", () => {
    const card = cardByName("Банный двор");
    const reconciliation = reconcileClient(card);
    const positions = buildKpPositions(card, "bath", base, reconciliation, DEFAULT_PRICING_CONFIG);
    assert.deepEqual(
      positions.map((p) => ({
        skuId: p.skuId,
        price: p.price,
        source: p.source,
        lastSalePrice: p.lastSalePrice,
      })),
      [
        { skuId: "KB-01", price: 660, source: "sighting", lastSalePrice: 640 },
        { skuId: "KB-02", price: 860, source: "sighting", lastSalePrice: 870 },
        { skuId: "EM-01", price: 390, source: "sighting", lastSalePrice: null },
        { skuId: "VSH-01", price: 250, source: "last_sale", lastSalePrice: 250 },
      ],
    );
    assert.equal(positions[0]?.article, "КВ-01");
    assert.equal(positions[0]?.unit, "шт");
    assert.equal(positions[0]?.availability, "в наличии");
    assert.equal(positions[0]?.photo, "kb-01.png");
  });

  it("СибБаня: Хозтовары содержит КП-01, Баня и дом - ВШ-01", () => {
    const card = cardByName("СибБаня");
    const reconciliation = reconcileClient(card);
    const household = buildKpPositions(card, "household", base, reconciliation, DEFAULT_PRICING_CONFIG);
    assert.deepEqual(household.map((p) => [p.skuId, p.price]), [["KP-01", 940]]);
    const bath = buildKpPositions(card, "bath", base, reconciliation, DEFAULT_PRICING_CONFIG);
    assert.deepEqual(bath.map((p) => [p.skuId, p.price]), [["VSH-01", 200]]);
  });

  it("группа без авто-позиций и продаж даёт пустой список", () => {
    const card = cardByName("Дом и Баня");
    const positions = buildKpPositions(card, "bath", base, reconcileClient(card), DEFAULT_PRICING_CONFIG);
    assert.deepEqual(positions, []);
  });

  it("Дом и Баня: зимняя группа из трёх авто-позиций", () => {
    const card = cardByName("Дом и Баня");
    const positions = buildKpPositions(card, "winter", base, reconcileClient(card), DEFAULT_PRICING_CONFIG);
    assert.deepEqual(
      positions.map((p) => [p.skuId, p.price]),
      [
        ["TB-090", 1260],
        ["TB-110", 1790],
        ["LD-01", 390],
      ],
    );
  });
});

describe("Excel-КП", () => {
  it("транслитерирует имя клиента и формирует имя файла", () => {
    assert.equal(transliterate("Банный двор"), "Bannyi_dvor");
    assert.equal(transliterate("Дом и Баня"), "Dom_i_Bania");
    assert.equal(kpFileName("Банный двор", "bath"), "KP_Bannyi_dvor_bath_2026-12-24.xlsx");
    assert.equal(addDays("2026-12-24", 14), "2027-01-07");
  });

  it("генерирует валидный xlsx с шапкой, позициями, итогом, подписью и фото", async () => {
    const card = cardByName("Банный двор");
    const positions = buildKpPositions(card, "bath", base, reconcileClient(card), DEFAULT_PRICING_CONFIG);
    const file = await generateKpFile({ card, groupId: "bath", positions });
    assert.equal(file.meta.fileName, "KP_Bannyi_dvor_bath_2026-12-24.xlsx");
    assert.equal(file.meta.positionsCount, 4);
    assert.equal(file.meta.photosCount, 4);
    assert.equal(file.meta.groupName, "Баня и дом");
    assert.equal(file.meta.sizeBytes, file.buffer.length);
    assert.equal(file.meta.downloadUrl, `/api/kp/${file.meta.fileName}`);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.buffer as unknown as ArrayBuffer);
    const sheet = workbook.worksheets[0];
    assert.ok(sheet, "нет листа");
    assert.equal(sheet.getCell("A1").value, "Коммерческое предложение");
    assert.equal(sheet.getCell("B2").value, "Банный двор");
    assert.equal(sheet.getCell("E2").value, "Баня и дом");
    assert.equal(sheet.getCell("B3").value, "Москва");
    assert.equal(sheet.getCell("E3").value, "2026-12-24");
    assert.equal(sheet.getCell("B4").value, "2027-01-07");
    assert.equal(sheet.getCell("E4").value, "opt@bannyidvor.ru");
    assert.deepEqual(
      [1, 2, 3, 4, 5, 6, 7].map((col) => sheet.getRow(6).getCell(col).value),
      ["№", "Фото", "Артикул", "Товар", "Цена за ед., ₽", "Ед.", "Наличие"],
    );
    const rows = [7, 8, 9, 10].map((row) => ({
      article: sheet.getRow(row).getCell(3).value,
      name: sheet.getRow(row).getCell(4).value,
      price: sheet.getRow(row).getCell(5).value,
      unit: sheet.getRow(row).getCell(6).value,
      availability: sheet.getRow(row).getCell(7).value,
    }));
    assert.deepEqual(rows, [
      {
        article: "КВ-01",
        name: "Коврик для бани войлочный 40x60",
        price: 660,
        unit: "шт",
        availability: "в наличии",
      },
      {
        article: "КВ-02",
        name: "Коврик придверный резиновый 60x90",
        price: 860,
        unit: "шт",
        availability: "в наличии",
      },
      {
        article: "ЭМ-01",
        name: "Эфирное масло пихты 15 мл",
        price: 390,
        unit: "шт",
        availability: "в наличии",
      },
      {
        article: "ВШ-01",
        name: "Вешалки-плечики, 5 шт",
        price: 250,
        unit: "шт",
        availability: "в наличии",
      },
    ]);
    assert.equal(sheet.getImages().length, 4);
    assert.equal(sheet.getCell("A11").value, "Итого позиций:");
    assert.equal(sheet.getCell("B11").value, 4);
    assert.equal(sheet.getCell("D11").value, "Цены действительны до:");
    assert.equal(sheet.getCell("E11").value, "2027-01-07");
    assert.equal(sheet.getCell("A13").value, "Отдел продаж");
  });

  it("пустая группа не формирует КП", async () => {
    const card = cardByName("Дом и Баня");
    const positions = buildKpPositions(card, "bath", base, reconcileClient(card), DEFAULT_PRICING_CONFIG);
    assert.deepEqual(positions, []);
    await assert.rejects(
      () => generateKpFile({ card, groupId: "bath", positions }),
      /Нет позиций для КП/,
    );
  });
});
