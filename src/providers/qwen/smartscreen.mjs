// Фоновый smartscreen-перелогин пула Qwen ВНУТРИ сервера.
//
// Контекст (probe 30.11-01.12): сессии живут ~24ч; сервер отзывает
// refresh-токен, access-JWT при этом формально «жив». Реактивный перелогин
// по 401 = каскад Streaming Error. Планировщик держит пул свежим заранее:
// перелогинивает аккаунты ДО суточной смерти (lead-окно), НЕ мешая работе —
// ротация продолжается на других слотах, логин идёт в фоне.
//
// Нагрузка: строго последовательно, один headless-браузер за раз, пауза
// между логинами (анти-RGV587: пачка логинов с одного IP углубляет
// риск-флаг) — инцидент 30.11 «24 Chromium = зависший комп» не повторится.
//
// Ключевая деталь: НЕ используем autoLoginQwenAccount напрямую — у него
// дедуп «один прогон на аккаунт на процесс» (AUTOLOGIN_DONE), а сервер
// живёт сутками. Свой стор попыток с TTL: после неудачи повтор через
// retryTtlMs, после успеха аккаунт уходит из кандидатов до следующей
// суточной смерти (age сбрасывается новым auth.json savedAt).
//
// Env:
//   QWEN_SMARTSCREEN=0        — выключить
//   QWEN_SMARTSCREEN_INTERVAL_MIN (default 15) — период проверок
//   QWEN_SMARTSCREEN_LEAD_MIN (default 120) — за сколько до смерти логинить
//   QWEN_SMARTSCREEN_LIMIT (default 1) — логинов за один тик
//   QWEN_SMARTSCREEN_GAP_MIN (default 10) — пауза между логинами (анти-RGV587)

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const SMARTSCREEN_DEFAULTS = {
  intervalMin: 15,
  leadMin: 120,
  limit: 1,
  gapMin: 10,
  retryTtlMs: 3 * 3600 * 1000, // неудача → пауза 3ч перед повтором
};

export function resolveSmartScreenConfig(env = process.env) {
  if (env.QWEN_SMARTSCREEN === "0") return { enabled: false };
  const num = (name, dflt) => {
    const v = Number(env[name]);
    return Number.isFinite(v) && v > 0 ? v : dflt;
  };
  return {
    enabled: true,
    intervalMin: num("QWEN_SMARTSCREEN_INTERVAL_MIN", SMARTSCREEN_DEFAULTS.intervalMin),
    leadMin: num("QWEN_SMARTSCREEN_LEAD_MIN", SMARTSCREEN_DEFAULTS.leadMin),
    limit: num("QWEN_SMARTSCREEN_LIMIT", SMARTSCREEN_DEFAULTS.limit),
    gapMin: num("QWEN_SMARTSCREEN_GAP_MIN", SMARTSCREEN_DEFAULTS.gapMin),
    retryTtlMs: SMARTSCREEN_DEFAULTS.retryTtlMs,
  };
}

// ---- Чистые функции (test/qwen-smartscreen.test.mjs) ----

export function readSavedAtMs(account, qwenHome) {
  try {
    const dir = account?.profileDir || join(qwenHome, `browser-profile-${account?.id}`);
    const authFile = join(dir, "auth.json");
    if (!existsSync(authFile)) return null;
    const parsed = JSON.parse(readFileSync(authFile, "utf8"));
    return parsed?.savedAt ? Date.parse(parsed.savedAt) : null;
  } catch {
    return null;
  }
}

/**
 * Кандидаты на перелогин: invalid (труп — срочно) или возраст в lead-окне
 * до суточной смерти. Не трогаем default и аккаунты в активном кулдауне.
 */
