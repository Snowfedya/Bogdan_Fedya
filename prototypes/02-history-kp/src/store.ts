import { buildCompanyBase, isValidEmail, type CompanyBase, type CompanyCard } from "../../shared/src/cards.ts";
import { COMMUNICATIONS, NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { AppError } from "../../shared/src/errors.ts";
import { DEFAULT_PRICING_CONFIG } from "../../shared/src/pricing.ts";
import type { PricingConfig, ProductGroup, ProductGroupId } from "../../shared/src/types.ts";
import { extractFacts, type Fact } from "../../shared/src/facts.ts";
import { DEMO_DATE, reconcileClient, type Reconciliation, type ReconciliationStatus } from "../../shared/src/history.ts";
import {
  buildKpPositions,
  generateKpFile,
  getProductGroup,
  isProductGroupId,
  type KpFile,
  type KpMeta,
  type KpPosition,
} from "./kp.ts";
import { buildLetterDraft, primaryValidEmail, type LetterDraft } from "./letter.ts";

export type { AppError };

export const SEND_STATUS = "отправлено (демо)";

export interface SendEntry {
  id: string;
  clientId: string;
  clientName: string;
  groupId: ProductGroupId;
  groupName: string;
  to: string;
  subject: string;
  body: string;
  kpFileName: string;
  sentAt: string;
  status: typeof SEND_STATUS;
}

export interface ClientSummary {
  id: string;
  name: string;
  country: CompanyCard["country"];
  regions: string[];
  channel: CompanyCard["channel"];
  productGroups: ProductGroupId[];
  scenario: ReconciliationStatus;
  primaryEmail: string | null;
  factsCount: number;
  documentsCount: number;
}

export interface StateView {
  demoDate: string;
  clients: ClientSummary[];
  summary: {
    totalClients: number;
    in1cWithSales: number;
    in1cNoSales: number;
    notIn1c: number;
    kpFiles: number;
    sentTotal: number;
  };
  journal: SendEntry[];
}

export interface ClientDetailView {
  client: CompanyCard;
  scenario: ReconciliationStatus;
  reconciliation: Reconciliation;
  facts: Fact[];
  groups: ProductGroup[];
  selectedGroup: ProductGroupId | null;
  positions: KpPosition[];
  letterDraft: LetterDraft | null;
  generatedKps: KpMeta[];
  journal: SendEntry[];
}

export class HistoryKpStore {
  private readonly base: CompanyBase;
  private readonly cards: CompanyCard[];
  private readonly config: PricingConfig = structuredClone(DEFAULT_PRICING_CONFIG);
  private readonly factsByClient = new Map<string, Fact[]>();
  private readonly reconciliationByClient = new Map<string, Reconciliation>();
  private readonly kpFiles = new Map<string, KpFile>();
  private readonly journal: SendEntry[] = [];
  private sendSeq = 0;

  constructor() {
    this.base = buildCompanyBase(RAW_SIGHTINGS, NOMENCLATURE);
    this.cards = this.base.cards;
    for (const card of this.cards) {
      this.factsByClient.set(card.id, extractFacts(COMMUNICATIONS, card, NOMENCLATURE));
      this.reconciliationByClient.set(card.id, reconcileClient(card, DEMO_DATE));
    }
  }

  private getCard(id: string): CompanyCard {
    const card = this.cards.find((item) => item.id === id);
    if (!card) throw new AppError(404, `Клиент ${id} не найден`);
    return card;
  }

  private requireClientGroup(card: CompanyCard, raw: unknown): ProductGroupId {
    if (typeof raw !== "string" || !isProductGroupId(raw)) {
      throw new AppError(400, "Укажите корректную товарную группу (groupId)");
    }
    if (!card.productGroups.includes(raw)) {
      throw new AppError(400, `У клиента «${card.name}» нет товарной группы «${getProductGroup(raw).name}»`);
    }
    return raw;
  }

  private kpMetasForClient(clientId: string): KpMeta[] {
    return [...this.kpFiles.values()]
      .map((file) => file.meta)
      .filter((meta) => meta.clientId === clientId)
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  }

  getState(): StateView {
    const clients: ClientSummary[] = this.cards.map((card) => {
      const reconciliation = this.reconciliationByClient.get(card.id)!;
      return {
        id: card.id,
        name: card.name,
        country: card.country,
        regions: card.regions,
        channel: card.channel,
        productGroups: card.productGroups,
        scenario: reconciliation.status,
        primaryEmail: primaryValidEmail(card),
        factsCount: this.factsByClient.get(card.id)?.length ?? 0,
        documentsCount: reconciliation.documents.length,
      };
    });
    const byScenario = (status: ReconciliationStatus) => clients.filter((client) => client.scenario === status).length;
    return {
      demoDate: DEMO_DATE,
      clients,
      summary: {
        totalClients: clients.length,
        in1cWithSales: byScenario("in_1c_with_sales"),
        in1cNoSales: byScenario("in_1c_no_sales"),
        notIn1c: byScenario("not_in_1c"),
        kpFiles: this.kpFiles.size,
        sentTotal: this.journal.length,
      },
      journal: [...this.journal],
    };
  }

  getClientDetail(id: string, groupRaw?: string | null): ClientDetailView {
    const card = this.getCard(id);
    const reconciliation = this.reconciliationByClient.get(card.id)!;
    const facts = this.factsByClient.get(card.id) ?? [];

    let selectedGroup: ProductGroupId | null;
    if (groupRaw === undefined || groupRaw === null || groupRaw === "") {
      selectedGroup = card.productGroups[0] ?? null;
    } else {
      selectedGroup = this.requireClientGroup(card, groupRaw);
    }

    const positions = selectedGroup
      ? buildKpPositions(card, selectedGroup, this.base, reconciliation, this.config)
      : [];
    const group = selectedGroup ? getProductGroup(selectedGroup) : null;
    const generatedKps = this.kpMetasForClient(card.id);
    const latestKpForGroup = generatedKps.find((meta) => meta.groupId === selectedGroup) ?? null;
    const letterDraft = group
      ? buildLetterDraft({
          card,
          scenario: reconciliation.status,
          group,
          positions,
          facts,
          kpFileName: latestKpForGroup?.fileName ?? null,
        })
      : null;

    return {
      client: card,
      scenario: reconciliation.status,
      reconciliation,
      facts,
      groups: card.productGroups.map((groupId) => getProductGroup(groupId)),
      selectedGroup,
      positions,
      letterDraft,
      generatedKps,
      journal: this.journal.filter((entry) => entry.clientId === card.id),
    };
  }

  async generateKp(clientId: string, input: Record<string, unknown>): Promise<KpMeta> {
    const card = this.getCard(clientId);
    const groupId = this.requireClientGroup(card, input.groupId);
    const reconciliation = this.reconciliationByClient.get(card.id)!;
    const positions = buildKpPositions(card, groupId, this.base, reconciliation, this.config);
    if (positions.length === 0) {
      throw new AppError(409, "Нет позиций для КП по выбранной товарной группе");
    }
    const file = await generateKpFile({ card, groupId, positions, demoDate: DEMO_DATE });
    this.kpFiles.set(file.meta.fileName, file);
    return file.meta;
  }

  getKpFile(fileName: string): KpFile {
    const file = this.kpFiles.get(fileName);
    if (!file) throw new AppError(404, `Файл КП ${fileName} не найден`);
    return file;
  }

  send(clientId: string, input: Record<string, unknown>): SendEntry {
    const card = this.getCard(clientId);
    const to = typeof input.to === "string" ? input.to.trim() : "";
    if (!isValidEmail(to)) throw new AppError(400, "Укажите корректный email получателя");
    const subject = typeof input.subject === "string" ? input.subject.trim() : "";
    if (subject.length === 0) throw new AppError(400, "Укажите тему письма");
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (body.length === 0) throw new AppError(400, "Укажите текст письма");
    const groupId = this.requireClientGroup(card, input.groupId);

    const kp = this.kpMetasForClient(card.id).find((meta) => meta.groupId === groupId);
    if (!kp) {
      throw new AppError(409, "Сначала сформируйте Excel-КП для выбранной товарной группы");
    }

    this.sendSeq += 1;
    const entry: SendEntry = {
      id: `send-${String(this.sendSeq).padStart(3, "0")}`,
      clientId: card.id,
      clientName: card.name,
      groupId,
      groupName: getProductGroup(groupId).name,
      to,
      subject,
      body,
      kpFileName: kp.fileName,
      sentAt: new Date().toISOString(),
      status: SEND_STATUS,
    };
    this.journal.unshift(entry);
    return entry;
  }
}
