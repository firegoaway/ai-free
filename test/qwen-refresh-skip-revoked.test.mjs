import { test } from "node:test";
import assert from "node:assert/strict";

// Инцидент 01.12: пул из 24 суточных трупов. На КАЖДОГО при запросе:
// auth-reload воркера (15с) → «SPA-refresh не выдал JWT» → QwenAuthNavError
// → silent-refreshClient (ещё 25с, снова труп) → «rotation» → следующий труп.
// Итог: минуты ожидания и 3-4 консольные ошибки на запрос (Streaming Error).
// Фикс: QwenAuthNavError = сессия отозвана сервером, refresh доказанно
// невозможен (SPA уже не сминтил при live reload) — refreshClient пропускается,
// сразу account-ротация.

const { makeQwenAccountRefreshClient } = await import("../api/openai-handler.mjs");

test("refreshClient: QwenAuthNavError НЕ дёргает refreshFromProfile (сессия отозвана — refresh бесполезен)", async () => {
  let refreshCalled = 0;
  const refreshClient = makeQwenAccountRefreshClient("acc_1", {
    refreshFromProfile: async () => {
      refreshCalled += 1;
      return { token: "x", cookies: [] };
    },
  });
  const navError = new Error("Qwen fetch: сессия отозвана (SPA ушёл на страницу входа) — аккаунт требует перелогина");
  navError.isQwenAuthNavError = true;
  navError.isAuthError = true;

  await assert.rejects(
    () => refreshClient(navError),
    (err) => err === navError, // исходная ошибка пробрасывается БЕЗ попытки refresh
  );
  assert.equal(refreshCalled, 0, "refreshFromProfile не должен вызываться для отозванной сессии");
});

test("refreshClient: обычный auth-сбой (не revoked) по-прежнему пробует silent refresh", async () => {
  let refreshCalled = 0;
  const refreshClient = makeQwenAccountRefreshClient("acc_2", {
    refreshFromProfile: async () => {
      refreshCalled += 1;
      return { token: "fresh.jwt.sig", cookies: [] };
    },
  });
  const err401 = new Error("Qwen completion failed: HTTP 401: token expired");
  err401.isAuthError = true;
  const client = await refreshClient(err401);
  assert.equal(refreshCalled, 1);
  assert.ok(client, "клиент пересоздан после успешного refresh");
});
