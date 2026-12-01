import { test } from "node:test";
import assert from "node:assert/strict";

import {
  planDailyReloginOrder,
  shouldStartRelogin,
  RELOGIN_LEAD_MIN,
} from "../scripts/daily-relogin-scheduler.mjs";

// Сессии Qwen живут ~24ч (probe-данные 30.11-01.12: loginAge 1400-1500м —
// все UNAUTHORIZED). Планировщик перелогинивает ДО смерти, последовательно.

test("planDailyReloginOrder: старые логины первыми, limit уважается", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const accounts = [
    { id: "acc_a", savedAtMs: now - 23 * 3600_000 }, // 23ч — почти мёртв
    { id: "acc_b", savedAtMs: now - 2 * 3600_000 },  // 2ч — свежий
    { id: "acc_c", savedAtMs: null },                 // не знаем
    { id: "acc_d", savedAtMs: now - 20 * 3600_000 },  // 20ч
  ];
  const order = planDailyReloginOrder(accounts, { now, limit: 2 });
  assert.deepEqual(order.map((a) => a.id), ["acc_a", "acc_d"]);
});

test("planDailyReloginOrder: null-savedAt в конце (наименьший приоритет)", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const accounts = [
    { id: "acc_x", savedAtMs: null },
    { id: "acc_y", savedAtMs: now - 5 * 3600_000 },
  ];
  const order = planDailyReloginOrder(accounts, { now, limit: 5 });
  assert.deepEqual(order.map((a) => a.id), ["acc_y", "acc_x"]);
});

test("shouldStartRelogin: возраст + lead-окно", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const ageMin = 24 * 60 - 5; // 5 минут до смерти
  // lead = 60мин: за час до смерти уже можно
  assert.equal(shouldStartRelogin({ ageMin, leadMin: RELOGIN_LEAD_MIN }), true);
  assert.equal(shouldStartRelogin({ ageMin: 60, leadMin: RELOGIN_LEAD_MIN }), false); // свежий
  assert.equal(shouldStartRelogin({ ageMin: null, leadMin: RELOGIN_LEAD_MIN }), true); // неизвестный возраст — надо проверить
});
