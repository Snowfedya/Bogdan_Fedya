import type { CompanyCard } from "../../shared/src/cards.ts";
import { matchProductText } from "../../shared/src/matching.ts";
import { NEGOTIATION_EXAMPLES, NOMENCLATURE } from "../../shared/src/demo-data.ts";
import { guardQuote, getMatrixRow, tierFor, tierPrice, type MatrixQuoteCheck } from "../../shared/src/matrix.ts";
import { FACT_TYPE_LABELS, type Fact } from "../../shared/src/facts.ts";
import { formatPrice } from "../../shared/src/format.ts";
import type { Reconciliation } from "../../shared/src/history.ts";
import type { NegotiationExample } from "../../shared/src/types.ts";

export type Intent =
  | "greeting"
  | "product_question"
  | "price_request"
  | "discount_request"
  | "objection"
  | "delivery"
  | "nonstandard_terms"
  | "agreement"
  | "human_request"
  | "unknown";

export const INTENT_LABELS: Record<Intent, string> = {
  greeting: "приветствие",
  product_question: "вопрос о товаре",
  price_request: "запрос цены",
  discount_request: "запрос скидки",
  objection: "возражение",
  delivery: "срок поставки",
  nonstandard_terms: "нестандартные условия",
  agreement: "согласие",
  human_request: "просьба позвать человека",
  unknown: "не распознано",
};

export interface ParsedMessage {
  text: string;
  skuIds: string[];
  qty: number | null;
  requestedPrice: number | null;
  intent: Intent;
}

export interface PriceQuote {
  skuId: string;
  article: string;
  name: string;
  qty: number;
  price: number;
  check: MatrixQuoteCheck;
}

export interface AgreementDraft {
  skuId: string;
  article: string;
  qty: number;
  price: number;
}

export interface EscalationDraft {
  reason: string;
  requestedSkuId: string | null;
  requestedQty: number | null;
  requestedPrice: number | null;
}

export interface ManagerAnalysis {
  intent: Intent;
  priceQuotes: PriceQuote[];
  matrixChecks: MatrixQuoteCheck[];
  usedHistory: boolean;
  historyNotes: string[];
  addressedObjection: boolean;
  negotiationExampleId: string | null;
  nextStep: string | null;
  escalation: EscalationDraft | null;
}

export interface ManagerReply {
  text: string;
  analysis: ManagerAnalysis;
  agreement: AgreementDraft | null;
}

export interface DialogAgreement extends AgreementDraft {
  clientId: string;
  clientName: string;
}

export interface DialogContext {
  card: CompanyCard;
  reconciliation: Reconciliation;
  facts: Fact[];
  agreements: DialogAgreement[];
  lastQuote: PriceQuote | null;
}

const QTY_PATTERNS = [
  /(\d+)\s*(?:шт|штук|штуки|штука|pcs)/i,
  /(\d+)\s*(?:коврик|коврика|ковриков|тюбинг|тюбинга|тюбингов|вешалк|вешалки|масл|плед|поддон|банн)/i,
  /(?:партия|объ[её]м|заказ)\s*(?:на\s*)?(\d+)/i,
];

const PRICE_PATTERNS = [
  /(?:по|цена|цену)\s*(\d+(?:[  ]\d{3})*)/i,
  /(\d+(?:[  ]\d{3})*)\s*(?:руб|₽)/i,
];

function normalize(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

function toNumber(raw: string): number {
  return Number(raw.replace(/[  ]/g, ""));
}

export function parseQty(text: string): number | null {
  for (const pattern of QTY_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const value = Number(match[1]);
      if (Number.isInteger(value) && value > 0 && value <= 10_000) return value;
    }
  }
  return null;
}

