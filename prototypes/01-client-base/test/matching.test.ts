import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchProductText, normalizeText } from "../../shared/src/matching.ts";
import { NOMENCLATURE } from "../../shared/src/demo-data.ts";

describe("матчинг товаров", () => {
  it("нормализует текст и размеры", () => {
    assert.equal(normalizeText("Коврик 40Х60"), "коврик 40x60");
    assert.equal(normalizeText("Ватрушка  90  СМ"), "ватрушка 90 см");
    assert.equal(normalizeText("Капсулы 30 шт."), "капсулы 30 шт");
  });

  const autoCases: [string, string][] = [
    ["Коврик войлочный для бани 40х60", "KB-01"],
    ["Эфирное масло пихты 15 мл", "EM-01"],
    ["Коврик придверный резиновый 60х90", "KB-02"],
    ["Ватрушка надувная 90 см", "TB-090"],
    ["Тюбинг 110 см", "TB-110"],
    ["Ледянка пластиковая", "LD-01"],
    ["Капсулы для стирки 30 шт", "KP-01"],
    ["Подгузники для взрослых размер L 10 шт", "PD-01"],
    ["Масло пихты 15 мл", "EM-01"],
    ["Вешалки плечики 5 шт", "VSH-01"],
    ["Ватрушка 90 см", "TB-090"],
    ["Подгузники для взрослых 10 шт", "PD-01"],
    ["Снегокат детский", "LD-01"],
  ];

  for (const [text, expected] of autoCases) {
    it(`авто-совпадение: ${text} -> ${expected}`, () => {
      const result = matchProductText(text, NOMENCLATURE);
      assert.equal(result.status, "auto");
      assert.equal(result.topCandidateId, expected);
      assert.ok(result.confidence >= 0.75, `уверенность ${result.confidence}`);
      assert.ok(result.evidence.length > 0, "нет признаков совпадения");
    });
  }

  const reviewCases: [string, string, number][] = [
    ["Коврик 60х90", "KB-02", 0.55],
    ["Коврик для бани", "KB-01", 0.5],
    ["Тюбинг надувной", "TB-090", 0.5],
    ["Капсулы 30 шт", "KP-01", 0.6],
  ];

  for (const [text, expected, confidence] of reviewCases) {
    it(`ручная проверка: ${text} -> ${expected}`, () => {
      const result = matchProductText(text, NOMENCLATURE);
      assert.equal(result.status, "review");
      assert.equal(result.topCandidateId, expected);
      assert.ok(Math.abs(result.confidence - confidence) < 1e-9, `ожидалось ${confidence}, получено ${result.confidence}`);
    });
  }

  it("без совпадения: Коврик для йоги", () => {
    const result = matchProductText("Коврик для йоги", NOMENCLATURE);
    assert.equal(result.status, "unmatched");
    assert.equal(result.topCandidateId, null);
    assert.ok(result.confidence < 0.5);
  });

  it("для Тюбинга надувного показывает обоих кандидатов", () => {
    const result = matchProductText("Тюбинг надувной", NOMENCLATURE);
    const ids = result.candidates.map((c) => c.itemId);
    assert.ok(ids.includes("TB-090"));
    assert.ok(ids.includes("TB-110"));
    assert.equal(result.candidates[0]?.confidence, result.candidates[1]?.confidence);
  });

  it("сортирует кандидатов по уверенности и хранит признаки", () => {
    const result = matchProductText("Коврик придверный резиновый 60х90", NOMENCLATURE);
    assert.equal(result.topCandidateId, "KB-02");
    assert.deepEqual(result.evidence.sort(), ["60x90", "коврик", "придверн", "резинов"].sort());
    const scores = result.candidates.map((c) => c.confidence);
    assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
    assert.ok(!result.candidates.some((c) => c.itemId === "KB-01"));
  });
});