export function selectSmartScreenCandidates(accounts, { now = Date.now(), leadMin = SMARTSCREEN_DEFAULTS.leadMin, sessionLifeMin = 24 * 60, attempts = new Map(), retryTtlMs = SMARTSCREEN_DEFAULTS.retryTtlMs } = {}) {
  const out = [];
  for (const a of accounts) {
    if (!a || a.id === "default") continue;
    const last = attempts.get(a.id);
    if (last && now - last < retryTtlMs) continue; // недавно пробовали — ждём TTL
    const invalid = a.invalid === true;
    // кулдаун: свежая метка resetAt в будущем — risk-flag/RGV587, логин
    // только углубит флаг; пропускаем до истечения
    const resetAt = a.resetAt ? Date.parse(a.resetAt) : null;
    if (resetAt && resetAt > now && !invalid) continue;
    const savedAtMs = readSavedAtMs(a, globalThis.__QWEN_HOME__ || "");
    const ageMin = savedAtMs !== null ? (now - savedAtMs) / 60_000 : null;
    const needByAge = ageMin === null || ageMin >= sessionLifeMin - leadMin;
    if (invalid || needByAge) out.push({ account: a, ageMin, invalid });
  }
  // приоритет: трупы (invalid) первыми, потом старейшие
  out.sort((x, y) => {
    if (Boolean(x.invalid) !== Boolean(y.invalid)) return x.invalid ? -1 : 1;
    const ax = x.ageMin ?? -1;
    const ay = y.ageMin ?? -1;
    return ay - ax;
  });
  return out;
}

// ---- Рантайм-цикл ----

const sleep = (ms) => new Promise((r) => {
  const t = setTimeout(r, ms);
  // unref: фоновый цикл НЕ держит процесс живым (тесты/CLI завершаются
  // сами; сервер держит процесс своим listen). Иначе node --test виснет.
  t.unref?.();
});

/**
 * Запуск фонового цикла. НЕ блокирует запуск сервера: первый тик отложен.
 * Логины выполняются последовательно; между ними gap. Все ошибки глотаются
 * с логом — фоновый помощник не имеет права уронить сервер.
 * Инъекция runLogin для тестов.
 * Возвращает { stop() }.
 */
export function startSmartScreenLoop({ config, deps = {} } = {}) {
  const cfg = config ?? resolveSmartScreenConfig();
  if (!cfg.enabled) {
    return { stop: () => {}, started: false };
  }
  let stopped = false;
  const attempts = new Map();
  const {
    loadAccounts = async () => (await import("./account-store.mjs")).loadAccounts(),
    runLogin = async (account) => {
      const { autoLoginQwenAccount } = await import("./auto-login.mjs");
      return autoLoginQwenAccount(account, { headless: true, log: () => {} });
    },
    log = (...a) => console.log("[smartscreen]", ...a),
    qwenHome = "",
    now = () => Date.now(),
  } = deps;

  const tick = async () => {
    try {
      const accounts = await loadAccounts();
      const candidates = selectSmartScreenCandidates(accounts, { now: now(), leadMin: cfg.leadMin, attempts, retryTtlMs: cfg.retryTtlMs });
      if (candidates.length === 0) {
        log(`пул свежий — кандидатов на перелогин нет`);
        return;
      }
      log(`кандидатов: ${candidates.length} → логин ${Math.min(cfg.limit, candidates.length)} (лимит/тик)`);
      let gapMs = 0;
      for (const c of candidates.slice(0, cfg.limit)) {
        if (stopped) break;
        if (gapMs) await sleep(gapMs);
        gapMs = cfg.gapMin * 60_000;
        const { account, ageMin, invalid } = c;
        attempts.set(account.id, now());
        try {
          await runLogin(account);
          log(`✅ ${account.id}: перелогин ok (age=${ageMin !== null ? Math.round(ageMin / 60) + "ч" : "?"}, invalid=${invalid})`);
        } catch (e) {
          log(`⚠️ ${account.id}: перелогин не прошёл (${String(e?.message || e).slice(0, 100)}) — повтор через ${Math.round(cfg.retryTtlMs / 3600000)}ч`);
        }
      }
    } catch (e) {
      log(`⚠️ тик упал: ${String(e?.message || e).slice(0, 120)}`);
    }
  };

  const loop = async () => {
    while (!stopped) {
      await sleep(cfg.intervalMin * 60_000);
      if (stopped) break;
      await tick();
    }
  };
  log(`запущен: проверка каждые ${cfg.intervalMin}м, lead ${cfg.leadMin}м, лимит ${cfg.limit}/тик, пауза ${cfg.gapMin}м`);
  loop().catch(() => {});
  return {
    stop: () => { stopped = true; },
    started: true,
    tick, // для тестов
  };
}