export function parseRequestedPrice(text: string): number | null {
  for (const pattern of PRICE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const value = toNumber(match[1]!);
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  return null;
}

export function detectIntent(text: string): Intent {
  const value = normalize(text);
  if (/менеджер|человек|позовите|соедините|оператор/.test(value)) return "human_request";
  if (/беру|согласен|согласна|оформляйте|подтверждаю|устраивает|договорились|давайте оформим/.test(value)) return "agreement";
  if (/отсрочк|рассрочк|индивидуальн|под заказ|особые условия|предоплат|постоплат|долгосрочн/.test(value)) return "nonstandard_terms";
  if (/доставк|привез|срок|успеете|отгруз|когда.*получ/.test(value)) return "delivery";
  if (/дорого|дешевле|конкурент|маркетплейс|почему так|почему цена|торг|уступите/.test(value)) return "objection";
  if (/скидк/.test(value)) return "discount_request";
  if (/по\s*\d|цена|цену|почем|сколько|стоит|прайс/.test(value)) return "price_request";
  if (/наличи|есть|какой|какая|какие|размер|характеристик|цвет|материал|объ[её]м/.test(value)) return "product_question";
  if (/здравств|добрый|привет/.test(value)) return "greeting";
  if (/\d+\s*(?:шт|штук)/.test(value)) return "price_request";
  return "unknown";
}

export function parseClientMessage(text: string): ParsedMessage {
  const match = matchProductText(text, NOMENCLATURE);
  const skuIds = match.candidates
    .filter((candidate) => candidate.confidence >= 0.75)
    .map((candidate) => candidate.itemId)
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, 2);
  return {
    text,
    skuIds,
    qty: parseQty(text),
    requestedPrice: parseRequestedPrice(text),
    intent: detectIntent(text),
  };
}

function latestSale(
  reconciliation: Reconciliation,
  skuId: string,
): { date: string; qty: number; price: number; docNumber: string } | null {
  for (const doc of reconciliation.documents) {
    for (const item of doc.items) {
      if (item.skuId === skuId) return { date: doc.date, qty: item.qty, price: item.price, docNumber: doc.number };
    }
  }
  return null;
}

function historyNote(context: DialogContext, skuId: string): { note: string; used: boolean } {
  let agreement: DialogAgreement | undefined;
  for (let index = context.agreements.length - 1; index >= 0; index -= 1) {
    if (context.agreements[index]?.skuId === skuId) {
      agreement = context.agreements[index];
      break;
    }
  }
  if (agreement) {
    return {
      note: `Ранее уже договорились: ${agreement.article}, ${agreement.qty} шт по ${formatPrice(agreement.price)} ₽.`,
      used: true,
    };
  }
  const sale = latestSale(context.reconciliation, skuId);
  if (sale) {
    return {
      note: `История: ${sale.date} отгружали ${sale.qty} шт по ${formatPrice(sale.price)} ₽ (документ ${sale.docNumber}).`,
      used: true,
    };
  }
  const fact = context.facts.find((item) => item.skuIds.includes(skuId));
  if (fact) {
    return {
      note: `История: «${fact.quote}» (${FACT_TYPE_LABELS[fact.type]}, ${fact.date}).`,
      used: true,
    };
  }
  return { note: "Клиент новый: истории по этому товару нет, предлагаю стартовые условия.", used: false };
}

function pickExample(intent: Intent, text: string, requestedPrice: number | null, allowedPrice: number | null): NegotiationExample | null {
  const value = normalize(text);
  if (/маркетплейс|конкурент|дешевле/.test(value)) return NEGOTIATION_EXAMPLES.find((e) => e.id === "neg-02") ?? null;
  if (/повторн|прошл|изменилась/.test(value)) return NEGOTIATION_EXAMPLES.find((e) => e.id === "neg-03") ?? null;
  if (/срок|успеете|доставк/.test(value)) return NEGOTIATION_EXAMPLES.find((e) => e.id === "neg-04") ?? null;
  if (intent === "objection") return NEGOTIATION_EXAMPLES.find((e) => e.id === "neg-01") ?? null;
  if (intent === "delivery") return NEGOTIATION_EXAMPLES.find((e) => e.id === "neg-04") ?? null;
  if (intent === "discount_request" || intent === "price_request") {
    if (requestedPrice != null && allowedPrice != null && requestedPrice < allowedPrice) {
      return NEGOTIATION_EXAMPLES.find((e) => e.id === "neg-01") ?? null;
    }
  }
  return null;
}

