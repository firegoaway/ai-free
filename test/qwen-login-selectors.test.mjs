import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  loginButtonLocator,
  passwordModeButtonLocator,
  cookieBannerButtonLocator,
  loginEntryReached,
} from "../src/providers/qwen/auto-login.mjs";

// Инцидент 2026-11-29: форма логина Qwen рендерится в RU ИЛИ EN — язык
// плавает (один и тот же headless-браузер получал обе версии подряд).
// Жёсткие русские селекторы валили 19 из 20 автологинов на
// locator.waitFor Timeout 15000ms. Локаторы обязаны покрывать оба языка.
describe("bilingual login selectors (инцидент 2026-11-29)", () => {
  it("кнопка входа: RU «Войти» и EN «Log in»", () => {
    const loc = loginButtonLocator();
    assert.ok(loc.includes("Войти"), "русская кнопка входа");
    assert.ok(/log.?in/i.test(loc), "английская кнопка входа");
  });

  it("кнопка парольного входа: RU и EN", () => {
    const loc = passwordModeButtonLocator();
    assert.ok(loc.includes("Войти с паролем"), "русская кнопка пароля");
    assert.ok(/Log in with a password/i.test(loc), "английская кнопка пароля");
  });

  it("cookie-баннер: RU и EN", () => {
    const loc = cookieBannerButtonLocator();
    assert.ok(loc.includes("Принять все файлы cookie"), "русский баннер");
    assert.ok(/Accept all cookies/i.test(loc), "английский баннер");
  });

  it("loginEntryReached: клик сработал = ушли на /auth или email отрисовался", () => {
    assert.equal(loginEntryReached({ url: "https://chat.qwen.ai/auth", emailCount: 0 }), true);
    assert.equal(loginEntryReached({ url: "https://chat.qwen.ai/", emailCount: 1 }), true);
    assert.equal(loginEntryReached({ url: "https://chat.qwen.ai/", emailCount: 0 }), false, "ранний клик до гидратации — не дошли");
    assert.equal(loginEntryReached({}), false, "пустые аргументы — не дошли");
  });
});
