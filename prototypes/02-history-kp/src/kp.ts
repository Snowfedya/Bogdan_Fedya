import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import type { CompanyCard, CompanyBase } from "../../shared/src/cards.ts";
import { NOMENCLATURE, PRODUCT_GROUPS } from "../../shared/src/demo-data.ts";
import { computePrice, DEFAULT_PRICING_CONFIG } from "../../shared/src/pricing.ts";
import type { PricingConfig, ProductGroup, ProductGroupId } from "../../shared/src/types.ts";
import { DEMO_DATE, type Reconciliation } from "../../shared/src/history.ts";

const PHOTOS_DIR = fileURLToPath(new URL("../assets/photos/", import.meta.url));
export const KP_VALID_DAYS = 14;

export type KpPositionSource = "sighting" | "last_sale";

export interface KpPosition {
  skuId: string;
  article: string;
  name: string;
  groupId: ProductGroupId;
  price: number;
  unit: "шт";
  availability: "в наличии";
  source: KpPositionSource;
  lastSalePrice: number | null;
  photo: string;
}

export interface KpMeta {
  fileName: string;
  clientId: string;
  clientName: string;
  groupId: ProductGroupId;
  groupName: string;
  positionsCount: number;
  photosCount: number;
  sizeBytes: number;
  generatedAt: string;
  downloadUrl: string;
}

export interface KpFile {
  meta: KpMeta;
  buffer: Buffer;
}

const TRANSLIT: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ь: "",
  ъ: "",
  ы: "y",
  э: "e",
  ю: "iu",
  я: "ia",
};

export function transliterate(input: string): string {
  let out = "";
  for (const char of input) {
    const lower = char.toLowerCase();
    if (/[a-z0-9]/i.test(char)) {
      out += char;
    } else if (lower in TRANSLIT) {
      const mapped = TRANSLIT[lower]!;
      out += char === lower ? mapped : mapped.charAt(0).toUpperCase() + mapped.slice(1);
    } else if (char === " ") {
      out += "_";
    } else if (char === "-") {
      out += "-";
    } else {
      out += "_";
    }
  }
  return out.replace(/_+/g, "_").replace(/^_+|_+$/g, "");
}

export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function isProductGroupId(value: string): value is ProductGroupId {
  return PRODUCT_GROUPS.some((group) => group.id === value);
}

export function getProductGroup(groupId: ProductGroupId): ProductGroup {
  const group = PRODUCT_GROUPS.find((item) => item.id === groupId);
  if (!group) throw new Error(`Неизвестная товарная группа: ${groupId}`);
  return group;
}

export function buildKpPositions(
  card: CompanyCard,
  groupId: ProductGroupId,
  base: CompanyBase,
  reconciliation: Reconciliation,
  config: PricingConfig = DEFAULT_PRICING_CONFIG,
): KpPosition[] {
  const latestSales = new Map<string, number>();
  for (const doc of reconciliation.documents) {
    for (const item of doc.items) {
      if (!latestSales.has(item.skuId)) latestSales.set(item.skuId, item.price);
    }
  }

  const bySku = new Map<string, KpPosition>();
  for (const sighting of card.sightings) {
    const match = base.matches.get(sighting.id);
    if (!match || match.status !== "auto" || !match.topCandidateId) continue;
    const item = NOMENCLATURE.find((n) => n.id === match.topCandidateId);
    if (!item || item.groupId !== groupId || bySku.has(item.id)) continue;
    const pricing = computePrice(item.cost, sighting.publicPrice, card.channel, config);
    bySku.set(item.id, {
      skuId: item.id,
      article: item.article,
      name: item.name,
      groupId: item.groupId,
      price: pricing.recommendedPrice,
      unit: "шт",
      availability: "в наличии",
      source: "sighting",
      lastSalePrice: latestSales.get(item.id) ?? null,
      photo: item.photo,
    });
  }

  for (const [skuId, lastPrice] of latestSales) {
    if (bySku.has(skuId)) continue;
    const item = NOMENCLATURE.find((n) => n.id === skuId);
    if (!item || item.groupId !== groupId) continue;
    bySku.set(item.id, {
      skuId: item.id,
      article: item.article,
      name: item.name,
      groupId: item.groupId,
      price: lastPrice,
      unit: "шт",
      availability: "в наличии",
      source: "last_sale",
      lastSalePrice: lastPrice,
      photo: item.photo,
    });
  }

  const order = new Map(NOMENCLATURE.map((item, index) => [item.id, index]));
  return [...bySku.values()].sort((a, b) => (order.get(a.skuId) ?? 0) - (order.get(b.skuId) ?? 0));
}

export function kpFileName(clientName: string, groupId: ProductGroupId, demoDate: string = DEMO_DATE): string {
  return `KP_${transliterate(clientName)}_${groupId}_${demoDate}.xlsx`;
}

