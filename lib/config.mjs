import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function parseEnv(text) {
  const out = {};
  for (const line of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const quoted = match[2].match(/^(["'])(.*)\1$/);
    out[match[1]] = quoted ? quoted[2] : match[2].replace(/(^|\s+)#.*$/, '').trim();
  }
  return out;
}

// Read on every request so a newly saved .env works without a restart.
export async function readSettings() {
  let file = {};
  try { file = parseEnv(await readFile(path.join(ROOT, '.env'), 'utf8')); } catch {}
  const pick = (name, fallback = '') => String(process.env[name] || file[name] || fallback).trim();
  return {
    apiKey: pick('ANTHROPIC_API_KEY'),
    model: pick('CLAUDE_MODEL', 'claude-sonnet-5-6'),
    plannerModel: pick('CLAUDE_PLANNER_MODEL', 'claude-haiku-5-5'),
    port: pick('PORT', '3000'),
    // Hosting online: the domain(s) to answer on, a password, and a daily cap on questions.
    publicHosts: pick('PUBLIC_HOST').toLowerCase().split(',').map(h => h.trim()).filter(Boolean),
    password: pick('APP_PASSWORD'),
    dailyLimit: Number(pick('DAILY_LIMIT', '50')) || 50,
  };
}
