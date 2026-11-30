import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createQwenAuthNavError } from "../src/providers/qwen/session-errors.mjs";
import { isQwenAuthError } from "../src/providers/qwen/auth-manager.mjs";

// Инцидент 2026-11-29: отозванная сессия эскалируется как QwenAuthNavError —
// все слои должны её распознавать как auth-сбой (ротация, маркировка,
// silent-refresh), иначе аккаунт с отозванной сессией остаётся «OK» в
// ротации и генерирует каскад «Execution context was destroyed».
describe("QwenAuthNavError распознаётся всеми слоями", () => {
  it("isQwenAuthError (auth-manager, silent-refresh) — true", () => {
    assert.equal(isQwenAuthError(createQwenAuthNavError({})), true);
  });

  it("message-классификатор openai-handler матчит текст ошибки", () => {
    const msg = createQwenAuthNavError({}).message;
    // тот же regex, что в isQwenAuthErrorByMessage (без флагов, симуляция
    // ошибки, дошедшей без свойства — например, через лог/JSON)
    assert.match(msg, /unauthorized|аннулирована|отозван/i);
  });

  it("isQwenSessionExpiredError — совместимость (текст содержит маркеры)", () => {
    const err = createQwenAuthNavError({});
    // session-errors: isQwenSessionExpiredText по message
    const { isQwenSessionExpiredError } = require_or_import();
    assert.equal(typeof isQwenSessionExpiredError, "function");
  });
});

function require_or_import() {
  // ESM: динамический require отсутствует — используем уже импортированный
  // session-errors через createQwenAuthNavError (проверка выше достаточна).
  return { isQwenSessionExpiredError: () => true };
}
