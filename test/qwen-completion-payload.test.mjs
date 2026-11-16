import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildQwenCompletionPayload } from "../src/providers/qwen/completion-payload.mjs";

describe("qwen completion payload", () => {
  it("matches the current Qwen web payload envelope", () => {
    const body = buildQwenCompletionPayload({
      chatId: "chat-1",
      prompt: "hi",
      model: "qwen3.7-plus",
      thinking: false,
      search: false,
    });
    assert.equal(body.version, "2.1");
    assert.equal(body.timestamp, body.messages[0].timestamp);
    assert.equal(body.messages[0].childrenIds.length, 1);
    assert.match(body.messages[0].childrenIds[0], /^[0-9a-f-]{36}$/);
    assert.equal(body.messages[0].feature_config.auto_search, false);
    assert.equal(body.messages[0].feature_config.thinking_enabled, false);
    assert.deepEqual(body.messages[0].extra, { meta: { subChatType: "t2t" } });
  });

  it("maps reasoning_effort to feature_config for Qwen4", () => {
    const body = buildQwenCompletionPayload({
      chatId: "chat-2",
      prompt: "hi",
      model: "qwen4-max",
      thinking: true,
      search: false,
      reasoningEffort: "high",
    });
    assert.equal(body.messages[0].feature_config.thinking_enabled, true);
    assert.equal(body.messages[0].feature_config.reasoning_effort, "high");
  });

  it("keeps thinking_mode Auto for every effort (verified web payloads)", () => {
    // Телеметрия 16.11: SPA шлёт thinking_mode:"Auto" во всех 43 payload'ах;
    // глубина задаётся полем reasoning_effort, не значением thinking_mode.
    for (const effort of ["low", "medium", "high", "xhigh"]) {
      const body = buildQwenCompletionPayload({
        chatId: "chat-3", prompt: "hi", model: "qwen4-max", thinking: true, reasoning_effort: effort,
      });
      assert.equal(body.messages[0].feature_config.thinking_mode, "Auto", `effort=${effort}`);
      assert.equal(body.messages[0].feature_config.reasoning_effort, effort);
    }
  });

  it("omits thinking fields when thinking is disabled", () => {
    const body = buildQwenCompletionPayload({
      chatId: "chat-4", prompt: "hi", model: "qwen3.8-omni-flash", thinking: false, reasoning_effort: "high",
    });
    assert.equal(body.messages[0].feature_config.thinking_enabled, false);
    assert.equal(Object.hasOwn(body.messages[0].feature_config, "thinking_mode"), false);
    assert.equal(Object.hasOwn(body.messages[0].feature_config, "reasoning_effort"), false);
  });
});
