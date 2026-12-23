import type { CompanyCard } from "../../shared/src/cards.ts";
import type { CommunicationKind, ProductGroup } from "../../shared/src/types.ts";
import { FACT_TYPE_LABELS, type Fact } from "./facts.ts";
import type { ReconciliationStatus } from "./history.ts";
import type { KpPosition } from "./kp.ts";

const KIND_LABELS: Record<CommunicationKind, string> = {
  email: "email",
  messenger: "мессенджер",
  call: "звонок",
};

export interface LetterDraft {
  to: string;
  subject: string;
  body: string;
  scenario: ReconciliationStatus;
}

export interface BuildLetterParams {
  card: CompanyCard;
  scenario: ReconciliationStatus;
  group: ProductGroup;
  positions: KpPosition[];
  facts: Fact[];
  kpFileName: string | null;
}

export function primaryValidEmail(card: CompanyCard): string | null {
  const primary = card.contacts.find((contact) => contact.primary && contact.valid);
  if (primary) return primary.email;
  return card.contacts.find((contact) => contact.valid)?.email ?? null;
}

function formatPrice(value: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value).replace(/\u00A0/g, " ");
}

function pickQuotes(facts: Fact[], positions: KpPosition[]): Fact[] {
  const skuIds = new Set(positions.map((position) => position.skuId));
  const seenMessages = new Set<string>();
  const picked: Fact[] = [];
  for (const fact of facts) {
    if (!fact.skuIds.some((skuId) => skuIds.has(skuId))) continue;
    if (seenMessages.has(fact.messageId)) continue;
    seenMessages.add(fact.messageId);
    picked.push(fact);
    if (picked.length === 2) break;
  }
  return picked;
}

export function buildLetterDraft(params: BuildLetterParams): LetterDraft {
  const { card, scenario, group, positions, facts, kpFileName } = params;
  const to = primaryValidEmail(card) ?? "";
  const isRepeat = scenario === "in_1c_with_sales";
  const subject = isRepeat
    ? `Повторное предложение: ${group.name} для ${card.name}`
    : `Коммерческое предложение: ${group.name} для ${card.name}`;

  const lines: string[] = ["Здравствуйте!", ""];
  if (isRepeat) {
    lines.push(`Ранее мы уже отгружали вам продукцию и готовы предложить актуальные условия по товарной группе «${group.name}».`);
  } else if (scenario === "in_1c_no_sales") {
    lines.push(`Мы готовы предложить вашей компании товары из группы «${group.name}» на актуальных условиях.`);
  } else {
    lines.push(`Предлагаем вашей компании ознакомиться с коммерческим предложением по товарной группе «${group.name}».`);
  }

  if (positions.length > 0) {
    lines.push("", "В предложение включены позиции:");
    for (const position of positions) {
      lines.push(`— ${position.article} ${position.name}: ${formatPrice(position.price)} ₽/${position.unit}, ${position.availability}`);
    }
  }

  lines.push("");
  if (kpFileName) {
    lines.push(`Коммерческое предложение во вложении: ${kpFileName}.`);
  } else {
    lines.push(`Коммерческое предложение по группе «${group.name}» подготовим отдельным файлом.`);
  }

  const quotes = pickQuotes(facts, positions);
  if (quotes.length > 0) {
    lines.push("", "Из истории общения:");
    for (const quote of quotes) {
      lines.push(`— «${quote.quote}» (${FACT_TYPE_LABELS[quote.type]}, ${KIND_LABELS[quote.kind]}, ${quote.date})`);
    }
  }

  lines.push("", "С уважением,", "Отдел продаж");

  return { to, subject, body: lines.join("\n"), scenario };
}
