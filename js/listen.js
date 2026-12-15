// Listen: reads the chapter (or one verse) aloud with the device's own voice,
// verse by verse, highlighting the verse and — where the voice reports word
// positions — the word being spoken. Play / pause / previous / next verse / speed.
// The Bible text is only read from the data; nothing on the page is changed
// except highlight classes on existing elements.
import { LS, voiceFor, forVoice } from './study.js';

const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
const RATES = [[0.7, 'Slow'], [0.85, 'Normal'], [1, 'Fast']];
let rate = LS.get('rate', 0.85);
if (!RATES.some(r => r[0] === rate)) rate = 0.85;

let opts = null;         // { get(): {verses, words, lang, ref}, next(): bool, reader, onState() }
let st = null;           // { i, off, mark, mode: 'chapter'|'verse', playing, continuing }
let gen = 0, utter = null, wake = null, lastWord = null;

const $ = id => document.getElementById(id);
export const canListen = lang => !!(synth && voiceFor(lang));
export const isActive = () => !!st;
export const isContinuing = () => !!(st && st.continuing);

export function setup(o) {
  opts = o;
  if (synth) { try { synth.addEventListener('voiceschanged', () => opts.onState()); } catch { /* old browsers */ } }
  // iOS may stop speech when the app goes to the background; pick up where we were on return
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && st && st.playing && !synth.speaking && !synth.pending) speakAt(st.i, st.mark);
    if (document.visibilityState === 'visible' && st && st.playing) keepAwake(true);
  });
}

// ---------- highlight ----------
function vSel(v) { return `.v[data-v="${CSS.escape(v)}"]`; }
function clearMarks() { document.querySelectorAll('.v.reading, .w.spoken').forEach(el => el.classList.remove('reading', 'spoken')); lastWord = null; }
function markVerse(v) {
  document.querySelectorAll('.v.reading').forEach(el => { if (el.dataset.v !== v) el.classList.remove('reading'); });
  const els = document.querySelectorAll(vSel(v));
  els.forEach(el => el.classList.add('reading'));
  if (els[0]) follow(els[0]);
}
function markWord(verse, toks, abs) {
  if (!toks || !toks.length) return;
  let ti = toks.findIndex(t => abs >= t[0] && abs < t[1]);
  if (ti < 0) ti = toks.findIndex(t => t[0] >= abs);
  if (ti < 0) return;
  const el = document.querySelector(`${vSel(verse.v)} .w[data-t="${ti}"]`);
  if (!el || el === lastWord) return;
  if (lastWord) lastWord.classList.remove('spoken');
  el.classList.add('spoken'); lastWord = el;
  if (!el.closest('.v').classList.contains('reading')) markVerse(verse.v);
  follow(el);
}
// keep the spoken text on screen, between the top bar and the player
function follow(el) {
  const r = el.getBoundingClientRect(), top = 72, bottom = window.innerHeight - 96;
  if (r.top < top || r.bottom > bottom) window.scrollBy({ top: r.top - window.innerHeight * 0.35, behavior: 'smooth' });
}

// ---------- speaking ----------
async function keepAwake(on) {
  try {
    if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    if (!on && wake) { await wake.release(); wake = null; }
  } catch { wake = null; /* not supported: the phone may lock as usual */ }
}

function speakAt(i, off) {
  const c = opts.get();
  const verse = c && c.verses[i];
  if (!verse) return finish();
  const voice = voiceFor(c.lang);
  if (!voice) return finish();
  const my = ++gen;
  st.i = i; st.off = off; st.mark = off; st.playing = true;
  markVerse(verse.v);
  const text = verse.t.slice(off);
  if (!text.trim()) return afterVerse(my);
  const said = forVoice(text, c.lang);   // same text, except Tagalog respellings for a Spanish voice
  const go = () => {
    if (my !== gen) return;
    const u = new SpeechSynthesisUtterance(said.text);
    u.voice = voice; u.lang = voice.lang; u.rate = rate;
    u.onboundary = e => {
      if (my !== gen || (e.name && e.name !== 'word')) return;
      st.started = true;
      st.mark = off + (said.back ? said.back[Math.min(e.charIndex, said.back.length - 1)] : e.charIndex);
      markWord(verse, c.words && c.words[verse.v], st.mark);
    };
    u.onstart = () => { st && (st.started = true); };
    u.onend = () => afterVerse(my);
    u.onerror = e => { if (my === gen && e.error !== 'interrupted' && e.error !== 'canceled') { finish(); opts.silent && opts.silent(); } };
    utter = u;   // keep a reference: some browsers drop events of collected utterances
    synth.speak(u);
    // if the voice never starts, say so instead of sitting there silently
    setTimeout(() => { if (my === gen && st && st.playing && !st.started) { stop(); opts.silent && opts.silent(); } }, 2500);
  };
  // iOS only lets speech start inside the tap itself, so never wait before speaking:
  // stop whatever is playing and start the new verse at once.
  if (synth.speaking || synth.pending) synth.cancel();
  if (synth.paused) synth.resume();
  go();
  keepAwake(true);
  opts.onState();
}
function afterVerse(my) {
  if (my !== gen || !st || !st.playing) return;
  if (lastWord) { lastWord.classList.remove('spoken'); lastWord = null; }
  const c = opts.get();
  if (st.mode === 'verse') return finish();
  if (st.i + 1 < c.verses.length) return speakAt(st.i + 1, 0);
  // end of the chapter: carry on into the next one, if there is one
  st.continuing = true; gen++;
  if (!opts.next()) finish();
}

// ---------- controls ----------
export function playFrom(v, mode = 'chapter') {
  if (!synth) return;
  const c = opts.get();
  const i = Math.max(0, c.verses.findIndex(x => x.v === v));
  clearMarks();
  st = { i, off: 0, mark: 0, mode, playing: true };
  speakAt(i, 0);
}
export function toggle() {
  if (!st) return playFrom(opts.get().verses[0].v);
  if (st.playing) pause(); else speakAt(st.i, wordStart(st.mark));
}
export function pause() {
  if (!st || !st.playing) return;
  st.playing = false; gen++;
  synth.cancel(); keepAwake(false); opts.onState();
}
export function skip(d) {
  if (!st) return;
  const c = opts.get();
  const i = Math.min(c.verses.length - 1, Math.max(0, st.i + d));
  if (lastWord) { lastWord.classList.remove('spoken'); lastWord = null; }
  st.mode = 'chapter';
  speakAt(i, 0);
}
export function cycleRate() {
  const k = RATES.findIndex(r => r[0] === rate);
  rate = RATES[(k + 1) % RATES.length][0]; LS.set('rate', rate);
  if (st && st.playing) speakAt(st.i, wordStart(st.mark)); else opts.onState();
}
export const rateLabel = () => (RATES.find(r => r[0] === rate) || RATES[1])[1];
export const playing = () => !!(st && st.playing);
export function stop() {
  if (!st) return;
  st = null; gen++;
  if (synth) synth.cancel();
  clearMarks(); keepAwake(false); opts.onState();
}
function finish() { stop(); }

// called by the app after a chapter is on screen
export function chapterShown() {
  if (!st || !st.continuing) return;
  st.continuing = false; st.mode = 'chapter';
  clearMarks();
  speakAt(0, 0);
}
// resume at the start of the word the voice last reported (or the verse start)
function wordStart(abs) {
  const c = opts.get(); const verse = c && st && c.verses[st.i];
  const toks = verse && c.words && c.words[verse.v];
  if (!toks) return abs;
  const t = toks.find(t => abs >= t[0] && abs < t[1]);
  return t ? t[0] : abs;
}
