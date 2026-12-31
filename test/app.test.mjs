import test from 'node:test';
import assert from 'node:assert/strict';
import { findIdentifier, isTrustedPost, isLocalHost } from '../lib/security.mjs';
import { parseEnv } from '../lib/config.mjs';
import { passages, isoDate, decodeEntities } from '../lib/text.mjs';
import { sanitizePlan, parseAnswer, buildRequest } from '../lib/claude.mjs';
import { currentSections, statuteText, parseDecisions, parseFeed, parsePolicyUpdates, withCoreLaw, retrieveNews } from '../lib/sources.mjs';
import { isOfficial } from '../lib/official.mjs';
import { transport } from '../lib/http.mjs';
import { createServer } from '../server.mjs';

test('identifiers are caught and ordinary questions are not', () => {
  for (const text of ['My receipt is IOE0912345678', 'A123456789 has a hearing', 'alien number 123-456-789', 'SSN 123-45-6789', 'passport number B1234567']) assert.ok(findIdentifier(text), text);
  for (const text of ['What is the one-year deadline under 8 U.S.C. 1158?', 'Can I file Form I-485 in 2026?', 'Is my passport required for Form I-765?']) assert.equal(findIdentifier(text), null, text);
});

test('other sites cannot post to the local server', () => {
  const headers = { host: 'localhost:3000', 'content-type': 'application/json' };
  assert.ok(isTrustedPost({ ...headers, origin: 'http://localhost:3000' }));
  assert.ok(!isTrustedPost({ ...headers, origin: 'https://evil.example' }));
  assert.ok(!isTrustedPost({ ...headers, 'content-type': 'text/plain' }));
  assert.ok(!isLocalHost('evil.example:3000'));
});

test('helpers', () => {
  assert.deepEqual(parseEnv('export A="x y"\nB=z # note\nC=   # empty'), { A: 'x y', B: 'z', C: '' });
  assert.equal(isoDate('December 1, 2026'), '2026-12-01');
  assert.equal(decodeEntities('&sect; &#99999999;'), '§  ');
  const blocks = passages('asylum deadline', `${'Unrelated filler sentence. '.repeat(400)}The asylum deadline is one year.`, 1500);
  assert.ok(blocks.join(' ').includes('asylum deadline') && blocks.join('').length <= 1500);
  assert.deepEqual(sanitizePlan({ keywords: 'asylum', usc_sections: ['1158', '../x'], cfr_sections: ['208.4', '208.4?a=1'] }, 'q'), { keywords: 'asylum', usc: ['1158'], cfr: ['208.4'] });
  assert.deepEqual(currentSections([{ ends_on: null, hierarchy: { section: '208.4' } }, { ends_on: '2020-01-01', hierarchy: { section: '208.5' } }]), ['208.4']);
  assert.equal(statuteText('<main><p>8 U.S.C. 1158</p>\n<h4>Editorial Notes</h4><p>old</p></main>'), '8 U.S.C. 1158');
});

test('citations are numbered from API data', () => {
  const cite = { type: 'search_result_location', search_result_index: 0, start_block_index: 0, end_block_index: 1, cited_text: 'quote' };
  const answer = parseAnswer({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'A', citations: [cite] }, { type: 'text', text: ' B', citations: [cite] }], stop_reason: 'end_turn' });
  assert.equal(answer.citations.length, 1);
  assert.deepEqual(answer.segments.map(s => s.cites), [[1], [1]]);
  assert.throws(() => parseAnswer({ stop_reason: 'refusal', content: [] }), /declined/);
  const web = url => ({ type: 'web_search_result_location', url, title: 'T', cited_text: 'q' });
  const searched = parseAnswer({ content: [{ type: 'text', text: 'Let me search.' }, { type: 'server_tool_use' }, { type: 'text', text: 'Rule.', citations: [web('https://www.uscis.gov/i-589'), web('https://example.com/x')] }] }, 2);
  assert.deepEqual(searched.segments, [{ text: 'Rule.', cites: [1] }]);
  assert.equal(searched.citations[0].source, 2);
  assert.deepEqual(searched.extraSources.map(s => s.url), ['https://www.uscis.gov/i-589']);
  const request = buildRequest('m', 'q', [{ url: 'https://x', title: 't', sourceType: 's', blocks: ['b'] }], '2026-12-29');
  assert.equal(request.messages[0].content[0].citations.enabled, true);
});

test('only official links are allowed', () => {
  for (const url of ['https://www.uscis.gov/x', 'https://travel.state.gov/y', 'https://uscode.house.gov/z']) assert.ok(isOfficial(url), url);
  for (const url of ['http://www.uscis.gov/x', 'https://uscis.gov.evil.com/', 'https://eviluscis.gov/', 'https://www.courtlistener.com/']) assert.ok(!isOfficial(url), url);
});

// Shaped like the live EOIR volume page: the link text is only an ID number.
const EOIR_HTML = `<main><table><tr><td><strong>A-Q-R-K-</strong>, 29 I&amp;N Dec. 865 (BIA 2026)</td><td><a href="/eoir/media/1459986/dl?inline">ID 4239</a> (PDF)</td></tr></table><p>An asylum applicant must show a nexus.</p><hr>
<table><tr><td><strong>R-P-L-</strong>, 29 I&amp;N Dec. 859 (BIA 2026)</td><td><a href="/eoir/media/1459551/dl?inline">ID 4238</a> (PDF)</td></tr></table><p>Bond was denied.</p></main>`;

