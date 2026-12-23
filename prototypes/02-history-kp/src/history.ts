import type { CompanyCard } from "../../shared/src/cards.ts";
import { COUNTERPARTIES_1C, NOMENCLATURE, SALE_DOCUMENTS } from "../../shared/src/demo-data.ts";
import type { Counterparty } from "../../shared/src/types.ts";

export const DEMO_DATE = "2026-12-24";
export const HISTORY_YEARS = 2;
export const HISTORY_WINDOW_START = historyWindowStart(DEMO_DATE);

export type ReconciliationStatus = "in_1c_with_sales" | "in_1c_no_sales" | "not_in_1c";

export interface ReconciledDocumentItem {
  skuId: string;
  article: string;
  name: string;
  qty: number;
  price: number;
  sum: number;
}

export interface ReconciledDocument {
  id: string;
  number: string;
  date: string;
  items: ReconciledDocumentItem[];
  total: number;
}

export interface Reconciliation {
  status: ReconciliationStatus;
  counterparty: Counterparty | null;
  documents: ReconciledDocument[];
  windowStart: string;
  windowEnd: string;
}

export function historyWindowStart(demoDate: string = DEMO_DATE, years: number = HISTORY_YEARS): string {
  const date = new Date(`${demoDate}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

export function dateWithinHistory(date: string, demoDate: string = DEMO_DATE): boolean {
  return date >= historyWindowStart(demoDate) && date <= demoDate;
}

export function reconcileClient(card: CompanyCard, demoDate: string = DEMO_DATE): Reconciliation {
  const windowStart = historyWindowStart(demoDate);
  const identifierValue = card.identifier?.value;
  const counterparty = identifierValue
    ? COUNTERPARTIES_1C.find((item) => item.inn === identifierValue) ?? null
    : null;

  if (!counterparty) {
    return {
      status: "not_in_1c",
      counterparty: null,
      documents: [],
      windowStart,
      windowEnd: demoDate,
    };
  }

  const documents = SALE_DOCUMENTS.filter(
    (doc) => doc.counterpartyInn === counterparty.inn && dateWithinHistory(doc.date, demoDate),
  )
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((doc) => {
      const items = doc.items.map((item) => {
        const nomenclature = NOMENCLATURE.find((n) => n.id === item.skuId);
        return {
          skuId: item.skuId,
          article: nomenclature?.article ?? item.skuId,
          name: nomenclature?.name ?? item.skuId,
          qty: item.qty,
          price: item.price,
          sum: Math.round(item.qty * item.price * 100) / 100,
        };
      });
      return {
        id: doc.id,
        number: doc.number,
        date: doc.date,
        items,
        total: Math.round(items.reduce((acc, item) => acc + item.sum, 0) * 100) / 100,
      };
    });

  return {
    status: documents.length > 0 ? "in_1c_with_sales" : "in_1c_no_sales",
    counterparty,
    documents,
    windowStart,
    windowEnd: demoDate,
  };
}
