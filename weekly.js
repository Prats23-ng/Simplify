/* simplify - The Weekly: renders editorials (text + animated infographics) and wires them into the app.
   Charts are drawn here from data stored in the editorial (HTML/CSS bars, columns and SVG lines), so they are free, sharp,
   accessible and match the app. Used by app.html (reader, rail card) and review.html (preview).
   Animations run once when a figure scrolls into view, and are skipped for people who prefer reduced motion. */
(function(){
  'use strict';
  var cfg = window.SIMPLIFY_CONFIG || {};
  var COLORS = ['#4F46E5', '#F59E0B', '#16A34A', '#DC2626'];
  var state = { list: [], loaded: false, openId: null };

  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]; }); }
  function safeUrl(u){ return /^https?:\/\//i.test(u || '') ? u : ''; }
  function isNum(n){ return typeof n === 'number' && isFinite(n); }
  function fmt(n, dp){ return n.toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp }); }
  function signedPct(n){ return (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n), 2) + '%'; }
  function weekLabel(d){ try { return new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); } catch (e) { return ''; } }

  /* ---------- count-up numbers ---------- */
  function cnt(text){
    var m = /^([^0-9\-−]*)(\d[\d,]*\.?\d*)(.*)$/.exec(String(text == null ? '' : text));
    if(!m || /\d/.test(m[3])) return '';
    var num = parseFloat(m[2].replace(/,/g, '')); if(!isFinite(num)) return '';
    return ' data-cnt="' + num + '" data-pre="' + esc(m[1]) + '" data-suf="' + esc(m[3]) + '" data-dp="' + ((m[2].split('.')[1] || '').length) + '" data-comma="' + (m[2].indexOf(',') > -1 ? 1 : 0) + '" data-final="' + esc(text) + '"';
  }
  function cntText(n, v){
    var dp = +n.getAttribute('data-dp'), s = v.toFixed(dp);
    if(n.getAttribute('data-comma') === '1') s = Number(s).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    return n.getAttribute('data-pre') + s + n.getAttribute('data-suf');
  }
  function runCount(n){
    var to = +n.getAttribute('data-cnt'), t0 = null, dur = 1300;
    function step(ts){
      if(t0 === null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      if(p < 1){ n.textContent = cntText(n, to * e); requestAnimationFrame(step); } else n.textContent = n.getAttribute('data-final');
    }
    requestAnimationFrame(step);
  }

  /* ---------- blocks ---------- */
  function head(b){ return (b.title ? '<div class="wk-ct">' + esc(b.title) + '</div>' : ''); }
  function foot(b){ return (b.note ? '<div class="wk-cn">' + esc(b.note) + '</div>' : ''); }

  function stat(b){
    var items = (b.items || []).filter(function(i){ return i && i.value; }).slice(0, 4);
    if(!items.length) return '';
    return '<div class="wk-fig wk-stats n' + items.length + '" data-anim>' + items.map(function(i){
      return '<div class="wk-stat"><div class="wk-sv"' + cnt(i.value) + '>' + esc(i.value) + '</div><div class="wk-sl">' + esc(i.label || '') + '</div></div>';
    }).join('') + '</div>';
  }

  function barText(b, i, signed, custom){
    if(i.display) return esc(i.display);
    var v = i.value;
    if(signed && !custom) return signedPct(v);
    var dp = b.dp != null ? b.dp : (Math.abs(v) < 10 ? 2 : (Math.abs(v) % 1 ? 1 : 0));
    var sign = signed ? (v > 0 ? '+' : v < 0 ? '−' : '') : '';
    return sign + esc(b.prefix || '') + fmt(Math.abs(v), dp) + esc(b.suffix || '') + (!custom && b.unit ? ' ' + esc(b.unit) : '');
  }

  function bars(b){
    var items = (b.items || []).filter(function(i){ return i && isNum(i.value); }).slice(0, 12);
    if(!items.length) return '';
    var signed = !!b.signed || items.some(function(i){ return i.value < 0; });
    var custom = b.prefix != null || b.suffix != null;
    var max = Math.max.apply(null, items.map(function(i){ return Math.abs(i.value); }).concat([0.0001]));
    var rows = items.map(function(i, k){
      var w = Math.max(2, Math.abs(i.value) / max * (signed ? 50 : 100));
      var up = i.value >= 0;
      var bar = signed
        ? '<span class="wk-bar ' + (up ? 'up' : 'down') + '" style="' + (up ? 'left:50%' : 'right:50%') + ';width:' + w.toFixed(1) + '%;--i:' + k + '"></span><span class="wk-mid"></span>'
        : '<span class="wk-bar ' + (i.hl ? 'hl' : 'flat') + '" style="left:0;width:' + w.toFixed(1) + '%;--i:' + k + '"></span>';
      return '<div class="wk-row"><span class="wk-rl">' + esc(i.label) + '</span><span class="wk-track">' + bar + '</span><span class="wk-rv ' + (signed ? (up ? 'up' : 'down') : '') + '">' + barText(b, i, signed, custom) + '</span></div>';
    }).join('');
    var text = items.map(function(i){ return i.label + ' ' + (i.display || i.value); }).join(', ');
    return '<figure class="wk-fig" data-anim role="img" aria-label="' + esc((b.title || 'Bar chart') + ': ' + text) + '">' + head(b) + rows + foot(b) + '</figure>';
  }

  function columns(b){
    var items = (b.items || []).filter(function(i){ return i && isNum(i.value); }).slice(0, 8);
    if(items.length < 2) return '';
    var max = Math.max.apply(null, items.map(function(i){ return i.value; }).concat([0.0001]));
    var custom = b.prefix != null || b.suffix != null;
    var cols = items.map(function(i, k){
      var h = Math.max(2.5, i.value / max * 100), last = (k === items.length - 1) || i.hl;
      return '<div class="wk-col"><div class="wk-cplot"><span class="wk-cv" style="bottom:calc(' + h.toFixed(1) + '% + 6px);--i:' + k + '">' + barText(b, i, false, custom || true) + '</span><span class="wk-cb' + (last ? ' hl' : '') + '" style="height:' + h.toFixed(1) + '%;--i:' + k + '"></span></div><div class="wk-cl">' + esc(i.label) + '</div></div>';
    }).join('');
    var text = items.map(function(i){ return i.label + ' ' + (i.display || i.value); }).join(', ');
    return '<figure class="wk-fig" data-anim role="img" aria-label="' + esc((b.title || 'Column chart') + ': ' + text) + '">' + head(b) + '<div class="wk-cols">' + cols + '</div>' + foot(b) + '</figure>';
  }

  function line(b){
    var series = (b.series || []).filter(function(s){ return s && Array.isArray(s.values) && s.values.filter(isNum).length > 1; }).slice(0, 4);
    if(!series.length) return '';
    var norm = b.normalize === true || (b.normalize !== false && series.length > 1);
    var data = series.map(function(s){
      var v = s.values.filter(isNum), base = v[0] || 1;
      return { label: s.label, raw: v, v: norm ? v.map(function(x){ return x / base * 100; }) : v };
    });
    var all = [].concat.apply([], data.map(function(d){ return d.v; }));
    var min = Math.min.apply(null, all), max = Math.max.apply(null, all), range = (max - min) || 1, W = 600, H = 190, pad = 10;
    var paths = data.map(function(d, k){
      var pts = d.v.map(function(y, i){ return [(i / (d.v.length - 1)) * W, pad + (H - 2 * pad) * (1 - (y - min) / range)]; });
      var p = pts.map(function(q, i){ return (i ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' ');
      var area = data.length === 1 ? '<path d="' + p + ' L' + W + ' ' + H + ' L0 ' + H + ' Z" fill="' + COLORS[0] + '" opacity="0.10"/>' : '';
      return area + '<path d="' + p + '" fill="none" stroke="' + COLORS[k] + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
    }).join('');
    var legend = data.map(function(d, k){
      var ch = (d.raw[d.raw.length - 1] / d.raw[0] - 1) * 100;
      return '<span class="wk-lg"><i style="background:' + COLORS[k] + '"></i>' + esc(d.label) + ' <b class="' + (ch >= 0 ? 'up' : 'down') + '">' + signedPct(ch) + '</b></span>';
    }).join('');
    var text = data.map(function(d){ var ch = (d.raw[d.raw.length - 1] / d.raw[0] - 1) * 100; return d.label + ' ' + signedPct(ch); }).join(', ');
    return '<figure class="wk-fig" data-anim role="img" aria-label="' + esc((b.title || 'Line chart') + ' over about a month: ' + text) + '">' + head(b) +
      '<div class="wk-legend">' + legend + '</div>' +
      '<svg class="wk-line" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true" focusable="false"><line x1="0" y1="' + (H - 1) + '" x2="' + W + '" y2="' + (H - 1) + '" stroke="rgba(10,10,10,0.12)"/>' + paths + '</svg>' +
      '<div class="wk-axis"><span>About a month ago</span><span>' + (norm ? 'Indexed: start = 100' : '') + '</span><span>Latest</span></div>' + foot(b) + '</figure>';
  }

  function compare(b){
    var l = b.left || {}, r = b.right || {};
    if(!l.value || !r.value) return '';
    function side(x){ return '<div class="wk-cmp-s"><div class="wk-cmp-l">' + esc(x.label || '') + '</div><div class="wk-cmp-v"' + cnt(x.value) + '>' + esc(x.value) + '</div>' + (x.note ? '<div class="wk-cmp-n">' + esc(x.note) + '</div>' : '') + '</div>'; }
    return '<figure class="wk-fig" data-anim>' + head(b) + '<div class="wk-cmp">' + side(l) + '<div class="wk-cmp-a" aria-hidden="true">→</div>' + side(r) + '</div>' + foot(b) + '</figure>';
  }

  function flow(b){
    var steps = (b.steps || []).filter(function(s){ return s && s.title; }).slice(0, 7);
    if(steps.length < 2) return '';
    return '<figure class="wk-fig" data-anim>' + head(b) + '<ol class="wk-flow">' + steps.map(function(s, k){
      return '<li style="--i:' + k + '"><span class="wk-fn" aria-hidden="true"></span><div><b>' + esc(s.title) + '</b>' + (s.text ? '<span>' + esc(s.text) + '</span>' : '') + '</div></li>';
    }).join('') + '</ol>' + foot(b) + '</figure>';
  }

  function timeline(b){
    var items = (b.items || []).filter(function(i){ return i && i.title; }).slice(0, 12);
    if(items.length < 2) return '';
    return '<figure class="wk-fig" data-anim>' + head(b) + '<ol class="wk-tl">' + items.map(function(i, k){
      return '<li class="' + (i.hl ? 'hl' : '') + '" style="--i:' + k + '"><span class="wk-td">' + esc(i.date || '') + '</span><span class="wk-tdot" aria-hidden="true"></span><div><b>' + esc(i.title) + '</b>' + (i.text ? '<span>' + esc(i.text) + '</span>' : '') + '</div></li>';
    }).join('') + '</ol>' + foot(b) + '</figure>';
  }

  function twocol(b){
    var l = b.left || {}, r = b.right || {};
    function side(x, tone){
      var it = (x.items || []).filter(Boolean).slice(0, 7);
      return '<div class="wk-2s ' + tone + '"><div class="wk-2t">' + esc(x.title || '') + '</div><ul>' + it.map(function(t, k){ return '<li style="--i:' + k + '">' + esc(t) + '</li>'; }).join('') + '</ul></div>';
    }
    if(!(l.items || []).length && !(r.items || []).length) return '';
    return '<figure class="wk-fig" data-anim>' + head(b) + '<div class="wk-2c">' + side(l, 'bull') + side(r, 'bear') + '</div>' + foot(b) + '</figure>';
  }

  function table(b){
    var heads = (b.headers || []).slice(0, 5), rows = (b.rows || []).filter(function(r){ return Array.isArray(r); }).slice(0, 12);
    if(!heads.length || !rows.length) return '';
    return '<figure class="wk-fig" data-anim>' + head(b) + '<div class="wk-tblw"><table class="wk-tbl"><thead><tr>' + heads.map(function(h){ return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function(r, k){ return '<tr style="--i:' + k + '">' + r.slice(0, heads.length).map(function(c, j){ return (j === 0 ? '<th scope="row">' : '<td>') + esc(c) + (j === 0 ? '</th>' : '</td>'); }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' + foot(b) + '</figure>';
  }

  function defs(b){
    var items = (b.items || []).filter(function(i){ return i && i.term; }).slice(0, 10);
    if(!items.length) return '';
    return '<figure class="wk-fig" data-anim>' + head(b) + '<dl class="wk-defs">' + items.map(function(i, k){ return '<div style="--i:' + k + '"><dt>' + esc(i.term) + '</dt><dd>' + esc(i.text || '') + '</dd></div>'; }).join('') + '</dl>' + foot(b) + '</figure>';
  }

  function takeaways(b){
    var it = (b.items || []).filter(Boolean).slice(0, 6);
    if(!it.length) return '';
    return '<div class="wk-take"><div class="wk-take-t">What to take away</div><ul>' + it.map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
  }

  function blocksHTML(body, pfx){
    var hn = 0; pfx = pfx || 'wk-h';
    return (body || []).map(function(b){
      if(!b || typeof b !== 'object') return '';
      switch(b.type){
        case 'h': hn++; return '<h2 class="wk-h" id="' + pfx + hn + '">' + esc(b.text) + '</h2>';
        case 'p': return '<p class="wk-p">' + esc(b.text) + '</p>';
        case 'pull': return b.text ? '<blockquote class="wk-pull">' + esc(b.text) + '</blockquote>' : '';
        case 'note': return b.text ? '<aside class="wk-note">' + esc(b.text) + '</aside>' : '';
        case 'stat': return stat(b);
        case 'bars': return bars(b);
        case 'columns': return columns(b);
        case 'line': return line(b);
        case 'compare': return compare(b);
        case 'flow': return flow(b);
        case 'timeline': return timeline(b);
        case 'twocol': return twocol(b);
        case 'table': return table(b);
        case 'defs': return defs(b);
        case 'takeaways': return takeaways(b);
        default: return '';
      }
    }).join('');
  }

  /* ---------- animation (runs once per figure, when it scrolls into view) ---------- */
  var io = null;
  function animate(root){
    root = root || document;
    var els = [].slice.call(root.querySelectorAll('[data-anim]'));
    if(!els.length) return;
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(!('IntersectionObserver' in window) || reduce) return;          // leave everything in its final state
    if(io) io.disconnect();
    els.forEach(function(e){
      e.classList.add('wk-pre');
      [].forEach.call(e.querySelectorAll('[data-cnt]'), function(n){ n.textContent = cntText(n, 0); });
    });
    void (root.offsetHeight !== undefined ? root.offsetHeight : document.body.offsetHeight);
    io = new IntersectionObserver(function(entries){
      entries.forEach(function(en){
        if(!en.isIntersecting) return;
        var t = en.target; io.unobserve(t);
        t.classList.remove('wk-pre');
        [].forEach.call(t.querySelectorAll('[data-cnt]'), runCount);
      });
    }, { threshold: 0, rootMargin: '0px 0px -6% 0px' });
    els.forEach(function(e){ io.observe(e); });
  }

  /* ---------- article ---------- */
  function articleHTML(ed, opts){
    opts = opts || {};
    var useRail = opts.rail !== false;
    var heads = (ed.body || []).filter(function(b){ return b && b.type === 'h' && b.text; });
    var src = (ed.sources || []).map(function(s){
      var u = safeUrl(s.url);
      return u ? '<li><a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(s.name || u) + (s.title ? ': ' + esc(s.title) : '') + ' ↗</a></li>' : '';
    }).join('');
    var meta = ed.sample ? 'Preview of the layout · the first real edition is coming soon'
      : 'Week of ' + esc(weekLabel(ed.week_start)) + ' · ' + esc(ed.read_mins || 5) + ' min read · AI-drafted, human-reviewed';
    var toc = (useRail && heads.length)
      ? '<aside class="wk-side"><nav class="wk-toc" aria-label="In this article"><div class="wk-toc-t">In this article</div>' +
        heads.map(function(h, i){ return '<a href="#wk-h' + (i + 1) + '" data-h="wk-h' + (i + 1) + '" onclick="SimplifyWeekly.jump(\'wk-h' + (i + 1) + '\');return false;">' + esc(h.text) + '</a>'; }).join('') +
        '<div class="wk-toc-p" aria-hidden="true"><i></i></div></nav></aside>' : '';
    return '<article class="wk-art' + (toc ? ' wk-has-side' : '') + '">' +
      '<header class="wk-hero"><div class="wk-hero-in"><div class="wk-kicker">' + esc(ed.kicker || 'The Weekly') + '</div><h1 class="wk-title">' + esc(ed.title) + '</h1>' +
      (ed.standfirst ? '<p class="wk-stand">' + esc(ed.standfirst) + '</p>' : '') + '<div class="wk-meta">' + meta + '</div></div></header>' +
      '<div class="wk-grid"><div class="wk-main">' + blocksHTML(ed.body) +
      (src ? '<div class="wk-src"><div class="wk-src-t">Sources</div><ul>' + src + '</ul></div>' : '') +
      '<p class="wk-disc">Drafted by AI from public reporting and filings, then reviewed by a human editor. It can still contain mistakes, so check the original sources. Not investment, tax or legal advice. Market figures are delayed.</p></div>' + toc + '</div></article>';
  }

  /* Shown until the first real edition is approved, so the space is never empty. No market numbers: it only shows the format. */
  var SAMPLE = {
    id: 'sample', sample: true, kicker: 'The Weekly · Preview',
    title: 'One big story a week, explained properly',
    standfirst: 'This is a preview of the layout. Each week, simplify picks the one theme that mattered most, explains it step by step, and shows the charts behind it.',
    read_mins: 3, sources: [],
    body: [
      { type: 'stat', items: [{ value: '1', label: 'big story a week' }, { value: '~5 min', label: 'to read, start to finish' }, { value: '3–4', label: 'charts that show the idea' }] },
      { type: 'h', text: 'What you will find in an edition' },
      { type: 'p', text: 'A plain-language explanation of the week\'s most important theme, written for someone who is new to finance. No jargon without a short explanation, and no advice on what to buy or sell.' },
      { type: 'flow', title: 'How each edition is made', steps: [
        { title: 'Collect', text: 'The week\'s reviewed news stories from RBI, PIB, SEBI, Mint, ET and BusinessLine.' },
        { title: 'Draft', text: 'AI writes a first version using only those stories and real, delayed market data.' },
        { title: 'Check', text: 'Every number is matched against the sources, and anything doubtful is flagged.' },
        { title: 'Review', text: 'A human editor edits and approves it before anyone sees it.' } ] },
      { type: 'takeaways', items: ['Charts use real market data, never numbers typed in by the AI.', 'Every edition lists its sources so you can check the originals.'] }
    ]
  };
  function eff(){ return state.list.length ? state.list : [SAMPLE]; }

  /* ---------- app wiring ---------- */
  function firstVisual(ed){
    var b = (ed.body || []).filter(function(x){ return x && (x.type === 'line' || x.type === 'bars' || x.type === 'stat'); })[0];
    if(!b) return '';
    if(b.type === 'stat'){ var i = (b.items || [])[0]; return i ? '<div class="wk-rail-stat"><b>' + esc(i.value) + '</b><span>' + esc(i.label || '') + '</span></div>' : ''; }
    if(b.type === 'line'){
      var s = (b.series || [])[0]; if(!s || !Array.isArray(s.values)) return '';
      var v = s.values.filter(isNum); if(v.length < 2) return '';
      var mn = Math.min.apply(null, v), mx = Math.max.apply(null, v), r = (mx - mn) || 1;
      var p = v.map(function(y, k){ return (k ? 'L' : 'M') + ((k / (v.length - 1)) * 100).toFixed(1) + ' ' + (4 + 32 * (1 - (y - mn) / r)).toFixed(1); }).join(' ');
      return '<svg class="wk-rail-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="' + p + '" fill="none" stroke="#fff" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linecap="round"/></svg>';
    }
    return '';
  }

  function railHTML(ed){
    return '<button type="button" class="wk-rail" onclick="SimplifyWeekly.open(\'' + esc(ed.id) + '\')"><div class="wk-rail-k">' + (ed.sample ? 'THE WEEKLY · PREVIEW' : 'THE WEEKLY') + '</div>' + firstVisual(ed) +
      '<div class="wk-rail-t">' + esc(ed.title) + '</div><div class="wk-rail-s">' + esc(ed.standfirst || '') + '</div><div class="wk-rail-c">' + (ed.sample ? 'See the layout →' : 'Read the deep dive →') + '</div></button>';
  }

  var scroller = null, onScroll = null;
  function bindScroll(el){
    if(scroller && onScroll) scroller.removeEventListener('scroll', onScroll);
    scroller = document.getElementById('view-container'); onScroll = null;
    var toc = el.querySelector('.wk-toc');
    if(!scroller || !toc) return;
    var fill = toc.querySelector('.wk-toc-p i'), links = [].slice.call(toc.querySelectorAll('a[data-h]'));
    onScroll = function(){
      var max = scroller.scrollHeight - scroller.clientHeight;
      if(fill) fill.style.width = (max > 0 ? Math.min(100, scroller.scrollTop / max * 100) : 0) + '%';
      var top = scroller.getBoundingClientRect().top + 140, cur = null;
      links.forEach(function(a){ var h = document.getElementById(a.getAttribute('data-h')); if(h && h.getBoundingClientRect().top < top) cur = a; });
      links.forEach(function(a){ a.classList.toggle('on', a === cur); });
    };
    scroller.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }
  function jump(id){ var h = document.getElementById(id); if(h) h.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  function renderView(){
    var el = document.getElementById('weekly-body'); if(!el) return;
    var ed = null; eff().forEach(function(x){ if(x.id === state.openId) ed = x; });
    if(!state.list.length){ el.innerHTML = articleHTML(SAMPLE); animate(el); bindScroll(el); return; }
    if(ed){ el.innerHTML = '<button type="button" class="wk-back" onclick="SimplifyWeekly.back()">← All editions</button>' + articleHTML(ed); animate(el); bindScroll(el); return; }
    var latest = state.list[0], older = state.list.slice(1);
    if(scroller && onScroll) scroller.removeEventListener('scroll', onScroll);
    el.innerHTML = '<div class="wk-list-h">The Weekly</div><div class="wk-list-s">One story a week, explained properly, with the charts to see it.</div>' +
      '<div class="wk-hero-card" onclick="SimplifyWeekly.open(\'' + esc(latest.id) + '\')"><div class="wk-kicker">Latest · Week of ' + esc(weekLabel(latest.week_start)) + '</div><div class="wk-hero-t">' + esc(latest.title) + '</div><div class="wk-hero-s">' + esc(latest.standfirst || '') + '</div><div class="wk-rail-c">Read · ' + esc(latest.read_mins || 5) + ' min →</div></div>' +
      (older.length ? '<div class="wk-older-h">Earlier editions</div><div class="wk-olds">' + older.map(function(o){ return '<button type="button" class="wk-old" onclick="SimplifyWeekly.open(\'' + esc(o.id) + '\')"><span>' + esc(o.title) + '</span><em>Week of ' + esc(weekLabel(o.week_start)) + '</em></button>'; }).join('') + '</div>' : '');
  }

  function renderRail(){
    var el = document.getElementById('weekly-rail'); if(!el) return;
    el.innerHTML = railHTML(eff()[0]);
    el.style.display = '';
    var nav = document.getElementById('nav-weekly'); if(nav) nav.style.display = '';
  }

  function load(){
    if(!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY){ renderRail(); renderView(); return Promise.resolve(0); }
    return fetch(cfg.SUPABASE_URL + '/rest/v1/editorials?select=*&status=eq.approved&order=week_start.desc,created_at.desc&limit=30', {
      headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + cfg.SUPABASE_ANON_KEY }
    }).then(function(r){ return r.ok ? r.json() : []; }).then(function(rows){
      state.list = (rows || []).filter(function(r){ return r && r.id && r.title && Array.isArray(r.body); });
      state.loaded = true; renderRail(); renderView(); return state.list.length;
    }).catch(function(){ renderRail(); renderView(); return 0; });
  }

  function open(id){
    state.openId = id;
    var btn = document.getElementById('nav-weekly');
    if(window.switchView && btn) switchView('weekly', btn);
    renderView();
    var c = document.getElementById('view-container'); if(c) c.scrollTop = 0;
    try { if(window.SimplifyTrack) SimplifyTrack.event('weekly_open', { id: String(id).slice(0, 40) }); } catch (e) {}
  }
  function back(){ state.openId = null; renderView(); var c = document.getElementById('view-container'); if(c) c.scrollTop = 0; }

  /* ---------- styles ---------- */
  var SERIF = "Georgia,'Times New Roman',serif";
  var css = [
    '.wk-page{max-width:1180px;margin:0 auto;}',
    '.wk-art{max-width:1180px;margin:0 auto;} .wk-kicker{font-size:12px;font-weight:800;letter-spacing:.1em;color:var(--primary);text-transform:uppercase;}',
    '.wk-hero{position:relative;overflow:hidden;border-radius:24px;padding:44px 48px;margin:0 0 36px;background:linear-gradient(120deg,#1E1B4B,#4F46E5,#7C3AED,#312E81);background-size:260% 260%;animation:wkShift 16s ease-in-out infinite;color:#fff;}',
    '.wk-hero::after{content:"";position:absolute;right:-90px;top:-90px;width:320px;height:320px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.22),rgba(255,255,255,0) 70%);animation:wkFloat 9s ease-in-out infinite;}',
    '.wk-hero-in{position:relative;z-index:1;max-width:860px;} .wk-hero .wk-kicker{color:#C7D2FE;}',
    '.wk-title{font-family:' + SERIF + ';font-size:46px;line-height:1.1;font-weight:800;margin:12px 0 16px;letter-spacing:-0.02em;} .wk-stand{font-family:' + SERIF + ';font-size:20px;line-height:1.55;color:#E0E7FF;margin:0 0 20px;}',
    '.wk-meta{font-size:13px;color:#C7D2FE;}',
    '@keyframes wkShift{0%,100%{background-position:0% 50%}50%{background-position:100% 50%}} @keyframes wkFloat{0%,100%{transform:translate(0,0)}50%{transform:translate(-30px,24px)}}',
    '.wk-grid{display:block;} .wk-has-side .wk-grid{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:56px;align-items:stretch;} .wk-main{min-width:0;}',
    '.wk-side{position:relative;} .wk-toc{position:sticky;top:18px;padding-left:18px;border-left:2px solid var(--border);} .wk-toc-t{font-size:11.5px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin-bottom:10px;}',
    '.wk-toc a{display:block;font-size:14px;line-height:1.4;color:#4B5563;text-decoration:none;padding:6px 0;transition:color .2s;} .wk-toc a:hover{color:var(--primary);} .wk-toc a.on{color:var(--primary);font-weight:700;}',
    '.wk-toc-p{height:3px;border-radius:2px;background:var(--border);margin-top:14px;overflow:hidden;} .wk-toc-p i{display:block;height:100%;width:0;background:var(--primary);}',
    '.wk-p{font-family:' + SERIF + ';font-size:19px;line-height:1.78;color:#1F2937;margin:0 0 20px;max-width:700px;} .wk-h{font-family:' + SERIF + ';font-size:29px;line-height:1.25;font-weight:800;margin:46px 0 14px;letter-spacing:-0.015em;scroll-margin-top:14px;max-width:700px;}',
    '.wk-pull{font-family:' + SERIF + ';font-size:26px;line-height:1.4;font-style:italic;font-weight:700;color:var(--primary);margin:34px 0;padding:6px 0 6px 22px;border-left:4px solid var(--primary);max-width:700px;}',
    '.wk-note{font-size:13.5px;line-height:1.55;color:#4B5563;background:var(--sidebar);border-radius:12px;padding:12px 16px;margin:0 0 26px;max-width:700px;}',
    '.wk-fig{margin:30px 0;padding:22px;background:var(--surface);border:1px solid var(--border);border-radius:20px;transition:opacity .7s ease,transform .7s ease;} .wk-fig.wk-pre{opacity:0;transform:translateY(18px);} .wk-ct{font-size:15px;font-weight:700;margin-bottom:16px;} .wk-cn{font-size:12.5px;color:var(--muted);margin-top:14px;line-height:1.5;}',
    '.wk-stats{display:grid;gap:14px;grid-template-columns:repeat(2,1fr);background:linear-gradient(180deg,#EEF2FF,#fff);} .wk-stats.n3{grid-template-columns:repeat(3,1fr);} .wk-stats.n4{grid-template-columns:repeat(4,1fr);} .wk-stats.n1{grid-template-columns:1fr;}',
    '.wk-sv{font-size:34px;font-weight:800;color:var(--primary);letter-spacing:-0.02em;line-height:1.1;font-variant-numeric:tabular-nums;} .wk-sl{font-size:13px;color:#4B5563;margin-top:6px;line-height:1.4;}',
    '.wk-row{display:grid;grid-template-columns:minmax(80px,30%) 1fr minmax(58px,auto);gap:12px;align-items:center;padding:7px 0;font-size:14px;} .wk-rl{color:#374151;font-weight:600;} .wk-rv{text-align:right;font-weight:700;font-variant-numeric:tabular-nums;}',
    '.wk-track{position:relative;height:18px;background:rgba(10,10,10,0.04);border-radius:9px;overflow:hidden;} .wk-bar{position:absolute;top:0;bottom:0;border-radius:9px;transition:transform 1s cubic-bezier(.2,.8,.2,1) calc(var(--i,0)*90ms);} .wk-bar.up{background:#16A34A;transform-origin:0 50%;} .wk-bar.down{background:#DC2626;transform-origin:100% 50%;} .wk-bar.flat{background:#818CF8;transform-origin:0 50%;} .wk-bar.hl{background:var(--primary);transform-origin:0 50%;} .wk-mid{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(10,10,10,0.25);}',
    '.wk-pre .wk-bar{transform:scaleX(0);}',
    '.up{color:#15803D;} .down{color:#B91C1C;}',
    '.wk-cols{display:flex;gap:14px;align-items:flex-end;padding-top:26px;} .wk-col{flex:1;min-width:0;text-align:center;} .wk-cplot{position:relative;height:230px;border-bottom:1px solid rgba(10,10,10,0.15);} .wk-cb{position:absolute;left:14%;right:14%;bottom:0;background:#A5B4FC;border-radius:10px 10px 0 0;transform-origin:50% 100%;transition:transform 1.1s cubic-bezier(.2,.8,.2,1) calc(var(--i,0)*130ms);} .wk-cb.hl{background:linear-gradient(180deg,#7C3AED,#4F46E5);}',
    '.wk-cv{position:absolute;left:0;right:0;text-align:center;font-weight:800;font-size:15px;font-variant-numeric:tabular-nums;transition:opacity .5s ease calc(var(--i,0)*130ms + 600ms);} .wk-cl{font-size:12.5px;color:#4B5563;margin-top:8px;line-height:1.3;}',
    '.wk-pre .wk-cb{transform:scaleY(0);} .wk-pre .wk-cv{opacity:0;}',
    '.wk-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin-bottom:10px;font-size:13px;} .wk-lg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;} .wk-lg b{margin-left:4px;}',
    '.wk-line{width:100%;height:200px;display:block;overflow:visible;clip-path:inset(-8px -8px -8px -8px);transition:clip-path 1.7s cubic-bezier(.3,.7,.2,1);} .wk-pre .wk-line{clip-path:inset(-8px 100% -8px -8px);} .wk-axis{display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-top:6px;}',
    '.wk-cmp{display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center;} .wk-cmp-s{background:var(--sidebar);border-radius:16px;padding:18px;} .wk-cmp-l{font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;} .wk-cmp-v{font-size:30px;font-weight:800;margin-top:4px;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;} .wk-cmp-n{font-size:12.5px;color:#4B5563;margin-top:5px;line-height:1.45;} .wk-cmp-a{font-size:24px;color:var(--primary);font-weight:800;}',
    '.wk-flow{list-style:none;margin:0;padding:0;counter-reset:s;} .wk-flow li{display:flex;gap:14px;position:relative;padding-bottom:20px;transition:opacity .6s ease calc(var(--i,0)*150ms),transform .6s ease calc(var(--i,0)*150ms);} .wk-flow li:last-child{padding-bottom:0;} .wk-flow li:not(:last-child)::before{content:"";position:absolute;left:13px;top:30px;bottom:2px;width:2px;background:rgba(79,70,229,0.25);}',
    '.wk-pre .wk-flow li{opacity:0;transform:translateX(-14px);}',
    '.wk-fn{flex:0 0 28px;height:28px;border-radius:50%;background:var(--primary);color:#fff;font-weight:800;font-size:13px;display:grid;place-items:center;counter-increment:s;} .wk-fn::after{content:counter(s);} .wk-flow b{display:block;font-size:15px;} .wk-flow div span{display:block;font-size:14px;color:#4B5563;line-height:1.5;margin-top:2px;}',
    '.wk-tl{list-style:none;margin:0;padding:0;position:relative;} .wk-tl li{display:grid;grid-template-columns:96px 22px 1fr;gap:10px;position:relative;padding-bottom:20px;transition:opacity .6s ease calc(var(--i,0)*110ms),transform .6s ease calc(var(--i,0)*110ms);} .wk-tl li:last-child{padding-bottom:0;}',
    '.wk-tl li:not(:last-child) .wk-tdot::after{content:"";position:absolute;left:50%;top:14px;bottom:-22px;width:2px;margin-left:-1px;background:rgba(79,70,229,0.22);} .wk-td{font-size:12.5px;font-weight:700;color:var(--muted);text-align:right;padding-top:2px;line-height:1.3;} .wk-tdot{position:relative;} .wk-tdot::before{content:"";position:absolute;left:50%;top:4px;width:12px;height:12px;margin-left:-6px;border-radius:50%;background:#fff;border:3px solid #A5B4FC;} .wk-tl li.hl .wk-tdot::before{border-color:var(--primary);background:var(--primary);box-shadow:0 0 0 5px rgba(79,70,229,.15);}',
    '.wk-tl b{display:block;font-size:15px;} .wk-tl li div span{display:block;font-size:14px;color:#4B5563;line-height:1.5;margin-top:2px;} .wk-pre .wk-tl li{opacity:0;transform:translateY(14px);}',
    '.wk-2c{display:grid;grid-template-columns:1fr 1fr;gap:14px;} .wk-2s{border-radius:16px;padding:18px 18px 12px;} .wk-2s.bull{background:#F0FDF4;} .wk-2s.bear{background:#FEF2F2;} .wk-2t{font-size:13px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;margin-bottom:8px;} .wk-2s.bull .wk-2t{color:#15803D;} .wk-2s.bear .wk-2t{color:#B91C1C;}',
    '.wk-2s ul{margin:0;padding-left:18px;} .wk-2s li{font-size:14.5px;line-height:1.55;margin:0 0 9px;color:#1F2937;transition:opacity .5s ease calc(var(--i,0)*110ms + 150ms),transform .5s ease calc(var(--i,0)*110ms + 150ms);} .wk-pre .wk-2s li{opacity:0;transform:translateY(10px);}',
    '.wk-tblw{overflow-x:auto;} .wk-tbl{width:100%;border-collapse:collapse;font-size:14px;} .wk-tbl th,.wk-tbl td{text-align:left;padding:11px 12px;border-bottom:1px solid var(--border);vertical-align:top;line-height:1.45;} .wk-tbl thead th{font-size:11.5px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--muted);} .wk-tbl tbody th{font-weight:700;color:#111827;} .wk-tbl tbody tr{transition:opacity .5s ease calc(var(--i,0)*90ms);} .wk-pre .wk-tbl tbody tr{opacity:0;}',
    '.wk-defs{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:0;} .wk-defs>div{background:var(--sidebar);border-radius:14px;padding:14px 16px;transition:opacity .5s ease calc(var(--i,0)*80ms),transform .5s ease calc(var(--i,0)*80ms);} .wk-pre .wk-defs>div{opacity:0;transform:translateY(10px);} .wk-defs dt{font-weight:800;font-size:14.5px;} .wk-defs dd{margin:3px 0 0;font-size:13.5px;line-height:1.5;color:#4B5563;}',
    '.wk-take{margin:36px 0;padding:24px 26px;background:#EEF2FF;border-radius:20px;} .wk-take-t{font-size:13px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--primary);margin-bottom:10px;} .wk-take ul{margin:0;padding-left:20px;} .wk-take li{font-family:' + SERIF + ';font-size:17.5px;line-height:1.6;margin:8px 0;color:#1F2937;}',
    '.wk-src{margin-top:34px;font-size:13.5px;} .wk-src-t{font-weight:800;margin-bottom:6px;} .wk-src ul{margin:0;padding-left:18px;} .wk-src li{margin:5px 0;} .wk-src a{color:var(--primary);} .wk-disc{font-size:12.5px;color:var(--muted);line-height:1.55;margin-top:22px;padding-top:16px;border-top:1px solid var(--border);max-width:700px;}',
    '.wk-back{background:none;border:0;font:600 14px inherit;color:var(--muted);cursor:pointer;padding:6px 0;margin-bottom:14px;} .wk-empty{text-align:center;color:var(--muted);padding:60px 0;}',
    '.wk-list-h{font-family:' + SERIF + ';font-size:34px;font-weight:800;} .wk-list-s{color:var(--muted);margin:4px 0 24px;font-size:14.5px;} .wk-hero-card{background:linear-gradient(135deg,#4F46E5,#7C3AED);color:#fff;border-radius:24px;padding:34px;cursor:pointer;} .wk-hero-card .wk-kicker{color:#C7D2FE;} .wk-hero-t{font-family:' + SERIF + ';font-size:32px;font-weight:800;line-height:1.2;margin:10px 0;max-width:760px;} .wk-hero-s{opacity:.92;line-height:1.55;margin-bottom:16px;max-width:760px;font-size:16px;} .wk-hero-card .wk-rail-c{color:#fff !important;}',
    '.wk-older-h{font-size:13px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:28px 0 10px;} .wk-olds{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:10px;} .wk-old{display:flex;justify-content:space-between;gap:12px;width:100%;text-align:left;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:14px 16px;cursor:pointer;font:600 15px inherit;} .wk-old em{font-style:normal;font-weight:500;font-size:12.5px;color:var(--muted);white-space:nowrap;}',
    '.wk-rail{display:block;width:100%;text-align:left;border:0;cursor:pointer;color:#fff;background:linear-gradient(135deg,#4F46E5,#7C3AED);border-radius:20px;padding:22px;font-family:inherit;} .wk-rail-k{font-size:11.5px;font-weight:800;letter-spacing:.1em;color:#C7D2FE;margin-bottom:10px;} .wk-rail-t{font-size:19px;font-weight:800;line-height:1.25;margin-bottom:8px;} .wk-rail-s{font-size:13.5px;line-height:1.5;opacity:.88;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:14px;} .wk-rail-c{font-size:13.5px;font-weight:700;}',
    '.wk-rail-spark{width:100%;height:46px;display:block;margin-bottom:12px;} .wk-rail-stat{margin-bottom:12px;} .wk-rail-stat b{display:block;font-size:34px;letter-spacing:-0.02em;line-height:1.1;} .wk-rail-stat span{font-size:12.5px;opacity:.85;}',
    '@media (max-width:1000px){.wk-has-side .wk-grid{display:block;} .wk-side{display:none;} .wk-hero{padding:30px 24px;} .wk-title{font-size:34px;}}',
    '@media (max-width:640px){.wk-title{font-size:28px;} .wk-stand{font-size:17px;} .wk-h{font-size:24px;} .wk-p{font-size:17.5px;} .wk-stats.n3,.wk-stats.n4{grid-template-columns:repeat(2,1fr);} .wk-cmp{grid-template-columns:1fr;} .wk-cmp-a{transform:rotate(90deg);text-align:center;} .wk-row{grid-template-columns:minmax(70px,32%) 1fr minmax(52px,auto);} .wk-2c,.wk-defs{grid-template-columns:1fr;} .wk-tl li{grid-template-columns:70px 18px 1fr;} .wk-cplot{height:190px;} .wk-fig{padding:16px;} .wk-pull{font-size:21px;}}',
    '@media (prefers-reduced-motion:reduce){.wk-hero,.wk-hero::after{animation:none;}}'
  ].join('\n');
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  window.SimplifyWeekly = { load: load, open: open, back: back, jump: jump, animate: animate, articleHTML: articleHTML, blocksHTML: blocksHTML, renderRail: renderRail, renderView: renderView, state: state };
})();

;(function(){function fix(){['weekly-body','learn-body'].forEach(function(id){var e=document.getElementById(id);if(e&&e.parentElement){e.parentElement.className='wk-page';e.parentElement.removeAttribute('style');}});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fix);else fix();})();
