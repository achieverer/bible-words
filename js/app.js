import { renderChapter, renderText, expandWords, esc } from './render.js';
import { findRefs } from './refs.js';
import * as Listen from './listen.js';
import { LS, voiceFor, speak, approxVoice, hasRealVoice, spanishAvailable, Saved, STORAGE_OFF, isDue, reviewPanel, swipeRows, forget, swRow, askAI, AI_SITES, backup, restore } from './study.js';

const $ = id => document.getElementById(id);
const reader = $('reader'), sheet = $('sheet'), sheetBody = $('sheetBody');

let INDEX = null;           // data/index.json
let AFFIX = {};             // Tagalog affix notes
const books = new Map();    // "ver/BOOK" -> book json
const wordData = new Map(); // "ver/BOOK" -> words json
const state = { lang: 'tl', ver: null, book: 'JHN', ch: '1' };
const LANG_LABEL = { tl: 'TL', it: 'IT', ja: 'JA' };
const settings = { furigana: LS.get('furigana', true), freq: LS.get('freq', true) };   // furigana on, frequent-word tint on
const resolved = new Map(); // "ver/BOOK" -> loaded book (for things that must happen inside a tap)
document.body.classList.toggle('nofuri', !settings.furigana);
document.body.classList.toggle('nofq', !settings.freq);
let current = null;         // { book, words }

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
const bookUrl = (ver, b) => `data/${ver}/${b}.json`;
async function loadBook(ver, b) {
  const k = ver + '/' + b;
  if (!books.has(k)) books.set(k, getJSON(bookUrl(ver, b)).then(x => { resolved.set(k, x); return x; }).catch(e => { books.delete(k); throw e; }));
  return books.get(k);
}
async function loadWords(ver, b) {
  const k = ver + '/' + b;
  if (!wordData.has(k)) wordData.set(k, Promise.all([getJSON(`data/${ver}/${b}.words.json`), loadFreq(ver)]).then(([w, f]) => {
    for (const c of Object.keys(w.v)) w.v[c] = expandWords(w.v[c]);
    w.fq = freqSet(w, f);
    return w;
  }).catch(() => null));
  return wordData.get(k);
}
// the 100 most frequent meaningful words of this version's Bible (scripts/frequent.mjs)
const freqLists = new Map();
const loadFreq = ver => { if (!freqLists.has(ver)) freqLists.set(ver, getJSON(`data/${ver}/frequent.json`).catch(() => null)); return freqLists.get(ver); };
const freqKey = e => (e.hw || e.b || (e.parts && (e.parts.find(p => p.root) || {}).t) || e.f || '').toLowerCase();
function freqSet(w, f) {
  const s = new Set(); if (!f) return s;
  const keys = new Set(f.keys);
  w.dict.forEach((e, i) => { if (e && e.src !== 'none' && keys.has(freqKey(e)) && !f.skipPos.includes(e.pos)) s.add(i); });
  return s;
}
const verInfo = id => INDEX.versions.find(v => v.id === id);
// in-context meanings (Phase 4), only for enriched books
const enrichData = new Map();
function loadEnrich(ver, b) {
  if (!(verInfo(ver).enriched || []).includes(b)) return Promise.resolve(null);
  const k = ver + '/' + b;
  if (!enrichData.has(k)) enrichData.set(k, getJSON(`data/${ver}/${b}.enrich.json`).catch(() => { enrichData.delete(k); return null; }));
  return enrichData.get(k);
}
const resolvedEnrich = new Map();
const refVersion = () => INDEX.defaults.en;

