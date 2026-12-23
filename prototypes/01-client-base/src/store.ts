import { NOMENCLATURE, PRODUCT_GROUPS, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import {
  computePrice,
  DEFAULT_PRICING_CONFIG,
  marginFraction,
  validatePricingConfig,
  type PriceBreakdown,
} from "../../shared/src/pricing.ts";
import type { Channel, Country, NomenclatureItem, PricingConfig, ProductGroup, ProductGroupId } from "../../shared/src/types.ts";
import { buildCompanyCards, type CompanyCard } from "./cards.ts";
import { matchProductText, type MatchCandidate, type MatchStatus } from "./matching.ts";

const DEMO_APPROVER = "Руководитель продаж (демо)";

export class AppError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface MatchRecord {
  id: string;
  sightingId: string;
  cardId: string;
  cardName: string;
  siteName: string;
  url: string;
  productText: string;
  publicPrice: number;
  channel: Channel;
  country: Country;
  region: string;
  status: MatchStatus;
  topCandidateId: string | null;
  confidence: number;
  evidence: string[];
  candidates: MatchCandidate[];
  decision: { skuId: string; by: string; at: string } | null;
  priceDecision: { price: number; by: string; at: string } | null;
}

export interface PriceDecisionView {
  price: number;
  by: string;
  at: string;
  marginPct: number;
  belowMinMargin: boolean;
}

export interface MatchView extends Omit<MatchRecord, "priceDecision"> {
  resolvedSkuId: string | null;
  sku: { id: string; article: string; name: string; groupId: ProductGroupId; cost: number } | null;
  pricing: PriceBreakdown | null;
  priceDecision: PriceDecisionView | null;
}

export interface Summary {
  totalSightings: number;
  totalCards: number;
  countries: Record<Country, number>;
  totalProductGroups: number;
  autoMatches: number;
  reviewMatches: number;
  pendingReview: number;
  unmatchedMatches: number;
  resolvedMatches: number;
  approvedPrices: number;
  pendingPrices: number;
  avgMarginPct: number | null;
}

export interface StateView {
  config: PricingConfig;
  groups: ProductGroup[];
  nomenclature: NomenclatureItem[];
  cards: CompanyCard[];
  matches: MatchView[];
  summary: Summary;
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export class ClientBaseStore {
  private config: PricingConfig;
  private readonly cards: CompanyCard[];
  private readonly matches: MatchRecord[];
  private readonly groups: ProductGroup[] = PRODUCT_GROUPS;
  private readonly nomenclature: NomenclatureItem[];

  constructor(options?: {
    sightings?: typeof RAW_SIGHTINGS;
    nomenclature?: NomenclatureItem[];
    config?: PricingConfig;
  }) {
    const sightings = options?.sightings ?? RAW_SIGHTINGS;
    this.nomenclature = options?.nomenclature ?? NOMENCLATURE;
    this.config = structuredClone(options?.config ?? DEFAULT_PRICING_CONFIG);
    this.cards = buildCompanyCards(sightings, this.nomenclature);
    const cardBySighting = new Map<string, CompanyCard>();
    for (const card of this.cards) for (const s of card.sightings) cardBySighting.set(s.id, card);
    this.matches = sightings.map((s) => {
      const card = cardBySighting.get(s.id)!;
      const result = matchProductText(s.productText, this.nomenclature);
      return {
        id: s.id,
        sightingId: s.id,
        cardId: card.id,
        cardName: card.name,
        siteName: s.siteName,
        url: s.url,
        productText: s.productText,
        publicPrice: s.publicPrice,
        channel: s.channel,
        country: s.country,
        region: s.region,
        status: result.status,
        topCandidateId: result.topCandidateId,
        confidence: result.confidence,
        evidence: result.evidence,
        candidates: result.candidates,
        decision: null,
        priceDecision: null,
      };
    });
  }

  private resolvedSkuId(record: MatchRecord): string | null {
    if (record.decision) return record.decision.skuId;
    return record.status === "auto" ? record.topCandidateId : null;
  }

  private toView(record: MatchRecord): MatchView {
    const resolvedSkuId = this.resolvedSkuId(record);
    const item = resolvedSkuId ? this.nomenclature.find((n) => n.id === resolvedSkuId) ?? null : null;
    const pricing = item ? computePrice(item.cost, record.publicPrice, record.channel, this.config) : null;
    let priceDecision: PriceDecisionView | null = null;
    if (record.priceDecision && item) {
      const fraction = marginFraction(record.priceDecision.price, item.cost);
      priceDecision = {
        ...record.priceDecision,
        marginPct: round1(fraction * 100),
        belowMinMargin: fraction + 1e-9 < this.config.minMargin,
      };
    }
    return {
      ...record,
      resolvedSkuId,
      sku: item ? { id: item.id, article: item.article, name: item.name, groupId: item.groupId, cost: item.cost } : null,
      pricing,
      priceDecision,
    };
  }

  private getRecord(id: string): MatchRecord {
    const record = this.matches.find((m) => m.id === id);
    if (!record) throw new AppError(404, `Совпадение ${id} не найдено`);
    return record;
  }

  approveMatch(id: string, input: { skuId?: unknown; by?: unknown }): MatchView {
    const record = this.getRecord(id);
    const skuId = input.skuId === undefined ? record.topCandidateId : input.skuId;
    if (typeof skuId !== "string" || skuId.length === 0) {
      throw new AppError(400, "Не указан артикул 1С (skuId)");
    }
    const item = this.nomenclature.find((n) => n.id === skuId);
    if (!item) throw new AppError(400, `Неизвестный артикул 1С: ${skuId}`);
    const previousResolved = this.resolvedSkuId(record);
    record.decision = {
      skuId,
      by: typeof input.by === "string" && input.by.trim() ? input.by.trim() : "Менеджер продаж (демо)",
      at: new Date().toISOString(),
    };
    if (previousResolved !== null && previousResolved !== skuId) record.priceDecision = null;
    return this.toView(record);
  }

  approvePrice(id: string, input: { price?: unknown; by?: unknown }): MatchView {
    const record = this.getRecord(id);
    const resolvedSkuId = this.resolvedSkuId(record);
    if (!resolvedSkuId) throw new AppError(409, "Сначала подтвердите артикул 1С для этого совпадения");
    const price = typeof input.price === "string" ? Number(input.price) : input.price;
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      throw new AppError(400, "Цена должна быть положительным числом");
    }
    record.priceDecision = {
      price: Math.round(price * 100) / 100,
      by: typeof input.by === "string" && input.by.trim() ? input.by.trim() : DEMO_APPROVER,
      at: new Date().toISOString(),
    };
    return this.toView(record);
  }

  updateConfig(input: unknown): PricingConfig {
    const errors = validatePricingConfig(input);
    if (errors.length > 0) throw new AppError(400, errors.join("; "));
    const cfg = input as PricingConfig;
    this.config = {
      channelFactors: { ...cfg.channelFactors },
      undercut: cfg.undercut,
      minMargin: cfg.minMargin,
      rounding: cfg.rounding,
    };
    return this.config;
  }

  getState(): StateView {
    const matches = this.matches.map((m) => this.toView(m));
    const countries: Record<Country, number> = { RU: 0, BY: 0, KZ: 0 };
    for (const card of this.cards) countries[card.country] += 1;
    const autoMatches = matches.filter((m) => m.status === "auto").length;
    const reviewMatches = matches.filter((m) => m.status === "review").length;
    const unmatchedMatches = matches.filter((m) => m.status === "unmatched").length;
    const resolved = matches.filter((m) => m.resolvedSkuId !== null);
    const margins = resolved.map((m) => m.pricing?.marginPct).filter((x): x is number => typeof x === "number");
    const avgMarginPct = margins.length > 0 ? round1(margins.reduce((a, b) => a + b, 0) / margins.length) : null;
    return {
      config: structuredClone(this.config),
      groups: this.groups,
      nomenclature: this.nomenclature,
      cards: this.cards,
      matches,
      summary: {
        totalSightings: matches.length,
        totalCards: this.cards.length,
        countries,
        totalProductGroups: this.groups.length,
        autoMatches,
        reviewMatches,
        pendingReview: matches.filter((m) => m.status === "review" && m.decision === null).length,
        unmatchedMatches,
        resolvedMatches: resolved.length,
        approvedPrices: matches.filter((m) => m.priceDecision !== null).length,
        pendingPrices: resolved.filter((m) => m.priceDecision === null).length,
        avgMarginPct,
      },
    };
  }
}
