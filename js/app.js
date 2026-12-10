import { renderChapter, expandWords, esc } from './render.js';

const $ = id => document.getElementById(id);
const reader = $('reader'), sheet = $('sheet'), sheetBody = $('sheetBody');
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: keep working without memory */ } },
};

let INDEX = null;           // data/index.json
let AFFIX = {};             // Tagalog affix notes
const books = new Map();    // "ver/BOOK" -> book json
const wordData = new Map(); // "ver/BOOK" -> words json
const state = { lang: 'tl', ver: null, book: 'JHN', ch: '1' };
let current = null;         // { book, words }

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
const bookUrl = (ver, b) => `data/${ver}/${b}.json`;
async function loadBook(ver, b) {
  const k = ver + '/' + b;
  if (!books.has(k)) books.set(k, getJSON(bookUrl(ver, b)).catch(e => { books.delete(k); throw e; }));
  return books.get(k);
}
async function loadWords(ver, b) {
  const k = ver + '/' + b;
  if (!wordData.has(k)) wordData.set(k, getJSON(`data/${ver}/${b}.words.json`).then(w => {
    for (const c of Object.keys(w.v)) w.v[c] = expandWords(w.v[c]);
    return w;
  }).catch(() => null));
  return wordData.get(k);
}
const verInfo = id => INDEX.versions.find(v => v.id === id);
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
  closeSheet();
  const ver = verInfo(state.ver);
  const bookMeta = ver && ver.books.find(b => b.id === state.book);
  if (!bookMeta) { reader.innerHTML = '<p class="empty">This book is not installed yet.</p>'; return; }
  remember();
  let book;
  try { book = await loadBook(state.ver, state.book); }
  catch { reader.innerHTML = '<p class="empty">Couldn’t load this chapter. If you’re offline, open it once while online first.</p>'; return; }
  const ch = book.chapters[state.ch];
  if (!ch) { go(state.ver, state.book, Object.keys(book.chapters)[0], true); return; }
  $('refBtn').textContent = `${book.name} ${state.ch}`;
  document.title = `${book.name} ${state.ch} · Bible Words`;
  const title = `<h1>${esc(book.name)} ${esc(state.ch)}</h1>`;
  // 1) text first (fast), 2) then make words tappable when word data arrives
  const words = wordData.has(state.ver + '/' + state.book) ? await loadWords(state.ver, state.book) : null;
  reader.innerHTML = title + renderChapter(ch, words && words.v[state.ch]);
  current = { book, words, ver: state.ver };
  if (!words) {
    const w = await loadWords(state.ver, state.book);
    if (w && current.book === book && $('refBtn').textContent === `${book.name} ${state.ch}`) {
      current.words = w;
      reader.innerHTML = title + renderChapter(ch, w.v[state.ch]);
    }
  }
  const keys = Object.keys(book.chapters);
  const i = keys.indexOf(state.ch);
  const prev = $('prevBtn'), next = $('nextBtn');
  prev.disabled = i <= 0; next.disabled = i >= keys.length - 1;
  prev.querySelector('span').textContent = i > 0 ? keys[i - 1] : '';
  next.querySelector('span').textContent = i < keys.length - 1 ? keys[i + 1] : '';
  prev.onclick = () => go(state.ver, state.book, keys[i - 1]);
  next.onclick = () => go(state.ver, state.book, keys[i + 1]);
  window.scrollTo(0, 0);
}

// ---------- taps ----------
reader.addEventListener('click', e => {
  const vn = e.target.closest('.vn');
  if (vn) return showVerse(vn.dataset.v, vn);
  const w = e.target.closest('.w');
  if (w) return showWord(w);
});

function clearMarks() { document.querySelectorAll('.w.on, .vn.on, .v.on').forEach(el => el.classList.remove('on')); }
function openSheet(html) { sheetBody.innerHTML = html; sheet.hidden = false; sheet.scrollTop = 0; }
function closeSheet() { sheet.hidden = true; clearMarks(); }
$('sheetClose').onclick = closeSheet;
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); closePanel(); } });

