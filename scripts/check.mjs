// Live test of every official source from this computer. No API key or credit is used.
import { PROVIDERS, retrieveNews } from '../lib/sources.mjs';

const question = 'What is the one-year filing deadline for asylum and what are the exceptions?';
const plan = { keywords: 'asylum filing deadline', usc: ['1158'], cfr: ['208.4'] };
const line = (ok, name, detail) => console.log(`${ok ? 'OK  ' : 'FAIL'}  ${name.padEnd(28)} ${detail}`);

console.log('\nUpdates panel');
const { news, status } = await retrieveNews();
for (const s of status) line(s.count > 0, s.name, s.count ? `${s.count} items, newest: ${news.find(n => n.url && n.sourceType.startsWith(s.name))?.url}` : `0 items (${s.page})`);

console.log('\nAsylum sources for answers');
for (const [name, run] of PROVIDERS) {
  try {
    const docs = await (name === 'USCIS' ? run(question) : run(question, plan));
    line(docs.length > 0, name, docs.length ? `${docs.length} passages, e.g. ${docs[0].url}` : 'nothing matched');
  } catch (error) { line(false, name, error.message); }
}
