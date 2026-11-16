import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  normalizeQwenWebModels,
  qwenLiveModelSupportsSearch,
} from "../src/providers/qwen/model-sync.mjs";

function liveModel(id, { search = false, modality = ["text"], visitor = true, thinking = true } = {}) {
  return {
    id,
    name: id,
    info: {
      is_active: true,
      is_visitor_active: visitor,
      meta: {
        chat_type: ["t2t"],
        modality,
        capabilities: { thinking, search },
      },
    },
  };
}

describe("Qwen live model catalog", () => {
  it("accepts newly published active Qwen models without a code release", () => {
    const models = normalizeQwenWebModels([
      liveModel("qwen4-preview", { search: true, modality: ["text", "image"] }),
    ]);

    assert.equal(models.length, 1);
    assert.equal(models[0].id, "qwen4-preview");
    assert.equal(models[0].search, true);
  });

  it("does not keep removed preview models when they are absent from the live response", () => {
    const models = normalizeQwenWebModels([
      liveModel("qwen3.7-plus", { search: true }),
    ]);

    assert.deepEqual(models.map((model) => model.id), ["qwen3.7-plus"]);
  });

  it("disables smart search when the selected live model does not support it", () => {
    const catalog = {
      models: [
        { id: "qwen3.7-plus", search: true },
        { id: "qwen3.7-max", search: false },
      ],
    };

    assert.equal(qwenLiveModelSupportsSearch(catalog, "qwen3.7-plus"), true);
    assert.equal(qwenLiveModelSupportsSearch(catalog, "qwen3.7-max"), false);
  });

  it("keeps search enabled when the live catalog is temporarily unavailable", () => {
    assert.equal(qwenLiveModelSupportsSearch(null, "qwen3.7-plus"), true);
  });

  it("accepts Qwen4 models with video modality", () => {
    const models = normalizeQwenWebModels([
      liveModel("qwen4-max", { search: true, modality: ["text", "image", "video"] }),
    ]);
    assert.equal(models.length, 1);
    assert.equal(models[0].id, "qwen4-max");
  });

  it("accepts logged-in-only models with is_visitor_active=false (omni, qwen4)", () => {
    // Телеметрия 16.11: qwen3.8-omni-flash и qwen4-max имеют is_visitor_active:false,
    // но is_active:true — для залогиненного пула они обязаны попадать в live-каталог.
    const models = normalizeQwenWebModels([
      liveModel("qwen3.8-omni-flash", { visitor: false, modality: ["text", "image", "video", "audio"] }),
      liveModel("qwen4-max", { visitor: false, search: true, modality: ["text", "image", "video"] }),
    ]);
    assert.deepEqual(models.map((m) => m.id), ["qwen3.8-omni-flash", "qwen4-max"]);
  });

  it("omni-flash keeps thinking and disables search when capability absent", () => {
    const models = normalizeQwenWebModels([
      liveModel("qwen3.8-omni-flash", { visitor: false, modality: ["text", "image", "video", "audio"] }),
    ]);
    assert.equal(models[0].reasoning, true);
    assert.equal(models[0].search, false);
    assert.equal(qwenLiveModelSupportsSearch({ models }, "qwen3.8-omni-flash"), false);
  });
});
