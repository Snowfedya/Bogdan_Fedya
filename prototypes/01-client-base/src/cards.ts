import type {
  Channel,
  Country,
  IdentifierKind,
  NomenclatureItem,
  ProductGroupId,
  RawSighting,
  RevenueInfo,
} from "../../shared/src/types.ts";
import { matchProductText } from "./matching.ts";

export interface Contact {
  email: string;
  source: string;
  valid: boolean;
  primary: boolean;
}

export interface CardSite {
  url: string;
  siteName: string;
  domain: string;
  source: "site" | "marketplace";
}

export interface CompanyCard {
  id: string;
  name: string;
  country: Country;
  regions: string[];
  channel: Channel;
  productGroups: ProductGroupId[];
  sites: CardSite[];
  description: string | null;
  identifier: { kind: IdentifierKind; value: string } | null;
  contacts: Contact[];
  phones: string[];
  revenue: RevenueInfo | null;
  revenueNote: string;
  sightings: RawSighting[];
}

const GROUP_ORDER: ProductGroupId[] = ["winter", "bath", "household"];
const EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const LOCAL_PRIORITY = ["opt", "sales", "zakaz", "info", "hello", "sale", "post", "ceo"];

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!EMAIL_PATTERN.test(trimmed)) return false;
  const [local, domain] = trimmed.split("@");
  if (!local || !domain) return false;
  return domain
    .split(".")
    .every((label) => label.length > 0 && label.length <= 63 && !label.startsWith("-") && !label.endsWith("-"));
}

export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\b(ооо|оао|зао|пао|ао|ип|тоо|одо|чтуп)\b/g, " ")
    .replace(/[«»"'().,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function keysForSighting(s: RawSighting): string[] {
  const keys: string[] = [];
  if (s.identifier) keys.push(`id:${s.identifier.kind}:${s.identifier.value}`);
  if (s.domain) keys.push(`domain:${s.domain.toLowerCase()}`);
  const normalizedName = normalizeCompanyName(s.companyName);
  if (normalizedName) keys.push(`name:${normalizedName}|${s.country}|${s.region.toLowerCase()}`);
  return keys;
}

function groupSightings(sightings: RawSighting[]): RawSighting[][] {
  const parent = sightings.map((_, index) => index);
  const find = (x: number): number => {
    let current = x;
    while (parent[current] !== current) current = parent[current]!;
    let node = x;
    while (parent[node] !== node) {
      const next = parent[node]!;
      parent[node] = current;
      node = next;
    }
    return current;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const owner = new Map<string, number>();
  sightings.forEach((sighting, index) => {
    for (const key of keysForSighting(sighting)) {
      const existing = owner.get(key);
      if (existing === undefined) owner.set(key, index);
      else union(existing, index);
    }
  });
  const groups = new Map<number, RawSighting[]>();
  sightings.forEach((sighting, index) => {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(sighting);
    groups.set(root, group);
  });
  return [...groups.values()];
}

function mergeChannel(channels: Channel[]): Channel {
  const hasWholesale = channels.some((c) => c === "wholesale" || c === "both");
  const hasRetail = channels.some((c) => c === "retail" || c === "both");
  if (hasWholesale && hasRetail) return "both";
  return hasWholesale ? "wholesale" : "retail";
}

function localPriority(email: string): number {
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  const index = LOCAL_PRIORITY.indexOf(local);
  return index === -1 ? LOCAL_PRIORITY.length : index;
}

function buildContacts(emails: { email: string; source: string }[]): Contact[] {
  const seen = new Map<string, Contact>();
  for (const item of emails) {
    const email = item.email.trim();
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.set(key, { email, source: item.source, valid: isValidEmail(email), primary: false });
  }
  const contacts = [...seen.values()];
  let best: { contact: Contact; site: number; priority: number; order: number } | null = null;
  contacts.forEach((contact, order) => {
    if (!contact.valid) return;
    const site = contact.source.toLowerCase().startsWith("сайт") ? 0 : 1;
    const priority = localPriority(contact.email);
    if (
      !best ||
      site < best.site ||
      (site === best.site && priority < best.priority) ||
      (site === best.site && priority === best.priority && order < best.order)
    ) {
      best = { contact, site, priority, order };
    }
  });
  if (best) (best as { contact: Contact }).contact.primary = true;
  return contacts;
}

function buildCard(group: RawSighting[], nomenclature: NomenclatureItem[]): Omit<CompanyCard, "id"> {
  const first = group[0]!;
  const regions: string[] = [];
  for (const s of group) if (!regions.includes(s.region)) regions.push(s.region);

  const groupSet = new Set<ProductGroupId>();
  for (const s of group) {
    const result = matchProductText(s.productText, nomenclature);
    if (!result.topCandidateId) continue;
    const item = nomenclature.find((n) => n.id === result.topCandidateId);
    if (item) groupSet.add(item.groupId);
  }
  const productGroups = GROUP_ORDER.filter((id) => groupSet.has(id));

  const sites: CardSite[] = [];
  const siteKeys = new Set<string>();
  for (const s of group) {
    const key = `${s.source}|${s.domain.toLowerCase()}`;
    if (siteKeys.has(key)) continue;
    siteKeys.add(key);
    sites.push({ url: s.url, siteName: s.siteName, domain: s.domain, source: s.source });
  }

  const phones: string[] = [];
  for (const s of group) if (s.phone && !phones.includes(s.phone)) phones.push(s.phone);

  const identifier = group.find((s) => s.identifier)?.identifier ?? null;
  const revenueSighting = group.find((s) => s.revenue);
  const revenue = revenueSighting?.revenue ?? null;
  const description = group.find((s) => s.description)?.description ?? null;

  return {
    name: first.companyName,
    country: first.country,
    regions,
    channel: mergeChannel(group.map((s) => s.channel)),
    productGroups,
    sites,
    description,
    identifier,
    contacts: buildContacts(group.flatMap((s) => s.emails)),
    phones,
    revenue,
    revenueNote: revenue ? `${revenue.period} · ${revenue.source}` : "нет данных",
    sightings: group,
  };
}

export function buildCompanyCards(sightings: RawSighting[], nomenclature: NomenclatureItem[]): CompanyCard[] {
  const cards = groupSightings(sightings)
    .map((group) => buildCard(group, nomenclature))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return cards.map((card, index) => ({ ...card, id: `card-${String(index + 1).padStart(2, "0")}` }));
}
