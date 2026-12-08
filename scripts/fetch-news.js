/* simplify - daily story drafter (runs in GitHub Actions, free).
   RSS headlines + short snippets -> Gemini drafts a plain-language story in simplify's format -> saved as a DRAFT in
   Supabase. Nothing is shown to readers until the editor approves it in /review.
   We never copy full articles: only the headline and the publisher's own short RSS snippet are used, and every
   story links back to the original source.
   Env: SUPABASE_URL, SUPABASE_SERVICE_KEY, GEMINI_API_KEY. Optional: MAX_NEW (default 10), GEMINI_MODEL. */

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
// Tried in order; a model that returns 404 (not available to this key) is skipped for the rest of the run.
const MODELS = (process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : []).concat(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-2.5-flash-lite']);
let modelIdx = 0;
let MODEL = MODELS[0];
const MAX_NEW = Math.max(1, parseInt(process.env.MAX_NEW, 10) || 10);
const PER_FEED = 4;
const MAX_AGE_H = 48;

// Edit this list to add or remove sources. A feed that fails is skipped (see the Action log).
const FEEDS = [
  { name: 'RBI', url: 'https://www.rbi.org.in/pressreleases_rss.xml' },
  { name: 'PIB', url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3' },
  { name: 'SEBI', url: 'https://www.sebi.gov.in/sebirss.xml' },
  { name: 'Mint', url: 'https://www.livemint.com/rss/markets' },
  { name: 'Mint', url: 'https://www.livemint.com/rss/economy' },
  { name: 'The Economic Times', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
  { name: 'The Economic Times', url: 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms' },
  { name: 'The Hindu BusinessLine', url: 'https://www.thehindubusinessline.com/markets/feeder/default.rss' },
  { name: 'The Hindu BusinessLine', url: 'https://www.thehindubusinessline.com/economy/feeder/default.rss' },
];

const TAGS = ['Markets', 'Policy', 'Technology', 'Startups', 'Economy', 'AI'];
const CATEGORIES = ['Policy', 'Markets', 'Business', 'Finance', 'Global', 'Economy', 'Technology'];
const CONCEPTS = ['repo-rate', 'bond-yields', 'nim', 'monetary-policy', 'inflation', 'supply-chain', 'fdi', 'ipo',
  'valuation', 'current-account-deficit', 'yoy', 'nbfc', 'credit-growth', 'gdp', 'fii-flows'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function timed(url, opts, ms) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms || 20000);
  try { return await fetch(url, Object.assign({}, opts, { signal: c.signal })); } finally { clearTimeout(t); }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: '-', mdash: '-', hellip: '...' };
function clean(s) {
  s = String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = s.replace(/<[^>]*>/g, ' ');
  s = s.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)));
  s = s.replace(/&([a-z]+);/gi, (m, n) => (ENT[n.toLowerCase()] !== undefined ? ENT[n.toLowerCase()] : m));
  return s.replace(/\s+/g, ' ').trim();
}
function tag(block, name) {
  const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(block);
  return m ? m[1] : '';
}
function parseFeed(xml) {
  const out = [];
  const re = /<(item|entry)[\s>][\s\S]*?<\/\1>/gi; let m;
  while ((m = re.exec(xml))) {
    const b = m[0];
    let link = clean(tag(b, 'link'));
    if (!link) { const h = /<link[^>]*href="([^"]+)"/i.exec(b); link = h ? h[1] : ''; }
    const title = clean(tag(b, 'title'));
    const snippet = clean(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded')).slice(0, 500);
    const when = Date.parse(clean(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')));
    if (title && /^https?:\/\//.test(link)) out.push({ title, link, snippet, ts: isNaN(when) ? Date.now() : when });
  }
  return out;
}

async function sb(path, opts) {
  return timed(SUPABASE_URL + '/rest/v1/' + path, Object.assign({}, opts, {
    headers: Object.assign({ apikey: SERVICE_KEY, Authorization: 'Bearer ' + SERVICE_KEY, 'Content-Type': 'application/json' }, (opts && opts.headers) || {}),
  }), 20000);
}

function pick(arr, allowed, max) {
  return (Array.isArray(arr) ? arr : []).map(String).filter(x => allowed.includes(x)).slice(0, max);
}
function str(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }

const PROMPT = [
  'You write for "simplify", an app that helps people new to finance and economics understand the news.',
  'You are given ONE news item: a headline and the publisher\'s short snippet. Draft a plain-language explainer.',
  'Rules:',
  '- Facts about the event must come only from the headline and snippet. Never invent numbers, names, quotes or dates.',
  '- Give real depth: explain HOW and WHY in plain words (for example how a rate move reaches loans, savings, prices or jobs). Sentences about this wider picture may use well-established general knowledge, but each must start with "General background:" and must contain no specific figures, names or dates that are not in the headline or snippet.',
  '- Never write "the source does not say". If the snippet is thin, fill the gap with labelled general background and keep it short.',
  '- The summary is a fuller 7-9 sentence overview (about 900-1200 chars) of the whole story and its wider context, for someone who reads nothing else. The four sections below it add detail and must not simply repeat the summary.',
  '- Write in English even if the source is in another language.',
  '- Plain words, no jargon without a short explanation. No investment, tax or legal advice. Do not tell anyone to buy or sell.',
  '- Do not copy sentences from the snippet; paraphrase.',
  'Return ONLY JSON with these keys: headline (max 90 chars, plain), dek (one sentence, max 160 chars), category (one of: ' + CATEGORIES.join(', ') + '),',
  'tags (1-3 of: ' + TAGS.join(', ') + '), summary (7-9 sentences, 900-1200 chars), whatHappened (3-5 sentences, max 800 chars), why (3-5 sentences, max 800 chars), matters (3-5 sentences, max 800 chars), next (3-4 sentences, max 700 chars),',
  'affected (3-5 short groups of people or sectors), concepts (0-3 of: ' + CONCEPTS.join(', ') + '; only if truly relevant), skip (true if the item is not business, economy, markets, policy or technology news).',
].join('\n');

async function draft(item, feedName) {
  const body = {
    systemInstruction: { parts: [{ text: PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: 'Source: ' + feedName + '\nHeadline: ' + item.title + '\nSnippet: ' + (item.snippet || '(none)') }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 3000, responseMimeType: 'application/json' },
  };
  for (let attempt = 0; attempt < 3 + MODELS.length; attempt++) {
    MODEL = MODELS[modelIdx];
    const r = await timed('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(MODEL) + ':generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY }, body: JSON.stringify(body),
    }, 30000);
    if (r.status === 404 || r.status === 400 && modelIdx < MODELS.length - 1) {
      console.log('model not usable:', MODEL, 'HTTP', r.status);
      if (modelIdx < MODELS.length - 1) { modelIdx++; continue; }
      throw new Error('no Gemini model available (' + r.status + ')');
    }
    if (r.status === 429 || r.status >= 500) { await sleep(20000 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error('gemini ' + r.status);
    const d = await r.json();
    const parts = d && d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts;
    const text = parts ? parts.map(p => p.text || '').join('') : '';
    return JSON.parse(text.replace(/^```json\s*|\s*```$/g, ''));
  }
  throw new Error('gemini rate limited');
}

function istDate(ts) { return new Date(ts + 19800000).toISOString().slice(0, 10); }
function makeId(url) { return 'l' + require('crypto').createHash('sha1').update(url).digest('hex').slice(0, 12); }


const HI_PROMPT = [
  'Translate the given English news explainer into simple, natural Hindi (Devanagari) for readers who are new to finance.',
  'Rules: keep every fact and number exactly as in the English (write numbers with digits 0-9, keep % and currency symbols). Do not add, remove or soften any fact.',
  'Keep common finance terms people actually say in English in Roman letters (for example repo rate, RBI, SEBI, Nifty, Sensex, GDP, IPO, FII). Short, clear sentences.',
  'Return ONLY JSON with keys: headline, dek, summary, whatHappened, why, matters, next (same meaning as the English fields).',
].join('\n');
const nums = t => (String(t).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) || []);

async function translateHi(row) {
  const src = { headline: row.headline, dek: row.dek, summary: row.summary || '', whatHappened: row.what_happened, why: row.why, matters: row.matters, next: row.next_text };
  const body = {
    systemInstruction: { parts: [{ text: HI_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(src) }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 6000, responseMimeType: 'application/json' },
  };
  for (let attempt = 0; attempt < 3 + MODELS.length; attempt++) {
    MODEL = MODELS[modelIdx];
    const r = await timed('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(MODEL) + ':generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY }, body: JSON.stringify(body),
    }, 40000);
    if (r.status === 404 || r.status === 400) { if (modelIdx < MODELS.length - 1) { modelIdx++; continue; } throw new Error('no model'); }
    if (r.status === 429 || r.status >= 500) { await sleep(20000 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error('gemini ' + r.status);
    const d = await r.json();
    const parts = d && d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts;
    const t = JSON.parse((parts ? parts.map(p => p.text || '').join('') : '').replace(/^```json\s*|\s*```$/g, ''));
    const hi = { headline: str(t.headline, 300), dek: str(t.dek, 600), summary: str(t.summary, 2200), whatHappened: str(t.whatHappened, 3500), why: str(t.why, 3500), matters: str(t.matters, 3500), next: str(t.next, 3000) };
    if (!hi.headline || !hi.whatHappened || !hi.matters) throw new Error('incomplete translation');
    // every number in the Hindi must exist in the English, so a translation can never introduce a new figure
    const en = nums(Object.values(src).join(' ')).join(' ');
    const bad = nums(Object.values(hi).join(' ')).filter(n => !(' ' + en + ' ').includes(' ' + n + ' '));
    if (bad.length) throw new Error('number mismatch ' + bad.join(','));
    return hi;
  }
  throw new Error('gemini rate limited');
}

async function backfillHindi() {
  const r = await sb('stories_live?select=id,headline,dek,summary,what_happened,why,matters,next_text&hi=is.null&status=in.(draft,approved)&order=date.desc&limit=12');
  if (!r.ok) { console.log('Hindi backfill skipped (run the latest schema.sql?):', r.status); return; }
  const rows = await r.json();
  let ok = 0, bad = 0;
  for (const row of rows) {
    try {
      const hi = await translateHi(row);
      const u = await sb('stories_live?id=eq.' + encodeURIComponent(row.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ hi }) });
      if (u.ok) ok++; else { bad++; console.log('hindi save failed', u.status); }
    } catch (e) { bad++; console.log('hindi failed:', row.headline.slice(0, 50), '-', e.message); }
    await sleep(5000);
  }
  console.log('HINDI translated=' + ok + ' failed=' + bad);
}

async function backfillSummary() {
  const r = await sb('stories_live?select=id,headline,dek,what_happened,why,matters,next_text&summary=eq.&status=in.(draft,approved)&order=date.desc&limit=12');
  if (!r.ok) { console.log('Summary backfill skipped (run the latest schema.sql?):', r.status); return; }
  const rows = await r.json();
  let ok = 0, bad = 0;
  for (const row of rows) {
    try {
      const sys = 'Write a plain-language overview of ONE news story as 7-9 sentences (900-1200 characters) for someone who reads nothing else. Use ONLY the facts in the fields given; never invent numbers, names or dates. You may add explanation of how and why things work if each such sentence starts with "General background:" and has no new specific figures. No advice to buy or sell. Return ONLY JSON: {"summary": "..."}';
      const body = { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: JSON.stringify(row) }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 2000, responseMimeType: 'application/json' } };
      let d = null;
      for (let t = 0; t < 3 && !d; t++) {
        const g = await timed('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(MODELS[modelIdx]) + ':generateContent', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY }, body: JSON.stringify(body) }, 30000);
        if (g.status === 429 || g.status >= 500) { await sleep(20000 * (t + 1)); continue; }
        if (!g.ok) throw new Error('gemini ' + g.status);
        const j = await g.json();
        const parts = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
        d = JSON.parse((parts ? parts.map(p => p.text || '').join('') : '').replace(/^```json\s*|\s*```$/g, ''));
      }
      const summary = str(d && d.summary, 1500);
      if (summary.length < 300) throw new Error('summary too short');
      const u = await sb('stories_live?id=eq.' + encodeURIComponent(row.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ summary }) });
      if (u.ok) ok++; else { bad++; console.log('summary save failed', u.status); }
    } catch (e) { bad++; console.log('summary failed:', row.headline.slice(0, 50), '-', e.message); }
    await sleep(5000);
  }
  console.log('SUMMARY filled=' + ok + ' failed=' + bad);
}

