import { transport } from './http.mjs';
import { isOfficial } from './official.mjs';
import { cleanText, decodeEntities, mainText, passages, score, isoDate } from './text.mjs';

const USER_AGENT = 'USImmigrationNavigator/0.4 (public legal-source research prototype)';
const USCIS = 'https://www.uscis.gov';
const EOIR_VOLUMES = ['https://www.justice.gov/eoir/volume-30', 'https://www.justice.gov/eoir/volume-29'];
const USCIS_FEED = `${USCIS}/news/rss-feed/59144`;
const POLICY_UPDATES = `${USCIS}/policy-manual/updates`;

async function request(url, { headers = {}, timeout = 10_000 } = {}) {
  const response = await transport.fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', ...headers }, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}
const getText = async (url, opts) => { const r = await request(url, opts); return { body: await r.text(), url: r.url || String(url) }; };
const getJson = async (url, opts) => (await request(url, opts)).json();

function doc(query, { sourceType, title, url, text, publishedAt = null, maxChars }) {
  const blocks = passages(query, text, maxChars);
  return blocks.length ? { sourceType, title, url, publishedAt, blocks, score: score(query, `${title} ${blocks.join(' ')}`) } : null;
}

/** Fulfilled results only; throw if every attempt failed so the user is told. */
async function settle(tasks) {
  const results = await Promise.allSettled(tasks);
  const ok = results.filter(r => r.status === 'fulfilled').flatMap(r => r.value).filter(Boolean);
  if (results.length && results.every(r => r.status === 'rejected')) throw results[0].reason;
  return ok;
}
const best = (docs, n) => docs.sort((a, b) => b.score - a.score).slice(0, n);

const ASYLUM = /asyl|refugee|i-?589|persecut|credible fear|withholding of removal|convention against torture/i;
/** Asylum always gets its core law, whatever the search planner suggests. */
export function withCoreLaw(question, plan) {
  if (!ASYLUM.test(question)) return plan;
  const merge = (core, extra, max) => [...new Set([...core, ...extra])].slice(0, max);
  return { ...plan, usc: merge(['1158', '1231'], plan.usc, 4), cfr: merge(['208.4', '208.13', '208.16', '208.7', '1208.4'], plan.cfr, 6) };
}

const PAGES = [
  [ASYLUM, [
    ['Form I-589, Application for Asylum', `${USCIS}/i-589`],
    ['The Affirmative Asylum Process', `${USCIS}/humanitarian/refugees-and-asylum/asylum/the-affirmative-asylum-process`],
    ['Asylum', `${USCIS}/humanitarian/refugees-and-asylum/asylum`],
  ]],
  [/h-?1b|specialty occupation/i, [['H-1B Specialty Occupations', `${USCIS}/working-in-the-united-states/h-1b-specialty-occupations`]]],
  [/eb-?3|skilled worker|third preference/i, [['Employment-Based Third Preference EB-3', `${USCIS}/working-in-the-united-states/permanent-workers/employment-based-immigration-third-preference-eb-3`]]],
  [/perm\b|labor certification/i, [['Permanent Labor Certification (Department of Labor)', 'https://www.dol.gov/agencies/eta/foreign-labor/programs/permanent']]],
  [/green card|adjust|i-?485|permanent resident/i, [['Adjustment of Status', `${USCIS}/green-card/green-card-processes-and-procedures/adjustment-of-status`]]],
  [/work permit|employment authori[sz]ation|i-?765|\bead\b/i, [['Form I-765, Employment Authorization', `${USCIS}/i-765`]]],
  [/student|f-?1\b|opt\b|stem/i, [['Policy Manual: Practical Training for F-1 Students', `${USCIS}/policy-manual/volume-2-part-f-chapter-5`]]],
  [/citizen|naturali[sz]|n-?400/i, [['Form N-400, Application for Naturalization', `${USCIS}/n-400`]]],
  [/tps|temporary protected/i, [['Temporary Protected Status', `${USCIS}/humanitarian/temporary-protected-status`]]],
];
export const officialPages = question => PAGES.filter(([pattern]) => pattern.test(question)).flatMap(([, pages]) => pages).slice(0, 4);

async function uscis(question) {
  const pages = [...officialPages(question), ['USCIS Policy Manual Updates', POLICY_UPDATES]];
  return best(await settle(pages.map(async ([title, url]) => {
    const page = await getText(url);
    return doc(question, { sourceType: 'USCIS guidance', title, url: page.url, text: mainText(page.body) });
  })), 4);
}

/** Statute text only: drop the editorial and amendment notes that follow it. */
export const statuteText = html => mainText(html).split(/\n(?:Editorial Notes|Statutory Notes and Related Subsidiaries)\b/)[0];

async function uscode(question, plan) {
  return settle(plan.usc.map(async section => {
    const url = `https://uscode.house.gov/us/usc/t8/s${section}/`;
    const page = await getText(url, { timeout: 15_000 });
    const text = statuteText(page.body);
    if (!text.includes(section)) return null;
    return doc(question, { sourceType: 'U.S. Code', title: `8 U.S.C. § ${section}`, url, text, maxChars: 7000 });
  }));
}

export const currentSections = results => (results || []).filter(r => !r.ends_on && r.hierarchy?.section).map(r => r.hierarchy.section);

async function ecfr(question, plan) {
  const search = new URL('https://www.ecfr.gov/api/search/v1/results');
  search.searchParams.set('query', plan.keywords);
  search.searchParams.set('hierarchy[title]', '8');
  search.searchParams.set('per_page', '20');
  const [found, titles] = await Promise.all([
    getJson(search).catch(error => { if (!plan.cfr.length) throw error; return { results: [] }; }),
    getJson('https://www.ecfr.gov/api/versioner/v1/titles.json'),
  ]);
  const date = titles.titles.find(t => t.number === 8).up_to_date_as_of;
  const sections = [...new Set([...plan.cfr, ...currentSections(found.results)])].slice(0, 6);
  return settle(sections.map(async section => {
    const xml = await getText(`https://www.ecfr.gov/api/versioner/v1/full/${date}/title-8.xml?part=${section.split('.')[0]}&section=${section}`);
    return doc(question, { sourceType: 'Federal regulation', title: `8 CFR § ${section}`, url: `https://www.ecfr.gov/current/title-8/section-${section}`, text: cleanText(xml.body) });
  }));
}

function federalRegisterUrl({ term, perPage, order }) {
  const url = new URL('https://www.federalregister.gov/api/v1/documents.json');
  url.searchParams.set('per_page', String(perPage));
  url.searchParams.set('order', order);
  if (term) url.searchParams.set('conditions[term]', term);
  for (const agency of ['u-s-citizenship-and-immigration-services', 'executive-office-for-immigration-review']) url.searchParams.append('conditions[agencies][]', agency);
  for (const field of ['title', 'abstract', 'publication_date', 'html_url', 'type']) url.searchParams.append('fields[]', field);
  return url;
}

async function federalRegister(question, plan) {
  const data = await getJson(federalRegisterUrl({ term: plan.keywords, perPage: 4, order: 'relevance' }));
  return (data.results || []).map(d => doc(question, { sourceType: `Federal Register ${String(d.type || 'document').toLowerCase()}`, title: d.title, url: d.html_url, text: d.abstract, publishedAt: d.publication_date, maxChars: 1800 })).filter(Boolean).slice(0, 3);
}

export function anchors(html, base) {
  const out = [];
  const pattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    const title = cleanText(match[2]);
    if (title.length < 6) continue;
    try {
      const url = new URL(decodeEntities(match[1]), base);
      if (url.protocol !== 'https:') continue;
      const context = cleanText(html.slice(Math.max(0, match.index - 300), pattern.lastIndex + 900));
      out.push({ title: title.slice(0, 240), url: url.href, context });
    } catch {}
  }
  return out;
}

