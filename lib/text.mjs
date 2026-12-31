const ENTITIES = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', sect: '§', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export function decodeEntities(value) {
  return String(value || '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
}

export function cleanText(html) {
  return decodeEntities(String(html || '')
    .replace(/<(script|style|noscript|svg|header|footer|nav)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|section|article|tr|P|HEAD)>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[\s]*/g, '\n')
    .trim();
}

// Prefer the <main> region so menus and banners are not cited as authority.
export function mainText(html) {
  const main = String(html || '').match(/<main\b[\s\S]*<\/main>/i);
  return cleanText(main ? main[0] : html);
}

const STOP = new Set('the and for with that this from what when where which will would could should have has had are was were you your about into does can how why who not but all any its their them then than been being after before under over also based case cases question immigration immigrant uscis'.split(' '));

export function score(query, value) {
  const wanted = new Set((String(query).toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) || []).filter(t => !STOP.has(t)));
  const haystack = String(value || '').toLowerCase();
  let total = 0;
  for (const term of wanted) if (haystack.includes(term)) total += term.length > 5 ? 2 : 1;
  return total;
}

/** Split into passage-sized blocks, keep the most relevant ones, restore document order. */
export function passages(query, text, maxChars = 4500, size = 700) {
  const blocks = [];
  let current = '';
  const sentences = String(text || '').split(/(?<=[.!?;:])\s+|\n+/).map(s => s.trim()).filter(Boolean);
  for (const sentence of sentences) {
    for (let i = 0; i < sentence.length; i += size) {
      const piece = sentence.slice(i, i + size);
      if (current && current.length + piece.length + 1 > size) { blocks.push(current); current = ''; }
      current = current ? `${current} ${piece}` : piece;
    }
  }
  if (current) blocks.push(current);
  const ranked = blocks.map((block, i) => ({ block, i, s: score(query, block) })).sort((a, b) => b.s - a.s || a.i - b.i);
  const chosen = [];
  let used = 0;
  for (const item of ranked) {
    if (used + item.block.length > maxChars) continue;
    chosen.push(item);
    used += item.block.length;
  }
  return chosen.sort((a, b) => a.i - b.i).map(x => x.block);
}

export function isoDate(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const parsed = new Date(`${value} UTC`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}
