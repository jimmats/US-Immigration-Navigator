const form=document.querySelector('#question-form');
const question=document.querySelector('#question');
const askButton=document.querySelector('#ask-button');
const count=document.querySelector('#char-count');
const loading=document.querySelector('#loading-panel');
const results=document.querySelector('#results');
const errorPanel=document.querySelector('#error-panel');
const aboutDialog=document.querySelector('#about-dialog');
let lastAnswer='';let newsItems=[];let newsFilter='all';

question.addEventListener('input',()=>{count.textContent=`${question.value.length.toLocaleString()} / 1,800`;});
document.querySelectorAll('.topic-button').forEach(button=>button.addEventListener('click',()=>{question.value=button.dataset.prompt;question.dispatchEvent(new Event('input'));question.focus();window.scrollTo({top:0,behavior:'smooth'});}));
document.querySelector('#about-button').addEventListener('click',()=>aboutDialog.showModal());
document.querySelector('#close-about').addEventListener('click',()=>aboutDialog.close());
document.querySelector('#done-about').addEventListener('click',()=>aboutDialog.close());
document.querySelector('#refresh-news').addEventListener('click',loadNews);
document.querySelectorAll('.news-filter').forEach(button=>button.addEventListener('click',()=>{newsFilter=button.dataset.filter;document.querySelectorAll('.news-filter').forEach(b=>b.classList.toggle('selected',b===button));renderNews();}));
document.querySelector('#copy-button').addEventListener('click',async()=>{if(!lastAnswer)return;await navigator.clipboard.writeText(lastAnswer);const button=document.querySelector('#copy-button');button.textContent='Copied';setTimeout(()=>button.textContent='Copy answer',1300);});

