import { buildCompanyBase, type CompanyCard } from "../../shared/src/cards.ts";
import { COMMUNICATIONS, NOMENCLATURE, PRICE_MATRIX, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { AppError } from "../../shared/src/errors.ts";
import { extractFacts, type Fact } from "../../shared/src/facts.ts";
import { DEMO_DATE, reconcileClient, type Reconciliation, type ReconciliationStatus } from "../../shared/src/history.ts";
import type { PriceMatrixTier } from "../../shared/src/types.ts";
import { runEval, type EvalReport } from "./eval.ts";
import {
  respond,
  type AgreementDraft,
  type DialogAgreement,
  type DialogContext,
  type EscalationDraft,
  type ManagerAnalysis,
  type PriceQuote,
} from "./manager.ts";

export type { AppError };

export interface ChatTurn {
  id: string;
  role: "client" | "manager";
  text: string;
  at: string;
  analysis: ManagerAnalysis | null;
}

export interface AgreementRecord extends AgreementDraft {
  id: string;
  clientId: string;
  clientName: string;
  at: string;
}

export interface EscalationRecord extends EscalationDraft {
  id: string;
  clientId: string;
  clientName: string;
  at: string;
}

export interface MatrixViewRow {
  skuId: string;
  article: string;
  name: string;
  basePrice: number;
  minPrice: number;
  tiers: PriceMatrixTier[];
}

export interface ClientSummary {
  id: string;
  name: string;
  country: CompanyCard["country"];
  regions: string[];
  scenario: ReconciliationStatus;
  factsCount: number;
  agreementsCount: number;
  escalationsCount: number;
  chatTurns: number;
}

export interface StateView {
  demoDate: string;
  clients: ClientSummary[];
  matrix: MatrixViewRow[];
  summary: {
    clients: number;
    agreements: number;
    escalations: number;
    evalPassed: number;
    evalTotal: number;
    evalThreshold: number;
    matrixRows: number;
  };
  agreements: AgreementRecord[];
  escalations: EscalationRecord[];
  evalReport: EvalReport;
}

export interface ClientView {
  client: CompanyCard;
  scenario: ReconciliationStatus;
  reconciliation: Reconciliation;
  facts: Fact[];
  chat: ChatTurn[];
  agreements: AgreementRecord[];
  escalations: EscalationRecord[];
}

export interface ChatResult {
  clientTurn: ChatTurn;
  managerTurn: ChatTurn;
  agreement: AgreementRecord | null;
  escalation: EscalationRecord | null;
}

const MAX_MESSAGE_LENGTH = 2000;

export class AiManagerStore {
  private readonly cards: CompanyCard[];
  private readonly factsByClient = new Map<string, Fact[]>();
  private readonly reconciliationByClient = new Map<string, Reconciliation>();
  private readonly chats = new Map<string, ChatTurn[]>();
  private readonly agreements: AgreementRecord[] = [];
  private readonly escalations: EscalationRecord[] = [];
  private readonly evalReport: EvalReport;
  private turnSeq = 0;
  private agreementSeq = 0;
  private escalationSeq = 0;

  constructor() {
    this.cards = buildCompanyBase(RAW_SIGHTINGS, NOMENCLATURE).cards;
    for (const card of this.cards) {
      this.factsByClient.set(card.id, extractFacts(COMMUNICATIONS, card, NOMENCLATURE));
      this.reconciliationByClient.set(card.id, reconcileClient(card, DEMO_DATE));
      this.chats.set(card.id, []);
    }
    this.evalReport = runEval();
  }

  private getCard(id: string): CompanyCard {
    const card = this.cards.find((item) => item.id === id);
    if (!card) throw new AppError(404, `Клиент ${id} не найден`);
    return card;
  }

  private lastQuote(clientId: string): PriceQuote | null {
    const chat = this.chats.get(clientId) ?? [];
    for (let index = chat.length - 1; index >= 0; index -= 1) {
      const quote = chat[index]?.analysis?.priceQuotes[0];
      if (quote) return quote;
    }
    return null;
  }

  private dialogAgreements(clientId: string): DialogAgreement[] {
    return this.agreements
      .filter((item) => item.clientId === clientId)
      .map((item) => ({
        clientId: item.clientId,
        clientName: item.clientName,
        skuId: item.skuId,
        article: item.article,
        qty: item.qty,
        price: item.price,
      }));
  }

  getState(): StateView {
    const clients: ClientSummary[] = this.cards.map((card) => ({
      id: card.id,
      name: card.name,
      country: card.country,
      regions: card.regions,
      scenario: this.reconciliationByClient.get(card.id)!.status,
      factsCount: this.factsByClient.get(card.id)?.length ?? 0,
      agreementsCount: this.agreements.filter((item) => item.clientId === card.id).length,
      escalationsCount: this.escalations.filter((item) => item.clientId === card.id).length,
      chatTurns: this.chats.get(card.id)?.length ?? 0,
    }));
    const matrix: MatrixViewRow[] = PRICE_MATRIX.map((row) => {
      const item = NOMENCLATURE.find((n) => n.id === row.skuId);
      return {
        skuId: row.skuId,
        article: item?.article ?? row.skuId,
        name: item?.name ?? row.skuId,
        basePrice: row.basePrice,
        minPrice: row.minPrice,
        tiers: row.tiers,
      };
    });
    return {
      demoDate: DEMO_DATE,
      clients,
      matrix,
      summary: {
        clients: clients.length,
        agreements: this.agreements.length,
        escalations: this.escalations.length,
        evalPassed: this.evalReport.passed,
        evalTotal: this.evalReport.total,
        evalThreshold: this.evalReport.threshold,
        matrixRows: matrix.length,
      },
      agreements: [...this.agreements],
      escalations: [...this.escalations],
      evalReport: this.evalReport,
    };
  }

  getClient(id: string): ClientView {
    const card = this.getCard(id);
    return {
      client: card,
      scenario: this.reconciliationByClient.get(card.id)!.status,
      reconciliation: this.reconciliationByClient.get(card.id)!,
      facts: this.factsByClient.get(card.id) ?? [],
      chat: [...(this.chats.get(card.id) ?? [])],
      agreements: this.agreements.filter((item) => item.clientId === card.id),
      escalations: this.escalations.filter((item) => item.clientId === card.id),
    };
  }

  chat(id: string, input: Record<string, unknown>): ChatResult {
    const card = this.getCard(id);
    const raw = input.message;
    if (typeof raw !== "string" || raw.trim().length === 0) {
      throw new AppError(400, "Укажите текст сообщения");
    }
    const message = raw.trim();
    if (message.length > MAX_MESSAGE_LENGTH) {
      throw new AppError(400, `Сообщение длиннее ${MAX_MESSAGE_LENGTH} символов`);
    }

    const context: DialogContext = {
      card,
      reconciliation: this.reconciliationByClient.get(card.id)!,
      facts: this.factsByClient.get(card.id) ?? [],
      agreements: this.dialogAgreements(card.id),
      lastQuote: this.lastQuote(card.id),
    };
    const reply = respond(context, message);
    const at = new Date().toISOString();
    const chat = this.chats.get(card.id)!;

    this.turnSeq += 1;
    const clientTurn: ChatTurn = {
      id: `turn-${String(this.turnSeq).padStart(3, "0")}`,
      role: "client",
      text: message,
      at,
      analysis: null,
    };
    this.turnSeq += 1;
    const managerTurn: ChatTurn = {
      id: `turn-${String(this.turnSeq).padStart(3, "0")}`,
      role: "manager",
      text: reply.text,
      at,
      analysis: reply.analysis,
    };
    chat.push(clientTurn, managerTurn);

    let agreement: AgreementRecord | null = null;
    if (reply.agreement) {
      this.agreementSeq += 1;
      agreement = {
        ...reply.agreement,
        id: `agr-${String(this.agreementSeq).padStart(3, "0")}`,
        clientId: card.id,
        clientName: card.name,
        at,
      };
      this.agreements.push(agreement);
    }

    let escalation: EscalationRecord | null = null;
    if (reply.analysis.escalation) {
      this.escalationSeq += 1;
      escalation = {
        ...reply.analysis.escalation,
        id: `esc-${String(this.escalationSeq).padStart(3, "0")}`,
        clientId: card.id,
        clientName: card.name,
        at,
      };
      this.escalations.push(escalation);
    }

    return { clientTurn, managerTurn, agreement, escalation };
  }

  reset(id: string): { chat: ChatTurn[] } {
    this.getCard(id);
    this.chats.set(id, []);
    return { chat: [] };
  }
}
