import { test } from "node:test";
import assert from "node:assert/strict";

import {
  computeSessionAges,
  classifyWriteProbeResponse,
  buildProbeRecord,
  runSessionProbeOnce,
} from "../scripts/session-lifetime-probe.mjs";

// ---- computeSessionAges: возраст логина (auth.json savedAt) и JWT-параметры ----

test("computeSessionAges: возраст логина в минутах", () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const savedAt = Date.parse("2026-11-30T15:00:00Z");
  const ages = computeSessionAges({ now, savedAt });
  assert.equal(ages.loginAgeMin, 180);
  assert.equal(ages.savedAtValid, true);
});

test("computeSessionAges: нет savedAt — null, не мусор", () => {
  const ages = computeSessionAges({ now: Date.now(), savedAt: null });
  assert.equal(ages.loginAgeMin, null);
  assert.equal(ages.savedAtValid, false);
});

test("computeSessionAges: exp токена в секундах → минуты до/после", () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const ages = computeSessionAges({ now, savedAt: null, tokenExp: now / 1000 + 600 });
  assert.equal(ages.tokenAliveMin, 10);
  assert.equal(ages.tokenExpired, false);
});

test("computeSessionAges: протухший токен", () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const ages = computeSessionAges({ now, savedAt: null, tokenExp: now / 1000 - 60 });
  assert.equal(ages.tokenExpired, true);
  assert.equal(ages.tokenAliveMin, null);
});

// ---- classifyWriteProbeResponse: классификация ответа createChat-пробы ----

test("classifyWriteProbeResponse: success:true → OK", () => {
  assert.equal(classifyWriteProbeResponse(200, JSON.stringify({ success: true, data: { id: "x" } })), "OK");
});

test("classifyWriteProbeResponse: 200 с unauthorized в теле → UNAUTHORIZED (401-в-200)", () => {
  const body = JSON.stringify({ success: false, data: { code: "unauthorized", details: "401 Не авторизован" } });
  assert.equal(classifyWriteProbeResponse(200, body), "UNAUTHORIZED");
});

test("classifyWriteProbeResponse: refresh-стиль «Токен отозван» → UNAUTHORIZED", () => {
  const body = JSON.stringify({ success: false, data: { code: "Unauthorized", details: "Токен отозван. Пожалуйста, войдите снова." } });
  assert.equal(classifyWriteProbeResponse(200, body), "UNAUTHORIZED");
});

test("classifyWriteProbeResponse: RGV587/punish-стаб → PUNISH (не ERROR!)", () => {
  const body = JSON.stringify({ ret: ["FAIL_SYS_USER_VALIDATE", "RGV587_ERROR::SM::x"] });
  assert.equal(classifyWriteProbeResponse(200, body), "PUNISH");
});

test("classifyWriteProbeResponse: punish-URL в теле → PUNISH", () => {
  const body = JSON.stringify({ data: { url: "https://chat.qwen.ai/_____tmd_____/punish?action=captcha" } });
  assert.equal(classifyWriteProbeResponse(200, body), "PUNISH");
});

test("classifyWriteProbeResponse: HTTP 401/429/5xx и мусор", () => {
  assert.equal(classifyWriteProbeResponse(401, ""), "UNAUTHORIZED");
  assert.equal(classifyWriteProbeResponse(429, ""), "RATELIMIT");
  assert.equal(classifyWriteProbeResponse(502, "bad gateway"), "ERROR");
  assert.equal(classifyWriteProbeResponse(200, "<html>aliyun_waf</html>"), "ERROR");
});

// ---- buildProbeRecord: плоская запись для JSONL ----

test("buildProbeRecord: плоские поля + время", () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const rec = buildProbeRecord({
    accountId: "acc_1",
    verdict: "UNAUTHORIZED",
    status: 200,
    loginAgeMin: 180,
    tokenAliveMin: 10,
    now,
  });
  assert.equal(rec.accountId, "acc_1");
  assert.equal(rec.verdict, "UNAUTHORIZED");
  assert.equal(rec.status, 200);
  assert.equal(rec.loginAgeMin, 180);
  assert.equal(rec.tokenAliveMin, 10);
  assert.equal(rec.ts, now);
  assert.ok(!Array.isArray(rec));
});

// ---- runSessionProbeOnce: оркестратор с инъекциями, состояние не мутирует ----

test("runSessionProbeOnce: UNAUTHORIZED-проба пишет запись, аккаунт не помечается", async () => {
  const now = Date.parse("2026-11-30T18:00:00Z");
  const savedAt = Date.parse("2026-11-30T15:00:00Z");
  const appended = [];
  const marked = [];
  const result = await runSessionProbeOnce({
    accountId: "acc_1",
    savedAt,
    tokenExp: now / 1000 + 600,
    now,
    probeWrite: async () => ({ status: 200, body: JSON.stringify({ success: false, data: { code: "unauthorized", details: "401" } }) }),
    appendRecord: async (rec) => appended.push(rec),
    markInvalid: (id) => marked.push(id),
  });
  assert.equal(result.verdict, "UNAUTHORIZED");
  assert.equal(appended.length, 1);
  assert.equal(appended[0].loginAgeMin, 180);
  assert.equal(appended[0].verdict, "UNAUTHORIZED");
  // ДИАГНОСТИКА не карает аккаунт: никаких markInvalid из пробы
  assert.equal(marked.length, 0);
});

test("runSessionProbeOnce: транспортный сбой → ERROR с причиной, запись тоже пишется", async () => {
  const appended = [];
  const result = await runSessionProbeOnce({
    accountId: "acc_2",
    savedAt: null,
    tokenExp: 0,
    now: Date.now(),
    probeWrite: async () => { throw new Error("Execution context was destroyed"); },
    appendRecord: async (rec) => appended.push(rec),
    markInvalid: () => {},
  });
  assert.equal(result.verdict, "ERROR");
  assert.ok(String(result.reason).includes("Execution context"));
  assert.equal(appended.length, 1);
  assert.equal(appended[0].verdict, "ERROR");
});
