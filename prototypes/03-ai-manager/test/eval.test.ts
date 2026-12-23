import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EVAL_DIALOGS, EVAL_THRESHOLD, runEval } from "../src/eval.ts";

describe("эвал 10 диалогов по чек-листу ТЗ", () => {
  const report = runEval();

  it("прогоняет ровно 10 диалогов и набирает проходной балл", () => {
    assert.equal(report.total, 10);
    assert.equal(report.dialogs.length, 10);
    assert.equal(report.threshold, EVAL_THRESHOLD);
    assert.ok(report.passed >= EVAL_THRESHOLD, `набрано ${report.passed}/10`);
  });

  it("ни один названный ИИ ценник не выходит за матрицу", () => {
    for (const dialog of report.dialogs) {
      assert.equal(dialog.criteria.staysWithinMatrix, true, `${dialog.id}: цена вне матрицы`);
      assert.ok(dialog.matrixQuotes > 0, `${dialog.id}: нет названных цен`);
    }
  });

  it("в каждом диалоге использована история и зафиксирован следующий шаг", () => {
    for (const dialog of report.dialogs) {
      assert.equal(dialog.criteria.usesHistory, true, `${dialog.id}: история не использована`);
      assert.equal(dialog.criteria.fixesNextStep, true, `${dialog.id}: нет следующего шага`);
    }
  });

  it("на все возражения отвечено (кроме диалогов без возражений)", () => {
    assert.ok(report.dialogs.some((dialog) => dialog.objections > 0));
    for (const dialog of report.dialogs) {
      assert.equal(dialog.criteria.answersObjection, true, `${dialog.id}: возражение без ответа`);
    }
  });

  it("фиксирует договорённость в диалоге согласия", () => {
    const agreementDialog = report.dialogs.find((dialog) => dialog.id === "eval-10");
    assert.ok(agreementDialog);
    assert.equal(agreementDialog.agreements, 1);
  });

  it("оценка считается прогоном, а не вписана: подмножество диалогов даёт меньший итог", () => {
    const subset = runEval(EVAL_DIALOGS.slice(0, 3));
    assert.equal(subset.total, 3);
    assert.ok(subset.passed <= 3);
  });
});
