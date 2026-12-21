// Shared by the app (browser) and by `npm run verify-text` (Node), so the
// verifier checks the exact HTML the reader shows.
// The verse text is only sliced into pieces and wrapped in tags — never changed.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const esc = s => s.replace(/[&<>"]/g, c => ESC[c]);

// Word data is stored compactly: per verse a flat list [gap, length, dictIndex, ...]
// (gap = characters since the end of the previous word). This expands it.
export function expandWords(chapterWords) {
  if (!chapterWords) return chapterWords;
  const out = {};
  for (const [v, flat] of Object.entries(chapterWords)) {
    const toks = []; let p = 0;
    for (let i = 0; i < flat.length; i += 3) { const s = p + flat[i], e = s + flat[i + 1]; toks.push([s, e, flat[i + 2]]); p = e; }
    out[v] = toks;
  }
  return out;
}

// chapter: { verses:[{v,t,br}], heads:[{before,type,t}] }
// words:   { "v": [[start,end,dictIndex], ...] } for this chapter (optional)
// opts.freq: Set of dictIndex values to tint as frequent words (class only — text unchanged)
// returns HTML string of block elements
// text slice [s, e) of a verse, with furigana (<ruby>) for readings fully inside it
function slice(verse, s, e) {
  if (!verse.rb) return esc(verse.t.slice(s, e));
  let html = '', pos = s;
  for (const [o, len, reading] of verse.rb) {
    if (o < s || o + len > e) continue;
    if (o > pos) html += esc(verse.t.slice(pos, o));
    html += `<ruby>${esc(verse.t.slice(o, o + len))}<rt>${esc(reading)}</rt></ruby>`;
    pos = o + len;
  }
  return html + esc(verse.t.slice(pos, e));
}

// one whole verse, unchanged, with furigana where the source has it (used by the passage pop-up)
export const renderText = verse => slice(verse, 0, verse.t.length);

export function renderChapter(chapter, words, opts = {}) {
  const out = [];
  let open = false;
  const openPara = cls => { if (open) out.push('</p>'); out.push(`<p class="${cls}">`); open = true; };
  // \cl (chapter label) duplicates the chapter title the app already shows
  const headsBefore = v => chapter.heads.filter(h => h.before === v && h.type !== 'cl');
  const pushHeads = v => {
    const hs = headsBefore(v);
    if (!hs.length) return;
    if (open) { out.push('</p>'); open = false; }
    for (const h of hs) out.push(`<h3 class="hd ${h.type}">${esc(h.t)}</h3>`);
  };
  chapter.verses.forEach((verse, vi) => {
    pushHeads(verse.v);
    const breaks = (verse.br || []).slice();
    if (!open && !(breaks[0] && breaks[0][0] === 0)) openPara('p');
    const toks = (words && words[verse.v]) || [];
    const cuts = [0, ...breaks.map(b => b[0]).filter(o => o > 0), verse.t.length];
    let ti = 0;
    for (let ci = 0; ci < cuts.length - 1; ci++) {
      const from = cuts[ci], to = cuts[ci + 1];
      const br = breaks.find(b => b[0] === from);
      if (br) openPara(br[1]);
      let html = `<span class="v" data-v="${esc(verse.v)}">`;
      if (ci === 0) html += `<b class="vn" data-v="${esc(verse.v)}">${esc(verse.v)}</b>`;
      let pos = from;
      while (ti < toks.length && toks[ti][0] < to) {
        const [s, e, d] = toks[ti];
        if (s > pos) html += slice(verse, pos, s);
        html += `<span class="${opts.freq && opts.freq.has(d) ? 'w fq' : 'w'}" data-t="${ti}">${slice(verse, s, e)}</span>`;
        pos = e; ti++;
      }
      if (pos < to) html += slice(verse, pos, to);
      html += '</span>';
      out.push(html);
    }
  });
  pushHeads('_end');
  if (open) out.push('</p>');
  return out.join('');
}
