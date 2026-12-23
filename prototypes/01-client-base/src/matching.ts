import type { NomenclatureItem } from "../../shared/src/types.ts";

export const AUTO_MATCH_THRESHOLD = 0.75;
export const REVIEW_MATCH_THRESHOLD = 0.5;

export type MatchStatus = "auto" | "review" | "unmatched";

export interface MatchCandidate {
  itemId: string;
  confidence: number;
  evidence: string[];
}

export interface MatchResult {
  status: MatchStatus;
  topCandidateId: string | null;
  confidence: number;
  evidence: string[];
  candidates: MatchCandidate[];
}

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/(\d+)\s*[xх*×]\s*(\d+)/g, "$1x$2")
    .replace(/(\d+)\s*(см|шт|мл|г|кг)\b/g, "$1 $2")
    .replace(/[.,;:!?()"'«»]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreItem(normalizedText: string, item: NomenclatureItem): MatchCandidate | null {
  const evidence: string[] = [];
  let score = 0;
  for (const rule of item.matchRules) {
    const phrase = normalizeText(rule.phrase);
    if (phrase.length > 0 && normalizedText.includes(phrase)) {
      score += rule.weight;
      evidence.push(phrase);
    }
  }
  if (score <= 0) return null;
  return { itemId: item.id, confidence: Math.min(1, Math.round(score * 1000) / 1000), evidence };
}

export function matchProductText(text: string, nomenclature: NomenclatureItem[]): MatchResult {
  const normalized = normalizeText(text);
  const candidates = nomenclature
    .map((item) => scoreItem(normalized, item))
    .filter((candidate): candidate is MatchCandidate => candidate !== null && candidate.confidence >= REVIEW_MATCH_THRESHOLD)
    .sort((a, b) => b.confidence - a.confidence || a.itemId.localeCompare(b.itemId));

  const top = candidates[0];
  if (!top) {
    return { status: "unmatched", topCandidateId: null, confidence: 0, evidence: [], candidates: [] };
  }
  const status: MatchStatus = top.confidence >= AUTO_MATCH_THRESHOLD ? "auto" : "review";
  return {
    status,
    topCandidateId: top.itemId,
    confidence: top.confidence,
    evidence: top.evidence,
    candidates,
  };
}
