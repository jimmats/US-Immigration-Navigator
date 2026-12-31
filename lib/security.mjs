import { createHash, timingSafeEqual } from 'node:crypto';

const IDENTIFIERS = [
  ['a USCIS receipt number', /\b(EAC|WAC|LIN|SRC|NBC|MSC|IOE|YSC)[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{5}\b/i],
  ['an A-Number', /(\bA[\s#-]{0,3}|\b(alien|a-number|a number)\D{0,12})\d{3}[\s-]?\d{3}[\s-]?\d{2,3}\b/i],
  ['a Social Security number', /\b\d{3}-\d{2}-\d{4}\b/],
  ['a passport number', /\bpassport\s*(number|no\.?|#)?\s*(is|:)?\s*(?=[A-Z0-9]*\d{5})[A-Z0-9]{6,9}\b/i],
];

/** Name the kind of identifier found, so it never reaches a search provider or the model. */
export function findIdentifier(text) {
  return IDENTIFIERS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}

export function isLocalHost(host) {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(String(host || ''));
}

/** Block other websites from spending the API key through the user's browser. */
export function isTrustedPost(headers) {
  if (!String(headers['content-type'] || '').startsWith('application/json')) return false;
  if (!headers.origin) return true;
  try { return new URL(headers.origin).host === headers.host; } catch { return false; }
}

export function rateLimiter(limit = 10, windowMs = 60_000) {
  let hits = [];
  return (now = Date.now()) => {
    hits = hits.filter(t => now - t < windowMs);
    if (hits.length >= limit) return false;
    hits.push(now);
    return true;
  };
}

/** HTTP Basic sign-in: any username, the shared password. */
export function hasPassword(header, password) {
  const [scheme, encoded = ''] = String(header || '').split(' ');
  if (scheme !== 'Basic') return false;
  const given = Buffer.from(encoded, 'base64').toString('utf8').replace(/^[^:]*:/, '');
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(password));
}