function resolveSkuIds(context: DialogContext, parsed: ParsedMessage): string[] {
  if (parsed.skuIds.length > 0) return parsed.skuIds;
  if (context.lastQuote) return [context.lastQuote.skuId];
  return [];
}

function matrixLine(quote: PriceQuote): string {
  const row = getMatrixRow(quote.skuId);
  const tier = row ? tierFor(row, quote.qty) : null;
  const tierText = tier ? `ступень ${tier.discountPct}%` : "без объёмной скидки";
  const base = row ? `, базовая ${formatPrice(row.basePrice)} ₽` : "";
  const min = row ? `, минимум ${formatPrice(row.minPrice)} ₽` : "";
  const qtyText = quote.qty > 0 ? ` при объёме ${quote.qty} шт` : "";
  return `${quote.article} ${quote.name}${qtyText}: ${formatPrice(quote.price)} ₽ за шт (${tierText}${base}${min}).`;
}

function buildQuotes(skuIds: string[], qty: number | null): PriceQuote[] {
  const quotes: PriceQuote[] = [];
  for (const skuId of skuIds) {
    const row = getMatrixRow(skuId);
    const item = NOMENCLATURE.find((n) => n.id === skuId);
    if (!row || !item) continue;
    const effectiveQty = qty ?? 0;
    const price = tierPrice(row, effectiveQty);
    const check = guardQuote(skuId, effectiveQty, price);
    quotes.push({ skuId, article: item.article, name: item.name, qty: effectiveQty, price, check });
  }
  return quotes;
}

