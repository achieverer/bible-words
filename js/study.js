// Study tools: pronunciation, saved words + review (3 Leitner boxes), Ask AI, backup/restore.
import { esc } from './render.js';

export const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: keep working without memory */ } },
};

// ---------- pronunciation (the device's own voices) ----------
const VOICE_PREFIX = { tl: ['fil', 'tl'], it: ['it'], ja: ['ja'], en: ['en'] };
let voices = [];
const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
function loadVoices() { try { voices = synth ? synth.getVoices() : []; } catch { voices = []; } }
if (synth) { loadVoices(); try { synth.addEventListener('voiceschanged', loadVoices); } catch { synth.onvoiceschanged = loadVoices; } }
export function voiceFor(lang) {
  const pre = VOICE_PREFIX[lang] || [lang];
  const vs = voices.filter(v => pre.some(p => v.lang.toLowerCase().replace('_', '-').startsWith(p)));
  return vs.find(v => v.localService) || vs[0] || null;
}
export function speak(text, lang) {
  const v = voiceFor(lang);
  if (!v) return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = v; u.lang = v.lang; u.rate = 0.85;
  synth.speak(u);
  return true;
}

// ---------- saved words (IndexedDB) ----------
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('no indexedDB'));
    const r = indexedDB.open('bible-words', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('saved', { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('indexedDB error'));
  }).catch(e => { dbp = null; throw e; });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('saved', mode);
    const req = fn(t.objectStore('saved'));
    t.oncomplete = () => res(req && req.result);
    t.onerror = t.onabort = () => rej(t.error || new Error('storage error'));
  });
}
export const Saved = {
  ids: new Set(),
  async load() { const all = await tx('readonly', s => s.getAll()); this.ids = new Set(all.map(x => x.id)); return all; },
  async all() { return this.load(); },
  async put(item) { await tx('readwrite', s => s.put(item)); this.ids.add(item.id); },
  async del(id) { await tx('readwrite', s => s.delete(id)); this.ids.delete(id); },
};
export const STORAGE_OFF = 'Saving words isn’t available here (storage is turned off, or this is a private browsing window).';

// Leitner: box 1 every session, box 2 after 1 day, box 3 after 4 days
const DAY = 864e5;
export const isDue = c => c.box <= 1 || !c.seen || Date.now() - c.seen >= (c.box === 2 ? DAY : 4 * DAY);