// ---------- navigation ----------
function parseHash() {
  const m = location.hash.match(/^#\/?([\w-]+)\/([A-Z0-9]{3})\/([\w-]+)/);
  if (m && verInfo(m[1])) { state.ver = m[1]; state.lang = verInfo(m[1]).language; state.book = m[2]; state.ch = m[3]; return true; }
  return false;
}
function go(ver, book, ch, replace) {
  const h = `#/${ver}/${book}/${ch}`;
  if (replace) history.replaceState(null, '', h); else location.hash = h;
  if (replace) { parseHash(); show(); }
}
function remember() { LS.set('pos:' + state.lang, { ver: state.ver, book: state.book, ch: state.ch }); LS.set('lang', state.lang); }

async function show() {
  if (!Listen.isContinuing()) Listen.stop();
  closeSheet();
  const ver = verInfo(state.ver);
  const bookMeta = ver && ver.books.find(b => b.id === state.book);
  if (!bookMeta) { reader.innerHTML = '<p class="empty">This book is not installed yet.</p>'; return; }
  remember();
  document.documentElement.lang = state.lang;
  reader.className = 'reader ' + state.lang;
  renderLangs();
  let book;
  try { book = await loadBook(state.ver, state.book); }
  catch { reader.innerHTML = '<p class="empty">Couldn’t load this chapter. If you’re offline, open it once while online first.</p>'; return; }
  const ch = book.chapters[state.ch];
  if (!ch) { go(state.ver, state.book, Object.keys(book.chapters)[0], true); return; }
  $('refBtn').innerHTML = `<span class="bk">${esc(book.name)}</span> ${esc(state.ch)}`;
  document.title = `${book.name} ${state.ch} · Bible Words`;
  const title = `<h1>${esc(book.name)} ${esc(state.ch)}</h1>`;
  // 1) text first (fast), 2) then make words tappable when word data arrives
  const words = wordData.has(state.ver + '/' + state.book) ? await loadWords(state.ver, state.book) : null;
  const page = (w, still) => `${still ? title.replace("<h1>", "<h1 class=\"still\">") : title}<div class="page${still ? " still" : ""}">${renderChapter(ch, w && w.v[state.ch], { freq: w && w.fq })}</div>`;
  reader.innerHTML = page(words);
  current = { book, words, ver: state.ver };
  closeCtxPane(); afterRender();
  const here = document.title;
  if (!words) {
    const w = await loadWords(state.ver, state.book);
    if (w && current.book === book && document.title === here) {
      current.words = w;
      reader.innerHTML = page(w, true);   // same text, now tappable: no second fade-in
      afterRender();
    }
  }
  loadBook(refVersion(), state.book).catch(() => {}); // ready for verse taps and Ask AI
  { const k = state.ver + '/' + state.book; loadEnrich(state.ver, state.book).then(x => { if (x) resolvedEnrich.set(k, x); }); }
  const keys = Object.keys(book.chapters);
  const i = keys.indexOf(state.ch);
  const prev = $('prevBtn'), next = $('nextBtn');
  prev.disabled = i <= 0; next.disabled = i >= keys.length - 1;
  prev.querySelector('span').textContent = i > 0 ? keys[i - 1] : '';
  next.querySelector('span').textContent = i < keys.length - 1 ? keys[i + 1] : '';
  prev.onclick = () => go(state.ver, state.book, keys[i - 1]);
  next.onclick = () => go(state.ver, state.book, keys[i + 1]);
  listenUI();
  Listen.chapterShown();
  if (pendingVerse) { const n = parseInt(pendingVerse, 10); const el = [...reader.querySelectorAll('.v')].find(x => { const [a, z] = x.dataset.v.split('-').map(Number); return n >= a && n <= (z || a); }); pendingVerse = null; if (el) { el.scrollIntoView({ block: 'start' }); window.scrollBy(0, -70); return; } }
  window.scrollTo(0, 0);
}

// The matching verse(s) in another version (combined verses like "7-8" give 7 and 8)
function enFor(enBook, ch, v) {
  const c = enBook && enBook.chapters[ch];
  if (!c) return null;
  const [a, z] = v.split('-').map(n => parseInt(n, 10));
  const want = new Set(Array.from({ length: Math.max(0, (z || a) - a) + 1 }, (_, i) => String(a + i)));
  const list = c.verses.filter(x => x.v === v || want.has(x.v));
  return list.length ? list.map(x => (list.length > 1 ? `[${x.v}] ` : '') + x.t).join(' ') : null;
}

// ---------- language switcher (keeps book, chapter and the verse you were reading) ----------
let pendingVerse = null;
function readingLangs() { return [...new Set(INDEX.versions.filter(v => v.role === 'reading').map(v => v.language))]; }
function renderLangs() {
  $('langs').innerHTML = readingLangs().map(l => `<button role="tab" data-l="${l}" aria-selected="${l === state.lang}" aria-label="${esc(INDEX.versions.find(v => v.language === l).languageName)}">${LANG_LABEL[l] || l.toUpperCase()}</button>`).join('');
}
function topVerse() {
  for (const el of reader.querySelectorAll('.v')) if (el.getBoundingClientRect().bottom > 70) return el.dataset.v;
  return null;
}
$('langs').onclick = e => {
  const b = e.target.closest('[data-l]');
  if (!b || b.dataset.l === state.lang) return;
  const ver = INDEX.defaults[b.dataset.l] || INDEX.versions.find(v => v.language === b.dataset.l).id;
  const v = topVerse();
  pendingVerse = v && v !== '1' ? v.split('-')[0] : null;
  const has = verInfo(ver).books.some(x => x.id === state.book);
  go(ver, has ? state.book : verInfo(ver).books[0].id, has ? state.ch : '1');
};

// ---------- Bible references as links ----------
// Every reference in a note, dictionary entry or section heading can be tapped: the passage opens in the middle of the
// screen over a softly glazed page. Nothing underneath moves, so closing it leaves you exactly where you were.
const refAttr = r => `${r.b}.${r.c}.${r.v}.${r.c2}.${r.v2}`;
function linkRefs(text, here) {
  let html = '', p = 0;
  for (const r of findRefs(text, here)) {
    html += esc(text.slice(p, r.s)) + `<button class="rf" data-r="${refAttr(r)}">${esc(text.slice(r.s, r.e))}</button>`;
    p = r.e;
  }
  return html + esc(text.slice(p));
}
// a source line: Bible passages, or an entry in Easton's Bible Dictionary (which is in the app too)
const linkSource = s => { const m = s.match(/^(Easton’s Bible Dictionary: “)(.+)(”)$/); return m ? `${esc(m[1])}<button class="rf" data-e="${esc(m[2])}">${esc(m[2])}</button>${esc(m[3])}` : linkRefs(s); };
// parallel passages in the Tagalog headings: wrapped after the page is drawn, the words stay as published
function linkHeadings() {
  reader.querySelectorAll('.hd').forEach(h => { if (/\d:\d/.test(h.textContent) && !h.querySelector('.rf')) h.innerHTML = linkRefs(h.textContent); });
}

const layers = [];                                                  // open pop-ups, newest last
function openCard(label, back) {
  const g = document.createElement('div'); g.className = 'glz';
  g.innerHTML = `<div class="pcard" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1"><button class="close" aria-label="Close">✕</button><div class="pbody"><p class="none">Loading…</p></div></div>`;
  const card = g.querySelector('.pcard'), scroller = g.querySelector('.pbody');
  const close = () => {
    if (!layers.includes(layer)) return;
    layers.splice(layers.indexOf(layer), 1); g.classList.remove('open');
    if (back && back.isConnected) back.focus({ preventScroll: true });
    setTimeout(() => g.remove(), 320);
  };
  const layer = { g, close };
  // tap anywhere to go back; links inside still work, and selecting text doesn't close it
  g.addEventListener('click', e => { if (e.target.closest('.rf')) return; if (!e.target.closest('.close') && card.contains(e.target) && String(getSelection())) return; close(); });
  // the page behind must not scroll away
  const hold = e => { if (!scroller.contains(e.target) || scroller.scrollHeight <= scroller.clientHeight) e.preventDefault(); };
  g.addEventListener('wheel', hold, { passive: false }); g.addEventListener('touchmove', hold, { passive: false });
  document.body.appendChild(g); layers.push(layer);
  requestAnimationFrame(() => requestAnimationFrame(() => g.classList.add('open')));
  card.focus({ preventScroll: true });
  return scroller;
}
addEventListener('keydown', e => {
  if (!layers.length) return;
  if (e.key === 'Escape') { e.stopImmediatePropagation(); layers[layers.length - 1].close(); }
  else if (e.key === 'Tab') {                                       // keep the keyboard inside the pop-up
    const f = [...layers[layers.length - 1].g.querySelectorAll('button')], i = f.indexOf(document.activeElement);
    e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  }
}, true);

const MAX_VERSES = 200;
async function openPassage(code, back) {
  const [b, ...n] = code.split('.'), [c, v, c2, v2] = n.map(Number);
  const box = openCard('Bible passage', back);
  const get = id => id ? loadBook(id, b).catch(() => null) : Promise.resolve(null);
  const lang = verInfo(state.ver).language;
  const second = lang !== 'it' && LS.get('vxLang', 'it') === 'it' && INDEX.defaults.it ? INDEX.defaults.it : refVersion();   // same choice as a verse tap
  const [main, sub, en] = await Promise.all([get(state.ver), get(second), get(refVersion())]);
  const spine = en || main || sub;
  if (!spine) { box.innerHTML = '<p class="none">This book isn’t saved for offline use yet. Open it once while online, or save it in Settings → Choose books.</p>'; return; }
  const num = x => verseNums(x.v), rows = [];
  let cut = false;
  // walk the English numbering (which the references use); a version that numbers a verse differently is simply left out there
  for (let ch = c; ch <= c2 && !cut; ch++) {
    const S = spine.chapters[ch]; if (!S) continue;
    const M = main && main.chapters[ch];
    const lo = v && ch === c ? v : 1, hi = v && ch === c2 ? v2 : Infinity, seen = new Set();
    // (Romans ends two verses earlier in the English edition: also take verses only the reading version has)
    const extra = M ? M.verses.filter(y => num(y)[0] > num(S.verses[S.verses.length - 1])[1]) : [];
    for (const x of [...S.verses, ...extra]) {
      const [a, z] = num(x); if (z < lo || a > hi || seen.has(a)) continue;
      if (rows.length >= MAX_VERSES) { cut = true; break; }
      const m = M && M.verses.find(y => { const [p, q] = num(y); return p <= a && q >= a; });
      const label = m ? m.v : x.v;
      if (m) { const [p, q] = num(m); for (let k = p; k <= q; k++) seen.add(k); }
      rows.push({ ch, label, m, t: enFor(sub, String(ch), label), first: !rows.length || rows[rows.length - 1].ch !== ch });
    }
  }
  const name = (main || spine).name;
  const range = v ? (c === c2 ? `${c}:${v}${v2 > v ? '–' + v2 : ''}` : `${c}:${v}–${c2}:${v2}`) : (c === c2 ? c : `${c}–${c2}`);
  box.closest('.pcard').setAttribute('aria-label', `${name} ${range}`);
  if (!rows.length) { box.innerHTML = `<div class="pref">${esc(name)} ${range}</div><p class="none">There is no such verse, so this is probably a misprint in the old dictionary.</p>`; return; }
  const L2 = verInfo(second).language;
  box.innerHTML = `<div class="pref">${esc(name)} ${range}</div>` + rows.map(r =>
    `${r.first && c2 > c ? `<div class="pch">${esc(name)} ${r.ch}</div>` : ''}<div class="pv">${r.m ? `<p class="pm" lang="${lang}"><b class="pn">${esc(r.label)}</b>${renderText(r.m)}</p>` : ''}${
      r.t ? `<p class="pt" lang="${L2}">${r.m ? '' : `<b class="pn">${esc(r.label)}</b>`}${esc(r.t)}</p>` : r.m ? '' : `<p class="none"><b class="pn">${esc(r.label)}</b>Not available offline yet, or numbered differently here.</p>`}</div>`).join('')
    + (cut ? '<p class="none">The passage goes on; this is the beginning.</p>' : '')
    + `<div class="pft">${[main && state.ver, sub && second].filter(Boolean).map(id => esc(verInfo(id).shortName)).join(' · ')}</div>`;
}
async function openEaston(name, back) {
  const box = openCard(name, back), shard = await loadEaston(/^[A-Za-z]/.test(name) ? name[0].toUpperCase() : '_');
  const hits = shard ? Object.values(shard).filter(x => x[0].toLowerCase() === name.toLowerCase()) : [];
  box.innerHTML = `<div class="pref">${esc(name)}</div>` + (hits.length ? hits.map(([, t], i) => `${hits.length > 1 ? `<h4 class="ctxh">${i + 1}.</h4>` : ''}${eastonHTML(t)}`).join('') : '<p class="none">This entry isn’t available offline yet.</p>')
    + '<div class="pft">Easton’s Bible Dictionary (1897)</div>';
}
const eastonHTML = t => t.split('\n\n').map(p => `<p class="etext">${linkRefs(p)}</p>`).join('');
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('.rf'); if (!b) return;
  e.preventDefault(); e.stopImmediatePropagation();                 // nothing underneath closes or reacts
  if (b.dataset.e) openEaston(b.dataset.e, b); else openPassage(b.dataset.r, b);
}, true);

