// Тело POST /api/v2/chat/completions — синхронизировано с актуальным web API Qwen.

import { randomUUID } from "node:crypto";

export function buildQwenCompletionPayload({
  chatId,
  prompt,
  parentId = null,
  model,
  thinking = false,
  search = false,
  files = null,
  reasoning_effort = null,
  reasoningEffort = null,
} = {}) {
  const fid = randomUUID();
  const assistantFid = randomUUID();
  const timestamp = Math.floor(Date.now() / 1000);
  const enableThinking = Boolean(thinking);
  const effort = reasoning_effort || reasoningEffort;

  return {
    stream: true,
    version: "2.1",
    incremental_output: true,
    chat_id: chatId,
    chat_mode: "normal",
    model,
    parent_id: parentId,
    messages: [
      {
        fid,
        parentId,
        childrenIds: [assistantFid],
        role: "user",
        content: String(prompt || ""),
        user_action: "chat",
        files: Array.isArray(files) && files.length ? files : [],
        timestamp,
        models: [model],
        chat_type: "t2t",
        feature_config: {
          thinking_enabled: enableThinking,
          output_schema: "phase",
          auto_thinking: enableThinking,
          research_mode: "normal",
          auto_search: Boolean(search),
          ...(enableThinking
            ? {
                // SPA шлёт thinking_mode:"Auto" при любой глубине (телеметрия
                // 16.11: 43/43 payload'ов); глубину задаёт reasoning_effort.
                thinking_mode: "Auto",
                thinking_format: "summary",
                ...(effort ? { reasoning_effort: effort } : {}),
              }
            : {}),
        },
        extra: {
          meta: {
            subChatType: "t2t",
          },
        },
        sub_chat_type: "t2t",
      },
    ],
    timestamp,
  };
}
