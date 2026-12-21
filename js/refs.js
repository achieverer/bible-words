// Finds Bible references in plain text ("John 19:28–30", "Gen. 5:1; 10:1-32", "Mat. 27:15‑31") so they can be tapped.
// It only reports where a reference starts and ends: the text itself is never changed.

// OSIS-style id, then every spelling used in the notes, Easton's dictionary and the Tagalog headings
const NAMES = `GEN Genesis|Gen|Ge;EXO Exodus|Exod|Exo|Ex;LEV Leviticus|Lev;NUM Numbers|Num|Nu|Bil;DEU Deuteronomy|Deut|Deu;JOS Joshua|Josh|Josue|Jos;JDG Judges|Judge|Judg|Hukom|Huk;RUT Ruth|Rut
1SA 1 Samuel|1 Sam|1 Sa;2SA 2 Samuel|2 Sam|2 Sa;1KI 1 Kings|1 King|1 Hari;2KI 2 Kings|2 King|2 Hari;1CH 1 Chronicles|1 Chron|1 Chr|1 Ch|1 Cro;2CH 2 Chronicles|2 Chron|2 Chr|2 Ch|2 Cro
EZR Ezra|Ezr;NEH Nehemiah|Neh;EST Esther|Est;JOB Job;PSA Psalms|Psalm|Ps|Salmo|Awit;PRO Proverbs|Prov|Kaw;ECC Ecclesiastes|Eccles|Eccl;SNG Song of Solomon|Song of Songs|Cant;ISA Isaiah|Isa;JER Jeremiah|Jer;LAM Lamentations|Lam
EZK Ezekiel|Ezek|Exek|Eze;DAN Daniel|Dan;HOS Hosea|Hos;JOL Joel;AMO Amos;OBA Obadiah|Obad;JON Jonah|Jon;MIC Micah|Micas|Mic;NAM Nahum|Nah;HAB Habakkuk|Hab;ZEP Zephaniah|Zeph;HAG Haggai|Hag;ZEC Zechariah|Zech|Zec;MAL Malachi|Mal
MAT Matthew|Matt|Mat;MRK Mark|Mar;LUK Luke|Luc;JHN John|Juan;ACT Acts|Act|Gawa;ROM Romans|Rom|Roma;1CO 1 Corinthians|1 Cor;2CO 2 Corinthians|2 Cor;GAL Galatians|Gal;EPH Ephesians|Eph|Efe;PHP Philippians|Phil|Fil;COL Colossians|Col
1TH 1 Thessalonians|1 Thess|1 Thes|1 Tes;2TH 2 Thessalonians|2 Thess|2 Thes|2 Tes;1TI 1 Timothy|1 Tim;2TI 2 Timothy|2 Tim;TIT Titus|Tit;PHM Philemon|Philem;HEB Hebrews|Heb;JAS James|Jas|San
1PE 1 Peter|1 Pet|1 Ped;2PE 2 Peter|2 Pet|2 Ped;1JN 1 John|1 Juan;2JN 2 John|2 Juan;3JN 3 John|3 Juan;JUD Jude|Judas;REV Revelation|Rev|Pah`;
const BOOK = new Map();
for (const part of NAMES.split(/[;\n]/)) { const id = part.slice(0, 3); for (const n of part.slice(4).split('|')) BOOK.set(n, id); }
const ONE = new Set(['OBA', 'PHM', '2JN', '3JN', 'JUD']);           // one chapter: "Jude 14" means verse 14