// ---------- taps ----------
reader.addEventListener('click', e => {
  const vn = e.target.closest('.vn');
  if (vn) return showVerse(vn.dataset.v, vn);
  const w = e.target.closest('.w');
  if (w) return showWord(w);
});

function clearMarks() { document.querySelectorAll('.w.on, .v.on').forEach(el => el.classList.remove('on')); }
function openSheet(html) { sheetBody.innerHTML = html; sheet.hidden = false; sheet.scrollTop = 0; }
function closeSheet() { sheet.hidden = true; clearMarks(); }
$('sheetClose').onclick = closeSheet;
// Tap anywhere outside an open window to close it (the ✕ still works). One layer per tap: the word panel first,
// then an opened verse with its context panel. Runs in the capture phase, before a tapped button redraws the page.
document.addEventListener('click', e => {
  const t = e.target;
  if (!t.closest || t.closest('.lb, .glz, .toast')) return;        // the painting and the passage pop-up close themselves
  const panel = $('panel');
  if (!panel.hidden) {                                             // Settings, Books…: the empty margins on a wide screen
    const r = $('panelBody').getBoundingClientRect();
    if (t === panel && (e.clientX < r.left || e.clientX > r.right)) closePanel();
    return;
  }
  if (t.closest('.w, .vn')) return;                                // another word or verse number: its own tap handles it
  if (!sheet.hidden) { if (!sheet.contains(t)) closeSheet(); return; }
  if (t.closest('.vx, .side, .chapnav, button')) return;           // inside the verse window, or using a control
  if (String(getSelection())) return;                              // selecting text, not tapping
  reader.querySelectorAll('.vx').forEach(b => closeVerse(b.dataset.v));
}, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); closePanel(); } });

// make sure the tapped word/verse isn't hidden under the sheet
function keepVisible(el) {
  requestAnimationFrame(() => {
    const r = el.getBoundingClientRect(), top = sheet.getBoundingClientRect().top;
    if (r.bottom > top - 12) window.scrollBy({ top: r.bottom - top + 48, behavior: 'smooth' });
  });
}

function inContext(el, tok) {
  const e = resolvedEnrich.get(current.ver + '/' + state.book);
  const v = el.closest('.v').dataset.v;
  const x = e && e[state.ch] && e[state.ch][v] && e[state.ch][v][tok[0]];
  return x || null;
}
function tokenOf(el) {
  const v = el.closest('.v').dataset.v;
  const toks = current.words && current.words.v[state.ch][v];
  return { v, tok: toks && toks[+el.dataset.t] };
}
const verseText = v => (current.book.chapters[state.ch].verses.find(x => x.v === v) || {}).t || '';
const refName = v => `${current.book.name} ${state.ch}:${v}`;
function meaningOf(h) {
  if (h.g && h.g.length) return h.g.slice(0, 2).join('; ');
  const root = h.parts && h.parts.find(p => p.root);
  if (root) return `root ${root.t}${root.g ? ' (' + root.g + ')' : ''} — automatic analysis`;
  return 'no dictionary entry';
}
const formOf = (h, word) => { const f = h.hw || (h.parts && (h.parts.find(p => p.root) || {}).t) || ''; return f && f.toLowerCase() !== word.toLowerCase() ? f : ''; };
function actionRow(btns) { return `<div class="acts">${btns.filter(Boolean).join('')}</div>`; }
function aiPromptFor(v, word, h, ctx) {
  const ver = verInfo(current.ver), lang = ver.languageName;
  const en = enFor(resolved.get(refVersion() + '/' + state.book), state.ch, v);
  const enName = (resolved.get(refVersion() + '/' + state.book) || {}).name;
  const lines = [`I'm learning ${lang} by reading the Bible. Please help me understand this.`, '',
    `Bible version: ${ver.name}`,
    `Reference: ${refName(v)}${enName ? ` (${enName} ${state.ch}:${v})` : ''}`,
    `Verse (${lang}): ${verseText(v)}`];
  if (en) lines.push(`English (World English Bible): ${en}`);
  if (word) {
    lines.push(`Word I tapped: ${word}${h && h.r ? ` (reading: ${h.r})` : ''}`);
    if (h && h.src !== 'none') lines.push(`My dictionary says: ${formOf(h, word) ? formOf(h, word) + ' — ' : ''}${meaningOf(h)}`);
    if (ctx) lines.push(`Meaning in this verse (from the app): ${ctx[1]}${ctx[2] ? ' — ' + ctx[2] : ''}`);
  }
  lines.push('', 'My question: ');
  return lines.join('\n');
}

function showWord(el) {
  clearMarks(); el.classList.add('on');
  const { tok } = tokenOf(el);
  const h = tok ? current.words.dict[tok[2]] : null;
  const lang = verInfo(current.ver).language;
  const surface = h ? h.f : [...el.childNodes].map(n => n.nodeName === 'RUBY' ? n.firstChild.textContent : n.textContent).join('');
  if (!h) return openSheet(`<div class="wd ${lang}">${esc(surface)}</div><p class="none">Word data is still loading…</p>`);
  let html = `<div class="wd ${lang}">${esc(surface)}</div>`;
  if (lang === 'ja' && h.r) html += `<div class="rd">${esc(h.r)}</div>`;
  const ctxM = inContext(el, tok);
  if (ctxM) {
    html += `<div class="inctx"><p class="vtext">${esc(ctxM[1])}</p>${ctxM[2] ? `<div class="eq">${esc(ctxM[2])}</div>` : ''}<span class="tag ctxtag">In-context meaning · this verse</span></div><h4 class="ctxh">Dictionary</h4>`;
  }
  const full = lang === 'tl'; // Tagalog: full help (root + affix). Italian: lemma + meaning only.
  if (h.src === 'dict') {
    const head = [];
    if (h.hw && h.hw.toLowerCase() !== surface.toLowerCase()) head.push(`dictionary form: <b>${esc(h.hw)}</b>${lang === 'ja' && h.hwr && h.hwr !== h.hw ? ` (${esc(h.hwr)})` : ''}`);
    if (h.from && !/^form of/.test(h.from)) head.push(esc(h.from));
    if (head.length) html += `<div class="hw">${head.join(' · ')}</div>`;
    html += `<ul class="gl">${h.g.map((g, i) => `<li>${i === 0 && h.pos ? `<span class="pos">${esc(h.pos)}</span>` : ''}${esc(g)}</li>`).join('')}</ul>`;
    if (h.more) html += `<ul class="gl">${h.more.g.map((g, i) => `<li>${i === 0 ? `<span class="pos">${esc(h.more.pos)}</span>` : ''}${esc(g)}</li>`).join('')}</ul>`;
  }
  if (h.note && lang === 'tl') html += `<div class="small">${esc(h.note)}</div>`;
  if (full && h.parts && h.parts.length) html += breakdownHTML(h, surface);
  else if (h.src === 'dict' && (h.aspect || h.focus)) html += `<div class="small">${[h.aspect && 'Aspect: ' + h.aspect, h.focus].filter(Boolean).map(esc).join(' · ')}</div>`;
  if (h.src === 'dict') html += `<span class="tag">Dictionary meaning · ${lang === 'ja' ? 'JMdict' : 'Wiktionary'}</span>`;
  if (el.classList.contains('fq')) html += `<span class="tag fqtag">Top 100 word</span>`;
  else if (h.src === 'auto') html += `<span class="tag auto">No dictionary entry for this form — automatic root analysis, may be wrong</span>`;
  else html += `<p class="none">No dictionary entry for this word.</p>`;
  const { v } = tokenOf(el);
  const id = `${current.ver}/${state.book}/${state.ch}/${v}/${tok[0]}`;
  const saved = Saved.ids.has(id);
  html += actionRow([
    voiceFor(lang) && `<button id="sayW" class="say" aria-label="Pronounce">${ICON.say}</button>`,
    `<button id="saveW" class="${saved ? 'on' : ''}">${saved ? '★ Saved' : '☆ Save'}</button>`,
    `<button id="aiW">Ask AI</button>`]);
  openSheet(html);
  keepVisible(el);
  if ($('sayW')) $('sayW').onclick = () => (approxNote(), Listen.pause()) || speak(h.r && lang !== 'ja' ? h.r : surface, lang);
  $('aiW').onclick = () => askAI(aiPromptFor(v, surface, h, ctxM), toast);
  $('saveW').onclick = async e => {
    const b = e.currentTarget;
    try {
      if (Saved.ids.has(id)) { await Saved.del(id); b.textContent = '☆ Save'; b.classList.remove('on'); renderWordsPane(); return; }
      await Saved.put({ id, ver: current.ver, lang, book: state.book, ch: state.ch, v, s: tok[0], e: tok[1], verse: verseText(v), refName: refName(v),
        word: surface, r: h.r || '', hw: formOf(h, surface), meaning: ctxM ? ctxM[1] : meaningOf(h), box: 1, seen: 0, added: Date.now() });
      b.textContent = '★ Saved'; b.classList.add('on'); renderWordsPane();
    } catch { toast(STORAGE_OFF, 4000); }
  };
}

