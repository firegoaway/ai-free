#!/usr/bin/env node
// Профилактический суточный re-login планировщик пула Qwen.
//
// Данные probe (30.11-01.12): сессии Qwen живут ~24ч после логина; сервер
// отзывает refresh-токен («Токен отозван»), access-JWT при этом формально
// жив неделями. Реактивный перелогин по факту 401 = каскад Streaming Error
// (auth-reload 15с + silent-refresh 25с на каждый труп × N слотов).
//
// Планировщик перелогинирует ДО смерти (lead-окно), СТРОГО последовательно
// — один браузер за раз (нагрузка: 1 Chromium ≈ 5 процессов; инцидент
// 30.11 «24 Chromium = зависший комп» НЕ должен повториться).
//
// Запуск: node scripts/daily-relogin-scheduler.mjs [--interval-min 30] [--once]
//   [--limit N] — максимум логинов за прогон (по умолчанию 2)
//   [--min-gap-min 10] — пауза между логинами (анти-RGV587: пакетный
//     re-login с одного IP углубляет риск-флаг; не логиним пачку за раз)
//
// Лог: telemetry/daily-relogin.jsonl

import { readFileSync, appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const RELOGIN_LOG = join(process.cwd(), "telemetry", "daily-relogin.jsonl");

// За сколько минут ДО суточной смерти запускать перелогин.
export const RELOGIN_LEAD_MIN = 60;

// Чистые функции (test/qwen-daily-relogin-scheduler.test.mjs)

/**
 * Порядок перелогинов: старейшие (наиболее близкие к смерти) первыми;
 * unknown-savedAt — последними (низший приоритет, но не исключены).
 */
export function planDailyReloginOrder(accounts, { now = Date.now(), limit = 2 } = {}) {
  const withAge = accounts
    .filter((a) => a && a.id && a.id !== "default")
    .map((a) => {
      const savedAtMs = a.savedAtMs ?? null;
      const ageMin = savedAtMs !== null ? Math.round((now - savedAtMs) / 60_000) : null;
      return { ...a, savedAtMs, ageMin };
    });
  // sort: age null → -1 (последний: неизвестный возраст = низший приоритет),
  // иначе убывание возраста (старейшие первыми)
  withAge.sort((x, y) => {
    const ax = x.ageMin ?? -1;
    const ay = y.ageMin ?? -1;
    if (ax !== ay) return ay - ax;
    return 0;
  });
  return withAge.slice(0, Math.max(0, limit));
}

/**
 * Нужен ли перелогин: возраст входит в lead-окно до 24ч или неизвестен.
 */
export function shouldStartRelogin({ ageMin, leadMin = RELOGIN_LEAD_MIN, sessionLifeMin = 24 * 60 } = {}) {
  if (ageMin === null || ageMin === undefined) return true;
  return ageMin >= sessionLifeMin - leadMin;
}

// ---- Рантайм ----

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

async function appendRecord(rec) {
  mkdirSync(join(process.cwd(), "telemetry"), { recursive: true });
  appendFileSync(RELOGIN_LOG, JSON.stringify(rec) + "\n");
}

async function loadAccountsList() {
  const { loadAccounts } = await import("../src/providers/qwen/account-store.mjs");
  return loadAccounts();
}

function parseArgs(argv) {
  const out = { once: false, intervalMin: 30, limit: 2, minGapMin: 10 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--once") out.once = true;
    else if (argv[i] === "--interval-min") out.intervalMin = Number(argv[++i]) || 30;
    else if (argv[i] === "--limit") out.limit = Number(argv[++i]) || 2;
    else if (argv[i] === "--min-gap-min") out.minGapMin = Number(argv[++i]) || 10;
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runReloginOnce(args, qwenHome) {
  const accounts = await loadAccountsList();
  const withSavedAt = accounts.map((a) => ({ ...a, savedAtMs: readSavedAtForAccount(a, qwenHome) }));
  // кандидаты: вход в lead-окно ИЛИ invalid (труп — срочный логин)
  const candidates = withSavedAt.filter(
    (a) => shouldStartRelogin({ ageMin: a.ageMin ?? null }) || a.invalid === true,
  );
  const plan = planDailyReloginOrder(candidates, { now: Date.now(), limit: args.limit });
  console.log(`[daily-relogin] кандидатов: ${candidates.length}, план (limit=${args.limit}): ${plan.map((a) => a.id + (a.ageMin !== null ? ` (${Math.round(a.ageMin / 60)}ч)` : " (возраст?)")).join(", ")}`);
  if (plan.length === 0) return;

  const { autoLoginQwenAccount } = await import("../src/providers/qwen/auto-login.mjs");
  for (const account of plan) {
    console.log(`[daily-relogin] ${account.id}: логинюсь (age=${account.ageMin !== null ? Math.round(account.ageMin / 60) + "ч" : "?"}, invalid=${Boolean(account.invalid)})…`);
    let ok = false;
    let error = "";
    try {
      // headless; закрывает окно сам (loginQwenAndSave). Нагрузка: 1 браузер.
      await autoLoginQwenAccount(account, { headless: true, log: () => {} });
      ok = true;
    } catch (e) {
      error = String(e?.message || e).slice(0, 200);
      console.warn(`[daily-relogin] ${account.id}: не вышло — ${error}`);
    }
    await appendRecord({ ts: Date.now(), accountId: account.id, ok, error, ageMin: account.ageMin ?? null });
    // анти-RGV587: не логиним пачку — пауза между логинами
    console.log(`[daily-relogin] пауза ${args.minGapMin} мин перед следующим (анти-риск-флаг)`);
    await sleep(args.minGapMin * 60_000);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { QWEN_HOME } = await import("../src/providers/qwen/config.mjs");
  await runReloginOnce(args, QWEN_HOME);
  while (!args.once) {
    console.log(`[daily-relogin] следующий прогон через ${args.intervalMin} мин (Ctrl+C для выхода)`);
    await new Promise((r) => setTimeout(r, args.intervalMin * 60_000));
    await runReloginOnce(args, QWEN_HOME);
  }
}

if (process.argv[1] && process.argv[1].endsWith("daily-relogin-scheduler.mjs")) {
  main().catch((e) => { console.error("[daily-relogin] fatal:", e); process.exit(1); });
}
