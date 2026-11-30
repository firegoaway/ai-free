#!/usr/bin/env node
// ДИАГНОСТИЧЕСКИЙ write-проб сессий Qwen (инцидент 2026-11-29/30).
//
// Проблема: health-check читает GET /chats (чтения живы даже у отозванных
// сессий), а падает createChat (запись). Сервер отзывает refresh-токены
// («Токен отозван. Пожалуйста, войдите снова.») при формально живом
// access-JWT. Нужно накопить данные: КАК ДОЛГО живёт сессия после логина,
// как часто Baxia-punish, у каких слотов write живой.
//
// ВАЖНО: это ЧИСТАЯ ДИАГНОСТИКА — проба НИКОГДА не меняет состояние слотов
// (никаких invalid/resetAt): цель — собрать статистику, а не карать аккаунты.
//
// Запуск: node scripts/session-lifetime-probe.mjs [--accounts acc_1,acc_2]
//   [--interval-min 60] [--once] [--limit N]
// Лог: telemetry/session-probe.jsonl (append, по записи на аккаунт на прогон).
//
// Write-проба повторяет РЕАЛЬНЫЙ путь createChat из client.mjs (POST
// /api/v2/chats/new через прокси-воркер, SPA-минт, подписанный fetch) —
// не изобретаем транспорт, чтобы данные соответствовали продакшен-пути.

import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const PROBE_LOG = join(process.cwd(), "telemetry", "session-probe.jsonl");
const CHATS_NEW_URL = "https://chat.qwen.ai/api/v2/chats/new";

// ---- Чистые функции (тестируются в test/qwen-session-lifetime-probe.test.mjs) ----

/**
 * Возрасты сессии. savedAt — из browser-profile-acc_N/auth.json (момент
 * логина/refresh, пишется при каждом логине и тихом refresh).
 * tokenExp — exp access-JWT из слота (секунды, epoch).
 */
export function computeSessionAges({ now = Date.now(), savedAt = null, tokenExp = 0 } = {}) {
  const savedAtValid = savedAt !== null && savedAt !== undefined && Number.isFinite(Number(savedAt));
  const loginAgeMin = savedAtValid ? Math.round((now - Number(savedAt)) / 60000) : null;
  const tokenExpired = tokenExp > 0 && tokenExp * 1000 <= now;
  const tokenAliveMin = tokenExpired ? null : (tokenExp > 0 ? Math.round((tokenExp - now / 1000) / 60) : null);
  return { loginAgeMin: Number.isFinite(loginAgeMin) ? loginAgeMin : null, tokenAliveMin, tokenExpired, savedAtValid };
}

/**
 * Классификация ответа write-пробы (createChat). Учитывает специфику Qwen:
 * - 200 с error-телом внутри — стандартный конверт (401-в-200);
 * - RGV587/_____tmd_____/punish — антибот-стаб, ОТДЕЛЬНО от ERROR, потому что
 *   у них разная семантика (не «сессия умерла», а «частота запросов»);
 * - не-JSON (WAF-HTML, пусто) — ERROR, валидность не подтверждена.
 */
export function classifyWriteProbeResponse(status, bodyText) {
  if (status === 401 || status === 403) return "UNAUTHORIZED";
  if (status === 429) return "RATELIMIT";
  if (status >= 500) return "ERROR";
  const text = String(bodyText || "");
  if (/(RGV587|FAIL_SYS_USER_VALIDATE|_____tmd_____|\/punish\b)/i.test(text)) return "PUNISH";
  let json = null;
  try { json = JSON.parse(text); } catch { return "ERROR"; }
  if (json?.success === true) return "OK";
  const code = String(json?.data?.code ?? json?.code ?? "");
  const details = String(json?.data?.details ?? json?.details ?? "");
  // «Токен отозван. Пожалуйста, войдите снова.» — отозванная сессия
  if (/unauthorized|forbidden|not.?logged|войдите снова|отозван/i.test(`${code} ${details}`)) {
    return "UNAUTHORIZED";
  }
  if (/rate.?limit|дневной лимит/i.test(`${code} ${details}`)) return "RATELIMIT";
  return "ERROR";
}

/** Плоская JSONL-запись: одноуровневая, легко грепается/агрегируется. */
export function buildProbeRecord({ accountId, verdict, status, loginAgeMin, tokenAliveMin, reason = "", now = Date.now() } = {}) {
  return {
    ts: now,
    accountId,
    verdict,
    status: status ?? 0,
    loginAgeMin: loginAgeMin ?? null,
    tokenAliveMin: tokenAliveMin ?? null,
    reason: String(reason || "").slice(0, 200),
  };
}

/**
 * Оркестратор одной пробы с инъекциями. НЕ мутирует аккаунт-стор:
 * диагностика не карает слоты. probeWrite: async () => {status, body}.
 */
