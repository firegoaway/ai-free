import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { searchEnabledForModel } from "../api/openai-handler.mjs";
import { findModel } from "../src/providers/model-catalog.mjs";

// qwen3.8-omni-flash не имеет capability search (телеметрия /api/v2/models/ 16.11):
// auto_search:true для неё включать нельзя даже если клиент просит поиск.
// У DeepSeek/ChatGPT поиск — промпт-инструкция, а не per-model capability:
// отсутствие флага search в их каталоге не должно выключать поиск.
describe("search gating by model capability", () => {
  it("blocks search for qwen models without the search capability", () => {
    const omni = { provider: "qwen", search: false };
    assert.equal(searchEnabledForModel({ search: true }, omni), false);
    assert.equal(searchEnabledForModel({ web_search: true }, omni), false);
  });

  it("keeps search for capable or unknown-capability qwen models", () => {
    assert.equal(searchEnabledForModel({ search: true }, { provider: "qwen", search: true }), true);
    assert.equal(searchEnabledForModel({ search: true }, { provider: "qwen" }), true);
    assert.equal(searchEnabledForModel({ search: true }, null), true);
  });

  it("does not gate other providers by the qwen-only search flag", () => {
    assert.equal(searchEnabledForModel({ search: true }, findModel("deepseek-v4-pro")), true);
    assert.equal(searchEnabledForModel({ search: true }, findModel("gpt-5.5-instant")), true);
  });

  it("stays off when the client did not request search", () => {
    assert.equal(searchEnabledForModel({}, { provider: "qwen", search: true }), false);
  });

  it("gates the real catalog mappings end to end", () => {
    assert.equal(searchEnabledForModel({ search: true }, findModel("qwen3.8-omni-flash")), false);
    assert.equal(searchEnabledForModel({ search: true }, findModel("qwen3.7-plus")), true);
  });

  it("keeps search for static qwen models with unknown search capability", () => {
    // qwen3.7-max в статическом каталоге без флага search (capability не
    // подтверждена телеметрией) — прежнее поведение сохраняем: не блокируем.
    assert.equal(searchEnabledForModel({ search: true }, findModel("qwen3.7-max")), true);
  });
});
