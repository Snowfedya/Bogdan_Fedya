import type {
  Channel,
  Country,
  IdentifierKind,
  NomenclatureItem,
  ProductGroupId,
  RawSighting,
  RevenueInfo,
} from "../../shared/src/types.ts";
import { matchProductText, type MatchResult } from "./matching.ts";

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

export interface CompanyBase {
  cards: CompanyCard[];
  matches: Map<string, MatchResult>;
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

function identifierKey(s: RawSighting): string | null {
  return s.identifier ? `${s.identifier.kind}:${s.identifier.value}` : null;
}

function nameRegionKey(s: RawSighting): string | null {
  const name = normalizeCompanyName(s.companyName);
  if (!name) return null;
  return `${name}|${s.country}|${s.region.toLowerCase()}`;
}

class SightingsDsu {
  private readonly parent: number[];
  private readonly ids: (Set<string> | null)[];

  constructor(sightings: RawSighting[]) {
    this.parent = Array.from({ length: sightings.length }, (_, i) => i);
    this.ids = sightings.map((s) => {
      const key = identifierKey(s);
      return new Set<string>(key ? [key] : []);
    });
  }

  find(x: number): number {
    let current = x;
    while (this.parent[current] !== current) current = this.parent[current]!;
    let node = x;
    while (this.parent[node] !== node) {
      const next = this.parent[node]!;
      this.parent[node] = current;
      node = next;
    }
    return current;
  }

  idsOf(index: number): Set<string> {
    return this.ids[this.find(index)]!;
  }

  tryUnion(a: number, b: number): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return true;
    const idsA = this.ids[ra]!;
    const idsB = this.ids[rb]!;
    const conflict = [...idsA].some((id) => idsB.size > 0 && !idsB.has(id)) || [...idsB].some((id) => idsA.size > 0 && !idsA.has(id));
    if (conflict) return false;
    this.parent[rb] = ra;
    for (const id of idsB) idsA.add(id);
    this.ids[rb] = null;
    return true;
  }
}

function groupSightings(sightings: RawSighting[]): RawSighting[][] {
  const dsu = new SightingsDsu(sightings);

  const linkBy = (keyOf: (sighting: RawSighting) => string | null) => {
    const firstByKey = new Map<string, number>();
    sightings.forEach((sighting, index) => {
      const key = keyOf(sighting);
      if (!key) return;
      const existing = firstByKey.get(key);
      if (existing === undefined) firstByKey.set(key, index);
      else dsu.tryUnion(existing, index);
    });
  };

  linkBy(identifierKey);
  linkBy((s) => (s.source === "site" && s.domain ? `domain:${s.domain.toLowerCase()}` : null));
  linkBy((s) => {
    const key = nameRegionKey(s);
    return key ? `name:${key}` : null;
  });

  const groups = new Map<number, RawSighting[]>();
  sightings.forEach((sighting, index) => {
    const root = dsu.find(index);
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

function buildCard(
  group: RawSighting[],
  nomenclature: NomenclatureItem[],
  matches: Map<string, MatchResult>,
): Omit<CompanyCard, "id"> {
  const first = group[0]!;
  const regions: string[] = [];
  for (const s of group) if (!regions.includes(s.region)) regions.push(s.region);

  const groupSet = new Set<ProductGroupId>();
  for (const s of group) {
    const result = matches.get(s.id);
    if (!result?.topCandidateId) continue;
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

export function buildCompanyBase(sightings: RawSighting[], nomenclature: NomenclatureItem[]): CompanyBase {
  const matches = new Map<string, MatchResult>();
  for (const s of sightings) matches.set(s.id, matchProductText(s.productText, nomenclature));
  const cards = groupSightings(sightings)
    .map((group) => buildCard(group, nomenclature, matches))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"))
    .map((card, index) => ({ ...card, id: `card-${String(index + 1).padStart(2, "0")}` }));
  return { cards, matches };
}

export function buildCompanyCards(sightings: RawSighting[], nomenclature: NomenclatureItem[]): CompanyCard[] {
  return buildCompanyBase(sightings, nomenclature).cards;
}
