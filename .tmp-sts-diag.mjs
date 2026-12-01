// Диагностика: что реально ответил getstsToken в свежих прогонах.
import { readFileSync } from "node:fs";

const runs = [
  "run-2026-12-01T17-13-33-505Z-acc_1790702387776",
  "run-2026-12-01T17-13-39-633Z-acc_1790702451270",
  "run-2026-12-01T17-16-43-799Z-acc_1790702726049",
  "run-2026-12-01T17-18-01-995Z-acc_1791624897447",
];
for (const r of runs) {
  const f = `telemetry/${r}/events.jsonl`;
  let lines;
  try { lines = readFileSync(f, "utf8").split("\n").filter(Boolean); } catch { console.log(r, "— нет файла"); continue; }
  for (const l of lines) {
    if (!l.includes("getstsToken")) continue;
    try {
      const e = JSON.parse(l);
      if (e.type !== "http_request" && e.type !== "http_response") continue;
      const d = e.data || {};
      console.log(`${r.slice(24, 44)} ${e.type} status=${d.status} body=${String(d.body ?? d.postData ?? "").slice(0, 300)}`);
    } catch {}
  }
}
