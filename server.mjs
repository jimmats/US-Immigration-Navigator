import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readSettings } from './lib/config.mjs';
import { findIdentifier, hasPassword, isLocalHost, isTrustedPost, rateLimiter } from './lib/security.mjs';
import { planSearch, sanitizePlan, answerQuestion, searchOfficial } from './lib/claude.mjs';
import { retrieveEvidence, retrieveNews } from './lib/sources.mjs';

// require, not import: an ES import of node:http also loads WebAssembly (see lib/http.mjs).
const http = createRequire(import.meta.url)('node:http');
const PUBLIC = path.join(ROOT, 'public');
const FILES = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'",
};

const send = (res, status, body, type, cache = 'no-store') => {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': `${type}; charset=utf-8`, 'cache-control': cache });
  res.end(body);
};
const json = (res, status, value) => send(res, status, JSON.stringify(value), 'application/json');

async function readBody(req, limit = 30_000) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > limit) throw new Error('Request too large.');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
}

export function createServer({ allow = rateLimiter(), allowSignIn = rateLimiter(20) } = {}) {
  let day = { date: '', count: 0 };
  let newsCache = null;
  let backupCache = null;

  // The backup search costs money, so its result is kept for six hours.
  async function backup(query) {
    if (backupCache && Date.now() - backupCache.at < 6 * 3_600_000) return backupCache.items;
    const settings = await readSettings();
    if (!settings.apiKey) throw new Error('uscis.gov refused the request');
    const items = await searchOfficial(settings, query);
    if (items.length) backupCache = { at: Date.now(), items };
    return items;
  }

  async function ask(req, res) {
    if (!isTrustedPost(req.headers)) return json(res, 403, { error: 'Request blocked.' });
    let input;
    try { input = await readBody(req); } catch { return json(res, 400, { error: 'Invalid or oversized request.' }); }
    const question = String(input?.question || '').trim();
    if (question.length < 8) return json(res, 400, { error: 'Add more detail to your question.' });
    if (question.length > 1800) return json(res, 400, { error: 'Keep the question under 1,800 characters.' });
    const identifier = findIdentifier(question);
    if (identifier) return json(res, 400, { error: `Your question seems to contain ${identifier}. Remove it and ask in general terms. Nothing was sent.` });
    const settings = await readSettings();
    if (!settings.apiKey) return json(res, 503, { error: 'Claude API key is not configured. Add ANTHROPIC_API_KEY to the .env file beside server.mjs.', configRequired: true });
    if (!allow()) return json(res, 429, { error: 'Too many questions in one minute. Wait a moment and try again.' });
    const today = new Date().toISOString().slice(0, 10);
    if (day.date !== today) day = { date: today, count: 0 };
    if (++day.count > settings.dailyLimit) return json(res, 429, { error: 'The daily question limit has been reached. Try again tomorrow.' });

    const warnings = [];
    let plan;
    try { plan = await planSearch(settings, question); }
    catch (error) {
      console.error('Search planning failed:', error.message);
      plan = sanitizePlan(null, question);
      warnings.push('Search planning failed, so coverage may be narrower.');
    }
    const evidence = await retrieveEvidence(question, plan);
    warnings.push(...evidence.warnings);
    const sources = evidence.docs.map(d => ({ sourceType: d.sourceType, title: d.title, url: d.url, publishedAt: d.publishedAt, excerpt: d.blocks.join(' ').slice(0, 400) }));
    try {
      const answer = await answerQuestion(settings, question, evidence.docs);
      if (answer.truncated) warnings.push('The answer reached its length limit and may be cut off. Ask a narrower question.');
      if (!answer.citations.length) warnings.push('This answer has no linked quotations. Do not rely on it without checking the sources.');
      return json(res, 200, { ...answer, sources: [...sources, ...answer.extraSources], warnings, generatedAt: new Date().toISOString() });
    } catch (error) {
      console.error(error.message);
      return json(res, error.statusCode || 502, { error: error.statusCode ? error.message : 'The answer request timed out or failed.', sources, warnings });
    }
  }

  return http.createServer(async (req, res) => {
    try {
      const { publicHosts, password } = await readSettings();
      const host = String(req.headers.host || '').toLowerCase();
      if (!isLocalHost(host) && !publicHosts.includes(host)) return send(res, 403, 'Forbidden', 'text/plain');
      // Online, nothing is served without a strong password.
      if (publicHosts.length) {
        if (password.length < 12) return send(res, 503, 'Set APP_PASSWORD (12 characters or more) in .env.', 'text/plain');
        if (!hasPassword(req.headers.authorization, password)) {
          // Only wrong guesses count against the limit.
          if (req.headers.authorization && !allowSignIn()) return send(res, 429, 'Too many sign-in attempts. Wait a minute.', 'text/plain');
          res.setHeader('www-authenticate', 'Basic realm="Immigration Navigator", charset="UTF-8"');
          return send(res, 401, 'Password required.', 'text/plain');
        }
        res.setHeader('strict-transport-security', 'max-age=31536000');
      }
      const { pathname } = new URL(req.url, 'http://localhost');
      if (req.method === 'POST' && pathname === '/api/ask') return await ask(req, res);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
      if (pathname === '/api/health') {
        const settings = await readSettings();
        return json(res, 200, { ok: true, aiConfigured: Boolean(settings.apiKey), model: settings.model });
      }
      if (pathname === '/api/news') {
        if (!newsCache || Date.now() - newsCache.at > (newsCache.data.warnings.length ? 60_000 : 600_000)) newsCache = { at: Date.now(), data: await retrieveNews({ backup }) };
        return json(res, 200, newsCache.data);
      }
      const file = Object.hasOwn(FILES, pathname) ? FILES[pathname] : null;
      if (!file) return send(res, 404, 'Not found', 'text/plain');
      return send(res, 200, await readFile(path.join(PUBLIC, file[0])), file[1], 'no-cache');
    } catch (error) {
      console.error(error);
      if (!res.headersSent) json(res, 500, { error: 'Unexpected server error.' });
    }
  });
}

export async function start() {
  const { port, publicHosts } = await readSettings();
  // On your own computer, loopback only. Hosted, the web server in front decides how to reach it.
  const address = publicHosts.length ? [port] : [port, '127.0.0.1'];
  createServer().listen(...address, () => console.log(`Immigration Navigator running on ${publicHosts[0] || `http://localhost:${port}`}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await start();
