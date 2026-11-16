import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findModel, uiModelCatalog, OPENAI_COMPAT_MODELS } from "../src/providers/model-catalog.mjs";

// Возможности подтверждены телеметрией /api/v2/models/ (run-2026-11-16):
// qwen3.7-plus: thinking/vision/search=true; qwen3.8-omni-flash: thinking=true,
// vision/audio/video=true, search отсутствует в capabilities.
describe("Qwen3.7-Plus / Qwen3.8-Omni-Flash catalog", () => {
  it("qwen3.7-plus carries verified thinking/vision/search capabilities", () => {
    const m = findModel("qwen3.7-plus");
    assert.equal(m.reasoning, true);
    assert.equal(m.vision, true);
    assert.equal(m.search, true);
  });

  it("qwen3.8-omni-flash is listed with thinking but without search", () => {
    const m = findModel("qwen3.8-omni-flash");
    assert.ok(m, "omni-flash must exist in the static catalog");
    assert.equal(m.provider, "qwen");
    assert.equal(m.reasoning, true);
    assert.equal(m.vision, true);
    assert.equal(m.search, false);
  });

  it("omni-flash-fast maps to the same upstream model with thinking off", () => {
    const m = findModel("qwen3.8-omni-flash-fast");
    assert.ok(m, "omni-flash-fast must exist");
    assert.equal(m.model, "qwen3.8-omni-flash");
    assert.equal(m.reasoning, false);
  });

  it("flat OpenAI-compat list propagates the search flag", () => {
    const omni = OPENAI_COMPAT_MODELS.find((x) => x.name === "qwen3.8-omni-flash");
    assert.equal(omni.search, false);
    const plus = OPENAI_COMPAT_MODELS.find((x) => x.name === "qwen3.7-plus");
    assert.equal(plus.search, true);
    // Неизвестная capability остаётся undefined (не false): статический
    // fallback-каталог не должен молча выключать поиск у непроверенных моделей.
    const unknown = OPENAI_COMPAT_MODELS.find((x) => x.name === "qwen3.7-max");
    assert.equal(unknown.search, undefined);
  });

  it("qwen3.7-plus-fast maps to plus with thinking off", () => {
    const m = findModel("qwen3.7-plus-fast");
    assert.ok(m, "qwen3.7-plus-fast must exist");
    assert.equal(m.model, "qwen3.7-plus");
    assert.equal(m.reasoning, false);
  });

  it("UI catalog exposes omni-flash", () => {
    assert.ok(uiModelCatalog().providers.qwen.models.some((x) => x.id === "qwen3.8-omni-flash"));
  });
});