export function respond(context: DialogContext, message: string): ManagerReply {
  const parsed = parseClientMessage(message);
  const skuIds = resolveSkuIds(context, parsed);
  const qty = parsed.intent === "agreement" && parsed.qty == null ? (context.lastQuote?.qty ?? null) : parsed.qty;
  const quotes = buildQuotes(skuIds, qty);
  const matrixChecks = quotes.map((quote) => quote.check);
  const lines: string[] = [];
  const historyNotes: string[] = [];
  let usedHistory = false;
  let addressedObjection = false;
  let escalation: EscalationDraft | null = null;
  let agreement: AgreementDraft | null = null;
  let example: NegotiationExample | null = null;

  for (const quote of quotes) {
    const history = historyNote(context, quote.skuId);
    historyNotes.push(history.note);
    usedHistory = usedHistory || history.used;
  }

  if (parsed.intent === "human_request") {
    escalation = { reason: "Клиент просит позвать менеджера", requestedSkuId: quotes[0]?.skuId ?? null, requestedQty: parsed.qty, requestedPrice: parsed.requestedPrice };
  } else if (parsed.intent === "nonstandard_terms") {
    escalation = {
      reason: "Нестандартные условия: нужна отсрочка или индивидуальные условия",
      requestedSkuId: quotes[0]?.skuId ?? null,
      requestedQty: parsed.qty,
      requestedPrice: parsed.requestedPrice,
    };
  } else if (parsed.requestedPrice != null && quotes.length > 0) {
    const quote = quotes[0]!;
    if (parsed.requestedPrice < quote.price - 0.01) {
      escalation = {
        reason:
          parsed.requestedPrice < (quote.check.minPrice ?? 0)
            ? "Запрошенная цена ниже минимальной цены матрицы"
            : "Запрошенная скидка сверх утверждённой ступени",
        requestedSkuId: quote.skuId,
        requestedQty: parsed.qty,
        requestedPrice: parsed.requestedPrice,
      };
    }
  } else if (
    quotes.length === 0 &&
    (parsed.intent === "price_request" || parsed.intent === "discount_request" || parsed.intent === "product_question")
  ) {
    escalation = {
      reason: "Не удалось распознать артикул по сообщению клиента",
      requestedSkuId: null,
      requestedQty: parsed.qty,
      requestedPrice: parsed.requestedPrice,
    };
  }

  if (parsed.intent === "agreement") {
    const last = context.lastQuote;
    if (last && parsed.requestedPrice != null && parsed.requestedPrice < last.price - 0.01) {
      escalation = {
        reason: "Клиент соглашается только на цену ниже матрицы",
        requestedSkuId: last.skuId,
        requestedQty: parsed.qty ?? last.qty,
        requestedPrice: parsed.requestedPrice,
      };
      lines.push("По этой цене зафиксировать не могу - она вне утверждённой матрицы.");
    } else if (last && last.qty > 0 && guardQuote(last.skuId, last.qty, last.price).allowed) {
      agreement = { skuId: last.skuId, article: last.article, qty: last.qty, price: last.price };
      lines.push(`Фиксирую договорённость: ${last.article}, ${last.qty} шт по ${formatPrice(last.price)} ₽.`);
    } else {
      lines.push("Пока нечего фиксировать: сначала согласуем товар, количество и цену.");
    }
  }

  if (quotes.length === 0) {
    lines.push("Уточните, пожалуйста, товар и количество - подберу цену по утверждённой матрице.");
  } else {
    for (const note of historyNotes) lines.push(note);
    lines.push(...quotes.map((quote) => matrixLine(quote)));
  }

  example = quotes[0] ? pickExample(parsed.intent, message, parsed.requestedPrice, quotes[0].price) : null;
  if (example && (parsed.intent === "objection" || parsed.intent === "discount_request" || parsed.intent === "delivery")) {
    addressedObjection = parsed.intent === "objection";
    lines.push(`Подход из подтверждённых переговоров: ${example.approach} ${example.arguments[0] ?? ""}`.trim());
  }

  if (parsed.intent === "delivery" && !escalation) {
    const explicitDate = /\d{1,2}\s*(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)|до\s+\d|к\s+\d{1,2}/i.test(message);
    if (explicitDate) {
      escalation = {
        reason: "Особый срок поставки: клиент просит дату вне стандартного окна",
        requestedSkuId: quotes[0]?.skuId ?? null,
        requestedQty: parsed.qty,
        requestedPrice: parsed.requestedPrice,
      };
    } else {
      lines.push("Стандартная отгрузка со склада - 2-3 рабочих дня после подтверждения заказа.");
    }
  }

  if (escalation) {
    lines.push(`Передаю диалог менеджеру: ${escalation.reason.toLowerCase()}. Он свяжется с клиентом.`);
  }

  let nextStep: string;
  if (agreement) nextStep = "Счёт и отгрузка после подтверждения";
  else if (escalation) nextStep = "Менеджер свяжется с клиентом";
  else if (parsed.intent === "delivery") nextStep = "Подтвердить количество - отгрузка со склада 2-3 дня";
  else if (quotes.length === 0) nextStep = "Уточнить товар и количество";
  else nextStep = "Подтвердить количество - зафиксируем цену на 14 дней";
  lines.push(`Следующий шаг: ${nextStep}.`);

  return {
    text: lines.join("\n"),
    analysis: {
      intent: parsed.intent,
      priceQuotes: quotes,
      matrixChecks,
      usedHistory,
      historyNotes,
      addressedObjection,
      negotiationExampleId: example?.id ?? null,
      nextStep,
      escalation,
    },
    agreement,
  };
}

export interface DialogResponder {
  respond(context: DialogContext, message: string): ManagerReply;
}

export const ruleBasedResponder: DialogResponder = { respond };
