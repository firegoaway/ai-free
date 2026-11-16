import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { requestReasoningEffort } from "../api/openai-handler.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const handlerSource = fs.readFileSync(path.join(root, "api/openai-handler.mjs"), "utf8");

// Паритет трёх API-путей: chat уже пробрасывает reasoning_effort (a51cbef),
// responses/anthropic (completeText) — нет. Единый helper + сквозной проброс.
describe("reasoning_effort parity across API paths", () => {
  it("extracts effort from reasoning_effort and reasoning.effort", () => {
    assert.equal(requestReasoningEffort({ reasoning_effort: "HIGH" }), "high");
    assert.equal(requestReasoningEffort({ reasoning: { effort: "xhigh" } }), "xhigh");
    assert.equal(requestReasoningEffort({ reasoning_effort: "none" }), "none");
    assert.equal(requestReasoningEffort({ reasoning_effort: "low", reasoning: { effort: "high" } }), "low");
  });

  it("returns null when no effort requested", () => {
    assert.equal(requestReasoningEffort({}), null);
    assert.equal(requestReasoningEffort({ reasoning_effort: "" }), null);
    assert.equal(requestReasoningEffort(null), null);
  });

  it("chat path uses the shared helper", () => {
    assert.match(handlerSource, /const reasoning_effort = requestReasoningEffort\(body\);/);
  });

  it("responses and anthropic options carry reasoning_effort", () => {
    const matches = handlerSource.match(/reasoning_effort: requestReasoningEffort\(body\),/g) || [];
    assert.equal(matches.length, 2);
  });

  it("completeText threads reasoning_effort into the qwen client", () => {
    const start = handlerSource.indexOf("async function completeText");
    assert.ok(start >= 0, "completeText must exist");
    const end = handlerSource.indexOf("// Отправка SSE-события", start);
    const block = handlerSource.slice(start, end > start ? end : undefined);
    assert.match(block, /reasoning_effort = null/);
    const callStart = block.indexOf("client.complete({");
    assert.ok(callStart >= 0, "qwen complete call must exist");
    const callEnd = block.indexOf("});", callStart);
    assert.match(block.slice(callStart, callEnd), /reasoning_effort,/);
  });
});