async function buildKpWorkbook(
  card: CompanyCard,
  groupId: ProductGroupId,
  positions: KpPosition[],
  demoDate: string = DEMO_DATE,
): Promise<ExcelJS.Workbook> {
  const group = getProductGroup(groupId);
  const validUntil = addDays(demoDate, KP_VALID_DAYS);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Отдел продаж";
  workbook.created = new Date(`${demoDate}T00:00:00Z`);
  const sheet = workbook.addWorksheet("КП", { views: [{ showGridLines: false }] });
  sheet.columns = [
    { width: 6 },
    { width: 20 },
    { width: 14 },
    { width: 46 },
    { width: 18 },
    { width: 8 },
    { width: 16 },
  ];

  sheet.mergeCells("A1:G1");
  const title = sheet.getCell("A1");
  title.value = "Коммерческое предложение";
  title.font = { bold: true, size: 16, color: { argb: "FF0B3B37" } };
  sheet.getRow(1).height = 28;

  sheet.getCell("A2").value = "Клиент:";
  sheet.getCell("B2").value = card.name;
  sheet.mergeCells("B2:C2");
  sheet.getCell("D2").value = "Товарная группа:";
  sheet.getCell("E2").value = group.name;
  sheet.mergeCells("E2:G2");

  sheet.getCell("A3").value = "Регион:";
  sheet.getCell("B3").value = card.regions.join(", ");
  sheet.mergeCells("B3:C3");
  sheet.getCell("D3").value = "Дата:";
  sheet.getCell("E3").value = demoDate;

  sheet.getCell("A4").value = "Действует до:";
  sheet.getCell("B4").value = validUntil;
  sheet.mergeCells("B4:C4");
  sheet.getCell("D4").value = "Контакт:";
  const primaryContact = card.contacts.find((contact) => contact.primary && contact.valid);
  sheet.getCell("E4").value = primaryContact?.email ?? "";
  sheet.mergeCells("E4:G4");

  const labelCells = ["A2", "D2", "A3", "D3", "A4", "D4"];
  for (const address of labelCells) {
    sheet.getCell(address).font = { bold: true, size: 11, color: { argb: "FF475467" } };
  }

  const headerRowNumber = 6;
  const headers = ["№", "Фото", "Артикул", "Товар", "Цена за ед., ₽", "Ед.", "Наличие"];
  const headerRow = sheet.getRow(headerRowNumber);
  headers.forEach((value, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = value;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
    cell.alignment = { vertical: "middle", horizontal: index === 3 ? "left" : "center", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FFD0D5DD" } },
      left: { style: "thin", color: { argb: "FFD0D5DD" } },
      bottom: { style: "thin", color: { argb: "FFD0D5DD" } },
      right: { style: "thin", color: { argb: "FFD0D5DD" } },
    };
  });
  headerRow.height = 24;

  const firstItemRow = headerRowNumber + 1;
  for (const [index, position] of positions.entries()) {
    const rowNumber = firstItemRow + index;
    const row = sheet.getRow(rowNumber);
    row.getCell(1).value = index + 1;
    row.getCell(2).value = "";
    row.getCell(3).value = position.article;
    row.getCell(4).value = position.name;
    row.getCell(5).value = position.price;
    row.getCell(5).numFmt = "#,##0";
    row.getCell(6).value = position.unit;
    row.getCell(7).value = position.availability;
    row.height = 88;
    for (let column = 1; column <= 7; column += 1) {
      const cell = row.getCell(column);
      cell.alignment = {
        vertical: "middle",
        horizontal: column === 4 ? "left" : column === 7 ? "left" : "center",
        wrapText: true,
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE4E7EC" } },
        left: { style: "thin", color: { argb: "FFE4E7EC" } },
        bottom: { style: "thin", color: { argb: "FFE4E7EC" } },
        right: { style: "thin", color: { argb: "FFE4E7EC" } },
      };
    }
    const photoBuffer = await readFile(path.join(PHOTOS_DIR, position.photo));
    const imageId = workbook.addImage({ base64: photoBuffer.toString("base64"), extension: "png" });
    sheet.addImage(imageId, {
      tl: { col: 1.15, row: rowNumber - 1 + 0.08 },
      ext: { width: 86, height: 86 },
      editAs: "oneCell",
    });
  }

  const footerRowNumber = firstItemRow + positions.length;
  sheet.getCell(footerRowNumber, 1).value = "Итого позиций:";
  sheet.getCell(footerRowNumber, 1).font = { bold: true };
  sheet.getCell(footerRowNumber, 2).value = positions.length;
  sheet.getCell(footerRowNumber, 2).font = { bold: true };
  sheet.getCell(footerRowNumber, 4).value = "Цены действительны до:";
  sheet.getCell(footerRowNumber, 4).font = { bold: true };
  sheet.getCell(footerRowNumber, 5).value = validUntil;
  sheet.getCell(footerRowNumber, 5).font = { bold: true };

  const signatureRowNumber = footerRowNumber + 2;
  sheet.getCell(signatureRowNumber, 1).value = "Отдел продаж";
  sheet.getCell(signatureRowNumber, 1).font = { bold: true, size: 12, color: { argb: "FF0B3B37" } };

  return workbook;
}

export async function generateKpFile(params: {
  card: CompanyCard;
  groupId: ProductGroupId;
  positions: KpPosition[];
  demoDate?: string;
}): Promise<KpFile> {
  const demoDate = params.demoDate ?? DEMO_DATE;
  if (params.positions.length === 0) {
    throw new Error("Нет позиций для КП по выбранной товарной группе");
  }
  const group = getProductGroup(params.groupId);
  const workbook = await buildKpWorkbook(params.card, params.groupId, params.positions, demoDate);
  const written = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.isBuffer(written) ? written : Buffer.from(written as ArrayBuffer);
  const fileName = kpFileName(params.card.name, params.groupId, demoDate);
  return {
    buffer,
    meta: {
      fileName,
      clientId: params.card.id,
      clientName: params.card.name,
      groupId: params.groupId,
      groupName: group.name,
      positionsCount: params.positions.length,
      photosCount: params.positions.length,
      sizeBytes: buffer.length,
      generatedAt: new Date().toISOString(),
      downloadUrl: `/api/kp/${encodeURIComponent(fileName)}`,
    },
  };
}
