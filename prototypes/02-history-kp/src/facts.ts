import type { CompanyCard } from "../../shared/src/cards.ts";
import { matchProductText } from "../../shared/src/matching.ts";
import type { CommunicationKind, CommunicationMessage, NomenclatureItem } from "../../shared/src/types.ts";

export type FactType = "request" | "objection" | "agreement" | "open_question" | "product";

export const FACT_TYPE_LABELS: Record<FactType, string> = {
  request: "запрос",
  objection: "возражение",
  agreement: "договорённость",
  open_question: "открытый вопрос",
  product: "товар",
};

export interface Fact {
  id: string;
  messageId: string;
  type: FactType;
  quote: string;
  kind: CommunicationKind;
  direction: "inbound" | "outbound";
  date: string;
  author: string;
  subject: string | null;
  skuIds: string[];
}

const AGREEMENT_PATTERN = /договорились|отгружаем|отгрузим|счет отправ|счет отправи|зафиксировал|согласовал|подтверждаем/;
const OBJECTION_PATTERN = /у конкурент|дешевле|дорого|скидку|нужна скидка|снизить цен|не устроит/;
const OPEN_QUESTION_PATTERN = /когда|какие условия|возможна ли|есть ли|уточн|подскажите|успеете|срок/;
const REQUEST_PATTERN = /нужн|интерес|хотим|готовы заказ|закуп|заказать|просит прислать|прайс|минимальная цена/;

function simplify(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е");
}

function classify(sentence: string, hasSku: boolean): FactType | null {
  const text = simplify(sentence);
  if (OBJECTION_PATTERN.test(text)) return "objection";
  if (AGREEMENT_PATTERN.test(text)) return "agreement";
  if (REQUEST_PATTERN.test(text)) return "request";
  if (OPEN_QUESTION_PATTERN.test(text)) return "open_question";
  if (hasSku) return "product";
  return null;
}

function splitSentences(text: string): string[] {
  const matches = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  return matches.map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 0);
}

export function extractFacts(
  communications: CommunicationMessage[],
  card: CompanyCard,
  nomenclature: NomenclatureItem[],
): Fact[] {
  const identifier = card.identifier?.value;
  if (!identifier) return [];
  const facts: Fact[] = [];
  for (const message of communications) {
    if (message.clientIdentifier !== identifier) continue;
    splitSentences(message.text).forEach((quote, index) => {
      const match = matchProductText(quote, nomenclature);
      const skuIds = match.status === "auto" && match.topCandidateId ? [match.topCandidateId] : [];
      const type = classify(quote, skuIds.length > 0);
      if (!type) return;
      facts.push({
        id: `${message.id}-${index + 1}`,
        messageId: message.id,
        type,
        quote,
        kind: message.kind,
        direction: message.direction,
        date: message.date,
        author: message.author,
        subject: message.subject ?? null,
        skuIds,
      });
    });
  }
  return facts.sort((a, b) => b.date.localeCompare(a.date));
}