form.addEventListener('submit',async event=>{
  event.preventDefault();const value=question.value.trim();if(!value)return;
  results.classList.add('hidden');errorPanel.classList.add('hidden');loading.classList.remove('hidden');askButton.disabled=true;
  const loadingTitle=document.querySelector('#loading-title');const loadingCopy=document.querySelector('#loading-copy');
  loadingTitle.textContent='Searching primary sources';loadingCopy.textContent='Checking statutes, regulations, agency guidance and decisions on official sites.';
  const timer=setTimeout(()=>{loadingTitle.textContent='Writing a cited answer';loadingCopy.textContent='This can take up to a minute.';},8000);
  try{const response=await fetch('/api/ask',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({question:value})});const data=await response.json();
    if(!response.ok){errorPanel.textContent=data.error||`Request failed (${response.status}).`;errorPanel.classList.remove('hidden');if(data.sources?.length)renderResults(data);return;}
    renderResults(data);}
  catch(error){errorPanel.textContent=error.message||'The research request failed.';errorPanel.classList.remove('hidden');}
  finally{clearTimeout(timer);loading.classList.add('hidden');askButton.disabled=false;}
});
function element(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function link(className,url,text){const a=element('a',className,text);if(/^https:\/\//i.test(url))a.href=url;a.target='_blank';a.rel='noreferrer';return a;}
function showDate(value){return new Date(value).toLocaleDateString(undefined,{timeZone:'UTC'});}
function showQuote(citation,source){
  const box=document.querySelector('#quote-box');
  box.replaceChildren(element('strong','',`Quoted passage ${citation.n}`),element('blockquote','',citation.quote),link('source-url',source.url,source.title));
  box.classList.remove('hidden');
  document.querySelectorAll('.source-card').forEach(card=>card.classList.toggle('active',card.dataset.index===String(citation.source)));
}
function renderResults(data){
  const sources=data.sources||[];const citations=data.citations||[];const segments=data.segments||[];
  const answer=document.querySelector('#answer-text');answer.replaceChildren();
  document.querySelector('#quote-box').classList.add('hidden');
  segments.forEach(segment=>{answer.append(document.createTextNode(segment.text));
    segment.cites.forEach(n=>{const citation=citations[n-1];const button=element('button','cite',String(n));button.type='button';button.title=citation.quote.slice(0,300);button.setAttribute('aria-label',`Show quoted passage ${n}`);button.addEventListener('click',()=>showQuote(citation,sources[citation.source]));answer.append(button);});});
  document.querySelector('.answer-card').classList.toggle('hidden',!segments.length);
  document.querySelector('#copy-button').classList.toggle('hidden',!segments.length);
  lastAnswer=segments.map(s=>s.text+s.cites.map(n=>`[${n}]`).join('')).join('')+'\n\n'+citations.map(c=>`[${c.n}] ${sources[c.source].title} ${sources[c.source].url}`).join('\n');
  document.querySelector('#answer-mode').textContent=data.model||'';
  const cited=new Set(citations.map(c=>c.source));
  document.querySelector('#evidence-count').textContent=`${cited.size} cited · ${sources.length} retrieved`;
  const container=document.querySelector('#source-list');container.replaceChildren();
  sources.map((source,index)=>({source,index})).sort((a,b)=>cited.has(b.index)-cited.has(a.index)).forEach(({source,index})=>{
    const card=element('article','source-card');card.dataset.index=index;
    const top=element('div','source-card-top');
    top.append(element('span',`source-tag ${sourceClass(source.sourceType)}`,source.sourceType),element('span',cited.has(index)?'cited-flag':'uncited-flag',cited.has(index)?`Cited: ${citations.filter(c=>c.source===index).map(c=>c.n).join(', ')}`:'Not cited'),element('span','source-date',source.publishedAt?showDate(source.publishedAt):'Retrieved live'));
    card.append(top,link('source-title',source.url,source.title),link('source-url',source.url,source.url),element('p','source-excerpt',source.excerpt));container.append(card);
  });
  const warnings=document.querySelector('#warnings');warnings.textContent=(data.warnings||[]).join(' ');warnings.classList.toggle('hidden',!warnings.textContent);
  document.querySelector('#freshness').textContent=data.generatedAt?`Sources searched ${new Date(data.generatedAt).toLocaleString()}`:'';
  results.classList.remove('hidden');results.scrollIntoView({behavior:'smooth',block:'start'});
}
function sourceClass(type){if(/statute|code|regulation|CFR/i.test(type||''))return 'blue';if(/USCIS|policy|Federal Register/i.test(type||''))return 'teal';return 'purple';}
async function checkHealth(){const label=document.querySelector('#api-status');const dot=document.querySelector('#api-dot');const hint=document.querySelector('#setup-hint');try{const r=await fetch('/api/health');const data=await r.json();dot.classList.toggle('online',Boolean(data.aiConfigured));dot.classList.toggle('offline',!data.aiConfigured);label.textContent=data.aiConfigured?'Claude API · ready':'Claude API key required';hint.classList.toggle('hidden',Boolean(data.aiConfigured));}catch{dot.classList.add('offline');label.textContent='Server unavailable';hint.classList.remove('hidden');}}
checkHealth();setInterval(checkHealth,30000);loadNews();
async function loadNews(){
  const button=document.querySelector('#refresh-news');const loading=document.querySelector('#news-loading');const error=document.querySelector('#news-error');button.disabled=true;loading.classList.remove('hidden');error.classList.add('hidden');
  try{const r=await fetch('/api/news');const data=await r.json();if(!r.ok&&!data.news)throw new Error(data.error||'Could not retrieve updates.');newsItems=data.news||[];if(data.warnings?.length){error.textContent=data.warnings.join(' ');error.classList.remove('hidden');}document.querySelector('#news-updated').textContent=(data.status||[]).map(s=>`${s.name}: ${s.count}`).join(' · ')+(data.refreshedAt?` · checked ${new Date(data.refreshedAt).toLocaleTimeString()}`:'');const pages=document.querySelector('#news-pages');pages.replaceChildren('Official pages: ',...(data.status||[]).map(s=>link('source-url',s.page,s.name)));renderNews();}
  catch(e){error.textContent=e.message||'Could not retrieve updates.';error.classList.remove('hidden');if(!newsItems.length)document.querySelector('#news-empty').classList.remove('hidden');}
  finally{loading.classList.add('hidden');button.disabled=false;}
}
function renderNews(){
  const list=document.querySelector('#news-list');const empty=document.querySelector('#news-empty');list.replaceChildren();const visible=newsItems.filter(item=>newsFilter==='all'||item.sourceType===newsFilter);if(!visible.length){empty.classList.remove('hidden');return;}empty.classList.add('hidden');
  visible.forEach(item=>{const card=document.createElement('article');card.className='news-item';const top=document.createElement('div');top.className='news-item-top';const badge=document.createElement('span');badge.className=`news-kind ${sourceClass(item.sourceType)}`;badge.textContent=item.sourceType||'Official update';const date=document.createElement('span');date.className='news-date';date.textContent=item.publishedAt?showDate(item.publishedAt):item.dateLabel||'Date in source';top.append(badge,date);const title=document.createElement('a');title.className='news-item-title';if(/^https:\/\//i.test(item.url))title.href=item.url;title.target='_blank';title.rel='noreferrer';title.textContent=item.title;const excerpt=document.createElement('p');excerpt.className='news-item-excerpt';excerpt.textContent=item.excerpt||'Open the original source for details.';card.append(top,title,excerpt);list.append(card);});
}
