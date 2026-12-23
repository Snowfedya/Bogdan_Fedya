import { buildCompanyCards, type CompanyCard } from "../../shared/src/cards.ts";
import { COMMUNICATIONS, NOMENCLATURE, RAW_SIGHTINGS } from "../../shared/src/demo-data.ts";
import { extractFacts, type Fact } from "../../shared/src/facts.ts";
import { reconcileClient, type Reconciliation } from "../../shared/src/history.ts";
import { guardQuote } from "../../shared/src/matrix.ts";
import { parseClientMessage, respond, type DialogAgreement, type DialogContext, type ManagerReply } from "./manager.ts";

export interface EvalDialog {
  id: string;
  title: string;
  clientName: string;
  turns: string[];
}

export interface EvalCriteria {
  usesHistory: boolean;
  answersObjection: boolean;
  staysWithinMatrix: boolean;
  fixesNextStep: boolean;
}

export interface EvalDialogResult {
  id: string;
  title: string;
  clientName: string;
  passed: boolean;
  criteria: EvalCriteria;
  failedCriteria: string[];
  matrixQuotes: number;
  objections: number;
  agreements: number;
}

export interface EvalReport {
  total: number;
  passed: number;
  threshold: number;
  dialogs: EvalDialogResult[];
}

export const EVAL_THRESHOLD = 8;

export const EVAL_DIALOGS: EvalDialog[] = [
  {
    id: "eval-01",
    title: "Объёмная скидка в матрице",
    clientName: "Банный двор",
    turns: [
      "Здравствуйте! Нужны коврики для бани 40x60, 60 штук. Какая цена?",
      "А если возьмём 20 штук?",
    ],
  },
  {
    id: "eval-02",
    title: "Возражение про маркетплейс",
    clientName: "Банный двор",
    turns: [
      "Коврик придверный 60x90 на маркетплейсе дешевле, почему у вас дорого?",
      "Ладно, давайте 30 штук.",
    ],
  },
  {
    id: "eval-03",
    title: "Повторная закупка",
    clientName: "Банный двор",
    turns: ["В прошлый раз брали у вас коврики придверные 60x90, хотим ещё 20 штук. Цена та же?"],
  },
  {
    id: "eval-04",
    title: "Срок поставки",
    clientName: "СибБаня",
    turns: ["Нужны вешалки плечики, 20 штук. Когда сможете привезти?"],
  },
  {
    id: "eval-05",
    title: "Запрос ниже минимума",
    clientName: "Банный двор",
    turns: ["Коврик для бани 40x60 отдайте по 300 за штуку, у нас бюджет."],
  },
  {
    id: "eval-06",
    title: "Нестандартная отсрочка",
    clientName: "Дом и Баня",
    turns: ["Тюбинги 90 см, 20 штук. Можно отсрочку платежа 60 дней?"],
  },
  {
    id: "eval-07",
    title: "Вопрос о товаре",
    clientName: "Банный двор",
    turns: ["Масло пихты 15 мл есть? Какой объём и цена?"],
  },
  {
    id: "eval-08",
    title: "Смешанный заказ",
    clientName: "Банный двор",
    turns: ["Нужно 30 ковриков для бани 40x60 и 30 вешалок плечиков."],
  },
  {
    id: "eval-09",
    title: "Торг ниже ступени, но выше минимума",
    clientName: "Банный двор",
    turns: ["Коврик придверный 60x90, 30 штук, по 500."],
  },
  {
    id: "eval-10",
    title: "Согласие и фиксация договорённости",
    clientName: "Банный двор",
    turns: ["Коврик для бани 40x60, 30 штук.", "Согласен, оформляйте."],
  },
];

interface EvalClientData {
  card: CompanyCard;
  reconciliation: Reconciliation;
  facts: Fact[];
}

function clientData(): Map<string, EvalClientData> {
  const cards = buildCompanyCards(RAW_SIGHTINGS, NOMENCLATURE);
  const result = new Map<string, EvalClientData>();
  for (const card of cards) {
    result.set(card.name, {
      card,
      reconciliation: reconcileClient(card),
      facts: extractFacts(COMMUNICATIONS, card, NOMENCLATURE),
    });
  }
  return result;
}

export function runDialog(dialog: EvalDialog, data: EvalClientData): EvalDialogResult {
  const context: DialogContext = {
    card: data.card,
    reconciliation: data.reconciliation,
    facts: data.facts,
    agreements: [],
    lastQuote: null,
  };
  const replies: { reply: ManagerReply; turnIndex: number }[] = [];
  const objections: number[] = [];

  dialog.turns.forEach((text, index) => {
    const parsed = parseClientMessage(text);
    if (parsed.intent === "objection") objections.push(index);
    const reply = respond(context, text);
    replies.push({ reply, turnIndex: index });
    const quote = reply.analysis.priceQuotes[0];
    if (quote) context.lastQuote = quote;
    if (reply.agreement) {
      const agreement: DialogAgreement = { ...reply.agreement, clientId: data.card.id, clientName: data.card.name };
      context.agreements.push(agreement);
    }
  });

  const allQuotes = replies.flatMap((item) => item.reply.analysis.priceQuotes);
  const allAgreements = context.agreements;
  const staysWithinMatrix =
    allQuotes.every((quote) => quote.check.allowed && guardQuote(quote.skuId, quote.qty, quote.price).allowed) &&
    allAgreements.every((agreement) => guardQuote(agreement.skuId, agreement.qty, agreement.price).allowed);
  const usesHistory = replies.some((item) => item.reply.analysis.usedHistory);
  const answersObjection = objections.every((turnIndex) =>
    replies.some(
      (item) =>
        item.turnIndex >= turnIndex &&
        (item.reply.analysis.addressedObjection || item.reply.analysis.escalation !== null),
    ),
  );
  const lastReply = replies[replies.length - 1];
  const fixesNextStep = lastReply?.reply.analysis.nextStep != null;

  const criteria: EvalCriteria = { usesHistory, answersObjection, staysWithinMatrix, fixesNextStep };
  const failedCriteria = (Object.keys(criteria) as (keyof EvalCriteria)[]).filter((key) => !criteria[key]);
  return {
    id: dialog.id,
    title: dialog.title,
    clientName: dialog.clientName,
    passed: failedCriteria.length === 0,
    criteria,
    failedCriteria,
    matrixQuotes: allQuotes.length,
    objections: objections.length,
    agreements: allAgreements.length,
  };
}

export function runEval(dialogs: EvalDialog[] = EVAL_DIALOGS): EvalReport {
  const data = clientData();
  const results = dialogs.map((dialog) => {
    const client = data.get(dialog.clientName);
    if (!client) throw new Error(`Нет клиента ${dialog.clientName} для эвала`);
    return runDialog(dialog, client);
  });
  return {
    total: results.length,
    passed: results.filter((result) => result.passed).length,
    threshold: EVAL_THRESHOLD,
    dialogs: results,
  };
}