(async function main() {
  if (!SUPABASE_URL || !SERVICE_KEY || !GEMINI_KEY) { console.error('Missing SUPABASE_URL, SUPABASE_SERVICE_KEY or GEMINI_API_KEY'); process.exit(1); }

  const perFeed = [];
  for (const f of FEEDS) {
    try {
      const r = await timed(f.url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; simplify-news-drafter/1.0)', Accept: 'application/rss+xml, application/xml, text/xml, */*' } }, 20000);
      if (!r.ok) { console.log('SKIP', f.name, f.url, 'HTTP', r.status); continue; }
      const items = parseFeed(await r.text()).filter(i => Date.now() - i.ts < MAX_AGE_H * 3600000).sort((a, b) => b.ts - a.ts).slice(0, PER_FEED);
      console.log('OK  ', f.name, f.url, items.length, 'recent items');
      perFeed.push(items.map(i => Object.assign({ feed: f.name }, i)));
    } catch (e) { console.log('SKIP', f.name, f.url, e.message); }
  }
  // interleave so one outlet cannot use the whole quota
  const mixed = [], seen = new Set();
  for (let i = 0; i < PER_FEED; i++) perFeed.forEach(list => { const it = list[i]; if (it && !seen.has(it.link)) { seen.add(it.link); mixed.push(it); } });

  let known = new Set();
  try {
    const r = await sb('stories_live?select=source_url&created_at=gte.' + encodeURIComponent(new Date(Date.now() - 14 * 86400000).toISOString()) + '&limit=2000');
    if (r.ok) (await r.json()).forEach(x => known.add(x.source_url));
  } catch (e) { console.log('Could not read existing stories:', e.message); }

  const fresh = mixed.filter(i => !known.has(i.link)).slice(0, MAX_NEW);
  console.log('New candidates:', fresh.length);
  let saved = 0, skipped = 0, failed = 0;
  for (const it of fresh) {
    try {
      const d = await draft(it, it.feed);
      if (d.skip === true) { skipped++; console.log('skip (off-topic):', it.title.slice(0, 80)); await sleep(5000); continue; }
      const row = {
        id: makeId(it.link), status: 'draft', date: istDate(it.ts),
        category: CATEGORIES.includes(d.category) ? d.category : 'Business',
        tags: pick(d.tags, TAGS, 3), headline: str(d.headline || it.title, 300), dek: str(d.dek, 600),
        read_mins: 3, relevance: "In today's top stories",
        summary: str(d.summary, 1500), what_happened: str(d.whatHappened, 2500), why: str(d.why, 2500), matters: str(d.matters, 2500), next_text: str(d.next, 2000),
        affected: (Array.isArray(d.affected) ? d.affected : []).map(x => str(x, 60)).filter(Boolean).slice(0, 6),
        concepts: pick(d.concepts, CONCEPTS, 3),
        source_name: it.feed, source_url: it.link, published_at: new Date(it.ts).toISOString(),
        raw_title: str(it.title + ' | ' + it.snippet, 1000), ai_model: MODEL,
      };
      if (!row.tags.length) row.tags = ['Economy'];
      if (!row.what_happened || !row.matters) { failed++; console.log('incomplete draft, dropped:', it.title.slice(0, 80)); await sleep(5000); continue; }
      const r = await sb('stories_live?on_conflict=source_url', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify([row]) });
      if (!r.ok) { failed++; console.log('save failed', r.status, (await r.text()).slice(0, 200)); } else { saved++; console.log('drafted:', row.headline); }
    } catch (e) { failed++; console.log('failed:', it.title.slice(0, 60), '-', e.message); }
    await sleep(5000);   // stay inside the free-tier requests-per-minute limit
  }
  try { await backfillSummary(); } catch (e) { console.log('Summary backfill error:', e.message); }
  try { await backfillHindi(); } catch (e) { console.log('Hindi backfill error:', e.message); }
  console.log('DONE drafted=' + saved + ' skipped=' + skipped + ' failed=' + failed);
})();