function breakdownHTML(h, surface) {
  const root = h.parts.find(p => p.root);
  const affixes = h.parts.filter(p => !p.root);
  const eq = `${esc(surface.toLowerCase())} = ` + h.parts.map(p =>
    p.root ? `<b>${esc(p.t)}</b>${p.g ? ` (${esc(p.g)})` : ''}` : esc(p.t)).join(' + ');
  const notes = affixes.map(p => `<li><b>${esc(p.t)}</b> — ${esc(AFFIX[p.t] || 'affix')}</li>`);
  if (h.aspect) notes.push(`<li>Aspect: <b>${esc(h.aspect)}</b></li>`);
  if (h.focus && !affixes.some(p => /focus/.test(AFFIX[p.t] || ''))) notes.push(`<li>${esc(h.focus)}</li>`);
  return `<div class="brk"><div class="eq">${eq}</div>${notes.length ? `<ul>${notes.join('')}</ul>` : ''}</div>`
    + (h.src === 'auto' && root && !root.g ? '' : '');
}

const ICON = {
  say: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 9a4 4 0 010 6M18.5 6.5a7.5 7.5 0 010 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
  ai: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" fill="currentColor"/></svg>',
};
// Tap a verse number: its Italian or English (chosen in Settings) slides open underneath (English when reading Italian).
// Added beside the Bible text, never into it. Tap the number again to close.
function closeVerse(v) {
  const s = CSS.escape(v);
  reader.querySelectorAll(`.vx[data-v="${s}"]`).forEach(x => x.remove());
  reader.querySelectorAll(`.vn[data-v="${s}"]`).forEach(x => x.classList.remove('on'));
  if ($('ctxPane').dataset.v === v) closeCtxPane();
}
async function showVerse(v, el) {
  closeSheet();
  const s = CSS.escape(v);
  if (reader.querySelector(`.vx[data-v="${s}"]`)) return closeVerse(v);
  el.classList.add('on');
  const pieces = reader.querySelectorAll(`.v[data-v="${s}"]`);
  const lang = verInfo(current.ver).language;
  const box = document.createElement('span');
  box.className = 'vx'; box.dataset.v = v;
  box.innerHTML = '<span class="vxl none">Loading…</span>';
  (pieces[pieces.length - 1] || el).after(box);
  const here = document.title;
  // one translation: Italian or English (Settings); reading Italian always shows English
  const wantIt = lang !== 'it' && LS.get('vxLang', 'it') === 'it' && INDEX.defaults.it && verInfo(INDEX.defaults.it);
  const others = [wantIt ? INDEX.defaults.it : refVersion()];
  const lines = await Promise.all(others.map(async id => { try { return [id, enFor(await loadBook(id, state.book), state.ch, v)]; } catch { return [id, null]; } }));
  if (document.title !== here || !box.isConnected) return;
  box.innerHTML = lines.map(([id, t]) => { const L = verInfo(id).language; return t
      ? `<span class="vxl" lang="${L}"><b>${L.toUpperCase()}</b>${esc(t)}</span>`
      : `<span class="vxl none"><b>${L.toUpperCase()}</b>Not available offline yet, or numbered differently here.</span>`; }).join('')
    + `<span class="vxa">${Listen.canListen(lang) ? `<button data-a="say">${ICON.say}Verse</button><button data-a="play">${ICON.play}Play from here</button>` : ''}<button data-a="ai">${ICON.ai}Ask AI</button></span><span class="vxc"></span>`;
  box.onclick = e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'say') { approxNote(); Listen.playFrom(v, 'verse'); }
    else if (b.dataset.a === 'play') { approxNote(); Listen.playFrom(v); }
    else askAI(aiPromptFor(v), toast);
  };
  showContext(v, box.querySelector('.vxc'));
  showNote(v, box);
}

// ---------- context notes (Easton's Bible Dictionary), loaded only when needed ----------
const ctxCache = new Map();
const loadCtx = b => { if (!ctxCache.has(b)) ctxCache.set(b, getJSON(`data/context/${b}.json`).catch(() => { ctxCache.delete(b); return null; })); return ctxCache.get(b); };
const eCache = new Map();
const loadEaston = L => { if (!eCache.has(L)) eCache.set(L, getJSON(`data/easton/${L}.json`).catch(() => { eCache.delete(L); return null; })); return eCache.get(L); };
async function showContext(v, box) {
  const here = document.title, c = await loadCtx(state.book);
  if (!box || !box.isConnected || !c || document.title !== here) return;
  const [a, z] = v.split('-').map(n => parseInt(n, 10));
  const ids = [];
  for (let n = a; n <= (z || a); n++) for (const id of ((c.v[state.ch] || {})[String(n)] || [])) if (!ids.includes(id)) ids.push(id);
  const names = [...new Set(ids.map(id => c.n[id]))];
  if (!names.length) return;
  box.innerHTML = `<span class="chips">${names.map(n => `<button class="chip" data-n="${esc(n)}">${esc(n)}</button>`).join('')}</span>`;
  box.onclick = async e => {
    const ch = e.target.closest('.chip'); if (!ch) return;
    const name = ch.dataset.n, L = /^[A-Za-z]/.test(name) ? name[0].toUpperCase() : '_';
    const shard = await loadEaston(L);
    const entries = shard ? ids.filter(id => c.n[id] === name && shard[id]).map(id => shard[id][1]) : [];
    openSheet(`<div class="vref">Context</div><div class="wd">${esc(name)}</div>`
      + (entries.length ? entries.map((t, i) => `${entries.length > 1 ? `<h4 class="ctxh">${i + 1}.</h4>` : ''}${eastonHTML(t)}`).join('')
        : '<p class="none">This note isn’t available offline yet.</p>')
      + '<span class="tag">Easton’s Bible Dictionary (1897)</span>');
  };
}

