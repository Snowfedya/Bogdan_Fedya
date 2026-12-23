import type { Channel, PricingConfig } from "./types.ts";

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  channelFactors: { retail: 0.55, wholesale: 0.85, both: 0.7 },
  undercut: 0.05,
  minMargin: 0.2,
  rounding: 10,
};

export interface PriceBreakdown {
  publicPrice: number;
  estimatedPurchasePrice: number;
  recommendedPrice: number;
  minPriceFloor: number;
  marginFraction: number;
  marginPct: number;
  belowMinMargin: boolean;
  aboveEstimatedPurchase: boolean;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundTo(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.round(value / step) * step;
}

function ceilTo(value: number, step: number): number {
  if (step <= 0) return value;
  return Math.ceil(value / step - 1e-9) * step;
}

export function validatePricingConfig(input: unknown): string[] {
  const errors: string[] = [];
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return ["Конфиг должен быть объектом"];
  }
  const cfg = input as Partial<PricingConfig>;
  const factors = cfg.channelFactors;
  if (typeof factors !== "object" || factors === null || Array.isArray(factors)) {
    errors.push("channelFactors обязателен");
  } else {
    for (const key of ["retail", "wholesale", "both"] as const) {
      const value = (factors as Record<string, unknown>)[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1) {
        errors.push(`channelFactors.${key} должен быть числом в (0; 1]`);
      }
    }
  }
  if (typeof cfg.undercut !== "number" || !Number.isFinite(cfg.undercut) || cfg.undercut < 0 || cfg.undercut >= 1) {
    errors.push("undercut должен быть числом в [0; 1)");
  }
  if (typeof cfg.minMargin !== "number" || !Number.isFinite(cfg.minMargin) || cfg.minMargin < 0 || cfg.minMargin >= 1) {
    errors.push("minMargin должен быть числом в [0; 1)");
  }
  if (typeof cfg.rounding !== "number" || !Number.isInteger(cfg.rounding) || cfg.rounding <= 0) {
    errors.push("rounding должен быть целым числом > 0");
  }
  return errors;
}

export function marginFraction(price: number, cost: number): number {
  if (price <= 0) return 0;
  return (price - cost) / price;
}

export function computePrice(
  cost: number,
  publicPrice: number,
  channel: Channel,
  config: PricingConfig = DEFAULT_PRICING_CONFIG,
): PriceBreakdown {
  const factor = config.channelFactors[channel];
  const estimatedPurchasePrice = publicPrice * factor;
  const minPriceFloor = cost / (1 - config.minMargin);
  const roundedTarget = roundTo(estimatedPurchasePrice * (1 - config.undercut), config.rounding);

  let recommendedPrice: number;
  if (minPriceFloor > estimatedPurchasePrice) {
    recommendedPrice = ceilTo(minPriceFloor, config.rounding);
  } else if (roundedTarget < minPriceFloor) {
    recommendedPrice = Math.min(ceilTo(minPriceFloor, config.rounding), estimatedPurchasePrice);
  } else {
    recommendedPrice = Math.min(roundedTarget, estimatedPurchasePrice);
  }
  recommendedPrice = round2(recommendedPrice);

  const approvedMargin = marginFraction(recommendedPrice, cost);
  return {
    publicPrice,
    estimatedPurchasePrice: round2(estimatedPurchasePrice),
    recommendedPrice,
    minPriceFloor: round2(minPriceFloor),
    marginFraction: approvedMargin,
    marginPct: round2(approvedMargin * 100),
    belowMinMargin: approvedMargin + 1e-9 < config.minMargin,
    aboveEstimatedPurchase: recommendedPrice > estimatedPurchasePrice + 1e-9,
  };
}
