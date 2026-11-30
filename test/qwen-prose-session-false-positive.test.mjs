import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isQwenSessionExpiredText, throwIfQwenSessionExpiredFromAssistantText } from "../src/providers/qwen/session-errors.mjs";

// Инцидент 2026-11-29 (вечер): модель в thinking_summary писала прозу про
// «security measures to prevent unauthorized access while leveraging a
// robust backend for session management and billing». throwIfQwenSession-
// ExpiredFromAssistantText прогонял ВЕСЬ текст через isQwenSessionExpiredCode,
// чей regex /unauthorized|session/ матчил слова в ПРОЗЕ модели → успешный
// ответ (стрим дошёл до status:"finished", 128KB контента) был выброшен
// как «🔒 Сессия Qwen устарела». details в ошибке содержал код модели
// («BaseModel: ```tool_calls…») — маркер, что классифицировали прозу.
// Фикс: assistant-текст — всегда проза; auth-классификация допустима только
// на коротких блобах. Длинный текст НИКОГДА не session-expired.
describe("throwIfQwenSessionExpiredFromAssistantText: prose-guard (инцидент 2026-11-29)", () => {
  const longProse = "The setup integrates advanced security measures to prevent unauthorized access while leveraging a robust backend for session management and billing. " + "I recognize that specific project files have been initialized. ".repeat(10);
  it("длинная проза с «unauthorized access» НЕ бросает session-expired", () => {
    let threw = null;
    try { throwIfQwenSessionExpiredFromAssistantText(longProse, "completion (browser)"); } catch (e) { threw = e; }
    assert.equal(threw, null, "проза модели не должна классифицироваться как auth-ошибка");
  });

  it("короткий API-блоб unauthorized — бросает (как раньше)", () => {
    let threw = null;
    try { throwIfQwenSessionExpiredFromAssistantText("unauthorized: 401 Не авторизован", "test"); } catch (e) { threw = e; }
    assert.ok(threw, "короткий auth-блоб остаётся распознаваемым");
  });

  it("короткая строка с unauthorized — бросает (прежняя семантика)", () => {
    let threw = null;
    try { throwIfQwenSessionExpiredFromAssistantText("unauthorized", "test"); } catch (e) { threw = e; }
    assert.ok(threw);
  });

  it("isQwenSessionExpiredText: многострочный код модели с «token»-словами — false", () => {
    const code = "```tool_calls\n[\n  {\"name\": \"write_file\",\n    \"arguments\": {\"content\": \"from fastapi import ... unauthorized access check ...\"}}\n]\n```";
    assert.equal(isQwenSessionExpiredText(code), false, "многострочный блок — проза");
  });
});
