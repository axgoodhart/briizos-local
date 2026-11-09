#!/usr/bin/env node
// Prints what the model catalog knows right now, without opening briizOS.
// Usage: npm run catalog:check            (uses the copy briizOS saved, or downloads one)
//        npm run catalog:check -- --fresh  (always downloads)

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CATALOG_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
const SAVED = path.join(os.homedir(), 'Library', 'Application Support', 'briizos', 'model-catalog', 'litellm-models.json');
const PROVIDERS = { OpenAI: ['openai', ''], Anthropic: ['anthropic', ''], 'Google Gemini': ['gemini', 'gemini/'], Ollama: ['ollama', 'ollama/'] };
const fresh = process.argv.includes('--fresh');

let models;
let origin;
if (!fresh && fs.existsSync(SAVED)) {
  const saved = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
  models = saved.models;
  origin = `copy saved by briizOS on ${new Date(saved.fetchedAt).toLocaleString()}`;
} else {
  const response = await fetch(CATALOG_URL);
  if (!response.ok) throw new Error(`Catalog download failed: HTTP ${response.status}`);
  models = await response.json();
  origin = 'downloaded just now';
}
delete models.sample_spec;
const today = Date.now();
const usd = (perToken) => (perToken == null ? '—' : `$${(perToken * 1e6).toFixed(2)}`);

console.log(`Model catalog (${origin}): ${Object.keys(models).length} entries\n`);
for (const [label, [provider, prefix]] of Object.entries(PROVIDERS)) {
  const rows = Object.entries(models)
    .filter(([key, m]) => m.litellm_provider === provider && ['chat', 'responses'].includes(m.mode) && (!prefix || key.startsWith(prefix)) && !key.startsWith('ft:'))
    .map(([key, m]) => ({ id: key.slice(prefix.length), m }))
    .sort((a, b) => a.id.localeCompare(b.id));
  console.log(`${label} — ${rows.length} chat models`);
  for (const { id, m } of rows) {
    const retired = m.deprecation_date && Date.parse(m.deprecation_date) <= today;
    const flags = [m.supports_reasoning && 'reasoning', m.supports_vision && 'vision', m.supports_function_calling && 'tools'].filter(Boolean).join(', ');
    const ctx = m.max_input_tokens ? `${Math.round(m.max_input_tokens / 1000)}k in / ${Math.round((m.max_output_tokens || 0) / 1000)}k out` : 'limits unknown';
    const life = retired ? `RETIRED ${m.deprecation_date}${m.successor_model ? ` → ${m.successor_model}` : ''}` : m.deprecation_date ? `retires ${m.deprecation_date}` : '';
    console.log(`  ${id.padEnd(40)} ${ctx.padEnd(20)} ${usd(m.input_cost_per_token)} / ${usd(m.output_cost_per_token)} per 1M  ${flags}${life ? `  ${life}` : ''}`);
  }
  console.log('');
}