export async function runSessionProbeOnce({ accountId, savedAt = null, tokenExp = 0, now = Date.now(), probeWrite, appendRecord, markInvalid } = {}) {
  if (typeof probeWrite !== "function") throw new TypeError("probeWrite required");
  const ages = computeSessionAges({ now, savedAt, tokenExp });
  let record;
  try {
    const res = await probeWrite();
    const verdict = classifyWriteProbeResponse(res.status, res.body);
    record = buildProbeRecord({ accountId, verdict, status: res.status, ...ages, now });
  } catch (error) {
    record = buildProbeRecord({ accountId, verdict: "ERROR", status: 0, ...ages, reason: error?.message || String(error), now });
  }
  if (typeof appendRecord === "function") await appendRecord(record);
  // markInvalid НЕ вызываем — см. шапку: проба не карает слоты
  return record;
}

// ---- Продакшен-интеграция (только при запуске скриптом) ----

function tokenExpOf(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
    return Number(payload?.exp) || 0;
  } catch {
    return 0;
  }
}

function readSavedAtForAccount(account, qwenHome) {
  try {
    const dir = account.profileDir || join(qwenHome, `browser-profile-${account.id}`);
    const authFile = join(dir, "auth.json");
    if (!existsSync(authFile)) return null;
    const parsed = JSON.parse(readFileSync(authFile, "utf8"));
    return parsed?.savedAt ? Date.parse(parsed.savedAt) : null;
  } catch {
    return null;
  }
}

async function probeWriteViaProxy(accountId) {
  const { getQwenBrowserProxy } = await import("../src/providers/qwen/browser-proxy.mjs");
  const proxy = await getQwenBrowserProxy({ accountId });
  if (proxy?.waitForLiveToken) {
    // ждём SPA-минт как health-check (иначе проба бьёт протухшим Bearer)
    await proxy.waitForLiveToken({ waitMs: 15_000 }).catch(() => null);
  }
  const result = await proxy.proxyFetch({
    url: CHATS_NEW_URL,
    body: JSON.stringify({
      title: "session probe",
      models: [process.env.QWEN_PROBE_MODEL || "qwen3-max"],
      chat_mode: "normal",
      chat_type: "t2t",
      timestamp: Date.now(),
      project_id: "",
    }),
    chatId: null,
    timeoutMs: 30_000,
    streamIdleTimeoutMs: 5_000,
    maxAttempts: 1,
  });
  return { status: result.status, body: result.text };
}

async function appendRecordToLog(rec) {
  mkdirSync(join(process.cwd(), "telemetry"), { recursive: true });
  appendFileSync(PROBE_LOG, JSON.stringify(rec) + "\n");
}

async function loadAccountsList() {
  const { loadAccounts } = await import("../src/providers/qwen/account-store.mjs");
  return loadAccounts();
}

function parseArgs(argv) {
  const out = { once: false, intervalMin: 60, limit: 0, accounts: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--once") out.once = true;
    else if (argv[i] === "--interval-min") out.intervalMin = Number(argv[++i]) || 60;
    else if (argv[i] === "--limit") out.limit = Number(argv[++i]) || 0;
    else if (argv[i] === "--accounts") out.accounts = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
  }
  return out;
}

async function probeAllOnce(args, qwenHome) {
  const accounts = await loadAccountsList();
  const selected = args.accounts.length
    ? accounts.filter((a) => args.accounts.some((p) => a.id.includes(p) || (a.label || "").includes(p)))
    : accounts;
  console.log(`[session-probe] проба ${selected.length} аккаунтов → ${PROBE_LOG}`);
  for (const account of selected) {
    if (args.limit && args.limit <= 0) break;
    if (args.limit) args.limit--;
    const savedAt = readSavedAtForAccount(account, qwenHome);
    const tokenExp = tokenExpOf(account.token);
    const rec = await runSessionProbeOnce({
      accountId: account.id,
      savedAt,
      tokenExp,
      probeWrite: () => probeWriteViaProxy(account.id),
      appendRecord: appendRecordToLog,
    });
    const ages = rec.loginAgeMin !== null ? `loginAge=${rec.loginAgeMin}m` : "loginAge=?";
    console.log(`  ${account.id} | ${rec.verdict} | ${ages} | tokenAlive=${rec.tokenAliveMin !== null ? Math.round(rec.tokenAliveMin) + "m" : "?"} | ${rec.reason || ""}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const qwenHome = (await import("../src/providers/qwen/config.mjs")).QWEN_HOME;
  await probeAllOnce(args, qwenHome);
  while (!args.once) {
    console.log(`[session-probe] следующий прогон через ${args.intervalMin} мин (Ctrl+C для выхода)`);
    await new Promise((r) => setTimeout(r, args.intervalMin * 60_000));
    await probeAllOnce(args, qwenHome);
  }
}

if (process.argv[1] && process.argv[1].endsWith("session-lifetime-probe.mjs")) {
  main().catch((e) => { console.error("[session-probe] fatal:", e); process.exit(1); });
}
