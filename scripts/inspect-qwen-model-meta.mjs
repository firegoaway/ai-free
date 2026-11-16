// Разовая диагностика телеметрии: метаданные моделей Qwen + реальные payload'ы веб-UI.
// Цель: узнать capabilities/chat_type/modality для qwen3.7-plus и qwen3.8-omni-flash
// и точную форму feature_config (thinking_mode/thinking_budget/omni-поля).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const targets = new Set(['qwen3.7-plus', 'qwen3.8-omni-flash', 'qwen3.5-omni-plus', 'qwen3.8-max', 'qwen4-max']);
const metas = new Map();
const variants = new Map();
const totals = new Map();
const thinkingModes = new Map();
const specialFields = new Map();

function consider(obj) {
  const id = typeof obj.id === 'string' ? obj.id : null;
  if (id && targets.has(id) && obj.info && typeof obj.info === 'object') {
    const meta = obj.info.meta || {};
    const rec = { id, name: obj.name, active: obj.info.is_active, visitor: obj.info.is_visitor_active, chat_type: meta.chat_type, modality: meta.modality, capabilities: meta.capabilities, sub: meta.short_description };
    metas.set(id + JSON.stringify(rec.capabilities || {}) + JSON.stringify(meta.chat_type || []) + JSON.stringify(meta.modality || []), rec);
  }
  const model = typeof obj.model === 'string' ? obj.model : null;
  const m0 = Array.isArray(obj.messages) && obj.messages[0] && typeof obj.messages[0] === 'object' ? obj.messages[0] : null;
  if (!m0) return;
  const omniish = /omni|audio|video|voice|speaker/i.test(String(m0.chat_type || '') + ' ' + String(m0.sub_chat_type || '')) || Object.keys(m0).some((k) => /omni|audio|video|voice|speaker/i.test(k));
  if (!((model && targets.has(model)) || omniish)) return;
  const fc = m0.feature_config && typeof m0.feature_config === 'object' ? m0.feature_config : {};
  const key = model || '(no-model)';
  totals.set(key, (totals.get(key) || 0) + 1);
  const rec = { model, version: obj.version, chat_mode: obj.chat_mode, chat_type: m0.chat_type, sub_chat_type: m0.sub_chat_type, feature_config: fc, extra: m0.extra, top_keys: Object.keys(obj), msg_keys: Object.keys(m0) };
  variants.set(JSON.stringify(rec), rec);
  const tm = String(fc.thinking_mode ?? '(absent)');
  thinkingModes.set(tm, (thinkingModes.get(tm) || 0) + 1);
  for (const k of Object.keys(m0)) if (/omni|audio|video|voice|speaker|budget/i.test(k)) specialFields.set(k, JSON.stringify(m0[k]).slice(0, 200));
  for (const k of Object.keys(fc)) if (/omni|audio|video|voice|speaker|budget|effort/i.test(k)) specialFields.set('feature_config.' + k, JSON.stringify(fc[k]).slice(0, 200));
  for (const k of Object.keys(obj)) if (/omni|audio|video|voice|speaker|budget|effort/i.test(k)) specialFields.set('top.' + k, JSON.stringify(obj[k]).slice(0, 200));
}

function walk(node, depth) {
  if (!node || typeof node !== 'object' || depth > 14) return;
  if (!Array.isArray(node)) consider(node);
  for (const value of Object.values(node)) {
    if (typeof value === 'string') {
      const t = value.trim();
      if ((t.startsWith('{') || t.startsWith('[')) && t.length < 4000000) {
        try { walk(JSON.parse(t), depth + 1); } catch {}
      }
    } else if (value && typeof value === 'object') walk(value, depth + 1);
  }
}

const dir = path.resolve('telemetry');
const runs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith('run-')).sort() : [];
let lines = 0;
for (const run of runs) {
  const file = path.join(dir, run, 'events.jsonl');
  if (!fs.existsSync(file)) continue;
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    lines += 1;
    if (!line.includes('qwen')) continue;
    try { walk(JSON.parse(line), 0); } catch {}
  }
}
console.log('runs=' + runs.length + ' lines=' + lines);
console.log('=== MODEL META ===');
for (const rec of metas.values()) console.log(JSON.stringify(rec));
console.log('=== thinking_mode VALUES ===');
console.log(JSON.stringify(Object.fromEntries(thinkingModes)));
console.log('=== OMNI/BUDGET/EFFORT FIELDS ===');
for (const [k, v] of specialFields) console.log(k + ' = ' + v);
console.log('=== PAYLOAD TOTALS ===');
console.log(JSON.stringify(Object.fromEntries(totals)));
console.log('=== PAYLOAD VARIANTS ===');
const byModel = new Map();
for (const rec of variants.values()) { const l = byModel.get(rec.model) || []; l.push(rec); byModel.set(rec.model, l); }
for (const [model, list] of byModel) {
  console.log('--- ' + model + ' (' + list.length + ' variants) ---');
  for (const rec of list.slice(0, 3)) console.log(JSON.stringify(rec));
}