const CITATION = /(\d+) I&N Dec\. (\d+) \(((?:BIA|A\.?G\.?)[^)]*?(\d{4}))\)/g;

/**
 * EOIR volume pages list "Name, 29 I&N Dec. 865 (BIA 2026)", then a link labelled "ID 4239 (PDF)",
 * then a summary. Read them as text with link markers so table markup does not matter.
 */
export function parseDecisions(html, base) {
  const links = [];
  const marked = String(html).replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<\/a>/gi, (whole, href) => {
    try {
      const url = new URL(decodeEntities(href), base).href;
      if (!/\/media\/\d+\/dl|\.pdf/i.test(url) || !isOfficial(url)) return whole;
      return ` \u00a7LINK${links.push(url) - 1}\u00a7 `;
    } catch { return whole; }
  });
  const text = cleanText(marked.replace(/<\/t[dh]>/gi, ' '));
  const found = [...text.matchAll(CITATION)].map(m => {
    const before = text.slice(Math.max(0, m.index - 140), m.index);
    const name = before.split(/\n|\u00a7/).pop().replace(/^\s*matter of\s+/i, '').replace(/[\s,]+$/, '').trim();
    return { match: m, name, start: m.index - before.split(/\n|\u00a7/).pop().length };
  });
  return found.map((entry, i) => {
    const [citation, volume, page, , year] = entry.match;
    const after = text.slice(entry.match.index + citation.length, found[i + 1]?.start ?? entry.match.index + 1500);
    const link = after.match(/^[^\n]{0,80}?\n?\s*\u00a7LINK(\d+)\u00a7/);
    if (!link || !entry.name || entry.name.length > 90) return null;
    return {
      title: `Matter of ${entry.name}, ${citation}`,
      url: links[link[1]],
      context: after.replace(/\u00a7LINK\d+\u00a7|\(PDF[^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 900),
      year: Number(year),
      order: Number(volume) * 100000 + Number(page),
    };
  }).filter(Boolean);
}

async function eoirDecisions() {
  const all = await settle(EOIR_VOLUMES.map(async volume => {
    const page = await getText(volume, { timeout: 20_000 });
    return parseDecisions(page.body, page.url);
  }));
  if (!all.length) throw new Error('the page layout was not recognised');
  return [...new Map(all.map(d => [d.url, d])).values()].sort((a, b) => b.order - a.order);
}

async function eoir(question, plan) {
  const matches = (await eoirDecisions()).map(d => ({ ...d, s: score(`${question} ${plan.keywords}`, `${d.title} ${d.context}`) })).filter(d => d.s > 2).sort((a, b) => b.s - a.s);
  return matches.slice(0, 3).map(d => doc(question, { sourceType: 'EOIR precedent decision (summary)', title: d.title, url: d.url, text: d.context, maxChars: 1200 })).filter(Boolean);
}

export const PROVIDERS = [['U.S. Code', uscode], ['8 CFR', ecfr], ['USCIS', uscis], ['EOIR', eoir], ['Federal Register', federalRegister]];

export async function retrieveEvidence(question, rawPlan) {
  const plan = withCoreLaw(question, rawPlan);
  const results = await Promise.allSettled(PROVIDERS.map(([, run]) => run === uscis ? run(question) : run(question, plan)));
  const docs = [];
  const warnings = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') docs.push(...result.value);
    else warnings.push(`Direct ${PROVIDERS[i][0]} retrieval failed (${result.reason?.message || 'source error'}).`);
  });
  // Provider order is authority order; the same URL is only sent once, and only official links pass.
  return { docs: [...new Map(docs.filter(d => isOfficial(d.url)).map(d => [d.url, d])).values()].slice(0, 20), warnings };
}