// ---------- illustrated context notes (Tissot / Doré) and the desktop side panes ----------
let NOTES = null;                 // data/notes/index.json: which books have notes
const WIDE = matchMedia('(min-width: 1180px)');
const notesCache = new Map();
const loadNotes = b => { if (!NOTES || !NOTES.books[b]) return Promise.resolve(null); if (!notesCache.has(b)) notesCache.set(b, getJSON(`data/notes/${b}.json`).catch(() => { notesCache.delete(b); return null; })); return notesCache.get(b); };
const verseNums = v => { const [a, z] = v.split('-').map(n => parseInt(n, 10)); return [a, z || a]; };
async function notesFor(v) {
  const d = await loadNotes(state.book); if (!d) return [];
  const [a, z] = verseNums(v);
  return d.notes.filter(n => n.ch === state.ch && n.from <= z && n.to >= a);
}
function noteHTML(n, big) {
  const ref = `${esc(current.book.name)} ${esc(n.ch)}:${n.from}${n.to > n.from ? '–' + n.to : ''}`;
  return `<div class="note${big ? ' big' : ''}">${n.img ? `<div class="nimg"${big ? ` style="aspect-ratio:${n.w}/${n.h}"` : ''}><img src="${esc(n.img)}" alt="" loading="lazy" decoding="async" onload="this.classList.add('in')"></div>` : ''}
    <div class="nref">${ref} · Context</div><div class="nt">${esc(n.title)}</div><p class="ntx">${linkRefs(n.text, { b: state.book, c: +n.ch })}</p>${n.src && n.src.length ? `<div class="nsrc"><b>Sources</b> ${n.src.map(linkSource).join(' · ')}</div>` : ''}${n.credit ? `<div class="ncr">${esc(n.credit)}</div>` : ''}</div>`;
}
// Tap a painting: it grows smoothly from where it sits to fill the screen; tap anywhere (or Esc) and it shrinks back.
function zoomArt(img) {
  if (document.querySelector('.lb')) return;
  const note = img.closest('.note'), from = img.getBoundingClientRect();
  const cap = note ? [note.querySelector('.nt')?.textContent, note.querySelector('.ncr')?.textContent].filter(Boolean) : [];
  const lb = document.createElement('div'); lb.className = 'lb';
  lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-label', 'Painting, full screen. Tap to close.');
  lb.innerHTML = `<img alt="">${cap.length ? `<div class="lbcap"><b>${esc(cap[0])}</b>${cap[1] ? `<span>${esc(cap[1])}</span>` : ''}</div>` : ''}`;
  const big = lb.querySelector('img'); big.src = img.currentSrc || img.src;
  const place = r => Object.assign(big.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  const target = () => {
    const iw = img.naturalWidth || from.width, ih = img.naturalHeight || from.height;
    const capH = cap.length ? 64 : 0, pad = innerWidth < 600 ? 12 : 40;
    const s = Math.min((innerWidth - pad * 2) / iw, (innerHeight - pad * 2 - capH) / ih, 1.25);   // never blow the picture up past its sharp size
    const w = iw * s, h = ih * s;
    return { left: (innerWidth - w) / 2, top: (innerHeight - capH - h) / 2, width: w, height: h };
  };
  place(from); document.body.appendChild(lb); img.style.visibility = 'hidden';
  requestAnimationFrame(() => requestAnimationFrame(() => { lb.classList.add('open'); place(target()); }));
  const onResize = () => place(target());
  const close = () => {
    if (lb.classList.contains('closing')) return;
    lb.classList.add('closing'); lb.classList.remove('open');
    const r = img.isConnected ? img.getBoundingClientRect() : null;
    if (r && r.bottom > 0 && r.top < innerHeight) place(r); else big.style.opacity = '0';
    removeEventListener('keydown', onKey); removeEventListener('resize', onResize);
    setTimeout(() => { lb.remove(); img.style.visibility = ''; }, 420);
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  lb.onclick = close; addEventListener('keydown', onKey); addEventListener('resize', onResize);
}
document.addEventListener('click', e => { const i = e.target.closest('.nimg img'); if (i && i.complete && i.naturalWidth) { e.stopPropagation(); zoomArt(i); } }, true);
async function showNote(v, box) {
  const here = document.title, list = await notesFor(v);
  if (!list.length || document.title !== here || !box.isConnected) return;
  if (WIDE.matches) {
    const p = $('ctxPane');
    p.innerHTML = `<button class="close" aria-label="Close context">✕</button>${list.map(n => noteHTML(n, true)).join('')}`;
    p.dataset.v = v; p.hidden = false; p.scrollTop = 0;
    p.classList.remove('show'); void p.offsetWidth; p.classList.add('show');
    p.querySelector('.close').onclick = () => closeVerse(v);
  } else {
    const wrap = document.createElement('span'); wrap.className = 'vxn';
    wrap.innerHTML = list.map(n => noteHTML(n)).join('');
    const acts = box.querySelector('.vxa'); box.insertBefore(wrap, acts);
  }
}
function closeCtxPane() { const p = $('ctxPane'); p.hidden = true; delete p.dataset.v; p.innerHTML = ''; }
async function afterRender() {
  linkHeadings();
  const d = await loadNotes(state.book);
  if (d) { const starts = new Map(d.notes.filter(n => n.ch === state.ch).map(n => [n.from, !!n.img]));
    const marked = [];
    reader.querySelectorAll('.vn').forEach(x => { if (starts.has(verseNums(x.dataset.v)[0])) { x.classList.add('hasnote'); x.title = starts.get(verseNums(x.dataset.v)[0]) ? 'Context and painting' : 'Context'; marked.push(x); } });
    // twinkle each sparkle once, the first time its verse comes into view
    if (marked.length && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('tw'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -15% 0px' });
      marked.forEach(x => io.observe(x));
    } }
  renderWordsPane();
}
async function renderWordsPane() {
  const p = $('wordsPane');
  if (!WIDE.matches || !current) { p.hidden = true; return; }
  let all; try { all = await Saved.all(); } catch { p.hidden = true; return; }
  const lang = verInfo(current.ver).language;
  const mine = all.filter(c => c.lang === lang).sort((x, y) => y.added - x.added);
  const here = mine.filter(c => c.ver === current.ver && c.book === state.book && c.ch === state.ch);
  const rest = mine.filter(c => !here.includes(c)).slice(0, 40);
  const due = all.filter(isDue).length;
  // dotted underline under saved words in the text
  reader.querySelectorAll('.w.sv').forEach(x => x.classList.remove('sv'));
  const toks = current.words && current.words.v[state.ch];
  for (const c of here) { const t = toks && toks[c.v] && toks[c.v].findIndex(k => k[0] === c.s);
    if (t >= 0) reader.querySelectorAll(`.v[data-v="${CSS.escape(c.v)}"] .w[data-t="${t}"]`).forEach(x => x.classList.add('sv')); }
  const dots = b => `<span class="dots" title="Review box ${b} of 3">${[1, 2, 3].map(i => `<i class="${i <= b ? 'f' : ''}"></i>`).join('')}</span>`;
  const snip = c => { const t = c.verse || '', s = Math.max(0, c.s - 45), e = Math.min(t.length, c.e + 45);
    return (s ? '…' : '') + esc(t.slice(s, c.s)) + '<b>' + esc(t.slice(c.s, c.e)) + '</b>' + esc(t.slice(c.e, e)) + (e < t.length ? '…' : ''); };
  const item = c => swRow(c.id, `<div class="pwh"><span><b class="${esc(c.lang)}">${esc(c.word)}</b>${c.r && c.r !== c.word ? ` <span class="rd">${esc(c.r)}</span>` : ''}</span>${dots(c.box)}</div>
    <div class="pwm">${esc(c.meaning)}</div><div class="pwd">${c.hw && c.hw.toLowerCase() !== c.word.toLowerCase() ? `<div>Form: <b>${esc(c.hw)}</b></div>` : ''}<div class="pws ${esc(c.lang)}">${snip(c)}</div><div class="pwr">${esc(c.refName)}</div></div>`, 'pw');
  p.innerHTML = `<div class="pwt"><span>Your words</span><span class="sub">${here.length} here · ${all.length} saved</span></div>
    ${here.length ? `<div class="pwg">In this chapter</div>${here.map(item).join('')}` : '<p class="pwe">Tap a word, then ☆ Save. Words you save in this chapter collect here.</p>'}
    ${rest.length ? `<div class="pwg">Recently saved</div>${rest.map(item).join('')}` : ''}
    ${all.length ? `<button class="pwrev">${due ? `Review ${due} due` : 'Review'} ›</button>` : ''}`;
  p.hidden = false;
  if (!p.dataset.sw) { p.dataset.sw = 1; swipeRows(p, id => { const c = all.find(x => x.id === id) || p._all.find(x => x.id === id); if (c) forget(c, toast, renderWordsPane); }); }
  p._all = all;
  p.onclick = e => {
    if (e.target.closest('.pwrev')) return menuReview();
    const it = e.target.closest('.pw'); if (!it) return; it.dataset.id = it.closest('.sw').dataset.id;
    it.classList.toggle('open');
    const c = here.find(x => x.id === it.dataset.id);
    const w = c && reader.querySelector(`.v[data-v="${CSS.escape(c.v)}"] .w.sv`) && [...reader.querySelectorAll(`.v[data-v="${CSS.escape(c.v)}"] .w.sv`)].find(x => toks[c.v][+x.dataset.t][0] === c.s);
    if (w && it.classList.contains('open')) { w.scrollIntoView({ block: 'center', behavior: 'smooth' }); w.classList.remove('flash'); void w.offsetWidth; w.classList.add('flash'); }
  };
}
function menuReview() { reviewPanel(openPanel, $, toast); }

// ---------- panels ----------
function openPanel(title, html) { closeSheet(); $('panelTitle').textContent = title; $('panelBody').innerHTML = html; $('panel').hidden = false; $('panel').scrollTop = 0; }
function closePanel() { $('panel').hidden = true; renderWordsPane(); }
$('panelBack').onclick = closePanel;

$('refBtn').onclick = () => {
  const ver = verInfo(state.ver);
  if (ver.books.length === 1) return chapterPicker(ver.books[0]);
  const NT = ver.books.findIndex(b => b.id === 'MAT');
  const list = bs => bs.map(b => `<button data-b="${b.id}" class="${b.id === state.book ? 'cur' : ''}">${esc(b.name)}</button>`).join('');
  openPanel('Books', `<div class="booklist">${NT > 0 ? `<h3>Old Testament</h3>${list(ver.books.slice(0, NT))}<h3>New Testament</h3>${list(ver.books.slice(NT))}` : list(ver.books)}</div>`);
  const cur = $('panelBody').querySelector('.cur'); if (cur) cur.scrollIntoView({ block: 'center' });
  $('panelBody').onclick = e => { const b = e.target.closest('[data-b]'); if (b) chapterPicker(ver.books.find(x => x.id === b.dataset.b)); };
};
function chapterPicker(b) {
  const n = Array.from({ length: b.chapters }, (_, i) => String(i + 1));
  openPanel(b.name, `<div class="grid">${n.map(c => `<button data-c="${c}" class="${b.id === state.book && c === state.ch ? 'cur' : ''}">${c}</button>`).join('')}</div>`);
  $('panelBody').onclick = e => { const c = e.target.closest('[data-c]'); if (c) { closePanel(); go(state.ver, b.id, c.dataset.c); } };
}

function about() {
  const lic = INDEX.versions.map(v => `<div class="lic"><h4>${esc(v.name)} (${esc(v.languageName)})</h4>
    <p>${esc(v.notice)}</p>
    <p>License: ${v.licenseUrl ? `<a href="${esc(v.licenseUrl)}" target="_blank" rel="noopener">${esc(v.license)}</a>` : esc(v.license)}${v.sourceUrl ? ` · <a href="${esc(v.sourceUrl)}" target="_blank" rel="noopener">Source</a>` : ''}</p>
    ${v.extra ? `<p>${esc(v.extra)}</p>` : ''}</div>`).join('');
  openPanel('About these texts', `<h3>Bible texts</h3>${lic}
    <p class="small">Every verse is shown exactly as published, word for word. Words are only wrapped for tapping; a verification script checks the displayed text against the original files.</p>
    <h3>Word meanings</h3>
    <div class="lic"><h4>Tagalog and Italian dictionaries</h4><p>Meanings, dictionary forms and word roots from English Wiktionary (https://en.wiktionary.org), via kaikki.org, licensed CC BY-SA 4.0. “Automatic root analysis” entries are computed by this app and may be wrong.</p></div>
    <div class="lic"><h4>Japanese dictionary</h4><p>Meanings from JMdict, © Electronic Dictionary Research and Development Group (EDRDG), used under the CC BY-SA 4.0 licence (https://www.edrdg.org/edrdg/licence.html), via jmdict-simplified. Word boundaries and dictionary forms computed with kuromoji (IPADIC) when the app was built.</p></div>
    <h3>Context notes</h3>
    <div class="lic"><h4>Easton’s Bible Dictionary</h4><p>M. G. Easton, Illustrated Bible Dictionary (1897). Public Domain. Text from the Christian Classics Ethereal Library (https://www.ccel.org/ccel/easton/ebd2). Notes are matched to each verse by the names in the World English Bible, automatically; a match may occasionally be off.</p></div>
    <div class="lic"><h4>Illustrated context notes</h4><p>Short notes written for this app and fact-checked against the Bible text and the sources listed under each note: Easton’s Bible Dictionary, the Mishnah, Josephus and other ancient writings. They have not been checked by a scholar; debated points are marked as such. Paintings and drawings by James Tissot: The Life of Our Saviour Jesus Christ (1886–94, Brooklyn Museum) and his Old Testament series (c. 1896–1902); engravings by Gustave Doré (1866). Both public domain, via Wikimedia Commons; shown with a sage tint added by this app.</p></div>`);
}

// ---------- settings, offline, about ----------
const fmtSize = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const itFor = ver => verInfo(ver).language !== 'it' && INDEX.defaults.it && verInfo(INDEX.defaults.it) ? INDEX.defaults.it : null;
const bookFiles = (ver, b) => [`data/${ver}/${b}.json`, `data/${ver}/${b}.words.json`, `data/${ver}/frequent.json`, ...(itFor(ver) ? [`data/${itFor(ver)}/${b}.json`] : []), ...((verInfo(ver).enriched || []).includes(b) ? [`data/${ver}/${b}.enrich.json`] : []), `data/${refVersion()}/${b}.json`, ...(INDEX.context ? [`data/context/${b}.json`] : []), ...(NOTES && NOTES.books[b] ? [`data/notes/${b}.json`, ...NOTES.books[b].files] : [])];
const bookBytes = (ver, b) => (verInfo(ver).books.find(x => x.id === b) || {}).bytes + (itFor(ver) ? ((verInfo(itFor(ver)).books.find(x => x.id === b) || {}).bytes || 0) : 0) + ((verInfo(refVersion()).books.find(x => x.id === b) || {}).bytes || 0) + ((INDEX.context && INDEX.context.books[b]) || 0) + ((NOTES && NOTES.books[b] && NOTES.books[b].bytes) || 0);
async function dataCache() { if (!('caches' in window)) throw new Error('no cache'); return caches.open('data-v1'); }
async function isSaved(ver, b) {
  try { const c = await dataCache(); for (const f of bookFiles(ver, b)) if (!(await c.match(new URL(f, location.href).href))) return false; return true; } catch { return false; }
}
async function saveBook(ver, b, c) {
  for (const f of bookFiles(ver, b)) {
    const url = new URL(f, location.href).href;
    if (await c.match(url)) continue;
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) { if (f.includes('.words.') || f.includes('/context/')) continue; throw new Error(url + ' ' + r.status); }
    await c.put(url, r);
  }
}
// Remove one book's offline files, keeping anything another downloaded book still needs.
async function removeBook(ver, b, c) {
  const others = new Set();
  for (const x of verInfo(ver).books) if (x.id !== b && await isSaved(ver, x.id)) bookFiles(ver, x.id).forEach(f => others.add(f));
  for (const f of bookFiles(ver, b)) if (!others.has(f)) await c.delete(new URL(f, location.href).href);
}
async function offlineBooks() {
  const ver = verInfo(state.ver), verId = ver.id;
  const NT = ver.books.findIndex(b => b.id === 'MAT');
  const row = b => `<div class="obk" data-b="${b.id}"><span class="grow">${esc(b.name)}<span class="sub">${fmtSize(bookBytes(verId, b.id))}</span></span><span class="obst"></span></div>`;
  const list = bs => bs.map(row).join('');
  openPanel('Offline books', `<p class="small">Tap a book to download it for reading without internet, or tap ✓ to remove it. Everything still works online without downloading.</p>
    <div class="row osum"><span class="grow" id="oTot">…</span><button class="act ghost" id="oAll">Download all</button></div>
    <div class="booklist olist">${NT > 0 ? `<h3>Old Testament</h3>${list(ver.books.slice(0, NT))}<h3>New Testament</h3>${list(ver.books.slice(NT))}` : list(ver.books)}</div>
    <p class="small" id="oMsg"></p>`);
  const body = $('panelBody'), saved = new Set();
  let busy = false;
  const st = (b, html) => { const el = body.querySelector(`.obk[data-b="${b}"] .obst`); if (el) el.innerHTML = html; };
  const paint = b => { st(b, saved.has(b) ? '<button class="obtn on" aria-label="Remove download">✓</button>' : '<button class="obtn" aria-label="Download">↓</button>'); body.querySelector(`.obk[data-b="${b}"]`)?.classList.toggle('on', saved.has(b)); };
  const sum = () => {
    const n = saved.size, mb = [...saved].reduce((s, b) => s + bookBytes(verId, b), 0);
    $('oTot').innerHTML = n ? `${n} of ${ver.books.length} books offline<span class="sub">about ${fmtSize(mb)} on this device</span>` : 'No books downloaded<span class="sub">Reading online needs no download</span>';
    $('oAll').textContent = n === ver.books.length ? 'Remove all' : n ? `Download rest (${ver.books.length - n})` : 'Download all';
  };
  const results = await Promise.all(ver.books.map(b => isSaved(verId, b.id)));
  ver.books.forEach((b, i) => { if (results[i]) saved.add(b.id); paint(b.id); });
  sum();
  const fail = err => { $('oMsg').textContent = storageMsg(err); };
  const get = async b => { st(b, '<span class="sub">Saving…</span>'); await saveBook(verId, b, await dataCache()); saved.add(b); paint(b); sum(); };
  const drop = async b => { st(b, '<span class="sub">Removing…</span>'); saved.delete(b); await removeBook(verId, b, await dataCache()); paint(b); sum(); };
  body.onclick = async e => {
    const r = e.target.closest('.obk'); if (!r || busy) return;
    const b = r.dataset.b; busy = true; $('oMsg').textContent = '';
    try { if (saved.has(b)) await drop(b); else { await keepStorage(); await get(b); } }
    catch (err) { paint(b); fail(err); }
    busy = false;
  };
  $('oAll').onclick = async e => {
    e.stopPropagation(); if (busy) return; busy = true; $('oMsg').textContent = '';
    try {
      if (saved.size === ver.books.length) { if (confirm('Remove all downloaded books from this device? You can still read online.')) for (const b of ver.books) await drop(b.id); }
      else {
        await keepStorage();
        for (const b of ver.books) if (!saved.has(b.id)) await get(b.id);
        const c = await dataCache();
        for (const L of (INDEX.context && INDEX.context.easton) || []) { const u = new URL(`data/easton/${L}.json`, location.href).href; if (!(await c.match(u))) { const r = await fetch(u); if (r.ok) await c.put(u, r); } }
      }
    } catch (err) { ver.books.forEach(b => paint(b.id)); fail(err); }
    busy = false; sum();
  };
}
async function menu() {
  const ver = verInfo(state.ver), bookName = $('refBtn').querySelector('.bk').textContent;
  const total = ver.books.reduce((n, b) => n + bookBytes(ver.id, b.id), 0) + ((INDEX.context && INDEX.context.eastonBytes) || 0);
  let savedN = 0, dueN = 0;
  try { const all = await Saved.all(); savedN = all.length; dueN = all.filter(isDue).length; } catch { /* storage off */ }
  const ai = LS.get('ai', 'claude');
  openPanel('Settings', `
    <h3>Study</h3>
    <div class="row"><span class="grow">Saved words<span class="sub">${savedN} saved · ${dueN} to review now</span></span><button class="act" id="revBtn">Review</button></div>
    <h3>Reading</h3>
    <div class="row"><span class="grow">Highlight frequent words<span class="sub">The 100 most-used words in this language’s Bible (little grammar words left out).</span></span>
      <button class="switch" id="fqSw" role="switch" aria-checked="${settings.freq}" aria-label="Highlight frequent words"></button></div>
    <div class="row"><span class="grow">Verse translation<span class="sub">Shown when you tap a verse number. When you read Italian, it’s English.</span></span>
      <div class="seg" id="vxSeg">${[['it', 'Italiano'], ['en', 'English']].map(([k, n]) => `<button data-x="${k}" aria-pressed="${k === LS.get('vxLang', 'it')}">${n}</button>`).join('')}</div></div>
    <div class="row"><span class="grow">Japanese furigana<span class="sub">Small kana readings above kanji</span></span>
      <button class="switch" id="furiSw" role="switch" aria-checked="${settings.furigana}" aria-label="Japanese furigana"></button></div>
    ${hasRealVoice('tl') || !spanishAvailable() ? '' : `<div class="row"><span class="grow">Spanish voice for Tagalog<span class="sub">This device has no Tagalog voice. A Spanish voice reads it instead — approximate: stress and glottal stops can be wrong.${LS.get('tlSpanish', true) && voiceFor('tl') ? ` Voice: ${esc(voiceFor('tl').name)} (${esc(voiceFor('tl').lang)}).` : ''}</span></span>
      <button class="switch" id="tlEsSw" role="switch" aria-checked="${LS.get('tlSpanish', true)}" aria-label="Spanish voice for Tagalog"></button></div>`}
    <div class="row"><span class="grow">“Ask AI” opens<span class="sub">The question is copied; paste it there</span></span>
      <div class="seg" id="aiSeg">${Object.entries(AI_SITES).map(([k, x]) => `<button data-ai="${k}" aria-pressed="${k === ai}">${x.name}</button>`).join('')}</div></div>`
    + `
    <h3>Offline — ${esc(ver.languageName)}</h3>
    <p class="small">Any chapter you open is kept for offline use automatically. Download to read anywhere without internet. Sizes include the Italian and English verses and context notes.</p>
    <div class="row"><span class="grow">${esc(bookName)}<span class="sub">${fmtSize(bookBytes(ver.id, state.book))}</span></span><span id="dlBookSt"></span></div>
    <div class="row"><span class="grow">Whole Bible<span class="sub">66 books · ${fmtSize(total)}</span></span><span id="dlAllSt"></span></div>
    <button class="row linkrow" id="pickBooks"><span class="grow">Choose books…<span class="sub">Download or remove individual books</span></span><span class="chev">›</span></button>
    <p class="small" id="dlMsg"></p>
    <h3>Backup</h3>
    <p class="small">Saves your words, review progress, reading places and settings to a file — use it to move to another phone or iPad.</p>
    <div class="row"><button class="act" id="bkBtn">Back up</button><button class="act ghost" id="rsBtn">Restore…</button><input type="file" id="rsFile" accept="application/json,.json" hidden></div>
    <h3>About</h3>
    <button class="linkbtn" id="aboutLink">About these texts and dictionaries ›</button>
    <p class="small" id="appVer"></p>`);
  if ('caches' in window) caches.keys().then(k => { const v = k.find(n => n.startsWith('shell-')); if (v && $('appVer')) $('appVer').textContent = 'App version ' + v.slice(6); }).catch(() => {});
  $('revBtn').onclick = () => reviewPanel(openPanel, $, toast);
  $('fqSw').onclick = e => { settings.freq = !settings.freq; LS.set('freq', settings.freq); e.currentTarget.setAttribute('aria-checked', settings.freq); document.body.classList.toggle('nofq', !settings.freq); };
  $('vxSeg').onclick = e => { const b = e.target.closest('[data-x]'); if (!b) return; LS.set('vxLang', b.dataset.x); $('vxSeg').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); reader.querySelectorAll('.vx').forEach(x => closeVerse(x.dataset.v)); };
  $('aiSeg').onclick = e => { const b = e.target.closest('[data-ai]'); if (!b) return; LS.set('ai', b.dataset.ai); $('aiSeg').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  $('bkBtn').onclick = () => backup(toast);
  $('rsBtn').onclick = () => $('rsFile').click();
  $('rsFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const n = await restore(f); toast(`Restored — ${n} word${n === 1 ? '' : 's'} added or updated`, 3500); setTimeout(() => location.reload(), 1200); }
    catch (err) { toast(err.message.length < 120 ? err.message : 'That file couldn’t be read.', 4000); }
  };
  if ($('tlEsSw')) $('tlEsSw').onclick = e => { const on = !LS.get('tlSpanish', true); LS.set('tlSpanish', on); e.currentTarget.setAttribute('aria-checked', on); if (!on) Listen.stop(); listenUI(); };
  $('furiSw').onclick = e => { settings.furigana = !settings.furigana; LS.set('furigana', settings.furigana); e.currentTarget.setAttribute('aria-checked', settings.furigana); document.body.classList.toggle('nofuri', !settings.furigana); };
  $('aboutLink').onclick = about;
  $('pickBooks').onclick = offlineBooks;
  const msg = t => { const m = $('dlMsg'); if (m) m.textContent = t; };
  const btn = (id, label, fn) => { const el = $(id); if (el) { el.innerHTML = `<button class="act">${label}</button>`; el.firstChild.onclick = fn; } };
  const done = id => { const el = $(id); if (el) el.innerHTML = '<span class="ok">✓ Offline</span>'; };
  const verId = ver.id, bookId = state.book;
  (await isSaved(verId, bookId)) ? done('dlBookSt') : btn('dlBookSt', 'Download', async () => {
    try { $('dlBookSt').innerHTML = '<span class="sub">Saving…</span>'; await keepStorage(); await saveBook(verId, bookId, await dataCache()); done('dlBookSt'); }
    catch (err) { btn('dlBookSt', 'Retry', () => menu()); msg(storageMsg(err)); }
  });
  const savedAll = await Promise.all(ver.books.map(b => isSaved(verId, b.id)));
  const missing = ver.books.filter((b, i) => !savedAll[i]);
  if (!missing.length) done('dlAllSt');
  else btn('dlAllSt', missing.length < ver.books.length ? `Download rest (${missing.length})` : 'Download', async () => {
    try {
      await keepStorage();
      const c = await dataCache();
      for (let i = 0; i < missing.length; i++) {
        const el = $('dlAllSt'); if (el) el.innerHTML = `<span class="sub">${i + 1} / ${missing.length}…</span>`;
        await saveBook(verId, missing[i].id, c);
      }
      for (const L of (INDEX.context && INDEX.context.easton) || []) { const u = new URL(`data/easton/${L}.json`, location.href).href; if (!(await c.match(u))) { const r = await fetch(u); if (r.ok) await c.put(u, r); } }
      done('dlAllSt'); done('dlBookSt');
    } catch (err) { btn('dlAllSt', 'Continue', () => menu()); msg(storageMsg(err)); }
  });
}
async function keepStorage() { try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch { /* optional */ } }
function storageMsg(err) {
  return /quota|storage|no cache/i.test(String(err && (err.name + err.message)))
    ? 'This device has no room (or storage is turned off) for offline books. Free some space, or check that the browser is not in private mode.'
    : 'Download stopped — probably no internet connection. Tap to continue when you are back online; finished books are kept.';
}
$('menuBtn').onclick = menu;

let toastTimer;
function toast(msg, ms = 2200, action) { const t = $('toast'); t.textContent = msg; t.hidden = false;
  if (action) { const b = document.createElement('button'); b.className = 'tact'; b.textContent = action[0]; b.onclick = () => { t.hidden = true; action[1](); }; t.append(b); } clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms); }

// On the very first visit, the library list and the chapter load before the offline
// helper (sw.js) is running, so it never saw them. Save them now, so the chapter you
// just read also opens without internet.
async function keepWhatWasLoaded() {
  const c = await dataCache();
  const urls = new Set(performance.getEntriesByType('resource').map(e => e.name)
    .filter(u => u.startsWith(location.origin) && u.includes('/data/')));
  for (const u of urls) if (!(await c.match(u))) { const r = await fetch(u); if (r.ok) await c.put(u, r); }
}

// ---------- Listen (read aloud) ----------
const ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>';
function listenUI() {
  const lang = INDEX && state.ver ? verInfo(state.ver).language : null;
  const active = Listen.isActive();
  $('listenBtn').hidden = active || !lang || !Listen.canListen(lang);
  $('player').hidden = !active;
  $('chapnav').classList.toggle('listening', active);
  const p = Listen.playing();
  $('plPlay').innerHTML = p ? ICON_PAUSE : ICON_PLAY;
  $('plPlay').setAttribute('aria-label', p ? 'Pause' : 'Play');
  $('plRate').textContent = Listen.rateLabel();
}
Listen.setup({
  silent: () => toast('No sound? Turn off Silent mode (the switch or Action button on the side of the iPhone) and turn the volume up, then try again.', 6000),
  get: () => {
    const ch = current && current.book.chapters[state.ch];
    return ch && { verses: ch.verses, words: current.words && current.words.v[state.ch], lang: verInfo(current.ver).language };
  },
  next: () => { const btn = $('nextBtn'); if (btn.disabled) return false; btn.click(); return true; },
  onState: listenUI,
});
const approxNote = () => { if (approxVoice(verInfo(state.ver).language)) toast('Spanish voice — approximate Tagalog', 2200); };
$('listenBtn').onclick = () => { approxNote(); const top = topVerse(); Listen.playFrom(top && top !== '1' ? top : current.book.chapters[state.ch].verses[0].v); };
$('plPlay').onclick = () => Listen.toggle();
$('plPrev').onclick = () => Listen.skip(-1);
$('plNext').onclick = () => Listen.skip(1);
$('plRate').onclick = () => Listen.cycleRate();
$('plStop').onclick = () => Listen.stop();

// ---------- start ----------
async function start() {
  try { INDEX = await getJSON('data/index.json'); }
  catch { reader.innerHTML = '<p class="empty">Couldn’t load the library. Please connect to the internet once.</p>'; return; }
  getJSON('data/tl-affixes.json').then(a => (AFFIX = a)).catch(() => {});
  Saved.load().then(() => renderWordsPane()).catch(() => {});
  getJSON('data/notes/index.json').then(x => { NOTES = x; if (current) afterRender(); }).catch(() => {});
  WIDE.addEventListener('change', () => { closeCtxPane(); renderWordsPane(); });
  window.addEventListener('hashchange', () => { if (parseHash()) show(); });
  if (!parseHash()) {
    const lang = LS.get('lang', 'tl');
    const ver = INDEX.defaults[lang] && verInfo(INDEX.defaults[lang]) ? INDEX.defaults[lang] : INDEX.versions.find(v => v.role === 'reading').id;
    const pos = LS.get('pos:' + verInfo(ver).language, null);
    const v = verInfo(ver);
    const book = pos && v.books.some(b => b.id === pos.book) ? pos.book : v.books[0].id;
    go(ver, book, pos && pos.book === book ? pos.ch : '1', true);
  } else show();
  // when an update has just been installed, reload once so the new look shows right away (not while listening)
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    let done = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!done && !Listen.isActive()) { done = true; location.reload(); } });
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(keepWhatWasLoaded).catch(() => {});
}
start();
