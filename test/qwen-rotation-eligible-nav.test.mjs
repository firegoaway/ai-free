import { test } from "node:test";
import assert from "node:assert/strict";

// Инцидент 01.12 wave 2: «Execution context was destroyed» (страница воркера
// ушла на логин при отозванной сессии, контекст мёртв, тело ответа не пришло)
// улетал клиенту как фатал — запрос умирал ЦЕЛИКОМ, аккаунт не ротировался.
// Трупы не помечались. Тест фиксирует контракт: navigation/transient-ошибки
// ДО первого дельты = eligible для account-switch.

import { isAccountSwitchEligibleError } from "../api/openai-handler.mjs";

test("isAccountSwitchEligibleError: «Execution context was destroyed» — ротация, не смерть запроса", () => {
  const err = new Error("page.evaluate: Execution context was destroyed, most likely because of a navigation.");
  assert.equal(isAccountSwitchEligibleError(err), true);
});

test("isAccountSwitchEligibleError: HTTP 0 __fetch_error__ — ротация", () => {
  const err = new Error("Qwen createChat failed: HTTP 0: __fetch_error__: Error: undefined\npage=https://chat.qwen.ai/\nrequest=/api/v2/chats/new");
  assert.equal(isAccountSwitchEligibleError(err), true);
});

test("isAccountSwitchEligibleError: auth и rate-limit по-прежнему eligible", () => {
  assert.equal(isAccountSwitchEligibleError(new Error("401 unauthorized")), true);
  assert.equal(isAccountSwitchEligibleError(new Error("rate limit exceeded")), true);
});

test("isAccountSwitchEligibleError: прочие ошибки НЕ триггерят ротацию", () => {
  assert.equal(isAccountSwitchEligibleError(new Error("some unknown model error")), false);
});

test("isAccountSwitchEligibleError: QwenAuthNavError — eligible (auth-класс)", () => {
  const err = new Error("Qwen fetch: сессия отозвана — аккаунт требует перелогина");
  err.isQwenAuthNavError = true;
  err.isAuthError = true;
  assert.equal(isAccountSwitchEligibleError(err), true);
});