// ---- Updates panel ----

const tag = (xml, name) => decodeEntities(xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1]?.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '') || '').trim();

export function parseFeed(xml) {
  return (String(xml).match(/<item\b[\s\S]*?<\/item>/gi) || []).map(item => ({
    title: cleanText(tag(item, 'title')),
    url: tag(item, 'link').replace(/^http:/, 'https:'),
    excerpt: cleanText(tag(item, 'description')).slice(0, 400),
    publishedAt: isoDate(tag(item, 'pubDate').replace(/^\w{3}, /, '').replace(/ \d\d:\d\d.*$/, '')),
  })).filter(x => x.title && isOfficial(x.url));
}

/** Policy Manual updates link to PDFs named YYYYMMDD-Topic.pdf. */
export function parsePolicyUpdates(html, base) {
  return anchors(html, base).map(a => {
    const file = a.url.match(/policy-manual-updates\/(\d{4})(\d{2})(\d{2})-([^/?]+)\.pdf/i);
    if (!file || !isOfficial(a.url)) return null;
    const name = decodeURIComponent(file[4]).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ');
    return { title: a.title.length > 25 ? a.title : `Policy alert: ${name}`, url: a.url, excerpt: a.context.slice(0, 400), publishedAt: `${file[1]}-${file[2]}-${file[3]}` };
  }).filter(Boolean);
}

