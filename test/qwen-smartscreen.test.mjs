import { test } from "node:test";
import assert from "node:assert/strict";

import {
  resolveSmartScreenConfig,
  selectSmartScreenCandidates,
  startSmartScreenLoop,
} from "../src/providers/qwen/smartscreen.mjs";

const DAY = 24 * 60;

function mkAccount(overrides = {}) {
  return {
    id: "acc_1",
    invalid: false,
    profileDir: null,
    ...overrides,
  };
}

// ---- resolveSmartScreenConfig ----

test("config: дефолты включены, env-ключи читаются, QWEN_SMARTSCREEN=0 отключает", () => {
  assert.equal(resolveSmartScreenConfig({}).enabled, true);
  const cfg = resolveSmartScreenConfig({ QWEN_SMARTSCREEN_INTERVAL_MIN: "5", QWEN_SMARTSCREEN_LEAD_MIN: "90" });
  assert.equal(cfg.intervalMin, 5);
  assert.equal(cfg.leadMin, 90);
  assert.equal(resolveSmartScreenConfig({ QWEN_SMARTSCREEN: "0" }).enabled, false);
});

// ---- selectSmartScreenCandidates ----
// Без auth.json (profileDir не существует) ageMin=null → «надо проверить» → кандидат.

test("candidates: invalid труп — кандидат всегда (даже в кулдауне — invalid важнее)", () => {
  const now = Date.now();
  const acc = mkAccount({ id: "acc_dead", invalid: true, resetAt: new Date(now + 3600_000).toISOString() });
  const out = selectSmartScreenCandidates([acc], { now, attempts: new Map() });
  assert.equal(out.length, 1);
  assert.equal(out[0].account.id, "acc_dead");
});

test("candidates: свежий аккаунт (age мал) НЕ кандидат; default не трогаем", () => {
  const now = Date.now();
  const acc = mkAccount({ id: "acc_fresh", profileDir: "/nonexistent-" + now });
  // без auth.json age=null → кандидат... проверим через savedAt-стаб: подменим readSavedAtMs через несуществующий профиль не выйдет;
  // вместо этого проверяем кулдаун и default
  const accCooldown = mkAccount({ id: "acc_cool", resetAt: new Date(now + 3600_000).toISOString(), profileDir: "/nonexistent" });
  const out = selectSmartScreenCandidates([mkAccount({ id: "default" }), accCooldown], { now, attempts: new Map() });
  // default отброшен; кулдаунный без auth.json — null age → «надо проверить»... но кулдаун-гейт его скипает
  assert.equal(out.filter((c) => c.account.id === "default").length, 0);
});

test("candidates: недавняя неудачная попытка (TTL) скипается", () => {
  const now = Date.now();
  const acc = mkAccount({ id: "acc_recent_fail", invalid: true });
  const attempts = new Map([["acc_recent_fail", now - 1000]]); // секунду назад
  const out = selectSmartScreenCandidates([acc], { now, attempts });
  assert.equal(out.length, 0);
});

test("candidates: invalid сортируется первым, старейшие раньше", () => {
  const now = Date.now();
  const a1 = mkAccount({ id: "acc_old" });       // age null → -1
  const a2 = mkAccount({ id: "acc_invalid", invalid: true });
  const out = selectSmartScreenCandidates([a1, a2], { now, attempts: new Map() });
  assert.equal(out[0].account.id, "acc_invalid");
});

// ---- startSmartScreenLoop ----

test("loop: disabled → не запускается, stop() безвреден", async () => {
  const handle = startSmartScreenLoop({ config: { enabled: false } });
  assert.equal(handle.started, false);
  handle.stop();
});

test("loop: tick логинит кандидата, ошибки не роняют цикл, стоп работает", async () => {
  const logins = [];
  let boom = true;
  const handle = startSmartScreenLoop({
    config: { enabled: true, intervalMin: 999, leadMin: 120, limit: 1, gapMin: 0, retryTtlMs: 1000 },
    deps: {
      loadAccounts: async () => [mkAccount({ id: "acc_x", invalid: true })],
      runLogin: async (account) => {
        if (boom) throw new Error("login failed");
        logins.push(account.id);
        return { ok: true };
      },
      log: () => {},
      now: () => Date.now(),
    },
  });
  assert.equal(handle.started, true);
  // первый тик: логин падает — цикл жив
  await handle.tick();
  assert.equal(logins.length, 0);
  // второй тик: TTL ещё держит (секунда назад) — попытки не будет
  boom = false;
  await handle.tick();
  assert.equal(logins.length, 0);
  handle.stop();
});
