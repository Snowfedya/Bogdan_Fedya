export type Country = "RU" | "BY" | "KZ";

export type Channel = "retail" | "wholesale" | "both";

export type ProductGroupId = "winter" | "bath" | "household";

export interface ProductGroup {
  id: ProductGroupId;
  name: string;
}

export interface MatchRule {
  phrase: string;
  weight: number;
}

export interface NomenclatureItem {
  id: string;
  article: string;
  name: string;
  groupId: ProductGroupId;
  cost: number;
  photo: string;
  matchRules: MatchRule[];
}

export type IdentifierKind = "INN" | "УНП" | "БИН";

export interface SightingContact {
  email: string;
  source: string;
}

export interface RevenueInfo {
  amount: number;
  currency: "RUB";
  period: string;
  source: string;
}

export interface RawSighting {
  id: string;
  source: "site" | "marketplace";
  siteName: string;
  url: string;
  companyName: string;
  domain: string;
  country: Country;
  region: string;
  description?: string;
  productText: string;
  publicPrice: number;
  channel: Channel;
  emails: SightingContact[];
  phone?: string;
  identifier?: { kind: IdentifierKind; value: string };
  revenue?: RevenueInfo;
}

export interface PricingConfig {
  channelFactors: Record<Channel, number>;
  undercut: number;
  minMargin: number;
  rounding: number;
}

export interface SaleDocumentItem {
  skuId: string;
  qty: number;
  price: number;
}

export interface SaleDocument {
  id: string;
  number: string;
  date: string;
  counterpartyInn: string;
  counterpartyName: string;
  items: SaleDocumentItem[];
}

export interface Counterparty {
  inn: string;
  name: string;
}

export type CommunicationKind = "email" | "messenger" | "call";

export interface CommunicationMessage {
  id: string;
  clientIdentifier: string;
  kind: CommunicationKind;
  direction: "inbound" | "outbound";
  date: string;
  author: string;
  subject?: string;
  text: string;
}

export interface NegotiationExample {
  id: string;
  title: string;
  situation: string;
  objection: string;
  approach: string;
  arguments: string[];
  outcome: string;
  skuIds: string[];
}

export interface PriceMatrixTier {
  minQty: number;
  discountPct: number;
}

export interface PriceMatrixRow {
  skuId: string;
  basePrice: number;
  minPrice: number;
  tiers: PriceMatrixTier[];
}