async function uscisUpdates() {
  const results = await Promise.allSettled([
    getText(POLICY_UPDATES).then(p => parsePolicyUpdates(p.body, p.url)),
    getText(USCIS_FEED).then(p => parseFeed(p.body)),
  ]);
  const items = results.flatMap(r => r.status === 'fulfilled' ? r.value : []);
  if (!items.length) throw new Error(results.find(r => r.status === 'rejected')?.reason?.message || 'the page layout was not recognised');
  return [...new Map(items.map(x => [x.url, x])).values()].sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || '')).slice(0, 8);
}

async function federalRegisterUpdates() {
  const data = await getJson(federalRegisterUrl({ perPage: 8, order: 'newest' }));
  return (data.results || []).map(d => ({ title: d.title, url: d.html_url, excerpt: cleanText(d.abstract).slice(0, 400), publishedAt: isoDate(d.publication_date) }));
}

async function eoirUpdates() {
  return (await eoirDecisions()).slice(0, 8).map(d => ({ title: d.title, url: d.url, excerpt: d.context.slice(0, 400), publishedAt: null, dateLabel: String(d.year) }));
}

const FEEDS = [
  { name: 'USCIS', sourceType: 'USCIS update', run: uscisUpdates, page: POLICY_UPDATES },
  { name: 'Federal Register', sourceType: 'Federal Register', run: federalRegisterUpdates, page: 'https://www.federalregister.gov/agencies/u-s-citizenship-and-immigration-services' },
  { name: 'EOIR', sourceType: 'EOIR precedent decision', run: eoirUpdates, page: 'https://www.justice.gov/eoir/ag-bia-decisions' },
];

/** `backup` supplies USCIS search hits when uscis.gov refuses the direct request. */
export async function retrieveNews({ backup } = {}) {
  const lists = await Promise.all(FEEDS.map(async feed => {
    let items = [];
    let via = 'direct';
    let error = '';
    try { items = await feed.run(); }
    catch (e) { error = e.message; }
    if (!items.length && feed.name === 'USCIS' && backup) {
      try {
        items = (await backup('latest USCIS policy manual updates and alerts')).slice(0, 8).map(r => ({ title: r.title, url: r.url, excerpt: 'Found by web search of uscis.gov; open the page to confirm its date.', publishedAt: null, dateLabel: r.page_age || 'Search result' }));
        via = 'search';
      } catch (e) { error = e.message; }
    }
    return { feed, via, error, items: items.filter(x => isOfficial(x.url)).map(x => ({ ...x, sourceType: feed.sourceType })) };
  }));

  // Alternate sources so no one of them is buried at the bottom.
  const news = [];
  for (let i = 0; i < 8; i++) for (const list of lists) if (list.items[i]) news.push(list.items[i]);
  const warnings = lists.flatMap(({ feed, via, error, items }) =>
    !items.length ? [`${feed.name} updates unavailable (${error || 'no items returned'}).`]
      : via === 'search' ? ['USCIS blocked the direct request, so its items come from a search of uscis.gov and may not be the newest.'] : []);
  const status = lists.map(({ feed, via, items }) => ({ name: feed.name, count: items.length, via, page: feed.page }));
  return { news, warnings, status, refreshedAt: new Date().toISOString() };
}