test('update sources are parsed', () => {
  const decisions = parseDecisions(EOIR_HTML, 'https://www.justice.gov/eoir/volume-29');
  assert.deepEqual(decisions.map(d => d.title), ['Matter of A-Q-R-K-, 29 I&N Dec. 865 (BIA 2026)', 'Matter of R-P-L-, 29 I&N Dec. 859 (BIA 2026)']);
  assert.equal(decisions[0].url, 'https://www.justice.gov/eoir/media/1459986/dl?inline');
  assert.match(decisions[0].context, /nexus/);
  assert.doesNotMatch(decisions[0].context, /Bond/);
  const [item] = parseFeed('<item><title>News</title><link>https://www.uscis.gov/n</link><pubDate>Mon, 28 Dec 2026 10:00:00 EST</pubDate></item>');
  assert.equal(item.publishedAt, '2026-12-28');
  const [alert] = parsePolicyUpdates('<a href="/sites/default/files/document/policy-manual-updates/20260818-PublicChargeFinalRule.pdf">Policy Alert</a>', 'https://www.uscis.gov/policy-manual/updates');
  assert.equal(alert.publishedAt, '2026-08-18');
  assert.deepEqual(withCoreLaw('asylum deadline', { usc: [], cfr: [] }).usc, ['1158', '1231']);
});

test('updates show all three sources, with a backup when USCIS blocks', async t => {
  const realFetch = globalThis.fetch;
  const original = transport.fetch;
  t.after(() => { transport.fetch = original; });
  transport.fetch = async input => {
    const url = String(input);
    if (url.includes('uscis.gov')) return new Response('blocked', { status: 403 });
    if (url.endsWith('volume-29')) return new Response(EOIR_HTML);
    if (url.includes('federalregister.gov')) return new Response(JSON.stringify({ results: [{ title: 'Rule', html_url: 'https://www.federalregister.gov/d/1', publication_date: '2026-12-28' }] }));
    return new Response('missing', { status: 404 });
  };
  const data = await retrieveNews({ backup: async () => [{ title: 'Alert', url: 'https://www.uscis.gov/a' }] });
  assert.deepEqual(data.status.map(s => [s.name, s.count, s.via]), [['USCIS', 1, 'search'], ['Federal Register', 1, 'direct'], ['EOIR', 2, 'direct']]);
  assert.equal(data.warnings.length, 1);
});

test('full request flow with stubbed providers', async t => {
  const realFetch = globalThis.fetch;
  const original = transport.fetch;
  const calls = [];
  process.env.ANTHROPIC_API_KEY = 'test-key';
  transport.fetch = async (input, options = {}) => {
    const url = String(input);
    calls.push(url);
    const reply = value => new Response(typeof value === 'string' ? value : JSON.stringify(value));
    if (url.includes('api.anthropic.com')) {
      const body = JSON.parse(options.body);
      if (body.output_config.format) return reply({ content: [{ type: 'text', text: '{"keywords":"asylum deadline","usc_sections":["1158"],"cfr_sections":["208.4"]}' }] });
      return reply({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: 'File within one year.', citations: [{ type: 'search_result_location', search_result_index: 0, start_block_index: 0, end_block_index: 1, cited_text: '(B) Time limit.' }] }] });
    }
    if (url.includes('uscode.house.gov')) return reply('<main><p>8 U.S.C. 1158: Asylum. The application must be filed within 1 year.</p></main>');
    if (url.includes('titles.json')) return reply({ titles: [{ number: 8, up_to_date_as_of: '2026-12-24' }] });
    if (url.includes('/versioner/')) return reply('<DIV8><P>§ 208.4 Filing the application. One-year deadline.</P></DIV8>');
    return new Response('nope', { status: 503 });
  };
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); transport.fetch = original; delete process.env.ANTHROPIC_API_KEY; });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = question => realFetch(`${base}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question }) });

  const response = await post('What is the asylum filing deadline?');
  const data = await response.json();
  assert.equal(response.status, 200, data.error);
  assert.equal(data.citations[0].source, 0);
  assert.equal(data.sources[0].sourceType, 'U.S. Code');
  assert.ok(data.warnings.some(w => w.includes('retrieval failed')));

  const before = calls.length;
  assert.equal((await post('My A123456789 case is pending')).status, 400);
  assert.equal(calls.length, before, 'identifiers never leave the machine');
  assert.equal((await realFetch(`${base}/.env`)).status, 404);
  assert.equal((await realFetch(`${base}/`)).status, 200);
});

test('hosted mode requires the password and the right domain', async t => {
  const { request } = await import('node:http');
  process.env.PUBLIC_HOST = 'nav.example.com';
  process.env.APP_PASSWORD = 'a-long-test-password';
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); delete process.env.PUBLIC_HOST; delete process.env.APP_PASSWORD; });
  const status = (host, password) => new Promise((resolve, reject) => {
    const headers = { host, ...(password && { authorization: `Basic ${Buffer.from(`me:${password}`).toString('base64')}` }) };
    request({ port: server.address().port, path: '/', headers }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
  });
  assert.equal(await status('nav.example.com'), 401);
  assert.equal(await status('nav.example.com', 'wrong'), 401);
  assert.equal(await status('nav.example.com', 'a-long-test-password'), 200);
  assert.equal(await status('evil.example.com', 'a-long-test-password'), 403);
  process.env.APP_PASSWORD = 'short';
  assert.equal(await status('nav.example.com', 'short'), 503);
});

test('the request helper follows redirects and unzips', async t => {
  const { createServer: web } = await import('node:http');
  const { gzipSync } = await import('node:zlib');
  const server = web((req, res) => {
    if (req.url === '/a') return res.writeHead(302, { location: '/b' }).end();
    res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('{"ok":1}'));
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const response = await transport.fetch(`http://127.0.0.1:${server.address().port}/a`);
  assert.deepEqual(await response.json(), { ok: 1 });
  await assert.rejects(transport.fetch(`http://127.0.0.1:${server.address().port}/b`, { signal: AbortSignal.abort() }));
});
