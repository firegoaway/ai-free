import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { applyQwenHealthVerdict } from "../src/providers/qwen/account-health.mjs";
import { addAccount, loadAccounts } from "../src/providers/qwen/account-store.mjs";

// Инцидент 2026-11-29: сервер ОТЗЫВАЕТ refresh-токен, но access-JWT в слоте
// формально «жив» (exp в будущем, сервер отозвал сессию независимо от exp).
// markQwenAuthFailure считал это «RGV587-риск-флагом» → кулдаун 6ч вместо
// invalid. Меню перелогина (invalid only) их не видело; после кулдауна слот
// возвращался в ротацию и падал снова — вечный цикл.
// Фикс: явная семантика revocation. Health-путь UNAUTHORIZED с живым exp —
// НЕ риск-флаг: /chats не отвечает за сессию, UNAUTHORIZED от auth-сервера
// при живом JWT = сессия отозвана (в телеметрии: "Токен отозван") → invalid.
// Риск-флаг (кулдаун) остаётся для runtime 401-х из completions-пути.

let tmp = "";
let savedEnv;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qwen-health-revoked-"));
  savedEnv = process.env.QWEN_ACCOUNTS_FILE;
  process.env.QWEN_ACCOUNTS_FILE = path.join(tmp, "accounts.json");
});

afterEach(() => {
  if (savedEnv === undefined) delete process.env.QWEN_ACCOUNTS_FILE;
  else process.env.QWEN_ACCOUNTS_FILE = savedEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function fakeJwt(expSec) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none" })}.${b64({ id: "u1", exp: expSec })}.${b64({})}`;
}

describe("applyQwenHealthVerdict: отозванная сессия с живым exp JWT (инцидент 2026-11-29)", () => {
  it("UNAUTHORIZED от health при живом JWT → invalid (не кулдаун), перелогин подхватит", () => {
    addAccount({ id: "acc_revoked", token: fakeJwt(Math.floor(Date.now() / 1000) + 86400 * 30), invalid: false });
    applyQwenHealthVerdict("acc_revoked", "UNAUTHORIZED");
    const a = loadAccounts()[0];
    assert.equal(a.invalid, true, "invalid: сессия отозвана сервером");
    assert.equal(a.resetAt, null, "resetAt снят: не кулдаун");
  });

  it("UNAUTHORIZED при протухшем JWT → invalid (прежнее поведение)", () => {
    addAccount({ id: "acc_dead", token: fakeJwt(Math.floor(Date.now() / 1000) - 3600), invalid: false });
    applyQwenHealthVerdict("acc_dead", "UNAUTHORIZED");
    const a = loadAccounts()[0];
    assert.equal(a.invalid, true);
    assert.equal(a.resetAt, null);
  });
});
