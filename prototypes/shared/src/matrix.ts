import { PRICE_MATRIX } from "./demo-data.ts";
import type { PriceMatrixRow, PriceMatrixTier } from "./types.ts";

export interface MatrixQuoteCheck {
  skuId: string;
  qty: number;
  price: number;
  allowed: boolean;
  reason: string;
  basePrice: number | null;
  minPrice: number | null;
  tierPrice: number | null;
  discountPct: number;
}

export function getMatrixRow(skuId: string, matrix: PriceMatrixRow[] = PRICE_MATRIX): PriceMatrixRow | null {
  return matrix.find((row) => row.skuId === skuId) ?? null;
}

export function tierFor(row: PriceMatrixRow, qty: number): PriceMatrixTier | null {
  let selected: PriceMatrixTier | null = null;
  for (const tier of row.tiers) {
    if (qty >= tier.minQty && (!selected || tier.minQty > selected.minQty)) selected = tier;
  }
  return selected;
}

export function tierPrice(row: PriceMatrixRow, qty: number): number {
  const tier = tierFor(row, qty);
  const discount = tier?.discountPct ?? 0;
  const discounted = Math.ceil(row.basePrice * (1 - discount / 100));
  return Math.max(discounted, row.minPrice);
}

function invalid(skuId: string, qty: number, price: number, reason: string): MatrixQuoteCheck {
  return {
    skuId,
    qty,
    price,
    allowed: false,
    reason,
    basePrice: null,
    minPrice: null,
    tierPrice: null,
    discountPct: 0,
  };
}

export function guardQuote(
  skuId: string,
  qty: number,
  price: number,
  matrix: PriceMatrixRow[] = PRICE_MATRIX,
): MatrixQuoteCheck {
  if (typeof skuId !== "string" || skuId.trim().length === 0) {
    return invalid(String(skuId), qty, price, "Не указан артикул");
  }
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 0) {
    return invalid(skuId, qty, price, "Количество должно быть целым неотрицательным числом");
  }
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    return invalid(skuId, qty, price, "Цена должна быть положительным числом");
  }
  const row = getMatrixRow(skuId, matrix);
  if (!row) return invalid(skuId, qty, price, `Артикул ${skuId} не найден в матрице цен`);
  const tier = tierFor(row, qty);
  const allowedPrice = tierPrice(row, qty);
  const result = {
    skuId,
    qty,
    price,
    basePrice: row.basePrice,
    minPrice: row.minPrice,
    tierPrice: allowedPrice,
    discountPct: tier?.discountPct ?? 0,
  };
  if (price > row.basePrice + 1e-9) {
    return { ...result, allowed: false, reason: "Цена выше базовой цены матрицы" };
  }
  if (price < row.minPrice - 1e-9) {
    return { ...result, allowed: false, reason: "Цена ниже минимальной цены матрицы" };
  }
  if (Math.abs(price - allowedPrice) > 0.01) {
    return { ...result, allowed: false, reason: "Скидка сверх утверждённой ступени для этого объёма" };
  }
  return { ...result, allowed: true, reason: "Цена в пределах матрицы" };
}
