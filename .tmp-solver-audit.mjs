// Полный аудит солвера Baxia по всей телеметрии: запускался ли, что отвечал.
import { readFileSync, readdirSync, statSync } from "node:fs";

const dirs = readdirSync("telemetry").filter((d) => d.startsWith("run-")).sort();
let totalSolver = 0, totalPunish = 0;
const solverOutcomes = {};
for (const d of dirs) {
  const f = `telemetry/${d}/events.jsonl`;
  try {
    if (!statSync(f).isFile()) continue;
  } catch { continue; }
  let text;
  try { text = readFileSync(f, "utf8"); } catch { continue; }
  const lines = text.split("\n");
  for (const l of lines) {
    if (!l || !/solver_result|"cooldown"|punish_nav/.test(l)) continue;
    try {
      const e = JSON.parse(l);
      if (e.type === "solver_result" || (e.type && /cooldown|punish_nav/.test(String(e.type)))) {
        const key = `${e.type}|solved=${e.data?.solved}|error=${e.data?.error ?? ""}|path=${e.data?.path ?? ""}`;
        solverOutcomes[key] = (solverOutcomes[key] || 0) + 1;
        if (e.type === "solver_result") totalSolver++;
      }
    } catch {}
  }
}
console.log("Запусков солвера (solver_result) за ВСЮ телеметрию:", totalSolver);
console.log("\nИсходы:");
for (const [k, n] of Object.entries(solverOutcomes).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${n}x ${k}`);
}