const D = '[-\\u2010-\\u2015]', S = '[\\s\\u00a0~]';                  // any dash, any space
const alt = [...BOOK.keys()].sort((a, b) => b.length - a.length).map(n => n.replace(/ /g, S + '+')).join('|');
const HEAD = new RegExp(`(?<![\\p{L}\\d])(?<!\\d${S})(${alt})\\.?${S}*(?=\\d)`, 'gu');
// chapter:verse, chapter:verse–verse, chapter:verse–chapter:verse
const CV = new RegExp(`(\\d{1,3}):${S}?(\\d{1,3})(?:[ab](?![a-z]))?(?:${S}?${D}${S}?(?:(\\d{1,3}):)?(\\d{1,3})(?:[ab](?![a-z]))?)?(?![\\d:])`, 'y');
const NUM = new RegExp(`(\\d{1,3})(?:${S}?${D}${S}?(\\d{1,3}))?(?![\\d:,]\\d|\\d)`, 'y');
const SEP = new RegExp(`${S}*[;,]${S}*(?:and${S}+|comp\\.${S}*)?`, 'y');
const LONE = new RegExp(`(?<![\\d:.,\\p{L}])(\\d{1,3}):(\\d{1,3})|\\b[Vv]erses?${S}(\\d{1,3})(?:${S}?${D}${S}?(\\d{1,3}))?(?![\\d:])`, 'gu');

const at = (re, s, i) => { re.lastIndex = i; return re.exec(s); };
const cv = (b, m) => ({ b, c: +m[1], v: +m[2], c2: m[3] ? +m[3] : +m[1], v2: m[4] ? +m[4] : +m[2] });

// → [{ s, e, b, c, v, c2, v2 }]; v is 0 when a whole chapter is meant.
// here = { b, c }: the passage a note belongs to, so "verse 28" and "(5:4)" can be understood too.
export function findRefs(text, here) {
  const out = [];
  let m; HEAD.lastIndex = 0;
  while ((m = HEAD.exec(text))) {
    const b = BOOK.get(m[1].replace(/[\s\u00a0~]+/g, ' '));
    let i = m.index + m[0].length, r = at(CV, text, i), last;
    if (r) last = cv(b, r);
    else if ((r = at(NUM, text, i))) {
      const a = +r[1], z = r[2] ? +r[2] : a;
      last = ONE.has(b) ? { b, c: 1, v: a, c2: 1, v2: z } : { b, c: a, v: 0, c2: z, v2: 0 };
    } else continue;
    i += r[0].length;
    out.push({ s: m.index, e: i, ...last });
    // "; 10:1-32" and ", 16" carry on from the same book and chapter
    while (last.v) {
      const sep = at(SEP, text, i); if (!sep) break;
      const j = i + sep[0].length, x = at(CV, text, j);
      if (x) { last = cv(b, x); out.push({ s: j, e: j + x[0].length, ...last }); i = j + x[0].length; continue; }
      if (sep[0].includes(';')) break;
      const y = at(NUM, text, j);
      if (!y || /^[\s\u00a0~]*[\p{L}]/u.test(text.slice(j + y[0].length)) && !/^[\s\u00a0]+(and|in|with|of|is|the|where|by|we|see|comp|it|he|was|are|to|for|as|on|that|R|etc)\b/.test(text.slice(j + y[0].length))) break;
      last = { b, c: last.c2, v: +y[1], c2: last.c2, v2: +(y[2] || y[1]) };
      out.push({ s: j, e: j + y[0].length, ...last }); i = j + y[0].length;
    }
    HEAD.lastIndex = i;
  }
  if (here) {
    LONE.lastIndex = 0;
    while ((m = LONE.exec(text))) {
      const s = m.index;
      if (out.some(o => s < o.e && s + m[0].length > o.s)) continue;
      if (m[1]) { const x = at(CV, text, s); if (x) { out.push({ s, e: s + x[0].length, ...cv(here.b, x) }); LONE.lastIndex = s + x[0].length; } }
      else out.push({ s, e: s + m[0].length, b: here.b, c: here.c, v: +m[3], c2: here.c, v2: +(m[4] || m[3]) });
    }
    out.sort((a, b) => a.s - b.s);
  }
  return out.filter(o => o.c2 > o.c || (o.c2 === o.c && o.v2 >= o.v));
}