// make sure the tapped word/verse isn't hidden under the sheet
function keepVisible(el) {
  requestAnimationFrame(() => {
    const r = el.getBoundingClientRect(), top = sheet.getBoundingClientRect().top;
    if (r.bottom > top - 12) window.scrollBy({ top: r.bottom - top + 48, behavior: 'smooth' });
  });
}

function tokenOf(el) {
  const v = el.closest('.v').dataset.v;
  const toks = current.words && current.words.v[state.ch][v];
  return { v, tok: toks && toks[+el.dataset.t] };
}

function showWord(el) {
  clearMarks(); el.classList.add('on');
  const { tok } = tokenOf(el);
  const h = tok ? current.words.dict[tok[2]] : null;
  const surface = el.textContent;
  if (!h) return openSheet(`<div class="wd">${esc(surface)}</div><p class="none">Word data is still loading…</p>`);
  let html = `<div class="wd">${esc(surface)}</div>`;
  const full = verInfo(current.ver).language === 'tl'; // Tagalog: full help (root + affix)
  if (h.src === 'dict') {
    const head = [];
    if (h.hw && h.hw.toLowerCase() !== surface.toLowerCase()) head.push(`dictionary form: <b>${esc(h.hw)}</b>`);
    if (h.from && !/^form of/.test(h.from)) head.push(esc(h.from));
    if (head.length) html += `<div class="hw">${head.join(' · ')}</div>`;
    html += `<ul class="gl">${h.g.map((g, i) => `<li>${i === 0 && h.pos ? `<span class="pos">${esc(h.pos)}</span>` : ''}${esc(g)}</li>`).join('')}</ul>`;
    if (h.more) html += `<ul class="gl">${h.more.g.map((g, i) => `<li>${i === 0 ? `<span class="pos">${esc(h.more.pos)}</span>` : ''}${esc(g)}</li>`).join('')}</ul>`;
  }
  if (h.note) html += `<div class="small">${esc(h.note)}</div>`;
  if (full && h.parts && h.parts.length) html += breakdownHTML(h, surface);
  else if (h.src === 'dict' && (h.aspect || h.focus)) html += `<div class="small">${[h.aspect && 'Aspect: ' + h.aspect, h.focus].filter(Boolean).map(esc).join(' · ')}</div>`;
  if (h.src === 'dict') html += `<span class="tag">Dictionary meaning · Wiktionary</span>`;
  else if (h.src === 'auto') html += `<span class="tag auto">No dictionary entry for this form — automatic root analysis, may be wrong</span>`;
  else html += `<p class="none">No dictionary entry for this word.</p>`;
  openSheet(html);
  keepVisible(el);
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

async function showVerse(v, el) {
  clearMarks(); el.classList.add('on');
  document.querySelectorAll(`.v[data-v="${CSS.escape(v)}"]`).forEach(x => x.classList.add('on'));
  const en = refVersion();
  const enInfo = verInfo(en);
  openSheet(`<div class="vref">${esc(current.book.name)} ${esc(state.ch)}:${esc(v)}</div><p class="small">Loading English…</p>`);
  const pieces = document.querySelectorAll(`.v[data-v="${CSS.escape(v)}"]`);
  try {
    const b = await loadBook(en, state.book);
    const ch = b.chapters[state.ch];
    // a combined verse like "7-8" shows English verses 7 and 8
    const [a, z] = v.split('-').map(n => parseInt(n, 10));
    const want = new Set(Array.from({ length: (z || a) - a + 1 }, (_, i) => String(a + i)));
    const list = ch ? ch.verses.filter(x => x.v === v || want.has(x.v)) : [];
    const verse = list.length ? { t: list.map(x => (list.length > 1 ? `[${x.v}] ` : '') + x.t).join(' ') } : null;
    openSheet(`<div class="vref">${esc(b.name)} ${esc(state.ch)}:${esc(v)} · ${esc(enInfo.shortName)}</div>`
      + (verse ? `<p class="vtext">${esc(verse.t)}</p>` : `<p class="none">No matching verse in the ${esc(enInfo.name)} (verse numbering differs here).</p>`));
    keepVisible(pieces[pieces.length - 1] || el);
  } catch {
    openSheet(`<div class="vref">${esc(state.ch)}:${esc(v)}</div><p class="none">English text not available offline yet.</p>`);
  }
}

// ---------- panels ----------
function openPanel(title, html) { closeSheet(); $('panelTitle').textContent = title; $('panelBody').innerHTML = html; $('panel').hidden = false; $('panel').scrollTop = 0; }
function closePanel() { $('panel').hidden = true; }
$('panelBack').onclick = closePanel;

$('refBtn').onclick = () => {
  const ver = verInfo(state.ver);
  if (ver.books.length === 1) return chapterPicker(ver.books[0]);
  openPanel('Books', `<div class="booklist">${ver.books.map(b => `<button data-b="${b.id}">${esc(b.name)}</button>`).join('')}</div>`);
  $('panelBody').onclick = e => { const b = e.target.closest('[data-b]'); if (b) chapterPicker(ver.books.find(x => x.id === b.dataset.b)); };
};
function chapterPicker(b) {
  const n = Array.from({ length: b.chapters }, (_, i) => String(i + 1));
  openPanel(b.name, `<div class="grid">${n.map(c => `<button data-c="${c}" class="${b.id === state.book && c === state.ch ? 'cur' : ''}">${c}</button>`).join('')}</div>`);
  $('panelBody').onclick = e => { const c = e.target.closest('[data-c]'); if (c) { closePanel(); go(state.ver, b.id, c.dataset.c); } };
}

$('aboutBtn').onclick = () => {
  const lic = INDEX.versions.map(v => `<div class="lic"><h4>${esc(v.name)} (${esc(v.languageName)})</h4>
    <p>${esc(v.notice)}</p>
    <p>License: ${v.licenseUrl ? `<a href="${esc(v.licenseUrl)}" target="_blank" rel="noopener">${esc(v.license)}</a>` : esc(v.license)}${v.sourceUrl ? ` · <a href="${esc(v.sourceUrl)}" target="_blank" rel="noopener">Source</a>` : ''}</p>
    ${v.extra ? `<p>${esc(v.extra)}</p>` : ''}</div>`).join('');
  openPanel('About these texts', `<h3>Bible texts</h3>${lic}
    <p class="small">Every verse is shown exactly as published, word for word. Words are only wrapped for tapping; a verification script checks the displayed text against the original files.</p>
    <h3>Word meanings</h3>
    <div class="lic"><h4>Tagalog dictionary</h4><p>Meanings and word roots from English Wiktionary (https://en.wiktionary.org), via kaikki.org, licensed CC BY-SA 4.0. “Automatic root analysis” entries are computed by this app and may be wrong.</p></div>`);
};

let toastTimer;
export function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2200); }

// ---------- start ----------
async function start() {
  try { INDEX = await getJSON('data/index.json'); }
  catch { reader.innerHTML = '<p class="empty">Couldn’t load the library. Please connect to the internet once.</p>'; return; }
  getJSON('data/tl-affixes.json').then(a => (AFFIX = a)).catch(() => {});
  window.addEventListener('hashchange', () => { if (parseHash()) show(); });
  if (!parseHash()) {
    const lang = LS.get('lang', 'tl');
    const ver = INDEX.defaults[lang] && verInfo(INDEX.defaults[lang]) ? INDEX.defaults[lang] : INDEX.versions.find(v => v.role === 'reading').id;
    const pos = LS.get('pos:' + verInfo(ver).language, null);
    const v = verInfo(ver);
    const book = pos && v.books.some(b => b.id === pos.book) ? pos.book : v.books[0].id;
    go(ver, book, pos && pos.book === book ? pos.ch : '1', true);
  } else show();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
start();