export async function reviewPanel(openPanel, $) {
  let all;
  try { all = await Saved.all(); } catch { openPanel('Review', `<p class="none">${STORAGE_OFF}</p>`); return; }
  const queue = all.filter(isDue).sort((a, b) => a.box - b.box || (a.seen || 0) - (b.seen || 0));
  const counts = [1, 2, 3].map(n => all.filter(c => c.box === n).length);
  openPanel('Review', `
    <p class="small">${all.length} saved word${all.length === 1 ? '' : 's'} · box 1: ${counts[0]} · box 2: ${counts[1]} · box 3: ${counts[2]}</p>
    <div id="card"></div>
    <h3>All saved words</h3>
    <div id="savedList">${all.length ? '' : '<p class="small">Tap ☆ Save on any word while reading.</p>'}</div>`);
  const list = $('savedList');
  const renderList = items => {
    if (!items.length) return;
    list.innerHTML = items.sort((a, b) => b.added - a.added).map(c => `<div class="row"><span class="grow"><b class="${c.lang}">${esc(c.word)}</b> — ${esc(c.meaning)}<span class="sub">${esc(c.refName)} · box ${c.box}</span></span><button class="icon rm" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.word)}">✕</button></div>`).join('');
  };
  renderList(all.slice());
  list.onclick = async e => {
    const b = e.target.closest('.rm'); if (!b) return;
    await Saved.del(b.dataset.id).catch(() => {});
    b.closest('.row').remove();
  };
  let i = 0;
  const card = $('card');
  const next = () => {
    if (i >= queue.length) {
      card.innerHTML = all.length ? `<div class="card done">${queue.length ? 'All done for now ✓' : 'Nothing to review right now ✓'}<span class="sub">Box 2 words come back after a day, box 3 after four days.</span></div>` : '';
      return;
    }
    const c = queue[i];
    const verse = esc(c.verse.slice(0, c.s)) + `<mark>${esc(c.verse.slice(c.s, c.e))}</mark>` + esc(c.verse.slice(c.e));
    card.innerHTML = `<div class="card"><div class="cnt">${i + 1} / ${queue.length}</div>
      <p class="cv ${c.lang}">${verse}</p><div class="small">${esc(c.refName)}</div>
      <div id="back" hidden>
        <div class="wd ${c.lang}">${esc(c.word)}</div>
        ${c.r ? `<div class="rd">${esc(c.r)}</div>` : ''}
        ${c.hw ? `<div class="hw">dictionary form: <b>${esc(c.hw)}</b></div>` : ''}
        <p class="vtext">${esc(c.meaning)}</p>
        <div class="grade"><button data-g="again">Again</button><button data-g="good">Good</button><button data-g="easy">Easy</button></div>
      </div>
      <button class="act wide" id="showBtn">Show meaning</button></div>`;
    $('showBtn').onclick = () => { $('back').hidden = false; $('showBtn').remove(); };
    card.querySelector('.grade').onclick = async e => {
      const g = e.target.closest('[data-g]'); if (!g) return;
      c.box = g.dataset.g === 'again' ? 1 : g.dataset.g === 'easy' ? 3 : Math.min(3, c.box + 1);
      c.seen = Date.now();
      await Saved.put(c).catch(() => {});
      i++; next();
    };
  };
  next();
}

// ---------- Ask AI: copy a ready prompt, open the chat site ----------
export const AI_SITES = { claude: { name: 'Claude', url: 'https://claude.ai/new' }, gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' } };
function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => legacyCopy(text)); } catch { /* fall through */ }
  return Promise.resolve(legacyCopy(text));
}
function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove(); return ok;
}
// must run inside the tap itself (browsers only allow copying / opening a tab then)
export function askAI(prompt, toast) {
  const site = AI_SITES[LS.get('ai', 'claude')] || AI_SITES.claude;
  copyText(prompt).then(ok => toast(ok ? `Copied — paste into ${site.name}.` : `Couldn’t copy automatically. Opening ${site.name}…`, 3500));
  window.open(site.url, '_blank', 'noopener');
}

// ---------- backup / restore ----------
const KEEP = /^(pos:|lang$|furigana$|showEn$|ai$)/;
export async function backup(toast) {
  let saved = [];
  try { saved = await Saved.all(); } catch { /* storage off: settings only */ }
  const settings = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (KEEP.test(k)) settings[k] = localStorage.getItem(k); } } catch { /* none */ }
  const data = { app: 'bible-words', kind: 'backup', version: 1, exported: new Date().toISOString(), saved, settings };
  const name = `bible-words-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); toast('Backup ready'); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast(`Backup saved (${saved.length} words)`);
}
export async function restore(file) {
  const data = JSON.parse(await file.text());
  if (!data || data.app !== 'bible-words' || data.kind !== 'backup') throw new Error('This file is not a Bible Words backup.');
  let n = 0;
  if (Array.isArray(data.saved) && data.saved.length) {
    let have = [];
    try { have = await Saved.all(); } catch { throw new Error(STORAGE_OFF); }
    const byId = new Map(have.map(x => [x.id, x]));
    for (const c of data.saved) {
      if (!c || typeof c.id !== 'string' || typeof c.verse !== 'string') continue;
      const old = byId.get(c.id);
      if (!old || (c.seen || 0) > (old.seen || 0)) { await Saved.put(c); n++; }
    }
  }
  for (const [k, v] of Object.entries(data.settings || {})) if (KEEP.test(k) && typeof v === 'string') { try { localStorage.setItem(k, v); } catch { /* skip */ } }
  return n;
}
