(() => {'use strict';
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const MAXCOL = 400;

/* ---- Grapheme clusters (Thai-safe) ---- */
const HAS_SEG = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function';
const graphemeSeg = HAS_SEG ? new Intl.Segmenter('th', { granularity: 'grapheme' }) : null;
const wordSeg = HAS_SEG ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
// Fallback: base char + any combining marks (Thai above/below vowels, tone marks, SARA AM)
const FALLBACK_RE = /[^\p{M}ำ][\p{M}ำ]*|[\p{M}ำ]+/gu;
const gCache = new Map();
function graphemes(s) {
  if (!s) return [];
  let g = gCache.get(s);
  if (g) return g;
  g = graphemeSeg ? Array.from(graphemeSeg.segment(s), x => x.segment) : (s.match(FALLBACK_RE) || []);
  if (gCache.size > 4000) gCache.clear();
  gCache.set(s, g);
  return g;
}
const gLen = s => graphemes(s).length;
const isMarkCp = cp => /[\p{M}ำ]/u.test(cp);
function expandTabs(s, size = 4) {
  if (s.indexOf('\t') < 0) return s;
  let out = '', col = 0;
  for (const g of graphemes(s)) {
    if (g === '\t') { const n = size - (col % size); out += ' '.repeat(n); col += n; }
    else { out += g; col++; }
  }
  return out;
}

/* ---- Music theory ---- */
const SHARP = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const FLAT  = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
const KEY_ROOTS  = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];   // major key names
const MINOR_NAME = ['C','C#','D','Eb','E','F','F#','G','G#','A','Bb','B'];   // minor key roots
const NOTE_IDX = {C:0,'B#':0,'C#':1,Db:1,D:2,'D#':3,Eb:3,E:4,Fb:4,'E#':5,F:5,'F#':6,Gb:6,G:7,'G#':8,Ab:8,A:9,'A#':10,Bb:10,B:11,Cb:11};
function parseKey(k) {
  const m = /^\s*([A-G][#b]?)\s*(m(?:in(?:or)?)?)?\s*$/i.exec(String(k || '').replace(/♯/g,'#').replace(/♭/g,'b'));
  if (!m) return { idx: 0, minor: false, root: 'C' };
  const root = m[1][0].toUpperCase() + (m[1][1] || '');
  const idx = NOTE_IDX[root];
  return idx === undefined ? { idx: 0, minor: false, root: 'C' } : { idx, minor: !!m[2], root };
}
const keyName = (idx, minor) => minor ? MINOR_NAME[idx] + 'm' : KEY_ROOTS[idx];
function normKey(k) { const p = parseKey(k); return keyName(p.idx, p.minor); }
function useFlats(k) {
  const { minor, root } = parseKey(k);
  if (root.includes('b')) return true;
  if (root.includes('#')) return false;
  return minor ? ['D','G','C','F'].includes(root) : root === 'F';
}
function transposeKey(k, n) { const p = parseKey(k); return keyName(((p.idx + n) % 12 + 12) % 12, p.minor); }
function diatonic(k) {
  const { idx, minor } = parseKey(k);
  const N = useFlats(k) ? FLAT : SHARP;
  const spec = minor
    ? [[0,'m','i'],[2,'dim','ii°'],[3,'','III'],[5,'m','iv'],[7,'m','v'],[8,'','VI'],[10,'','VII']]
    : [[0,'','I'],[2,'m','ii'],[4,'m','iii'],[5,'','IV'],[7,'','V'],[9,'m','vi'],[11,'dim','vii°']];
  return spec.map(([iv, q, num]) => ({ name: N[(idx + iv) % 12] + q, num }));
}
const CHORD_PARTS = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/;
function transposeChord(ch, n, flats) {
  if (!n || !CHORD_RE.test(ch)) return ch;
  const m = CHORD_PARTS.exec(ch);
  if (!m) return ch;
  const N = flats ? FLAT : SHARP;
  const t = i => N[((i + n) % 12 + 12) % 12];
  let out = t(NOTE_IDX[m[1] + m[2]]) + m[3];
  if (m[4]) out += '/' + t(NOTE_IDX[m[4] + m[5]]);
  return out;
}
const CHORD_RE = /^(?:N\.?C\.?|[A-G][#b]?(?:maj|min|mi|ma|dim|aug|sus|add|alt|m|M|°|ø|o|\+|-|\d|\(|\)|#|b|\^|Δ|,)*(?:\/[A-G][#b]?)?)$/;
const BAR_SYMS = new Set(['|','||','|:',':|','/','//','///','-','--','%',':','.','..','...','*']);
const isChordName = s => CHORD_RE.test(s);
const isBar = s => BAR_SYMS.has(s);

/* ---- Line model helpers ---- */
// line = { lyrics: string, chords: [{col, text}] }  (col = grapheme column)
const mkLine = (lyrics = '', chords = []) => ({ lyrics, chords });
/* lyric colours: line.hue = { t: the lyrics they were set on, r: [[from, to, key], …] } (grapheme ranges).
   Edits inside a line are followed by comparing t with the lyrics now (a typed letter takes the colour before it). */
const HUES = ['r', 'b', 'g', 'o', 'p'];
const HUE_PNG = { r: '#C62828', b: '#1565C0', g: '#2E7D32', o: '#E65100', p: '#6A1B9A' };
function setHue(line, arr) {
  const r = []; (arr || []).forEach((k, i) => { if (!k) return; const last = r[r.length - 1]; if (last && last[2] === k && last[1] === i) last[1] = i + 1; else r.push([i, i + 1, k]); });
  if (r.length) line.hue = { t: line.lyrics, r }; else delete line.hue;
}
/** colour key of every grapheme ('' = the theme's text colour), or null when the line has none */
function hueArr(line) {
  const h = line.hue; if (!h) return null;
  const spread = (r, n) => { const a = new Array(n).fill(''); for (const [x, y, k] of r) for (let i = x; i < y && i < n; i++) a[i] = k; return a; };
  const g = graphemes(line.lyrics);
  if (h.t !== line.lyrics) {
    const o = graphemes(h.t), oa = spread(h.r, o.length); let p = 0, q = 0;
    while (p < o.length && p < g.length && o[p] === g[p]) p++;
    while (q < o.length - p && q < g.length - p && o[o.length - 1 - q] === g[g.length - 1 - q]) q++;
    const fill = o.length - p - q > 0 ? oa[p] : p > 0 ? oa[p - 1] : '';
    setHue(line, oa.slice(0, p).concat(new Array(g.length - p - q).fill(fill), oa.slice(o.length - q)));
    if (!line.hue) return null;
  }
  return spread(line.hue.r, g.length);
}
/** lyric text as [text, italic, colour] runs: text in ( … ) is italic, brackets included; st.d carries an open "(" to the next line */
function lyrSegs(text, g0, hue, st) {
  const out = []; let cur = null;
  graphemes(text).forEach((x, i) => {
    if (x === '(') st.d++;
    const it = st.d > 0, k = (hue && hue[g0 + i]) || '';
    if (x === ')' && st.d > 0) st.d--;
    if (cur && cur[1] === it && cur[2] === k) cur[0] += x; else out.push(cur = [x, it, k]);
  });
  return out;
}
const lyrHTML = (text, g0, hue, st) => lyrSegs(text, g0, hue, st).map(([t, it, k]) => it || k ? `<span class="${it ? 'it' : ''}${k ? ' h-' + k : ''}">${esc(t)}</span>` : esc(t)).join('');
const DIR_RE = /^\s*\{[^{}]*\}\s*$/;
const isDirective = l => !l.chords.length && DIR_RE.test(l.lyrics);
const isEmptyLine = l => !l.chords.length && !l.lyrics.trim();
const tlen = t => gLen(t.text);
const chordEnd = l => l.chords.reduce((m, t) => Math.max(m, t.col + tlen(t)), 0);
const chordAt = (l, c) => l.chords.find(t => t.col <= c && c < t.col + tlen(t));
/* Data model: head token .col = ANCHOR (grapheme index in the lyrics the chord sits before).
   A token with chain:true is chained to the token before it: same anchor, drawn right after it,
   compiles to  [A] [B] [C]lyric.  In the editor, lyrics get a display-only gap at a chained anchor
   so the anchor syllable sits under the LAST chord of the group.
   normalizeChords() keeps groups from overlapping on screen and sets .vc (visual column, no pending gap). */
function chordGroups(ch) {
  const groups = [];
  for (const t of ch) { if (t.chain && groups.length) groups[groups.length - 1].push(t); else { if (t.chain) delete t.chain; groups.push([t]); } }
  return groups;
}
function normalizeChords(ch) {
  for (let k = ch.length - 1; k >= 0; k--) if (!ch[k].text) ch.splice(k, 1);
  const groups = chordGroups(ch);
  groups.sort((a, b) => a[0].col - b[0].col);
  ch.length = 0; groups.forEach(g => ch.push(...g));
  // each group keeps its own syllable; two groups never share one (the later moves to the next syllable)
  let prevCol = -1, prevEnd = -1, shift = 0;
  for (const grp of groups) {
    const head = grp[0];
    head.col = Math.min(Math.max(0, head.col, prevCol + 1), MAXCOL);
    let v = Math.max(head.col + shift, prevEnd < 0 ? 0 : prevEnd + 1);   // .vc without lyrics (editor recomputes it)
    shift = v - head.col;
    for (const t of grp) { t.col = head.col; t.vc = v; v += tlen(t) + 1; }
    const last = grp[grp.length - 1];
    prevCol = head.col; prevEnd = last.vc + tlen(last); shift += last.vc - grp[0].vc;
  }
  return ch;
}
const groupHead = (ch, t) => { let k = ch.indexOf(t); while (k > 0 && ch[k].chain) k--; return ch[k]; };
function removeToken(line, t) {
  const k = line.chords.indexOf(t); if (k < 0) return;
  const next = line.chords[k + 1];
  if (next && next.chain && !t.chain) { delete next.chain; next.col = t.col; }   // promote next to group head
  line.chords.splice(k, 1); normalizeChords(line.chords);
}
function dirInfo(text) {
  const m = /^\s*\{\s*([a-zA-Z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/.exec(text);
  return m ? { name: m[1].toLowerCase(), val: (m[2] || '').trim() } : { name: '', val: '' };
}
const COMMENT_DIRS = ['c','comment','ci','comment_italic','cb','comment_box','highlight'];
const INSTRU_RE = /intro|instru|solo|outro|interlude|ดนตรี|โซโล|อินโทร|จบ|break|ending/i;

/* ---- Compiler: dual-layer -> ChordPro ---- */
function compileLine(line, n = 0, flats = false) {
  if (isDirective(line)) return line.lyrics.trim();
  if (!line.chords.length) return line.lyrics.replace(/\s+$/, '');
  const g = graphemes(line.lyrics);
  let s = '', pos = 0;
  for (const t of line.chords) {
    if (t.chain) { s += ' [' + transposeChord(t.text, n, flats) + ']'; continue; }
    if (t.col <= g.length) { s += g.slice(pos, t.col).join(''); }
    else { s += g.slice(pos).join('') + ' '.repeat(t.col - Math.max(pos, g.length)); }
    pos = t.col;
    s += '[' + transposeChord(t.text, n, flats) + ']';
  }
  if (pos < g.length) s += g.slice(pos).join('');
  return s.replace(/\s+$/, '');
}
/* ---- ChordPro parser -> dual-layer ---- */
function trimBlankEdges(lines) {
  while (lines.length && isEmptyLine(lines[0])) lines.shift();
  while (lines.length && isEmptyLine(lines[lines.length - 1])) lines.pop();
  return lines;
}
function parseChordPro(text) {
  const meta = {}, lines = [];
  let stats = { chordLines: 0, lyricLines: 0, tags: 0 };
  for (let raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    raw = expandTabs(raw).replace(/\s+$/, '');
    const t = raw.trim();
    if (t.startsWith('#')) continue;
    if (DIR_RE.test(t)) {
      const { name, val } = dirInfo(t);
      if (name === 'title' || name === 't') { meta.title = val; continue; }
      if (name === 'artist') { meta.artist = val; continue; }
      if ((name === 'subtitle' || name === 'st') && !meta.artist) { meta.artist = val; continue; }
      if (name === 'key' && !meta.key && !lines.some(l => !isDirective(l) && !isEmptyLine(l))) { meta.key = val; continue; }   // later {key} = key change mid-song
      lines.push(mkLine('{' + (name || '') + (val ? ': ' + val : '') + '}')); stats.tags++;
      continue;
    }
    let lyr = ''; const chords = []; const re = /\[([^\]]*)\]/g; let last = 0, m, prevEnd = -1;
    const hasLyr = raw.replace(/\[[^\]]*\]/g, '').trim() !== '';
    while ((m = re.exec(raw))) {
      const seg = raw.slice(last, m.index);
      const txt = m[1].trim();
      const chain = hasLyr && chords.length && prevEnd === last && seg === ' ';
      if (!chain) lyr += seg;
      last = m.index + m[0].length;
      if (txt) { const t = { col: gLen(lyr), text: txt }; if (chain) t.chain = true; chords.push(t); prevEnd = last; }
    }
    lyr += raw.slice(last);
    if (!lyr.trim()) lyr = '';
    if (chords.length) stats.chordLines++; if (lyr) stats.lyricLines++;
    lines.push(mkLine(lyr, normalizeChords(chords)));
  }
  return { meta, lines: trimBlankEdges(lines), stats, format: 'chordpro' };
}

/* ---- Chord-over-lyrics importer ---- */
const LABEL_RE = /^\s*[\[\(\*\-=#>~]*\s*(pre[\s-]?chorus|intro|อินโทร|verse|chorus|hook|ท่อนฮุก|ท่อนฮุค|ฮุก|ฮุค|bridge|ท่อนแยก|solo|โซโล่|โซโล|instrumental|instrument|instru|ท่อนดนตรี|ดนตรี|interlude|ท่อนพัก|outro|ending|coda|เอาท์โทร|ท่อนจบ|จบ)\.?\s*(\d*)\s*[\]\)\*\-=<~]*\s*([:：]|-{1,2}|=)?\s*/i;
function canonLabel(w) {
  const x = w.toLowerCase().replace(/\s+/g, '');
  if (/^pre-?chorus$/.test(x)) return 'Pre-Chorus';
  if (x === 'intro' || x === 'อินโทร') return 'Intro';
  if (x === 'verse') return 'Verse';
  if (x === 'chorus') return 'Chorus';
  if (/^(hook|ท่อนฮุก|ท่อนฮุค|ฮุก|ฮุค)$/.test(x)) return 'Hook';
  if (x === 'bridge' || x === 'ท่อนแยก') return 'Bridge';
  if (/^(solo|โซโล่|โซโล)$/.test(x)) return 'Solo';
  if (/^(instrumental|instrument|instru|ท่อนดนตรี|ดนตรี)$/.test(x)) return 'Instru';
  if (x === 'interlude' || x === 'ท่อนพัก') return 'Interlude';
  return 'Outro';
}
const REPEAT_IN_LINE = /\(\s*\d+\s*(?:times?|รอบ|ครั้ง)\s*\)|\(\s*(?:ซ้ำ|repeat)[^)]*\)|\[\s*(?:ซ้ำ|repeat)[^\]]*\]|(?<=^|\s)\(?[x×X]\s?\d+\)?(?=\s|$)|(?<=^|\s)\*\s?\d+(?=\s|$)|ซ้ำ.*$/gi;
function analyzeChordLine(raw) {
  if (!raw || !raw.trim()) return null;
  raw = raw.replace(/♯/g, '#').replace(/♭/g, 'b');
  const repeats = [];
  // pull repeat markers out, keeping column widths intact
  raw = raw.replace(REPEAT_IN_LINE, m => { repeats.push(m.trim()); return ' '.repeat(gLen(m)); });
  // "( G )" → "(G)" keeping the column of the chord
  raw = raw.replace(/\(\s+([^()\s]+)\s*\)|\(([^()\s]+)\s+\)/g, (m, a, b) => { const x = '(' + (a || b) + ')'; return x + ' '.repeat(Math.max(0, m.length - x.length)); });
  const toks = []; const re = /\|\||\|:|:\||\||[^\s|]+/g; let m;
  while ((m = re.exec(raw))) toks.push({ col: gLen(raw.slice(0, m.index)), text: m[0] });
  if (!toks.length) return null;
  let chordCount = 0; const chords = [];
  for (const t of toks) {
    const inner = t.text.replace(/^\((.+)\)$/, '$1');
    if (isChordName(inner)) { chordCount++; chords.push({ col: t.col, text: inner }); }
    else if (isBar(t.text)) chords.push({ col: t.col, text: t.text });
    else return null;
  }
  if (!chordCount) return null;
  return { chords, repeats };
}
function matchLabel(raw) {
  const m = LABEL_RE.exec(raw);
  if (!m) return null;
  const rest = raw.slice(m[0].length);
  // latin label must not run into another letter (e.g. "Chorusline")
  if (/^[a-z]/i.test(m[1]) && /^[a-z]/i.test(rest) && !m[3]) return null;
  if (rest.trim() && !m[3] && !analyzeChordLine(rest)) return null;
  return { name: canonLabel(m[1]) + (m[2] ? ' ' + m[2] : ''), rest };
}
function isRepeatLine(t) {
  return /^[\(\[]\s*(?:ซ้ำ|repeat)[^)\]]*[\)\]]$/i.test(t) ||
         /^ซ้ำ\s*(?:ท่อน|\*|x|\d|hook|chorus|ฮุก|ฮุค|อีก|$)/i.test(t) ||
         /^\(?\s*[x×]\s*\d+\s*\)?$/i.test(t) || /^\*\s*\d+$/.test(t);
}
function looksLikeChordPro(text) {
  if (/^\s*\{\s*(?:title|t|artist|key|c|comment|soc|start_of_chorus|eoc|end_of_chorus|chorus|subtitle|st|capo|tempo)\b[^}]*\}\s*$/im.test(text)) return true;
  const inline = (text.match(/\[[A-G][#b]?[^\]\s]{0,8}\][^\s\[\]]/g) || []).length;
  return inline >= 2;
}
function importText(text) {
  text = String(text || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/[​﻿]/g, '');
  if (looksLikeChordPro(text)) return parseChordPro(text);
  const src = text.split('\n').map(l => expandTabs(l));
  const out = []; const stats = { chordLines: 0, lyricLines: 0, tags: 0 };
  const lastBlank = () => !out.length || isEmptyLine(out[out.length - 1]);
  const isStandalone = s => { const t = s.trim(); return DIR_RE.test(t) || isRepeatLine(t) || !!matchLabel(s); };
  for (let i = 0; i < src.length; i++) {
    let raw = src[i]; const t = raw.trim();
    if (!t) { if (!lastBlank()) out.push(mkLine('')); continue; }
    if (DIR_RE.test(t)) { out.push(mkLine(t)); stats.tags++; continue; }
    if (isRepeatLine(t)) { out.push(mkLine('{c: ' + t + '}')); stats.tags++; continue; }
    const lab = matchLabel(raw); let fromLabel = false;
    if (lab) {
      if (!lastBlank()) out.push(mkLine(''));
      out.push(mkLine('{c: ' + lab.name + '}')); stats.tags++;
      if (!lab.rest.trim()) continue;
      raw = lab.rest; fromLabel = true;
      if (!analyzeChordLine(raw)) { out.push(mkLine(raw.trim())); stats.lyricLines++; continue; }
    }
    const cl = analyzeChordLine(raw);
    if (cl) {
      stats.chordLines++;
      const chords = cl.chords.map(c => ({ ...c }));
      const nx = src[i + 1];
      let lyr = '';
      if (!fromLabel && nx !== undefined && nx.trim() && !analyzeChordLine(nx) && !isStandalone(nx)) {
        let lyrRaw = nx.replace(/\s+$/, ''); i++; stats.lyricLines++;
        const lead = Math.min(lyrRaw.length - lyrRaw.trimStart().length, chords[0].col);
        lyr = lyrRaw.slice(lead); chords.forEach(c => c.col -= lead);
        // drop trailing "(ซ้ำ)"-style markers on lyric line into a tag
        const rm = /\s*(\(\s*ซ้ำ[^)]*\)|\(?[x×]\s?\d+\)?)\s*$/i.exec(lyr);
        if (rm && rm.index > 0) { cl.repeats.push(rm[1]); lyr = lyr.slice(0, rm.index); }
      } else {
        const lead = chords[0].col; chords.forEach(c => c.col -= lead);
      }
      out.push(mkLine(lyr, normalizeChords(chords)));
      for (const r of cl.repeats) { out.push(mkLine('{c: ' + r + '}')); stats.tags++; }
      continue;
    }
    out.push(mkLine(t)); stats.lyricLines++;
  }
  return { meta: {}, lines: trimBlankEdges(out), stats, format: 'chord-over-lyrics' };
}
function guessKey(lines) {
  const counts = {}; let total = 0;
  for (const l of lines) for (const c of l.chords) {
    const m = CHORD_PARTS.exec(c.text); if (!m) continue;
    const root = NOTE_IDX[m[1] + m[2]];
    const q = /^(dim|°|o)/.test(m[3]) ? 'd' : /^m(?!aj)/.test(m[3]) ? 'm' : 'M';
    counts[root + q] = (counts[root + q] || 0) + 1; total++;
  }
  if (!total) return null;
  const first = lines.flatMap(l => l.chords).map(c => CHORD_PARTS.exec(c.text)).find(Boolean);
  let best = null, bestScore = -1;
  for (let r = 0; r < 12; r++) for (const minor of [false, true]) {
    const ivs = minor ? [[0,'m'],[2,'d'],[3,'M'],[5,'m'],[7,'m'],[8,'M'],[10,'M'],[7,'M']] : [[0,'M'],[2,'m'],[4,'m'],[5,'M'],[7,'M'],[9,'m'],[11,'d']];
    const set = new Set(ivs.map(([i, q]) => ((r + i) % 12) + q));
    let s = 0; for (const [k, n] of Object.entries(counts)) if (set.has(k)) s += n;
    s += (counts[r + (minor ? 'm' : 'M')] || 0) * 0.6;
    if (first && NOTE_IDX[first[1] + first[2]] === r && (/^m(?!aj)/.test(first[3])) === minor) s += 0.9;
    if (s > bestScore) { bestScore = s; best = keyName(r, minor); }
  }
  return best;
}
/* ---------- v7: section model ---------- */
// song = { title, artist, key ('' = unset), meta:{time,tempo,capo,tuning}, sections:[{id,name,indent:null|0..3,collapsed,lines:[line]}] }
let __uid = 0;
const uid = () => 'x' + Date.now().toString(36) + (++__uid).toString(36);
const SECTION_NAMES = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Post-Chorus', 'Bridge', 'Solo', 'Interlude', 'Outro', 'Ending'];
function sectionBase(name) { return String(name || '').replace(/\s+\d+$/, '').trim(); }
function sectionGroup(name) {
  const b = sectionBase(name).toLowerCase().replace(/[\s_]+/g, '-');
  if (!b) return 'none';
  if (b === 'verse') return 'verse';
  if (/^pre-?(chorus|hook)$/.test(b)) return 'pre';
  if (/^(post-?)?(chorus|hook)$/.test(b)) return 'chorus';
  if (/^(intro|instru|instrumental|solo|interlude|outro|ending|riff|fill|break|n\.?c\.?|ดนตรี)$/.test(b)) return 'music';
  return 'other';
}
const GROUP_INDENT = { verse: 0, pre: 1, chorus: 2, music: 0, other: 0, none: 0 };
const GROUP_COLOR = { verse: '#2f6fd6', pre: '#7a4fd1', chorus: '#d0632b', music: '#1f8f6a', other: '#6b7280', none: '#9ca3af' };
const sectionIndent = s => (s.indent == null ? GROUP_INDENT[sectionGroup(s.name)] : s.indent);
const mkSection = (name = '', lines) => ({ id: uid(), name, key: '', indent: null, showLabel: null, collapsed: false, tabs: [], lines: lines || [mkLine('')] });
/** "|" typed in the lyric text (from the web or ChordPro) becomes a [|] chord token at that position */
function barsFromLyrics(line) {
  if (isDirective(line) || !/[|｜]/.test(line.lyrics)) return line;
  const g = graphemes(line.lyrics), isBarG = x => x === '|' || x === '｜';
  if (g.every(x => x === ' ' || isBarG(x))) {          // chord-only line: bars keep their own column
    g.forEach((x, k) => { if (isBarG(x)) line.chords.push({ col: k, text: '|' }); });
    line.lyrics = '';
  } else {
    let k;
    while ((k = g.findIndex(isBarG)) >= 0) {
      const dbl = g[k - 1] === ' ' && g[k + 1] === ' ';  // "รัก | เธอ" → "รัก[|] เธอ" (one space left)
      const at = dbl ? k - 1 : k, n = dbl ? 2 : 1;
      g.splice(at, n);
      line.chords.forEach(t => { if (t.col > at) t.col = Math.max(at, t.col - n); });
      line.chords.push({ col: at, text: '|' });
    }
    line.lyrics = g.join('');
  }
  line.chords.sort((a, b) => a.col - b.col || (a.text === '|' ? -1 : b.text === '|' ? 1 : 0));
  normalizeChords(line.chords);
  return line;
}
/** effective key of a section (its own key change, else the song key) */
const secKey = (song, i) => (song.sections[i] && song.sections[i].key) || song.key || '';
/** compact mode: is the section label shown? (user toggle, else music sections and sections without lyrics) */
const labelDefault = s => sectionGroup(s.name) === 'music' || !sectionHasLyrics(s);
const labelShown = s => (s.showLabel == null ? labelDefault(s) : !!s.showLabel);
const sectionHasLyrics = s => s.lines.some(l => l.lyrics.trim());
/** Display names: repeated verse-group names get numbers (Verse 1, Verse 2) unless the user typed a number. */
function displayNames(song) {
  const count = {}, seen = {};
  song.sections.forEach(s => { if (sectionGroup(s.name) === 'verse' && !/\d$/.test(s.name)) count[s.name] = (count[s.name] || 0) + 1; });
  return song.sections.map(s => {
    if (count[s.name] > 1) { seen[s.name] = (seen[s.name] || 0) + 1; return s.name + ' ' + seen[s.name]; }
    return s.name;
  });
}
function repeatCount(t) {
  let m;
  if ((m = /[x×]\s*(\d+)/i.exec(t))) return +m[1];
  if ((m = /(\d+)\s*(?:รอบ|times?)/i.exec(t))) return +m[1];
  if (/ซ้ำ|repeat/i.test(t)) return 2;
  return 0;
}
const TUNING_RE = /^(tune\s*to|drop\s+[a-g]|tuning|ตั้งสาย|[a-g][b#]?\s*standard)/i;
const BLOCK_NAME = { c: 'Chorus', chorus: 'Chorus', v: 'Verse', verse: 'Verse', b: 'Bridge', bridge: 'Bridge' };
/** Convert the line list produced by parseChordPro / importText into sections. */
function linesToSections(lines, meta = {}) {
  const secs = [], marks = {};
  let cur = null, started = false;
  let keyNow = '';
  const open = name => { cur = mkSection(name, []); cur.key = keyNow; secs.push(cur); return cur; };
  const addTimes = n => {
    const tgt = cur && ([...cur.lines].reverse().find(l => l.chords.length) || cur.lines[cur.lines.length - 1]);
    if (!tgt) return;
    const lo = tgt.chords.reduce((m, t) => Math.max(m, t.col), 0);
    tgt.chords.push({ col: Math.max(gLen(tgt.lyrics), lo + 1), text: `(${n} times)` }); normalizeChords(tgt.chords);
  };
  for (const line of lines) {
    if (isDirective(line)) {
      const { name, val } = dirInfo(line.lyrics); let m;
      if (COMMENT_DIRS.includes(name)) {
        if (!started && TUNING_RE.test(val)) { meta.tuning = val; continue; }
        const rc = repeatCount(val);
        if (rc && val.length < 24 && !/^(intro|verse|chorus|hook|solo|instru|outro|bridge)/i.test(val)) { addTimes(rc); continue; }
        open(val); started = true; continue;
      }
      if (name === 'key') { keyNow = val ? normKey(val) : ''; if (cur && !cur.lines.length) cur.key = keyNow; else cur = null; continue; }
      if (['capo', 'tempo', 'time'].includes(name)) { meta[name] = val; continue; }
      if (name === 'meta' && /^tuning\s+/i.test(val)) { meta.tuning = val.replace(/^tuning\s+/i, ''); continue; }
      if ((m = /^(?:start_of_(\w+)|so([cvb]))$/.exec(name))) { open(val || BLOCK_NAME[m[1] || m[2]] || ''); started = true; continue; }
      if (/^(?:end_of_\w+|eo[cvbtg])$/.test(name)) { cur = null; continue; }
      if (name === 'chorus') { open('Chorus'); started = true; continue; }
      continue;
    }
    // a blank line ends a section — except inside a section marked with * (web sheets often leave gaps there)
    if (isEmptyLine(line)) { if (cur && cur.lines.length && !Object.values(marks).includes(cur)) cur = null; continue; }
    const t = line.lyrics.trim();
    const rep = !line.chords.length && /^\(?\s*(\*+(?:\s*,\s*\*+)*)\s*\)?$/.exec(t);
    if (rep) {                                  // "( * , ** )" -> repeat the marked sections
      for (const st of rep[1].split(',').map(x => x.trim())) { const src = marks[st]; if (src) secs.push({ ...JSON.parse(JSON.stringify(src)), id: uid() }); }
      cur = null; continue;
    }
    const sm = /^(\s*)(\*+)\s*/.exec(line.lyrics);
    if (sm && t.startsWith('*')) {             // "* lyric" marks the start of a section that repeats later
      const cut = gLen(sm[0]);
      line.lyrics = line.lyrics.slice(sm[0].length);
      line.chords.forEach(c => { if (!c.chain) c.col = Math.max(0, c.col - cut); }); normalizeChords(line.chords);
      if (!cur || cur.lines.length) open('');
      if (!marks[sm[2]]) marks[sm[2]] = cur;
    }
    if (!cur) open('');
    cur.lines.push(line); started = true;
  }
  secs.forEach(s => { if (!s.lines.length) s.lines.push(mkLine('')); });
  return secs.length ? secs : [mkSection('')];
}
function textToSong(text) {
  const r = importText(text);
  const meta = {};
  const sections = linesToSections(r.lines, meta);
  if (r.meta && r.meta.capo) meta.capo = r.meta.capo;
  sections.forEach(x => x.lines.forEach(barsFromLyrics));
  const sk = r.meta && r.meta.key ? normKey(r.meta.key) : '';
  sections.forEach(x => { if (x.key === sk) x.key = ''; });
  return { meta: r.meta || {}, songMeta: meta, sections, stats: r.stats, format: r.format };
}

/* ---------- compile (always full) ---------- */
function compileSong(song, n = 0) {
  const tk = song.key ? transposeKey(song.key, n) : '';
  const fl = tk ? useFlats(tk) : n < 0;
  const out = [];
  if (song.title) out.push('{title: ' + song.title + '}');
  if (song.artist) out.push('{artist: ' + song.artist + '}');
  if (tk) out.push('{key: ' + tk + '}');
  const m = song.meta || {};
  if (+m.capo) out.push('{capo: ' + (+m.capo) + '}');
  if (m.tempo) out.push('{tempo: ' + m.tempo + '}');
  if (m.time) out.push('{time: ' + m.time + '}');
  if (m.tuning) out.push('{c: ' + m.tuning + '}');
  const names = displayNames(song);
  let prevK = song.key || '';
  song.sections.forEach((s, i) => {
    out.push('');
    const k = secKey(song, i);
    if (k && k !== prevK) out.push('{key: ' + transposeKey(k, n) + '}');
    prevK = k;
    const sfl = k ? useFlats(transposeKey(k, n)) : fl;
    if (names[i]) out.push('{c: ' + names[i] + '}');
    s.lines.forEach(l => out.push(compileLine(l, n, sfl)));
  });
  return out.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + '\n';
}

/* ---------- preview model (shared by DOM preview and PNG export) ---------- */
function sectionSig(s) {
  return (s.key || '') + JSON.stringify((s.tabs || []).map(b => b.bars)) + JSON.stringify(s.lines.filter(l => !isEmptyLine(l)).map(l => [l.lyrics.trim(), l.chords.map(c => c.text + '@' + c.col + (c.chain ? '~' : ''))]));
}
/** chunks for one line: [{chords:[...], text, extra}] */
function lineChunks(line, n, fl) {
  const g = graphemes(line.lyrics), Lg = g.length, ch = line.chords;
  if (!ch.length) return { chordOnly: false, plain: true, chunks: [{ chords: [], text: line.lyrics, g0: 0 }] };
  const groups = []; ch.forEach(t => { if (t.chain && groups.length) groups[groups.length - 1].push(t); else groups.push([t]); });
  const chunks = [];
  if (groups[0][0].col > 0 && Lg) chunks.push({ chords: [], text: g.slice(0, groups[0][0].col).join(''), extra: 0, g0: 0 });
  groups.forEach((gr, k) => {
    const head = gr[0];
    const next = k + 1 < groups.length ? groups[k + 1][0].col : Math.max(Lg, head.col);
    const width = gr.reduce((s3, t) => s3 + tlen(t) + 1, -1);
    chunks.push({ g0: head.col, chords: gr.map(t => transposeChord(t.text, n, fl)), text: g.slice(head.col, next).join(''), extra: k + 1 < groups.length ? Math.max(0, next - Math.max(head.col + width, Lg)) : 0 });
  });
  return { chordOnly: !Lg || !line.lyrics.trim(), plain: false, chunks };
}
/** items: {kind:'section', name, group, indent, label:'above'|'inline'|null, star, lines:[...], index} | {kind:'repeat', text} */
function previewModel(song, n, compact) {
  const tk = song.key ? transposeKey(song.key, n) : '';
  const fl = tk ? useFlats(tk) : n < 0;
  const names = displayNames(song);
  const sigs = song.sections.map(sectionSig), cnt = {}, star = {};
  sigs.forEach(sg => { cnt[sg] = (cnt[sg] || 0) + 1; });
  let nStar = 0; const seen = new Set();
  sigs.forEach((sg, i) => { if (compact && cnt[sg] > 1 && !(sg in star) && sg !== '[]' && sectionHasLyrics(song.sections[i])) star[sg] = '*'.repeat(++nStar); });   // only sections with lyrics get * marks
  const items = [];
  let prevK = song.key || '';
  const kc = song.sections.map((s, i) => { const k = secKey(song, i), ch = !!k && k !== prevK; prevK = k; return ch ? transposeKey(k, n) : ''; });
  song.sections.forEach((s, i) => {
    const sg = sigs[i], lyr = sectionHasLyrics(s);
    if (compact && star[sg] && seen.has(sg) && !kc[i]) {
      const last = items[items.length - 1];
      if (last && last.kind === 'repeat') last.stars.push(star[sg]); else items.push({ kind: 'repeat', stars: [star[sg]], index: i });
      return;
    }
    seen.add(sg);
    const k = secKey(song, i), sfl = k ? useFlats(transposeKey(k, n)) : fl;
    const lines = s.lines.map((l, li) => [l, li]).filter(([l]) => !isEmptyLine(l)).map(([l, li]) => Object.assign(lineChunks(l, n, sfl), { src: li, hue: hueArr(l) }));
    const inl = !lyr || sectionGroup(s.name) === 'music';
    const label = !names[i] ? null : (compact && !labelShown(s) ? null : (inl ? 'inline' : 'above'));
    items.push({ kind: 'section', name: names[i], group: sectionGroup(s.name), indent: sectionIndent(s), label, labelOn: !!names[i] && (!compact || labelShown(s)), star: compact ? (star[sg] || '') : '', keyChange: kc[i], lines, nLines: s.lines.length, index: i, hasLyrics: lyr, tabs: s.tabs || [] });
  });
  items.forEach(it => { if (it.kind === 'repeat') it.text = '( ' + it.stars.join(' , ') + ' )'; });
  return { key: tk, items };
}
function guessKeySong(song) { return guessKey(song.sections.flatMap(s => s.lines)); }

const I = (n, fb = '') => `<span class="ms" data-fb="${fb}">${n}</span>`;
/* =====================================================================
   APP CORE — state, history, layout, editor rendering
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const STORE_KEY = 'fretflow:state', OLD_STORE = 'chordpro-studio:v7', OLD_LIB = 'chordpro-studio:library';
const THAI_FONT = "'Sarabun','Noto Sans Thai','Leelawadee UI',Thonburi,Tahoma,sans-serif";
const isTouch = matchMedia('(pointer: coarse)').matches;
const isMac = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
const K_MOD = isMac ? '⌘' : 'Ctrl+';
const narrow = () => matchMedia('(max-width:900px)').matches;

const blankSong = () => ({ title: '', artist: '', key: '', meta: { time: '', tempo: '', capo: '', tuning: '' }, style: { font: '', chordFont: '' }, file: '', transpose: 0, sections: [mkSection('')] });
let song = blankSong(), songId = null;
let editing = false, editFrom = 'view', baseSig = null;   // see "drafts"

const cur = { s: 0, l: 0, row: 'lyric', col: 0 };
let sel = null;            // see SELECTION
let clip = null;           // { type, data, text }
let pendingWait = null;    // { s, l, head }  caret parked at a chord-group end -> lyrics make room
let desiredCol = null;     // visual column kept across ↑↓
const ui = { noHarm: false, selLines: false, move: false, preview: !narrow(), view: 'rendered', compact: false, transpose: 0, pfs: 18, efs: 18, more: false };
let cellW = 13;
Object.defineProperty(ui, 'transpose', { get: () => song.transpose || 0, set: v => { song.transpose = v; }, enumerable: false });

const LN = (s, l) => song.sections[s] && song.sections[s].lines[l];
const L = () => LN(cur.s, cur.l);
const SEC = () => song.sections[cur.s];
const linesEl = $('#lines'), ta = $('#ta'), edscroll = $('#edscroll'), edinner = $('#edinner');
const bbEl = $('#bb'), statusEl = $('#status'), bbar = $('#bbar'), pvEl = $('#pv');

/* ---------- pair navigation (skips collapsed sections) ---------- */
function stepPair(s, l, d) {
  let S = s, Lx = l + d;
  for (;;) {
    const sec = song.sections[S];
    if (sec && !sec.collapsed && Lx >= 0 && Lx < sec.lines.length) return { s: S, l: Lx };
    S += d;
    if (S < 0 || S >= song.sections.length) return null;
    Lx = d > 0 ? 0 : song.sections[S].lines.length - 1;
    if (!song.sections[S].collapsed) return { s: S, l: Lx };
  }
}
const pcmp = (a, b) => a.s - b.s || a.l - b.l;
function pairsBetween(a, b) {
  const [x, y] = pcmp(a, b) <= 0 ? [a, b] : [b, a], out = [];
  for (let s = x.s; s <= y.s; s++) {
    const n = song.sections[s].lines.length;
    for (let l = s === x.s ? x.l : 0; l <= (s === y.s ? y.l : n - 1); l++) out.push({ s, l });
  }
  return out;
}

/* ---------- history ---------- */
const hist = { past: [], future: [], lastKind: null, lastTime: 0 };
const GROUPABLE = new Set(['type', 'del', 'ctype', 'cdel', 'nudge', 'meta']);
const noVC = (k, v) => k === 'vc' ? undefined : v;
const snap = () => JSON.stringify({ song, cur: { s: cur.s, l: cur.l, row: cur.row, col: cur.col } }, noVC);
function pushHistory(kind) {
  const now = Date.now();
  if (kind && kind === hist.lastKind && GROUPABLE.has(kind) && now - hist.lastTime < 900) { hist.lastTime = now; return; }
  hist.past.push(snap()); if (hist.past.length > 300) hist.past.shift();
  hist.future = []; hist.lastKind = kind; hist.lastTime = now;
}
function restore(s) {
  const o = JSON.parse(s); song = o.song; song.sections.forEach(sc => sc.lines.forEach(l => normalizeChords(l.chords)));
  Object.assign(cur, o.cur); sel = null; pendingWait = null;
}
function undo() { if (!hist.past.length) return toast('ไม่มีอะไรให้ย้อนกลับ'); hist.future.push(snap()); restore(hist.past.pop()); hist.lastKind = null; renderAll(); scheduleSave(); }
function redo() { if (!hist.future.length) return toast('ไม่มีอะไรให้ทำซ้ำ'); hist.past.push(snap()); restore(hist.future.pop()); hist.lastKind = null; renderAll(); scheduleSave(); }
function resetHistory() { hist.past = []; hist.future = []; hist.lastKind = null; }
function edit(kind, fn, scroll = true) { pushHistory(kind); sel = null; fn(); afterChange(scroll); }
function afterChange(scroll = true) {
  ensureValid(); renderEditor(scroll); renderBar(); renderStatus(); renderTop(); schedulePreview(); scheduleSave(); updateHist();
}
function ensureValid() {
  if (!song.sections.length) song.sections.push(mkSection(''));
  song.sections.forEach(s => { if (!s.lines.length) s.lines.push(mkLine('')); });
  cur.s = clamp(cur.s, 0, song.sections.length - 1);
  if (SEC().collapsed) {
    const p = stepPair(cur.s, -1, 1) || stepPair(cur.s, SEC().lines.length, -1);
    if (p) { cur.s = p.s; cur.l = p.l; } else SEC().collapsed = false;
  }
  cur.l = clamp(cur.l, 0, SEC().lines.length - 1);
  cur.col = cur.row === 'lyric' ? clamp(cur.col, 0, gLen(L().lyrics)) : clamp(cur.col, 0, MAXCOL);
}

/* ---------- layout: visual columns for one line (with the waiting gap) ---------- */
/* Visual layout of one pair. Every chord stays on its own syllable (anchor = .col):
   - a long chord name pushes the lyrics apart ("pre-gap") so the next chord can still sit on its syllable
   - chained chords [Amaj7] [C#m] [Bm] make the anchor syllable wait under the last one (chain gap)
   Moving the caret never opens a gap (it made the lyrics jump and split Thai words). */
function layoutLine(line, s, l) {
  const ch = line.chords, gaps = [], groups = []; let shift = 0, maxEnd = 0, k = 0, prevEnd = -1;
  const wide = []; graphemes(line.lyrics).forEach((x, i) => { const n = glyphFit(x).n; if (n > 1) wide.push({ a: i + 1, G: n - 1 }); });
  const wideBefore = c => wide.reduce((t, x) => t + (x.a <= c ? x.G : 0), 0);
  const caretHere = cur.row === 'chord' && cur.s === s && cur.l === l;
  while (k < ch.length) {
    const head = ch[k]; let j = k + 1; while (j < ch.length && ch[j].chain) j++;
    let G = 0;
    const natural = head.col + wideBefore(head.col) + shift, minStart = prevEnd < 0 ? 0 : prevEnd + 1;
    if (natural < minStart) G += minStart - natural;              // pre-gap: lyrics make room for this chord
    let v = natural + G;
    for (let q = k; q < j; q++) { ch[q].vc = v; v += tlen(ch[q]) + 1; }
    const last = ch[j - 1], lastEnd = last.vc + tlen(last);
    G += last.vc - ch[k].vc;                                      // chain gap
    if (pendingWait && pendingWait.s === s && pendingWait.l === l && pendingWait.head === head && caretHere && cur.col === lastEnd) G += lastEnd - last.vc;
    if (G > 0) gaps.push({ a: head.col, G });
    shift += G; prevEnd = lastEnd; maxEnd = lastEnd;
    groups.push({ a: head.col, from: ch[k].vc, to: lastEnd });
    k = j;
  }
  if (wide.length) { gaps.push(...wide); gaps.sort((x, y) => x.a - y.a); }
  const V = g => { let s2 = 0; for (const x of gaps) if (x.a <= g) s2 += x.G; return g + s2; };
  const inv = (c, raw) => {   // raw: ignore chord names, map to the lyric column itself (chord dragging)
    if (!raw) for (const gr of groups) if (c >= gr.from && c <= gr.to) return { g: gr.a, chord: true };   // on / at the end of a chord → its syllable
    let off = 0; for (const x of gaps) { const st = x.a + off; if (c < st) return { g: c - off }; if (c < st + x.G) return { g: x.a, gap: true }; off += x.G; } return { g: c - off };
  };
  return { V, inv, chordEnd: maxEnd };
}
const lay = () => layoutLine(L(), cur.s, cur.l);
const chordAtV = (line, c) => line.chords.find(t => t.vc <= c && c < t.vc + tlen(t));
const endsAt = (line, c) => line.chords.find(t => t.vc + tlen(t) === c);
const isGroupLast = (line, t) => { const n = line.chords[line.chords.indexOf(t) + 1]; return !n || !n.chain; };
function caretToToken(t, off = 0) { lay(); cur.col = t.vc + off; }
/** map a displayed visual column to its column once the waiting gap is dropped */
function visualToStable(s, l, vcol) {
  const line = LN(s, l);
  if (!pendingWait || pendingWait.s !== s || pendingWait.l !== l) { pendingWait = null; return vcol; }
  const lo1 = layoutLine(line, s, l);
  const t = chordAtV(line, vcol), e = t ? null : endsAt(line, vcol), p = lo1.inv(vcol), off = t ? vcol - t.vc : 0;
  pendingWait = null;
  const lo2 = layoutLine(line, s, l);
  if (t) return t.vc + off;
  if (e) return e.vc + tlen(e);
  return lo2.V(p.g);
}
/** caret column converted between rows of the same pair */
function toVisual(s, l, g) { return layoutLine(LN(s, l), s, l).V(g); }
function toGrapheme(s, l, v) { const ln = LN(s, l); return clamp(layoutLine(ln, s, l).inv(v).g, 0, gLen(ln.lyrics)); }

/* ---------- rendering: editor ---------- */
const scaleCache = new Map(); let measureCtx = null;
/** cells a lyric grapheme takes in the editor grid: wide ones (ณ ญ ฒ, ทำ น้ำ …) take 2 at full size; only wider still are squeezed */
function glyphFit(gr) {
  if (gr === ' ') return GF1;
  let s = scaleCache.get(gr); if (s !== undefined) return s;
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${ui.efs}px ${THAI_FONT}`;
  const w = measureCtx.measureText(gr).width, n = w > cellW * 1.04 ? 2 : 1;
  s = { n, sc: w > n * cellW * 1.04 ? Math.max(0.55, n * cellW / w) : 1 };
  scaleCache.set(gr, s); return s;
}
const GF1 = { n: 1, sc: 1 };
function nameOptions(name) {
  const opts = ['', ...SECTION_NAMES];
  if (name && !opts.includes(name)) opts.splice(1, 0, name);
  return opts.map(o => `<option value="${esc(o)}"${o === name ? ' selected' : ''}>${o ? esc(o) : 'ไม่ระบุท่อน'}</option>`).join('') + '<option value="__custom">พิมพ์ชื่อเอง…</option>';
}
function pairHTML(si, li) {
  const line = LN(si, li), g = graphemes(line.lyrics), Lg = g.length;
  const isCur = si === cur.s && li === cur.l, cRow = isCur && cur.row === 'chord', lRow = isCur && cur.row === 'lyric';
  const lo = layoutLine(line, si, li);
  const caretV = isCur ? (cRow ? cur.col : lo.V(cur.col)) : 0;
  const width = Math.max(lo.V(Lg), lo.chordEnd, isCur ? caretV + 1 : 0) + 4;
  const lyrAt = new Array(width).fill(-1), hue = hueArr(line);
  for (let gi = 0; gi < Lg; gi++) { const vc = lo.V(gi); if (vc < width) lyrAt[vc] = gi; }
  const target = cRow ? lo.V(lo.inv(cur.col).g) : -1;
  const psel = selPairHit(si, li), ls = selLyricRange(si, li), cs = selChordRange(si, li);
  let h = `<div class="pair${psel ? ' psel' : ''}" data-s="${si}" data-l="${li}">`;
  const cells = new Array(width).fill(null);
  for (const t of line.chords) {
    const a = graphemes(t.text), bar = isBar(t.text), tx = !bar && !isChordName(t.text), chn = !!t.chain;
    a.forEach((x, k) => { if (t.vc + k < width) cells[t.vc + k] = { x, first: k === 0, last: k === a.length - 1, bar, tx, chn, vc: t.vc }; });
  }
  h += `<div class="row crow${cRow ? ' act' : ''}${cs === 'all' ? ' rsel' : ''}" data-row="chord">`;
  for (let c = 0; c < width; c++) {
    const x = cells[c]; let k = 'c';
    if (x) { k += ' ct'; if (x.first) k += ' t0'; if (x.last) k += ' tl'; if (x.bar) k += ' bar'; if (x.tx) k += ' tx'; if (x.chn) k += ' chn'; if (x.chn && x.first) k += ' chn0'; }
    if (cs && cs !== 'all' && x && x.vc >= cs[0] && x.vc < cs[1]) k += ' sel';
    if (cRow && c === cur.col) k += ' caret';
    h += `<span class="${k}">${x ? esc(x.x) : ''}</span>`;
  }
  h += `</div><div class="row lrow${lRow ? ' act' : ''}" data-row="lyric">`;
  for (let c = 0; c < width; c++) {
    const gi = lyrAt[c], gr = gi >= 0 ? g[gi] : ''; let k = 'c';
    const fit = gr ? glyphFit(gr) : GF1;
    if (ls && gi >= 0 && gi >= ls[0] && gi < ls[1]) k += ' sel';
    if (lRow && c === caretV) k += ' lcaret';
    if (cRow && c === target) k += ' guide';
    let st = '';
    if (hue && gi >= 0 && hue[gi]) k += ' h-' + hue[gi];
    if (fit.n > 1) { k += ' w' + fit.n; c += fit.n - 1; }   // a wide letter fills its own cell and the empty one after it
    if (fit.sc < 1) st = ` style="transform:scaleX(${fit.sc.toFixed(3)})"`;
    h += `<span class="${k}"${st}>${gr ? esc(gr) : ''}</span>`;
  }
  h += '</div>';
  if (cRow) h += `<div class="vguide" style="left:${12 + cur.col * cellW}px"></div>`;
  return h + '</div>';
}
function secHTML(si, dname) {
  const s = song.sections[si], grp = sectionGroup(s.name);
  const num = dname && dname !== s.name ? dname.slice(s.name.length).trim() : '';
  let h = `<div class="sec" data-sec="${si}" style="--gc:${GROUP_COLOR[grp]}"><div class="sh">
    <span class="grip" data-grip="${si}" data-tip="ลากเพื่อย้ายท่อน">${I('drag_indicator', '⋮⋮')}</span>
    <button class="sname${s.name ? '' : ' none'}" data-keep data-sname="${si}" data-tip="เปลี่ยนชื่อท่อน">${s.name ? esc(s.name) : 'ไม่ระบุท่อน'}${I('expand_more', '▾')}</button>${num ? `<span class="snum">${esc(num)}</span>` : ''}
    <span class="sp"></span>
    <button class="skey${s.key ? ' on' : ''}" data-keep data-skey="${si}" data-tip="เปลี่ยนคีย์เฉพาะท่อนนี้|${s.key ? 'ท่อนนี้อยู่คีย์ ' + esc(s.key) : 'ตอนนี้ใช้คีย์ของเพลง'}">Key ${esc(secKey(song, si) || '–')}</button>
    <button class="ib tabadd" data-sact="addtab" data-s="${si}" data-keep data-tip="เพิ่มแทปใต้ท่อนนี้">TAB＋</button>
    <button class="ib" data-sact="collapse" data-s="${si}" data-tip="${s.collapsed ? 'กางท่อน' : 'พับท่อน'}">${s.collapsed ? I('expand_more', '▸') : I('expand_less', '▾')}</button>
    <button class="ib" data-sact="dup" data-s="${si}" data-tip="ทำสำเนาท่อนนี้ (วางต่อท้ายท่อนนี้)">${I('content_copy', '⧉')}</button>
    <button class="ib del" data-sact="del" data-s="${si}" data-tip="ลบทั้งท่อน">${I('delete', '🗑')}</button></div>`;
  if (s.collapsed) {
    const first = s.lines.find(l => l.lyrics.trim()) || s.lines.find(l => l.chords.length);
    h += `<div class="ssum">${first ? esc(first.lyrics.trim() || first.chords.map(c => c.text).join(' ')) : '(ว่าง)'} · ${s.lines.length} บรรทัด</div>`;
  } else {
    const pcs = tabPieces(s.tabs, etabLayout, s.lines.length), put = pos => pcs.filter(p => p.pos === pos).map(p => etabPieceHTML(si, p)).join('');
    h += '<div class="sb">' + put(-1);
    for (let li = 0; li < s.lines.length; li++) h += pairHTML(si, li) + put(li);
    h += '</div>' + put(Infinity);
  }
  return h + '</div>';
}
/** one piece of an edit-page tab block: its header (with the first system) and / or a run of systems */
function etabPieceHTML(si, p) {
  const b = p.b, s = song.sections[si], k = p.k;
  const head = !p.head ? '' : `<div class="etab-h"><button class="tabtog" data-tabtog="${si}:${b.id}" data-tip="${b.collapsed ? 'แสดงแทป' : 'ย่อแทป'}">${I(b.collapsed ? 'expand_more' : 'expand_less', b.collapsed ? '▸' : '▾')}<span>TAB${s.tabs.length > 1 ? ' ' + (k + 1) : ''}</span></button><span class="sp"></span>` +
    `<button class="ib" data-tabedit="${si}:${b.id}" data-tip="แก้ไขแทป">${I('edit', '✎')}</button><button class="ib del" data-tabdel="${si}:${b.id}" data-tip="ลบแทปบล็อกนี้">${I('delete', '🗑')}</button></div>`;
  return `<div class="etab${b.collapsed ? ' shut' : ''}${p.head ? '' : ' cont'}" data-etab="${b.id}">${head}${p.L ? tsliceHTML(p, tabSheetHTML(si, b, p.L, true), ` data-tslice="${si}:${b.id}"`) : ''}</div>`;
}
/** a run of systems cut out of the whole sheet (the sheet is drawn whole, so ties / repeats across lines look the same) */
const tsliceHTML = (p, inner, attr = '') => `<div class="tslice"${attr} style="height:${Math.ceil(p.y1 - p.y0)}px"><div style="margin-top:${-Math.floor(p.y0)}px">${inner}</div></div>`;
/** tab blocks cut into runs of systems by where each system sits: b.at = { system index: lyric line it follows (-1 = above the first) };
    systems without a place stay at the section end (pos Infinity). Collapsed blocks are one header-only piece. */
function tabPieces(tabs, layoutOf, nLines) {
  const out = [];
  const place = (b, i) => { const a = b.at && b.at[i]; return a != null && a >= -1 && a < nLines - 1 ? a : Infinity; };
  (tabs || []).forEach((b, k) => {
    if (b.collapsed) { out.push({ b, k, pos: place(b, 0), head: true, L: null }); return; }
    const L = layoutOf(b), sy = L.systems;
    sy.forEach((y, i) => {
      const pos = place(b, i), y0 = i ? y.top : 0, y1 = i + 1 < sy.length ? sy[i + 1].top : L.height, last = out[out.length - 1];
      if (last && last.b === b && last.pos === pos && last.i1 === i - 1) { last.i1 = i; last.y1 = y1; }
      else out.push({ b, k, pos, head: i === 0, L, i0: i, i1: i, y0, y1 });
    });
  });
  return out;
}
/** re-render only these pairs [[s, l], …] (caret moves, chord drag); false if a full render is needed */
let shownSel = false, shownAt = null;
function renderPairs(list) {
  if (sel || shownSel) return false;
  const els = list.map(([s, l]) => linesEl.querySelector(`.pair[data-s="${s}"][data-l="${l}"]`));
  if (els.some(e => !e) || !LN(cur.s, cur.l)) return false;
  const done = new Set();
  els.forEach((e, k) => { const key = list[k].join(':'); if (done.has(key)) return; done.add(key); e.outerHTML = pairHTML(list[k][0], list[k][1]); });
  shownAt = { s: cur.s, l: cur.l };
  document.body.classList.toggle('mode-move', ui.move);
  positionInput();
  return true;
}
// section / tab headers are as wide as the visible editor, so their buttons stay on screen when long lines scroll sideways
new ResizeObserver(() => linesEl.style.setProperty('--edw', (edscroll.clientWidth - 37) + 'px')).observe(edscroll);
function renderEditor(scroll) {
  shownSel = !!sel; shownAt = { s: cur.s, l: cur.l };
  let dirty = false;
  song.sections.forEach((s, si) => s.lines.forEach((_, li) => { if (extractInline(si, li)) dirty = true; }));
  if (dirty) { schedulePreview(); scheduleSave(); }
  const st = edscroll.scrollTop, sl = edscroll.scrollLeft, names = displayNames(song);
  let h = '';
  for (let si = 0; si < song.sections.length; si++) h += `<div class="sgap"><span class="sgap-line"></span><button class="sgap-btn" data-keep data-gap="${si}" data-tip="แทรกท่อนตรงนี้">${I('add', '＋')}</button></div>` + secHTML(si, names[si]);
  h += `<div class="addsec"><button class="bb ic" data-keep data-act="addsec-pop" data-tip="เพิ่มท่อน">${I('add', '＋')}</button></div>`;
  linesEl.innerHTML = h;
  edscroll.scrollTop = st; edscroll.scrollLeft = sl;
  document.body.classList.toggle('mode-move', ui.move);
  positionInput();
  if (scroll) { const c = linesEl.querySelector('.pair .crow .caret, .pair .lrow .lcaret'); if (c) c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
}
function positionInput() {
  const pe = linesEl.querySelector(`.pair[data-s="${cur.s}"][data-l="${cur.l}"]`); if (!pe) return;
  const row = pe.querySelector(cur.row === 'chord' ? '.crow' : '.lrow');
  let top = row.offsetTop, el = pe; while (el && el !== edinner) { top += el.offsetTop; el = el.offsetParent; }
  const cv = cur.row === 'chord' ? cur.col : lay().V(cur.col);
  ta.style.top = top + 'px';
  ta.style.left = (12 + cv * cellW + (pe.getBoundingClientRect().left - edinner.getBoundingClientRect().left)) + 'px';
}
function renderStatus() {
  if (sel) { statusEl.innerHTML = selDescribe(); return; }
  const line = L(), g = graphemes(line.lyrics), names = displayNames(song);
  const where = `${esc(names[cur.s] || 'ไม่ระบุท่อน')} · คู่ที่ <b>${cur.l + 1}</b>`;
  if (cur.row === 'lyric') { statusEl.innerHTML = `${where} · บรรทัดเนื้อ · ตำแหน่ง <b>${cur.col}</b>/${g.length} <span class="muted">(คอร์ดล็อก)</span>`; return; }
  const lo = lay(), tg = lo.inv(cur.col).g, t = chordAtV(line, cur.col);
  const under = g[tg] ? `“<b>${esc(g[tg] === ' ' ? '␣' : g[tg])}</b>”` : '<span class="muted">(เลยท้ายเนื้อร้อง)</span>';
  let extra = '';
  if (t) extra = ` · คอร์ด <span class="sc">${esc(t.text)}</span>` + (t.chain ? ' <span class="muted">(ต่อจากคอร์ดก่อนหน้า)</span>' : '');
  else { const p = endsAt(line, cur.col); if (p) extra = ` · <span class="muted">ใส่คอร์ดตรงนี้ = ต่อจาก</span> <span class="sc">${esc(p.text)}</span>`; }
  statusEl.innerHTML = `${where} · บรรทัดคอร์ด · คอร์ดจะตกหน้า ${under}${extra}`;
}
function updateHist() { $('#r-undo').disabled = !hist.past.length; $('#r-redo').disabled = !hist.future.length; }
function renderTop() {
  const ti = $('#t-title'), ar = $('#t-artist');
  if (document.activeElement !== ti) ti.value = song.title;
  if (document.activeElement !== ar) ar.value = song.artist;
  $('#key-lbl').textContent = song.key || '—';
  $('#r-sel').classList.toggle('on', ui.selLines); $('#r-move').classList.toggle('on', ui.move);
  $('#b-prev').classList.toggle('on', ui.preview);
  $('#preview').classList.toggle('hide', !ui.preview);
  document.title = (song.title ? song.title + ' — ' : '') + 'FretFlow';
}
function renderAll() { ensureValid(); applyFonts(false); renderTop(); renderEditor(true); renderBar(); renderStatus(); renderPreviewNow(); updateHist(); }
function applyFonts(rerender = true) {
  const rs = document.documentElement.style, nc = Math.round(ui.efs * 0.74);
  if (nc !== cellW) scaleCache.clear(); cellW = nc;
  rs.setProperty('--efs', ui.efs + 'px'); rs.setProperty('--cell', cellW + 'px'); rs.setProperty('--pfs', ui.pfs + 'px');
  if (rerender) renderEditor(false);
}

/* =====================================================================
   LYRIC ROW OPERATIONS (chords stay put)
   ===================================================================== */
function insertRaw(p) {
  if (!p) return;
  const line = L(), g = graphemes(line.lyrics), c = clamp(cur.col, 0, g.length);
  if (p === ']' && g[c] === ']') { cur.col = c + 1; return; }
  const pre = g.slice(0, c).join(''), post = g.slice(c).join('');
  line.lyrics = pre + p + post; cur.col = gLen(pre + p);
}
function splitRaw() {
  const sec = SEC(), i = cur.l, line = L(), g = graphemes(line.lyrics), c = clamp(cur.col, 0, g.length);
  if (c === 0 && g.length) { sec.lines.splice(i, 0, mkLine('')); cur.l = i + 1; cur.col = 0; return; }
  if (c >= g.length) { sec.lines.splice(i + 1, 0, mkLine('')); cur.l = i + 1; cur.col = 0; return; }
  const inTail = t => groupHead(line.chords, t).col >= c;
  const tail = line.chords.filter(inTail).map(t => ({ ...t, col: t.col - c }));
  line.chords = line.chords.filter(t => !inTail(t));
  const hu = hueArr(line), nl = mkLine(g.slice(c).join(''), normalizeChords(tail));
  sec.lines.splice(i + 1, 0, nl);
  line.lyrics = g.slice(0, c).join(''); cur.l = i + 1; cur.col = 0;
  if (hu) { setHue(line, hu.slice(0, c)); setHue(nl, hu.slice(c)); }
}
/** colours of line a followed by line b (lines being joined), or null */
function joinHue(a, b) { const x = hueArr(a), y = hueArr(b); return x || y ? (x || new Array(gLen(a.lyrics)).fill('')).concat(y || new Array(gLen(b.lyrics)).fill('')) : null; }
/** colour the selected lyrics (k '' = back to the theme colour); the selection stays */
function applyHue(k) {
  const keep = sel, hits = [];
  song.sections.forEach((s, si) => s.lines.forEach((line, li) => { const r = selPairHit(si, li) ? [0, gLen(line.lyrics)] : selLyricRange(si, li); if (r && r[1] > r[0]) hits.push([line, r]); }));
  if (!hits.length) return toast('คลุมเนื้อร้องก่อน แล้วค่อยเลือกสี');
  edit('hue', () => hits.forEach(([line, r]) => { const a = hueArr(line) || new Array(gLen(line.lyrics)).fill(''); for (let i = r[0]; i < r[1]; i++) a[i] = k; setHue(line, a); }), false);
  sel = keep; renderEditor(false); renderBar(); schedulePreview();
}
function lyricInsert(text) {
  text = String(text).replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/​/g, '');
  if (!text) return;
  const parts = text.split('\n');
  edit(parts.length > 1 ? 'paste' : 'type', () => { parts.forEach((p, k) => { if (k > 0) splitRaw(); insertRaw(p); }); });
  desiredCol = null;
}
function lyricBackspace() {
  const sec = SEC(), i = cur.l, line = L(), g = graphemes(line.lyrics), c = clamp(cur.col, 0, g.length);
  if (c > 0) return edit('del', () => {
    const cps = Array.from(g[c - 1]);
    const pre = g.slice(0, c - 1).join('') + (cps.length > 1 && isMarkCp(cps[cps.length - 1]) ? cps.slice(0, -1).join('') : '');
    line.lyrics = pre + g.slice(c).join(''); cur.col = gLen(pre);
  });
  if (i === 0) {
    if (isEmptyLine(line) && sec.lines.length > 1) edit('struct', () => { sec.lines.splice(0, 1); cur.col = 0; });
    return;
  }
  const prev = sec.lines[i - 1];
  edit('struct', () => {
    if (isEmptyLine(line)) { sec.lines.splice(i, 1); cur.l = i - 1; cur.col = gLen(prev.lyrics); return; }
    if (isEmptyLine(prev)) { sec.lines.splice(i - 1, 1); cur.l = i - 1; cur.col = 0; return; }
    const off = gLen(prev.lyrics), hu = joinHue(prev, line);
    prev.chords.push(...line.chords.map(t => ({ ...t, col: t.col + off })));
    prev.lyrics += line.lyrics; normalizeChords(prev.chords); if (hu) setHue(prev, hu);
    sec.lines.splice(i, 1); cur.l = i - 1; cur.col = off;
  });
}
function lyricDelete() {
  const sec = SEC(), i = cur.l, line = L(), g = graphemes(line.lyrics), c = clamp(cur.col, 0, g.length);
  if (c < g.length) return edit('del', () => { line.lyrics = g.slice(0, c).join('') + g.slice(c + 1).join(''); });
  const next = sec.lines[i + 1]; if (!next) return;
  edit('struct', () => {
    if (isEmptyLine(next)) { sec.lines.splice(i + 1, 1); return; }
    const off = g.length, hu = joinHue(line, next);
    line.chords.push(...next.chords.map(t => ({ ...t, col: t.col + off })));
    line.lyrics += next.lyrics; normalizeChords(line.chords); sec.lines.splice(i + 1, 1); if (hu) setHue(line, hu);
  });
}
function insertEmptyPairBelow() { edit('struct', () => { SEC().lines.splice(cur.l + 1, 0, mkLine('')); cur.l++; cur.col = 0; }); }
/** "[Am]" typed inside lyrics -> lifted into the chord row once the caret leaves the bracket */
function extractInline(si, li) {
  const line = LN(si, li);
  if (!line || line.lyrics.indexOf('[') < 0) return false;
  const lyr = line.lyrics;
  const caret = (si === cur.s && li === cur.l && cur.row === 'lyric') ? graphemes(lyr).slice(0, cur.col).join('').length : -1;
  const re = /\[([^\[\]]*)\]/g; let m, out = '', last = 0, shift = 0, changed = false; const add = [];
  while ((m = re.exec(lyr))) {
    const s = m.index, e = s + m[0].length, txt = m[1].trim();
    if (caret > s && caret < e) continue;
    if (txt && !isChordName(txt) && !isBar(txt)) continue;
    out += lyr.slice(last, s); last = e; changed = true;
    if (caret >= e) shift += m[0].length;
    if (txt) add.push({ col: gLen(out), text: txt });
  }
  if (!changed) return false;
  out += lyr.slice(last); line.lyrics = out;
  for (const a of add) { const ex = line.chords.find(t => !t.chain && t.col === a.col); if (ex) ex.text = a.text; else line.chords.push(a); }
  normalizeChords(line.chords);
  if (caret >= 0) cur.col = gLen(out.slice(0, caret - shift));
  return true;
}

/* =====================================================================
   CHORD ROW OPERATIONS (lyrics stay put; columns are visual)
   ===================================================================== */
let afterBar = false;
/** chord of scale degree n (1–7) in the key of the current section; warns when no key is set */
function degreeChord(n) {
  const k = secKey(song, cur.s);
  if (!k) { toast('เลือกคีย์ก่อน เพื่อพิมพ์คอร์ดด้วยตัวเลข 1–7', true); return ''; }
  const d = diatonic(k)[n - 1]; return d ? d.name : '';
}
function chordTypeChar(ch) {
  if (ch === ' ') return chordNudge(+1);
  if (/\s/.test(ch)) return;
  if (ch === '|' || ch === '｜') { pendingWait = null; return insertChord('|'); }     // bar line is always its own [|]
  afterBar = false;
  const line = L(); lay(); const c = cur.col;
  const onChord = line.chords.find(t => c >= t.vc && c <= t.vc + tlen(t));
  if (/^[1-7]$/.test(ch) && (!onChord || (isBar(onChord.text) && c === onChord.vc + tlen(onChord)))) {   // 1–7 starting a chord → chord of the key
    const name = degreeChord(+ch); if (!name) return;
    if (onChord) { afterBar = false; return insertChord(name); }
    ch = name;
  }
  edit('ctype', () => {
    const t = line.chords.find(t => c >= t.vc && c <= t.vc + tlen(t));
    if (t && isBar(t.text) && c === t.vc + tlen(t)) { afterBar = true; return; }   // never glue letters onto a bar line
    if (t) {
      const off = c - t.vc, a = graphemes(t.text).slice(); a.splice(off, 0, ch);
      const before = tlen(t); t.text = a.join(''); normalizeChords(line.chords); caretToToken(t, off + (tlen(t) - before));
    } else {
      const nt = { col: lay().inv(c).g, text: /^[a-g]/.test(ch) ? ch[0].toUpperCase() + ch.slice(1) : ch };
      line.chords.push(nt); normalizeChords(line.chords); caretToToken(nt, tlen(nt));
    }
  });
  if (afterBar) { afterBar = false; insertChord(/[a-g]/.test(ch) ? ch.toUpperCase() : ch); }
}
const nudgeTarget = (line, c) => chordAtV(line, c) || line.chords.find(t => t.vc >= c);
function unchain(line, t) { const head = groupHead(line.chords, t); delete t.chain; t.col = head.col + 1; }
function chordNudge() {
  const line = L(); lay(); const c = cur.col, t = nudgeTarget(line, c);
  if (!t) { cur.col = Math.min(c + 1, MAXCOL); pendingWait = null; return caretMoved(); }
  const off = Math.max(0, c - t.vc);
  edit('nudge', () => { if (t.chain) unchain(line, t); else t.col += 1; normalizeChords(line.chords); caretToToken(t, off); });
}
function canPullLeft(line, t) {
  if (t.chain || t.col <= 0) return false;
  const p = line.chords[line.chords.indexOf(t) - 1];
  return !p || t.col - 1 > groupHead(line.chords, p).col;       // must stay right of the previous chord's syllable
}
function chordBackspace() {
  const line = L(); lay(); const c = cur.col;
  const inT = line.chords.find(t => t.vc < c && c <= t.vc + tlen(t));
  if (inT) return edit('cdel', () => {
    const off = c - 1 - inT.vc, a = graphemes(inT.text).slice(); a.splice(off, 1);
    if (!a.length) { const vc = inT.vc; removeToken(line, inT); cur.col = vc; } else { inT.text = a.join(''); normalizeChords(line.chords); caretToToken(inT, off); }
  });
  if (c === 0) return;
  const t = line.chords.find(t => t.vc >= c);
  if (t) {
    if (t.chain) return toast('คอร์ดนี้ต่อจากคอร์ดก่อนหน้า — กด Space เพื่อแยกออก');
    if (!canPullLeft(line, t)) return toast('คอร์ดชิดคอร์ดก่อนหน้าแล้ว');
    const off = c - t.vc;
    return edit('nudge', () => { t.col -= 1; normalizeChords(line.chords); caretToToken(t, off); });
  }
  cur.col = c - 1; pendingWait = null; caretMoved();
}
function chordDeleteKey() {
  const line = L(); lay(); const c = cur.col, t = chordAtV(line, c);
  if (t) return edit('cdel', () => { const off = c - t.vc, a = graphemes(t.text).slice(); a.splice(off, 1); if (!a.length) removeToken(line, t); else { t.text = a.join(''); normalizeChords(line.chords); } });
  const n = line.chords.find(x => x.vc > c);
  if (n && n.vc - 1 >= c && canPullLeft(line, n)) edit('nudge', () => { n.col -= 1; normalizeChords(line.chords); });
}
function chordMoveBtn(dir) {
  const line = L(); lay(); const t = nudgeTarget(line, cur.col);
  if (!t) return toast('ไม่มีคอร์ดที่ตำแหน่งนี้หรือถัดไป');
  if (dir < 0 && t.chain) return toast('คอร์ดนี้ต่อจากคอร์ดก่อนหน้า — กด “ดันคอร์ด” เพื่อแยกออก');
  if (dir < 0 && !canPullLeft(line, t)) return toast('เลื่อนซ้ายต่อไม่ได้แล้ว');
  edit('nudge', () => { if (dir > 0 && t.chain) unchain(line, t); else t.col += dir; normalizeChords(line.chords); caretToToken(t); });
}
function deleteChordAtCaret() {
  if (cur.row !== 'chord') return toast('แตะบรรทัดคอร์ดก่อน');
  const line = L(); lay(); const c = cur.col;
  const t = chordAtV(line, c) || endsAt(line, c);
  if (!t) return toast('ไม่มีคอร์ดที่ตำแหน่งเคอร์เซอร์');
  edit('struct', () => { const vc = t.vc; removeToken(line, t); cur.col = vc; });
}
function shiftLine(dir) {
  const line = L();
  if (!line.chords.length) return toast('บรรทัดนี้ยังไม่มีคอร์ด');
  if (dir < 0 && line.chords[0].col === 0) return toast('คอร์ดชิดซ้ายสุดแล้ว');
  edit('nudge', () => { line.chords.forEach(t => { if (!t.chain) t.col += dir; }); normalizeChords(line.chords); cur.col = Math.max(0, cur.col + dir); });
}
/** pad / custom / [ ] / [|] / [(…times)] — caret jumps to the END of what was entered, lyrics make room */
function insertChord(name) {
  name = String(name || '').replace(/[\[\]]/g, '').trim(); if (!name) return;
  if (cur.row !== 'chord') { const v = lay().V(cur.col); cur.row = 'chord'; cur.col = v; }
  const line = L(), c = cur.col;
  edit('chord', () => {
    layoutLine(line, cur.s, cur.l);
    let t = chordAtV(line, c);
    if (t) t.text = name;
    else {
      const prev = endsAt(line, c);
      if (prev) { t = { col: prev.col, text: name, chain: true }; line.chords.splice(line.chords.indexOf(prev) + 1, 0, t); }
      else { t = { col: layoutLine(line, cur.s, cur.l).inv(c).g, text: name }; line.chords.push(t); }
    }
    normalizeChords(line.chords); pendingWait = null; caretToToken(t, tlen(t));
    if (isGroupLast(line, t)) pendingWait = { s: cur.s, l: cur.l, head: groupHead(line.chords, t) };
  });
  focusInput();
}
function chordEnter() {
  const p = stepPair(cur.s, cur.l, 1);
  if (p && p.s === cur.s) { cur.l = p.l; cur.col = 0; pendingWait = null; return caretMoved(); }
  edit('struct', () => { SEC().lines.push(mkLine('')); cur.l = SEC().lines.length - 1; cur.col = 0; });
}

/* =====================================================================
   CARET NAVIGATION
   ===================================================================== */
function caretMoved(scroll = true) {
  let dirty = false;
  song.sections.forEach((s, si) => s.lines.forEach((_, li) => { if (extractInline(si, li)) dirty = true; }));
  const was = shownAt;
  if (dirty || !was || !renderPairs([[was.s, was.l], [cur.s, cur.l]])) renderEditor(scroll);
  else if (scroll) { const c = linesEl.querySelector('.pair .crow .caret, .pair .lrow .lcaret'); if (c) c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  renderStatus(); renderBar();
  if (dirty) { schedulePreview(); scheduleSave(); }
}
function setCaret(s, l, row, col) { cur.s = s; cur.l = l; cur.row = row; cur.col = col; ensureValid(); }
function moveH(d) {
  pendingWait = null; desiredCol = null;
  if (cur.row === 'chord') { cur.col = clamp(cur.col + d, 0, MAXCOL); return caretMoved(); }
  const len = gLen(L().lyrics); let c = cur.col + d;
  if (c < 0) { const p = stepPair(cur.s, cur.l, -1); if (p) { cur.s = p.s; cur.l = p.l; c = gLen(L().lyrics); } }
  else if (c > len) { const p = stepPair(cur.s, cur.l, 1); if (p) { cur.s = p.s; cur.l = p.l; c = 0; } }
  cur.col = clamp(c, 0, gLen(L().lyrics)); caretMoved();
}
/** ↑↓ walk the rows in order: chord a → lyric 1 → chord b → lyric 2 … */
function moveV(d) {
  pendingWait = null;
  const v = desiredCol != null ? desiredCol : (cur.row === 'chord' ? cur.col : lay().V(cur.col));
  let s = cur.s, l = cur.l, row;
  if (d < 0) { if (cur.row === 'lyric') row = 'chord'; else { const p = stepPair(s, l, -1); if (!p) return; s = p.s; l = p.l; row = 'lyric'; } }
  else { if (cur.row === 'chord') row = 'lyric'; else { const p = stepPair(s, l, 1); if (!p) return; s = p.s; l = p.l; row = 'chord'; } }
  cur.s = s; cur.l = l; cur.row = row; desiredCol = v;
  cur.col = row === 'chord' ? v : toGrapheme(s, l, v);
  caretMoved();
}
function wordBounds(s) {
  const b = new Set([0, gLen(s)]);
  if (wordSeg) for (const sg of wordSeg.segment(s)) { b.add(gLen(s.slice(0, sg.index))); b.add(gLen(s.slice(0, sg.index + sg.segment.length))); }
  else graphemes(s).forEach((x, k) => { if (x === ' ') { b.add(k); b.add(k + 1); } });
  return [...b].sort((a, c) => a - c);
}
function jump(dir) {
  const line = L();
  if (cur.row === 'chord') {
    pendingWait = null; lay();
    const t = dir > 0 ? line.chords.find(x => x.vc > cur.col) : [...line.chords].reverse().find(x => x.vc < cur.col);
    if (t) { cur.col = t.vc; caretMoved(); }
    return;
  }
  const b = wordBounds(line.lyrics);
  const t = dir > 0 ? b.find(x => x > cur.col) : [...b].reverse().find(x => x < cur.col);
  if (t != null) { cur.col = t; caretMoved(); }
}
function chordEdgeJump(dir) {
  if (cur.row !== 'chord') return jump(dir);
  const line = L(), ch = line.chords; pendingWait = null; lay(); const c = cur.col; let t;
  if (dir > 0) {
    t = ch.find(x => x.vc <= c && c < x.vc + tlen(x)) || ch.find(x => x.vc >= c);
    if (t && t.vc + tlen(t) === c) t = ch.find(x => x.vc > c);
    if (t) { cur.col = t.vc + tlen(t); if (isGroupLast(line, t)) pendingWait = { s: cur.s, l: cur.l, head: groupHead(ch, t) }; }
  } else {
    t = ch.find(x => x.vc < c && c <= x.vc + tlen(x)) || [...ch].reverse().find(x => x.vc < c);
    if (t) cur.col = t.vc;
  }
  if (t) { desiredCol = null; caretMoved(); }
}
function diatonicNames() { const k = secKey(song, cur.s); return k ? diatonic(k).map(d => d.name) : []; }
function songCustomChords() {
  const dia = new Set(diatonicNames()), seen = new Set(), out = [];
  song.sections.forEach(s => s.lines.forEach(l => l.chords.forEach(t => { const n = t.text; if (isChordName(n) && !dia.has(n) && !seen.has(n)) { seen.add(n); out.push(n); } })));
  return out;
}

/* =====================================================================
   SELECTION
   sel = { type:'pairs',  a:{s,l}, b:{s,l} }                  whole chord+lyric pairs (rail ▭ ON)
       | { type:'lyric',  a:{s,l,col}, b:{s,l,col} }          characters, across lyric rows
       | { type:'crange', s, l, c1, c2 }                      chords inside one chord row (visual cols)
       | { type:'crows',  a:{s,l}, b:{s,l} }                  whole chord rows
   ===================================================================== */
function selOrdered() {
  if (!sel || sel.type === 'crange') return sel;
  const swap = sel.type === 'lyric' ? (pcmp(sel.a, sel.b) || sel.a.col - sel.b.col) > 0 : pcmp(sel.a, sel.b) > 0;
  return swap ? { ...sel, a: sel.b, b: sel.a } : sel;
}
function selPairHit(s, l) { if (!sel || sel.type !== 'pairs') return false; const o = selOrdered(); return pcmp(o.a, { s, l }) <= 0 && pcmp({ s, l }, o.b) <= 0; }
function selLyricRange(s, l) {
  if (!sel || sel.type !== 'lyric') return null; const o = selOrdered(), p = { s, l };
  if (pcmp(p, o.a) < 0 || pcmp(p, o.b) > 0) return null;
  const n = gLen(LN(s, l).lyrics);
  const lo = pcmp(p, o.a) === 0 ? o.a.col : 0, hi = pcmp(p, o.b) === 0 ? o.b.col : n;
  return hi > lo ? [lo, hi] : null;
}
function selChordRange(s, l) {
  if (!sel) return null;
  if (sel.type === 'crange') return sel.s === s && sel.l === l ? [Math.min(sel.c1, sel.c2), Math.max(sel.c1, sel.c2)] : null;
  if (sel.type === 'crows') { const o = selOrdered(); return pcmp(o.a, { s, l }) <= 0 && pcmp({ s, l }, o.b) <= 0 ? 'all' : null; }
  return null;
}
function selPairs() {
  if (!sel) return [{ s: cur.s, l: cur.l }];
  if (sel.type === 'crange') return [{ s: sel.s, l: sel.l }];
  const o = selOrdered(); return pairsBetween(o.a, o.b);
}
function selEmpty() {
  if (!sel) return true;
  if (sel.type === 'lyric') return !pcmp(sel.a, sel.b) && sel.a.col === sel.b.col;
  if (sel.type === 'crange') return sel.c1 === sel.c2;
  return false;
}
function selDescribe() {
  const n = selPairs().length;
  const what = { pairs: `เลือก <b>${n}</b> คู่บรรทัด (คอร์ด + เนื้อ)`, lyric: `คลุมเนื้อร้อง <b>${n}</b> บรรทัด`, crange: 'คลุมคอร์ดในบรรทัด', crows: `คลุมบรรทัดคอร์ด <b>${n}</b> บรรทัด` }[sel.type];
  return `${what} · <b>${K_MOD}C</b> คัดลอก · <b>${K_MOD}X</b> ตัด · <b>${K_MOD}V</b> วาง · Delete ลบ · Esc ยกเลิก`;
}
function clearSel() { if (!sel) return; sel = null; renderEditor(false); renderBar(); renderStatus(); }
function selectAll() {
  const ls = song.sections.length - 1;
  sel = { type: 'pairs', a: { s: 0, l: 0 }, b: { s: ls, l: song.sections[ls].lines.length - 1 } };
  renderEditor(false); renderBar(); renderStatus();
}

/* ---------- clipboard ---------- */
function selToClip() {
  const o = selOrdered();
  if (o.type === 'pairs') { const lines = selPairs().map(p => JSON.parse(JSON.stringify(LN(p.s, p.l), noVC))); return { type: 'pairs', data: lines, text: lines.map(l => compileLine(l)).join('\n') }; }
  if (o.type === 'crows') { const rows = selPairs().map(p => JSON.parse(JSON.stringify(LN(p.s, p.l).chords, noVC))); return { type: 'crows', data: rows, text: rows.map(r => r.map(t => t.text).join(' ')).join('\n') }; }
  if (o.type === 'crange') {
    const line = LN(o.s, o.l); layoutLine(line, o.s, o.l); const [c1, c2] = selChordRange(o.s, o.l);
    const toks = line.chords.filter(t => t.vc >= c1 && t.vc < c2).map(t => ({ dv: t.vc - c1, text: t.text, chain: !!t.chain }));
    if (toks.length) toks[0].chain = false;
    return { type: 'crange', data: toks, text: toks.map(t => t.text).join(' ') };
  }
  const parts = selPairs().map(p => { const r = selLyricRange(p.s, p.l); return r ? graphemes(LN(p.s, p.l).lyrics).slice(r[0], r[1]).join('') : ''; });
  return { type: 'lyric', data: parts.join('\n'), text: parts.join('\n') };
}
function deleteSelRaw() {
  const o = selOrdered();
  if (o.type === 'pairs') {
    const ps = selPairs();
    for (let k = ps.length - 1; k >= 0; k--) song.sections[ps[k].s].lines.splice(ps[k].l, 1);
    song.sections.forEach(s => { if (!s.lines.length) s.lines.push(mkLine('')); });
    cur.s = o.a.s; cur.l = Math.min(o.a.l, song.sections[o.a.s].lines.length - 1); cur.col = 0;
  } else if (o.type === 'crows') {
    selPairs().forEach(p => { LN(p.s, p.l).chords = []; });
  } else if (o.type === 'crange') {
    const line = LN(o.s, o.l); layoutLine(line, o.s, o.l); const [c1, c2] = selChordRange(o.s, o.l);
    line.chords.filter(t => t.vc >= c1 && t.vc < c2).forEach(t => removeToken(line, t));
    cur.s = o.s; cur.l = o.l; cur.row = 'chord'; cur.col = c1;
  } else {
    selPairs().forEach(p => {                     // no line merging: each row keeps its own chords
      const r = selLyricRange(p.s, p.l); if (!r) return;
      const line = LN(p.s, p.l), g = graphemes(line.lyrics);
      line.lyrics = g.slice(0, r[0]).join('') + g.slice(r[1]).join('');
    });
    cur.s = o.a.s; cur.l = o.a.l; cur.row = 'lyric'; cur.col = o.a.col;
  }
  sel = null;
}
async function copySel(ev) {
  if (!sel || selEmpty()) return false;
  clip = selToClip();
  if (ev) ev.clipboardData.setData('text/plain', clip.text); else await copyText(clip.text);
  toast('คัดลอกแล้ว'); renderBar(); return true;
}
async function cutSel(ev) { if (!(await copySel(ev))) return; pushHistory('cut'); deleteSelRaw(); afterChange(); toast('ตัดแล้ว'); }
function deleteSel() { if (!sel || selEmpty()) return clearSel(); pushHistory('del-sel'); deleteSelRaw(); afterChange(); }
function pasteClip() {
  if (!clip) return toast('ยังไม่ได้คัดลอกอะไรไว้');
  const c = clip, keep = sel && !selEmpty() ? sel : null;
  edit('paste', () => {                       // edit() clears sel — work from the saved selection
    if (keep) {
      sel = keep;
      const o = selOrdered();
      if (o.type === 'pairs' && c.type === 'pairs') return replacePairs(o, c);      // replace the selected pairs
      const first = selPairs()[0];
      deleteSelRaw();                                                              // anything else: delete the selection, then paste there
      if (o.type === 'crows') { cur.s = first.s; cur.l = first.l; cur.row = 'chord'; cur.col = 0; }
    }
    sel = null;
    pasteRaw(c);
  });
}
function clipLines(c) { return c.data.map(l => mkLine(l.lyrics, normalizeChords(l.chords.map(t => ({ ...t }))))); }
function replacePairs(o, c) {
  const ps = selPairs(), lines = clipLines(c), sec = song.sections[o.a.s], at = o.a.l;
  sec.lines.splice(at, 0, ...lines);
  for (let k = ps.length - 1; k >= 0; k--) { const q = ps[k], l = q.s === o.a.s && q.l >= at ? q.l + lines.length : q.l; song.sections[q.s].lines.splice(l, 1); }
  song.sections.forEach(x => { if (!x.lines.length) x.lines.push(mkLine('')); });
  sel = null; cur.s = o.a.s; cur.l = at + lines.length - 1; cur.row = 'lyric'; cur.col = gLen(L().lyrics);
}
function pasteRaw(c) {
  if (c.type === 'lyric') {
    if (cur.row !== 'lyric') { cur.col = toGrapheme(cur.s, cur.l, cur.col); cur.row = 'lyric'; }
    const parts = c.data.split('\n');
    insertRaw(parts[0]);
    const sec = SEC(); let at = cur.l;
    parts.slice(1).forEach(p => { sec.lines.splice(++at, 0, mkLine(p)); });
    if (parts.length > 1) { cur.l = at; cur.col = gLen(parts[parts.length - 1]); }
    return;
  }
  if (c.type === 'pairs') {                     // at the caret: line start → above · line end → below · middle → split the line
    if (cur.row !== 'lyric') { cur.col = toGrapheme(cur.s, cur.l, cur.col); cur.row = 'lyric'; }
    const sec = SEC(), n = gLen(L().lyrics), col = clamp(cur.col, 0, n), lines = clipLines(c);
    let at;
    if (col === 0) at = cur.l;
    else if (col >= n) at = cur.l + 1;
    else { splitRaw(); at = cur.l; }           // splitRaw leaves the caret on the 2nd half
    sec.lines.splice(at, 0, ...lines);
    cur.l = at + lines.length - 1; cur.row = 'lyric'; cur.col = gLen(L().lyrics);
    return;
  }
  if (c.type === 'crows') {
    let p = { s: cur.s, l: cur.l };
    c.data.forEach((row, k) => {
      if (k > 0) { const n = stepPair(p.s, p.l, 1); if (n) p = n; else { const sec = song.sections[p.s]; sec.lines.push(mkLine('')); p = { s: p.s, l: sec.lines.length - 1 }; } }
      LN(p.s, p.l).chords = normalizeChords(row.map(t => ({ ...t })));
    });
    cur.s = p.s; cur.l = p.l; cur.row = 'chord'; cur.col = 0;
    return;
  }
  // crange: place at the chord caret keeping spacing; existing chords get pushed right
  if (cur.row !== 'chord') { cur.col = lay().V(cur.col); cur.row = 'chord'; }
  const base = cur.col, line = L(); let prev = null;
  c.data.forEach(d => {
    let t;
    if (d.chain && prev) { t = { col: prev.col, text: d.text, chain: true }; line.chords.splice(line.chords.indexOf(prev) + 1, 0, t); }
    else { t = { col: layoutLine(line, cur.s, cur.l).inv(base + d.dv).g, text: d.text }; line.chords.push(t); }
    normalizeChords(line.chords); prev = t;
  });
  if (prev) caretToToken(prev, tlen(prev));
}
function transposeSel(n) {
  const ps = selPairs(), fl = song.key ? useFlats(transposeKey(song.key, n)) : n < 0, keep = sel;
  let cnt = 0;
  pushHistory('transpose');
  ps.forEach(p => { const ln = LN(p.s, p.l); ln.chords.forEach(t => { const x = transposeChord(t.text, n, fl); if (x !== t.text) cnt++; t.text = x; }); normalizeChords(ln.chords); });
  afterChange(false); sel = keep; renderEditor(false); renderBar(); renderStatus();
  toast(`Transpose ${n > 0 ? '+1' : '−1'} (${cnt} คอร์ด)`);
}
function enharmonic(ch, toFlat) {
  if (!CHORD_RE.test(ch)) return ch;
  const m = CHORD_PARTS.exec(ch); if (!m) return ch;
  const cv = (r, a) => { const i = NOTE_IDX[r + a]; if (toFlat && a === '#') return FLAT[i]; if (!toFlat && a === 'b') return SHARP[i]; return r + a; };
  return cv(m[1], m[2]) + m[3] + (m[4] ? '/' + cv(m[4], m[5]) : '');
}
function enharmonicSel() {
  const toks = selPairs().flatMap(p => LN(p.s, p.l).chords), keep = sel;
  const toFlat = toks.some(t => CHORD_RE.test(t.text) && /^[A-G]#|\/[A-G]#/.test(t.text));
  if (!toks.some(t => CHORD_RE.test(t.text) && (toFlat ? /^[A-G]#|\/[A-G]#/ : /^[A-G]b|\/[A-G]b/).test(t.text))) return toast('ไม่มีคอร์ดที่มี # หรือ b');
  pushHistory('transpose'); toks.forEach(t => t.text = enharmonic(t.text, toFlat));
  selPairs().forEach(p => normalizeChords(LN(p.s, p.l).chords));
  afterChange(false); sel = keep; renderEditor(false); renderBar(); renderStatus();
  toast(toFlat ? 'เปลี่ยน # เป็น b แล้ว' : 'เปลี่ยน b เป็น # แล้ว');
}

/* =====================================================================
   SECTIONS
   ===================================================================== */
function cloneSection(s) { const c = JSON.parse(JSON.stringify(s, noVC)); c.id = uid(); c.tabs = (c.tabs || []).map(b => ({ ...b, id: FFTab.id() })); c.collapsed = false; c.lines.forEach(l => normalizeChords(l.chords)); return c; }
/** add a new section at index `at` (default: end of song) */
function addSection(name, at) {
  const end = at == null || at >= song.sections.length; at = end ? song.sections.length : at;
  edit('struct', () => { song.sections.splice(at, 0, mkSection(name)); cur.s = at; cur.l = 0; cur.row = 'lyric'; cur.col = 0; });
  toast('เพิ่มท่อน ' + (name || 'ไม่ระบุท่อน') + (end ? ' ไว้ท้ายเพลงแล้ว' : ' แล้ว'));
}
/** copy section si to index `at` (default: end of song) */
function copySectionToEnd(si, at) {
  const end = at == null || at >= song.sections.length; at = end ? song.sections.length : at;
  edit('struct', () => { song.sections.splice(at, 0, cloneSection(song.sections[si])); cur.s = at; cur.l = 0; cur.col = 0; cur.row = 'lyric'; });
  toast(end ? 'สำเนาไว้ท้ายเพลงแล้ว' : 'แทรกสำเนาท่อนแล้ว');
}
function duplicateSection(si) { edit('struct', () => { song.sections.splice(si + 1, 0, cloneSection(song.sections[si])); cur.s = si + 1; cur.l = 0; cur.col = 0; cur.row = 'lyric'; }); toast('สร้างสำเนาต่อท้ายท่อนนี้แล้ว'); }
function deleteSection(si) {
  const s = song.sections[si], names = displayNames(song);
  if (s.lines.some(l => !isEmptyLine(l)) && !confirm(`ลบท่อน “${names[si] || 'ไม่ระบุท่อน'}” ทั้งก้อน?`)) return;
  edit('struct', () => { song.sections.splice(si, 1); if (!song.sections.length) song.sections.push(mkSection('')); cur.s = Math.min(si, song.sections.length - 1); cur.l = 0; cur.col = 0; });
  toast(`ลบท่อนแล้ว (${K_MOD}Z เพื่อย้อน)`);
}
function moveSection(from, to) {
  if (from === to || to < 0 || to > song.sections.length) return;
  edit('struct', () => {
    const curId = song.sections[cur.s].id;
    const [s] = song.sections.splice(from, 1); song.sections.splice(to > from ? to - 1 : to, 0, s);
    cur.s = song.sections.findIndex(x => x.id === curId);
  });
}
function renameSection(si, v) { if (song.sections[si].name === v) return; edit('meta', () => { song.sections[si].name = v; }); }
function toggleCollapse(si) { const s = song.sections[si]; s.collapsed = !s.collapsed; if (!s.collapsed) { cur.s = si; cur.l = 0; } afterChange(false); }
function jumpToSection(si) {
  const s = song.sections[si]; s.collapsed = false;
  cur.s = si; cur.l = 0; cur.row = 'lyric'; cur.col = 0; sel = null; pendingWait = null;
  renderEditor(false); renderBar(); renderStatus();
  const el = linesEl.querySelector(`.sec[data-sec="${si}"]`); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  focusInput();
}
function setIndent(si, v) { const s = song.sections[si]; pushHistory('indent'); s.indent = v == null ? null : clamp(v, 0, 3); afterChange(false); }

/* =====================================================================
   INPUT (hidden textarea — Thai / IME / mobile safe)
   ===================================================================== */
const SENT = '​​';
let composing = false;
function resetTA() { ta.value = SENT; try { ta.setSelectionRange(SENT.length, SENT.length); } catch (_) {} }
function focusInput() { if (window.FFTabEditor && FFTabEditor.isOpen()) return; if (document.activeElement !== ta) ta.focus({ preventScroll: true }); resetTA(); }
function typeText(str) {
  if (!str) return;
  const t = cur.row === 'chord' && selChord();
  if (t) {                                       // selected chord: space nudges it, anything else replaces its name
    if (str === ' ') { const keepT = t; sel = null; cur.col = t.vc; chordNudge(+1); if (L().chords.includes(keepT)) selectChord(keepT); return; }
    const first = str[0], rest = str.slice(1);
    let name = /^[1-7]$/.test(first) ? degreeChord(+first) : (/[a-g]/.test(first) ? first.toUpperCase() : first);
    if (!name) return;
    edit('ctype', () => { t.text = name; normalizeChords(L().chords); caretToToken(t, tlen(t)); pendingWait = null; });
    for (const ch of rest) chordTypeChar(ch);
    return;
  }
  if (sel && !selEmpty()) { pushHistory('del-sel'); deleteSelRaw(); }
  sel = null;
  if (cur.row === 'lyric') return lyricInsert(str);
  for (const ch of str) { if (ch === '\n') chordEnter(); else chordTypeChar(ch); }
}
/** ⌥⌫ = previous word / chord before the caret · ⌘⌫ = to line start (lyrics) / every chord of the row (chords) */
function bigBackspace(kind) {
  const line = L();
  if (cur.row === 'chord') {
    if (kind === 'line') { if (!line.chords.length) return; edit('cdel', () => { line.chords.length = 0; cur.col = 0; pendingWait = null; }); hist.lastKind = null; return; }
    const lo = lay(); const prev = line.chords.filter(t => t.vc < cur.col).sort((a, b) => b.vc - a.vc)[0]; if (!prev) return;
    edit('cdel', () => { const v = prev.vc; removeToken(line, prev); normalizeChords(line.chords); cur.col = v; pendingWait = null; }); hist.lastKind = null; return;
  }
  let to = 0;
  if (kind === 'word') { const b = wordBounds(line.lyrics).filter(x => x < cur.col); to = b.length ? b[b.length - 1] : 0; }
  if (cur.col <= to) return lyricBackspace();          // at line start: normal backspace (joins with the line above)
  sel = { type: 'lyric', a: { s: cur.s, l: cur.l, col: to }, b: { s: cur.s, l: cur.l, col: cur.col } };
  deleteSel(); hist.lastKind = null;
}
function doBackspace() { if (sel) return deleteSel(); cur.row === 'lyric' ? lyricBackspace() : chordBackspace(); }
function doDelete() { if (sel) return deleteSel(); cur.row === 'lyric' ? lyricDelete() : chordDeleteKey(); }
function doEnter() { sel = null; cur.row === 'lyric' ? lyricInsert('\n') : chordEnter(); }
function extendSel(d) {     // Shift+↑↓
  if (ui.selLines || (sel && sel.type === 'pairs')) {
    const a = sel && sel.type === 'pairs' ? sel.a : { s: cur.s, l: cur.l };
    const p = stepPair(cur.s, cur.l, d); if (!p) return;
    cur.s = p.s; cur.l = p.l; sel = { type: 'pairs', a, b: { s: p.s, l: p.l } };
  } else if (cur.row === 'lyric') {
    const a = sel && sel.type === 'lyric' ? sel.a : { s: cur.s, l: cur.l, col: cur.col };
    const p = stepPair(cur.s, cur.l, d);
    if (p) { cur.s = p.s; cur.l = p.l; cur.col = Math.min(cur.col, gLen(L().lyrics)); } else cur.col = d < 0 ? 0 : gLen(L().lyrics);
    sel = { type: 'lyric', a, b: { s: cur.s, l: cur.l, col: cur.col } };
  } else {
    const a = sel && sel.type === 'crows' ? sel.a : { s: cur.s, l: cur.l };
    const p = stepPair(cur.s, cur.l, d); if (!p) return;
    cur.s = p.s; cur.l = p.l; sel = { type: 'crows', a, b: { s: p.s, l: p.l } };
  }
  renderEditor(true); renderBar(); renderStatus();
}
function extendSelH(d) { extendSelTo(cur.col + d); }    // Shift+←→ in a row
/** extend the selection from its anchor (or the caret) to column `to` in the current row */
function extendSelTo(to) {
  pendingWait = null;
  if (cur.row === 'lyric') {
    const a = sel && sel.type === 'lyric' ? sel.a : { s: cur.s, l: cur.l, col: cur.col };
    cur.col = clamp(to, 0, gLen(L().lyrics)); sel = { type: 'lyric', a, b: { s: cur.s, l: cur.l, col: cur.col } };
  } else {
    const c1 = sel && sel.type === 'crange' && sel.s === cur.s && sel.l === cur.l ? sel.c1 : cur.col;
    cur.col = clamp(to, 0, MAXCOL); sel = { type: 'crange', s: cur.s, l: cur.l, c1, c2: cur.col };
  }
  if (selEmpty()) sel = null;
  renderEditor(true); renderBar(); renderStatus();
}
/** last caret position of the current row */
function rowEnd() { return cur.row === 'lyric' ? gLen(L().lyrics) : (lo => Math.max(lo.chordEnd, lo.V(gLen(L().lyrics))))(lay()); }
ta.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  const k = e.key, mod = e.ctrlKey || e.metaKey;
  if (mod) {
    const lk = k.toLowerCase();
    if (lk === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (lk === 'y') { e.preventDefault(); redo(); return; }
    if (k === 'Backspace') { e.preventDefault(); if (sel) doBackspace(); else bigBackspace('line'); return; }
    if (lk === 'a') { e.preventDefault(); selectAll(); return; }
    if (lk === 'f') { e.preventDefault(); openFind(); return; }
    if (lk === 'o') { e.preventDefault(); openFile(); return; }
    if (lk === 'p') { e.preventDefault(); doPrint(); return; }
    if (lk === 's') { e.preventDefault(); saveSong(); return; }
    if (k === 'Enter') { e.preventDefault(); insertEmptyPairBelow(); return; }
    if (k === 'ArrowLeft' || k === 'ArrowRight') {          // ⌘←/→ line start / end · ⌘⇧←/→ select to there
      e.preventDefault(); const to = k === 'ArrowLeft' ? 0 : rowEnd();
      if (e.shiftKey) extendSelTo(to); else { sel = null; pendingWait = null; cur.col = to; caretMoved(); }
      return;
    }
    return;
  }
  if (e.altKey && (e.code === 'Digit1' || e.code === 'Digit2')) { e.preventDefault(); e.code === 'Digit1' ? toggleSelLines() : toggleMove(); return; }
  if (e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {   // ⌥←/→ word (lyric row) · chord start / end (chord row)
    e.preventDefault(); const d = k === 'ArrowRight' ? 1 : -1;
    if (cur.row === 'chord') { if (e.shiftKey) { const c0 = cur.col; chordEdgeJump(d); const c1 = cur.col; cur.col = c0; extendSelTo(c1); } else { sel = null; chordEdgeJump(d); } }
    else if (e.shiftKey) { const b = wordBounds(L().lyrics); const t = d > 0 ? b.find(x => x > cur.col) : [...b].reverse().find(x => x < cur.col); extendSelTo(t != null ? t : (d > 0 ? gLen(L().lyrics) : 0)); }
    else { sel = null; jump(d); }
    return;
  }
  if (e.altKey && k === 'Backspace') { e.preventDefault(); if (sel) doBackspace(); else bigBackspace('word'); return; }
  if (e.altKey) return;
  const H = fn => { e.preventDefault(); fn(); };
  switch (k) {
    case 'ArrowLeft': case 'ArrowRight': { const d = k === 'ArrowLeft' ? -1 : 1, t = !e.shiftKey && selChord();
      if (t) return H(() => { lay(); cur.col = d < 0 ? t.vc : t.vc + tlen(t); sel = null; pendingWait = null; caretMoved(); });     // chord selected → its start / end
      return H(() => e.shiftKey ? extendSelH(d) : (sel = null, moveH(d))); }
    case 'ArrowUp': return H(() => e.shiftKey ? extendSel(-1) : (sel = null, moveV(-1)));
    case 'ArrowDown': return H(() => e.shiftKey ? extendSel(1) : (sel = null, moveV(1)));
    case 'Home': return H(() => e.shiftKey ? extendSelTo(0) : (sel = null, pendingWait = null, cur.col = 0, caretMoved()));
    case 'End': return H(() => e.shiftKey ? extendSelTo(rowEnd()) : (sel = null, pendingWait = null, cur.col = rowEnd(), caretMoved()));
    case 'Backspace': return H(() => (e.altKey || e.metaKey || e.ctrlKey) && !sel ? bigBackspace(e.metaKey || (e.ctrlKey && !isMac) ? 'line' : 'word') : doBackspace());
    case 'Delete': return H(doDelete);
    case 'Enter': return H(doEnter);
    case 'Tab': return H(() => { if (cur.row === 'chord') jump(e.shiftKey ? -1 : 1); });
    case ' ': return H(() => typeText(' '));
    case 'Escape': return H(() => { if (sel) clearSel(); else { pendingWait = null; caretMoved(false); } });
  }
});
ta.addEventListener('beforeinput', e => {
  const t = e.inputType;
  if (t === 'deleteContentBackward') { e.preventDefault(); doBackspace(); return; }
  if (t === 'deleteWordBackward' || t === 'deleteSoftLineBackward') { e.preventDefault(); if (sel) doBackspace(); else bigBackspace(t === 'deleteWordBackward' ? 'word' : 'line'); return; }
  if (t === 'deleteContentForward' || t === 'deleteWordForward') { e.preventDefault(); doDelete(); return; }
  if (t === 'insertLineBreak' || t === 'insertParagraph') { e.preventDefault(); doEnter(); return; }
  if (t === 'insertText' && !e.isComposing && !composing && e.data != null) { e.preventDefault(); typeText(e.data); }
});
function flushTA() {
  const v = ta.value; if (v === SENT) return;
  if (v.startsWith(SENT)) { const add = v.slice(SENT.length); if (add) typeText(add); }
  else if (v.length < SENT.length && !v.replace(/​/g, '')) doBackspace();
  else { const add = v.replace(/​/g, ''); if (add) typeText(add); }
  resetTA();
}
ta.addEventListener('input', () => { if (!composing) flushTA(); });
ta.addEventListener('compositionstart', () => { composing = true; });
ta.addEventListener('compositionend', () => { composing = false; setTimeout(flushTA, 0); });
ta.addEventListener('focus', () => { edscroll.classList.add('focused'); resetTA(); });
ta.addEventListener('blur', () => edscroll.classList.remove('focused'));
ta.addEventListener('copy', e => { if (sel && !selEmpty()) { e.preventDefault(); copySel(e); } else { e.preventDefault(); e.clipboardData.setData('text/plain', compileLine(L())); toast('คัดลอกบรรทัดนี้ (ChordPro) แล้ว'); } });
ta.addEventListener('cut', e => { if (sel && !selEmpty()) { e.preventDefault(); cutSel(e); } });
ta.addEventListener('paste', e => {
  e.preventDefault();
  const t = (e.clipboardData || window.clipboardData).getData('text/plain'); if (!t) return;
  if (clip && t.replace(/\r/g, '') === clip.text) return pasteClip();       // pasteClip replaces the selection itself
  if (sel && !selEmpty()) deleteSel();                                        // text from elsewhere also replaces the selection
  sel = null;
  if (cur.row === 'lyric') {
    if (t.includes('\n') && (t.split('\n').some(l => analyzeChordLine(l)) || looksLikeChordPro(t))) { openImport(t); toast('ตรวจพบคอร์ด → เปิดหน้าต่างนำเข้าให้'); return; }
    lyricInsert(t);
  } else { const name = t.trim().split(/\s+/)[0]; if (name) insertChord(name); }
});

/* =====================================================================
   POINTER on the editor
   ===================================================================== */
let lastPtr = 'mouse', drag = null, cdrag = null, sdrag = null;
function hit(e) {
  const pe = e.target.closest && e.target.closest('.pair'); if (!pe) return null;
  const rowEl = e.target.closest('.row');
  const r = pe.getBoundingClientRect();
  return { s: +pe.dataset.s, l: +pe.dataset.l, row: rowEl ? rowEl.dataset.row : 'lyric', x: e.clientX - r.left - 12 };
}
function pairAtPoint(x, y) {
  const el = document.elementFromPoint(x, y); const pe = el && el.closest('.pair'); if (!pe) return null;
  const rowEl = el.closest('.row'); const r = pe.getBoundingClientRect();
  return { s: +pe.dataset.s, l: +pe.dataset.l, row: rowEl ? rowEl.dataset.row : 'lyric', x: x - r.left - 12 };
}
const vAt = h => Math.max(0, Math.floor(h.x / cellW));
const gAt = h => clamp(layoutLine(LN(h.s, h.l), h.s, h.l).inv(Math.max(0, Math.round(h.x / cellW))).g, 0, gLen(LN(h.s, h.l).lyrics));
/** tap / click on a row. On the chord row a tap on a chord selects that chord (tap it again = caret at that letter).
    Positions are taken from the layout the user saw, so chords don't jump when gaps open or close. */
function tapAt(h, prevSel) {
  cur.s = h.s; cur.l = h.l; desiredCol = null;
  if (h.row !== 'chord') { pendingWait = null; cur.row = 'lyric'; cur.col = gAt(h); caretMoved(false); return; }
  const line = LN(h.s, h.l), v = vAt(h), old = layoutLine(line, h.s, h.l);
  const t = chordAtV(line, v), off = t ? v - t.vc : 0, e = t ? null : endsAt(line, v), g = old.inv(v).g;
  pendingWait = null; cur.row = 'chord'; cur.col = -1;
  const lo = layoutLine(line, h.s, h.l);
  if (t) {
    const wasSel = prevSel && prevSel.chordTok === t;
    if (wasSel || ui.selLines || ui.move) { cur.col = t.vc + off; caretMoved(false); return; }
    cur.col = t.vc; selectChord(t); return;
  }
  if (e) { cur.col = e.vc + tlen(e); if (isGroupLast(line, e)) pendingWait = { s: h.s, l: h.l, head: groupHead(line.chords, e) }; caretMoved(false); return; }
  cur.col = clamp(lo.V(g), 0, MAXCOL);
  const lo2 = layoutLine(line, h.s, h.l); if (lo2.inv(cur.col).g !== g) cur.col = lo2.V(g);
  caretMoved(false);
}
/** select one chord (as a chord-range selection that remembers the token) */
function selectChord(t) {
  layoutLine(L(), cur.s, cur.l);
  sel = { type: 'crange', s: cur.s, l: cur.l, c1: t.vc, c2: t.vc + tlen(t), chordTok: t };
  cur.row = 'chord'; cur.col = t.vc;
  renderEditor(false); renderBar(); renderStatus();
}
const selChord = () => (sel && sel.chordTok && LN(sel.s, sel.l) && LN(sel.s, sel.l).chords.includes(sel.chordTok)) ? sel.chordTok : null;
function startPairSel(h, extend) {
  const a = extend && sel && sel.type === 'pairs' ? sel.a : (extend ? { s: cur.s, l: cur.l } : { s: h.s, l: h.l });
  sel = { type: 'pairs', a, b: { s: h.s, l: h.l } }; cur.s = h.s; cur.l = h.l; cur.row = h.row;
  renderEditor(false); renderBar(); renderStatus();
}
let lastDown = null;   // own double-click detection (pointerdown.preventDefault suppresses mouse/dblclick events)
document.addEventListener('pointerdown', e => { if (!linesEl.contains(e.target)) lastDown = null; }, true);
document.addEventListener('keydown', () => { lastDown = null; }, true);
linesEl.addEventListener('pointerdown', e => {
  lastPtr = e.pointerType;
  if (ui.move && e.button === 0 && e.target.closest('.tslice') && !e.target.closest('button')) { e.preventDefault(); const sl = e.target.closest('.tslice'), hb = barEdgeAt(sl, e); if (hb) startBarDrag(e, hb); else startTabDrag(e, sl); return; }
  if (e.target.closest('.sh') || e.target.closest('.sgap') || e.target.closest('.etab')) return;
  if (e.pointerType === 'mouse' && e.button === 0) {
    const now = Date.now(), near = lastDown && now - lastDown.t < 450 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 6;
    if (near && lastDown.dbl) { lastDown.t = now; e.preventDefault(); return; }          // 3rd click keeps the row selection
    lastDown = { t: now, x: e.clientX, y: e.clientY, dbl: !!near };
    if (near && !ui.move) { selectRowAt(e); return; }
  }
  const h = hit(e); if (!h) return;
  if (ui.move && e.button === 0) { e.preventDefault(); startChordDrag(e, h); focusInput(); return; }
  if (e.pointerType !== 'mouse' || e.button !== 0) return;
  e.preventDefault();
  if (ui.selLines) { if (!e.shiftKey) tapAt(h); startPairSel(h, e.shiftKey); drag = { kind: 'pairs' }; focusInput(); return; }
  if (e.shiftKey) {
    if (h.row === 'lyric' && cur.row === 'lyric') { const a = sel && sel.type === 'lyric' ? sel.a : { s: cur.s, l: cur.l, col: cur.col }; cur.s = h.s; cur.l = h.l; cur.col = gAt(h); sel = { type: 'lyric', a, b: { s: h.s, l: h.l, col: cur.col } }; renderEditor(false); renderBar(); renderStatus(); focusInput(); return; }
  }
  const was = sel; sel = null; tapAt(h, was);
  drag = { kind: h.row, a: { s: h.s, l: h.l, col: cur.col }, tapSel: sel };
  focusInput();
});
linesEl.addEventListener('click', e => {
  if (lastPtr === 'mouse' || ui.move) return;
  if (e.target.closest('.sh')) return;
  const h = hit(e); if (!h) return;
  if (ui.selLines) {           // touch: tap first pair, tap last pair
    if (sel && sel.type === 'pairs' && !pcmp(sel.a, sel.b) && pcmp(sel.a, h)) startPairSel(h, true); else startPairSel(h, false);
    return;
  }
  const was = sel; sel = null; tapAt(h, was); focusInput();
});
window.addEventListener('pointermove', e => {
  if (cdrag) return dragChordTo(e);
  if (sdrag) return sectionDragMove(e);
  if (tdrag) return tabDragMove(e);
  if (bdrag) return barDragMove(e);
  if (ui.move && !e.buttons && e.target.closest) { const sl = e.target.closest('.tslice'); if (sl) sl.style.cursor = barEdgeAt(sl, e) ? 'col-resize' : ''; }
  if (!drag || !(e.buttons & 1)) return;
  const h = pairAtPoint(e.clientX, e.clientY); if (!h) return;
  if (drag.kind === 'pairs') { if (!sel || pcmp(sel.b, h)) { sel = { type: 'pairs', a: sel ? sel.a : h, b: { s: h.s, l: h.l } }; cur.s = h.s; cur.l = h.l; renderEditor(false); renderStatus(); renderBar(); } return; }
  const a = drag.a, same = h.s === a.s && h.l === a.l;
  if (drag.kind === 'lyric') {
    const col = gAt(h);
    sel = { type: 'lyric', a, b: { s: h.s, l: h.l, col } }; cur.s = h.s; cur.l = h.l; cur.row = 'lyric'; cur.col = col;
  } else if (same) {
    const c2 = vAt(h); if (c2 === a.col || (drag.tapSel && c2 >= drag.tapSel.c1 && c2 < drag.tapSel.c2)) return;
    sel = { type: 'crange', s: a.s, l: a.l, c1: a.col, c2 }; cur.col = c2;
  } else { sel = { type: 'crows', a: { s: a.s, l: a.l }, b: { s: h.s, l: h.l } }; cur.s = h.s; cur.l = h.l; }
  if (selEmpty()) sel = null;
  renderEditor(false); renderStatus(); renderBar();
});
window.addEventListener('pointerup', () => { if (cdrag) endChordDrag(); if (sdrag) sectionDragEnd(); if (tdrag) tabDragEnd(); if (bdrag) barDragEnd(); drag = null; });
window.addEventListener('pointercancel', () => { if (cdrag) endChordDrag(); if (sdrag) sectionDragEnd(true); if (tdrag) tabDragEnd(true); if (bdrag) barDragEnd(true); drag = null; });
/* ---------- move tool: drag a bar line of an edit-page tab to widen / narrow the bar on its left (double-tap = back to normal) ---------- */
let bdrag = null, lastBarTap = null;
const sliceL = new WeakMap();   // layout per rendered slice (a re-render makes new slices)
/** the bar whose right-hand bar line is under the pointer; a system's last bar line is not one (the system always fills the width) */
function barEdgeAt(sl, e) {
  const [si, id] = sl.dataset.tslice.split(':'), b = findTab(+si, id), svg = sl.querySelector('svg'); if (!b || !svg) return null;
  if (!sliceL.has(sl)) sliceL.set(sl, etabLayout(b));
  const L = sliceL.get(sl), r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, tol = e.pointerType === 'mouse' ? 6 : 14;
  const bi = L.barPos.findIndex((p, i) => p && L.barPos[i + 1] && L.barPos[i + 1].li === p.li && Math.abs(x - p.x1) < tol && y > L.systems[p.li].stT - 6 && y < L.systems[p.li].stB + 6);
  return bi < 0 ? null : { si: +si, id, b, L, bi, r };
}
function startBarDrag(e, h) {
  const now = Date.now(), bar = h.b.bars[h.bi];
  if (lastBarTap && lastBarTap.bar === bar && now - lastBarTap.t < 400) { lastBarTap = null; if (bar.w) { edit('barw', () => { delete bar.w; }, false); toast('ความกว้างห้องกลับเป็นค่าเดิมแล้ว'); } return; }
  lastBarTap = { bar, t: now };
  const p = h.L.barPos[h.bi], sy = h.L.systems[p.li], others = h.L.barPos.filter(q => q && q.li === p.li && q !== p);
  const g = document.createElement('div'); g.className = 'bguide'; document.body.append(g);
  // narrowest: its numbers touch; widest: every other bar of the system at its narrowest
  bdrag = { ...h, bar, p, W: sy.x1, lo: p.min, hi: sy.x1 - others.reduce((a, q) => a + q.min, 0), Eo: others.reduce((a, q) => a + q.e, 0), g, t0: p.x1 - p.x0, top: h.r.top + sy.stT, bot: h.r.top + sy.stB };
  barDragMove(e);
}
function barDragMove(e) {
  const d = bdrag; d.t = Math.max(d.lo, Math.min(d.hi, e.clientX - d.r.left - d.p.x0));
  Object.assign(d.g.style, { left: d.r.left + d.p.x0 + d.t + 'px', top: d.top - 8 + 'px', height: d.bot - d.top + 16 + 'px' });
}
function barDragEnd(cancel) {
  const d = bdrag; bdrag = null; if (!d) return; d.g.remove();
  if (cancel || Math.abs(d.t - d.t0) < 2) return;
  // its share e so that e / (e + the others' shares) of the system width is t
  const w = d.t >= d.W - 1 ? 20 : d.t * d.Eo / (d.W - d.t) / d.p.nat;
  lastBarTap = null;
  edit('barw', () => { d.bar.w = Math.round(Math.min(20, w) * 1000) / 1000; }, false);
}
/* ---------- move tool: drag one tab line (system) between the lyric lines of its own section ---------- */
let tdrag = null;
function startTabDrag(e, sl) {
  const [si, id] = sl.dataset.tslice.split(':'), b = findTab(+si, id); if (!b) return;
  const L = etabLayout(b), y = e.clientY - sl.firstElementChild.getBoundingClientRect().top;   // y on the whole sheet
  let i = 0; L.systems.forEach((q, j) => { if (q.top <= y) i = j; });
  tdrag = { si: +si, id, i, x0: e.clientX, y0: e.clientY, moved: false, gap: null, el: sl };
}
/** gaps of a section: -1 above the first line, li below line li; the one below the last line = the section end */
function tabGapAt(si, y) {
  const sec = linesEl.querySelector(`.sec[data-sec="${si}"]`); if (!sec) return null;
  const pairs = $$('.pair', sec), n = pairs.length; if (!n) return null;
  let best = null, bd = Infinity;
  const r = pairs.map(pe => pe.getBoundingClientRect());
  // a gap is the whole space between two lyric lines, so a drop below tab lines already there still lands in it
  const cand = [[-1, r[0].top, r[0].top, pairs[0], 'before']].concat(pairs.map((pe, li) => [li === n - 1 ? Infinity : li, r[li].bottom, li < n - 1 ? r[li + 1].top : r[li].bottom, pe, 'after']));
  for (const c of cand) { const d = y < c[1] ? c[1] - y : y > c[2] ? y - c[2] : 0; if (d < bd) { bd = d; best = c; } }
  return best && [best[0], 0, best[3], best[4]];
}
function tabDragMove(e) {
  const d = tdrag;
  if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
  if (!d.moved) { d.moved = true; d.el.classList.add('dragging'); }
  const er = edscroll.getBoundingClientRect();
  if (e.clientY < er.top + 40) edscroll.scrollTop -= 12; else if (e.clientY > er.bottom - 40) edscroll.scrollTop += 12;
  const g = tabGapAt(d.si, e.clientY); $$('.tgap-before,.tgap-after', linesEl).forEach(x => x.classList.remove('tgap-before', 'tgap-after'));
  d.gap = g ? g[0] : null; if (g) g[2].classList.add('tgap-' + g[3]);
}
function tabDragEnd(cancel) {
  const d = tdrag; tdrag = null; if (!d) return;
  $$('.tgap-before,.tgap-after,.tslice.dragging', linesEl).forEach(x => x.classList.remove('tgap-before', 'tgap-after', 'dragging'));
  const b = findTab(d.si, d.id); if (cancel || !d.moved || d.gap == null || !b) return;
  const now = b.at && b.at[d.i] != null && b.at[d.i] < song.sections[d.si].lines.length - 1 ? b.at[d.i] : Infinity; if (now === d.gap) return;
  edit('tabmove', () => { const at = b.at || {}; if (d.gap === Infinity) delete at[d.i]; else at[d.i] = d.gap; if (Object.keys(at).length) b.at = at; else delete b.at; }, false);
  toast(d.gap === Infinity ? 'ย้ายแทปบรรทัดนี้ไปท้ายท่อนแล้ว' : d.gap < 0 ? 'ย้ายแทปบรรทัดนี้ไปไว้บนสุดของท่อนแล้ว' : `ย้ายแทปบรรทัดนี้ไปไว้ใต้บรรทัดที่ ${d.gap + 1} แล้ว`);
}
// double-click = select the whole row (or the whole pair with "select lines" on).
// mousedown.detail is used because re-rendering after the first click can stop the browser's own dblclick event.

function selectRowAt(e) {
  const h = pairAtPoint(e.clientX, e.clientY); if (!h || ui.move) return;
  e.preventDefault(); drag = null; cur.s = h.s; cur.l = h.l; pendingWait = null;
  if (ui.selLines) { sel = { type: 'pairs', a: { s: h.s, l: h.l }, b: { s: h.s, l: h.l } }; }
  else if (h.row === 'lyric') { const n = gLen(LN(h.s, h.l).lyrics); cur.row = 'lyric'; cur.col = n; sel = n ? { type: 'lyric', a: { s: h.s, l: h.l, col: 0 }, b: { s: h.s, l: h.l, col: n } } : null; }
  else { cur.row = 'chord'; const end = rowEnd(); cur.col = end; sel = end ? { type: 'crange', s: h.s, l: h.l, c1: 0, c2: end } : null; }
  if (sel && selEmpty()) sel = null;
  renderEditor(false); renderBar(); renderStatus(); focusInput();
}
/* section header controls */
linesEl.addEventListener('click', e => { const g = e.target.closest('[data-gap]'); if (g) { openSecName(g, null, +g.dataset.gap); return; } const s = e.target.closest('[data-sname]'); if (s) openSecName(s, +s.dataset.sname); const k = e.target.closest('[data-skey]'); if (k) openSectionKey(k, +k.dataset.skey); });
linesEl.addEventListener('click', e => {
  const b = e.target.closest('[data-sact]'); if (!b) return;
  const si = +b.dataset.s, a = b.dataset.sact;
  if (a === 'collapse') toggleCollapse(si); else if (a === 'dup') duplicateSection(si); else if (a === 'del') deleteSection(si);
  else if (a === 'addtab') { tabAddSi = si; fillTabCopy(si); openPop('p-addtab', b, true); }
});
let tabAddSi = 0;
/** "copy a tab from another section" items in the TAB＋ menu */
function fillTabCopy(si) {
  const names = displayNames(song), items = [];
  song.sections.forEach((s, i) => { if (i !== si) (s.tabs || []).forEach((b, k) => items.push(`<button class="mi" data-addtab="copy:${i}:${b.id}"><span class="ms" data-fb="⧉">content_copy</span> ${esc(names[i] || 'ไม่ระบุท่อน')}${s.tabs.length > 1 ? ' · TAB ' + (k + 1) : ''}</button>`)); });
  $('#p-addtab-copy').innerHTML = items.length ? '<div class="mi-sep"></div><div class="sub" style="padding:2px 10px">คัดลอกแทปจากท่อนอื่น</div>' + items.join('') : '';
}
document.addEventListener('click', e => {
  const lf = e.target.closest('[data-tablift]');
  if (lf) {   // remembered per tab and key (transpose amount)
    const [si, id, first] = lf.dataset.tablift.split(':'), b = findTab(+si, id), n = ui.transpose; if (!b || !n) return;
    const lift = b.lift || (b.lift = {}), arr = lift[n] || [], f = +first;
    lift[n] = arr.includes(f) ? arr.filter(x => x !== f) : arr.concat(f); if (!lift[n].length) delete lift[n]; if (!Object.keys(lift).length) delete b.lift;
    scheduleSave(); renderPreviewNow(); return;
  }
  const t = e.target.closest('[data-tabline],[data-tabtog],[data-tabedit],[data-tabdel],[data-addtab]'); if (!t) return;
  if (t.dataset.tabline) { const [si, id, li, d] = t.dataset.tabline.split(':'); setLineBars(+si, id, +li, +d); return; }
  if (t.dataset.addtab) { closeAllPops(); const k = t.dataset.addtab; if (k.startsWith('copy:')) { const [, fs, fid] = k.split(':'), src = findTab(+fs, fid); if (src) { const nb = Object.assign(FFTab.clone(src), { id: FFTab.id(), collapsed: false }); delete nb.at; addTabBlock(tabAddSi, nb); toast('คัดลอกแทปจาก ' + (displayNames(song)[+fs] || 'ไม่ระบุท่อน') + ' แล้ว'); } } else if (k === 'gp') { if (window.FFGp) FFGp.pick(blk => addTabBlock(tabAddSi, blk), gpStore()); } else if (k === 'ai') { const si = tabAddSi; FFAiTab.start(blk => openTabEditor(si, null, { block: blk })); } else openTabEditor(tabAddSi, null, { text: k === 'ascii' }); return; }
  if (ui.move && t.classList.contains('tabwrap')) return;
  const [si, id] = (t.dataset.tabtog || t.dataset.tabedit || t.dataset.tabdel).split(':');
  if (t.dataset.tabtog) toggleTab(+si, id); else if (t.dataset.tabedit) openTabEditor(+si, id, { at: t.classList.contains('tabwrap') && findTab(+si, id) ? tabTapAt(findTab(+si, id), t, e) : null }); else deleteTab(+si, id);
});

/* ---------- move tool: drag chords (mouse or touch), across rows and sections ---------- */
function startChordDrag(e, h) {
  const line = LN(h.s, h.l);
  const c = visualToStable(h.s, h.l, vAt(h)); layoutLine(line, h.s, h.l);
  const t = h.row === 'chord' ? chordAtV(line, c) : null;
  sel = null;
  if (!t) { tapAt(h); return; }              // not on a chord → behave like a normal click (lyric row stays editable)
  cur.s = h.s; cur.l = h.l; cur.row = 'chord';
  const k = line.chords.indexOf(t); let grp;
  if (!t.chain) { let j = k + 1; while (j < line.chords.length && line.chords[j].chain) j++; grp = line.chords.slice(k, j); } else grp = [t];
  pushHistory('drag'); hist.lastKind = null;
  cdrag = { grp, s: h.s, l: h.l, grabOff: c - t.vc, moved: false, x0: e.clientX, y0: e.clientY, key: '' };
  cur.col = t.vc; caretMoved(false);
}
function dragChordTo(e) {
  if (!cdrag.moved && Math.hypot(e.clientX - cdrag.x0, e.clientY - cdrag.y0) < 4) return;
  const h = pairAtPoint(e.clientX, e.clientY); if (!h) return;
  const vcol = Math.max(0, Math.floor(h.x / cellW) - cdrag.grabOff), lk = h.s + ':' + h.l, tl = LN(h.s, h.l);
  // x → syllable from the line as it looked when the finger entered it: gaps the dragged chord opens don't feed back (no jitter)
  if (!cdrag.base || cdrag.base.k !== lk) cdrag.base = { k: lk, inv: layoutLine(tl, h.s, h.l).inv };
  const g = Math.max(0, cdrag.base.inv(vcol, true).g), key = lk + ':' + g;
  if (key === cdrag.key) return; cdrag.key = key;
  const src = LN(cdrag.s, cdrag.l), from = [cdrag.s, cdrag.l];
  for (const t of cdrag.grp) { const ix = src.chords.indexOf(t); if (ix >= 0) src.chords.splice(ix, 1); }
  normalizeChords(src.chords);
  cdrag.grp.forEach((t, q) => { t.col = g; if (q === 0) delete t.chain; else t.chain = true; });
  tl.chords.push(...cdrag.grp); normalizeChords(tl.chords);
  cdrag.s = h.s; cdrag.l = h.l; cdrag.moved = true;
  cur.s = h.s; cur.l = h.l; layoutLine(tl, h.s, h.l); cur.col = cdrag.grp[0].vc;
  const was = shownAt;
  if (!renderPairs([from, [h.s, h.l]].concat(was ? [[was.s, was.l]] : []))) renderEditor(false);
  renderStatus(); schedulePreview();
  const pe = linesEl.querySelector(`.pair[data-s="${h.s}"][data-l="${h.l}"]`); if (pe) pe.classList.add('dragging');
}
function endChordDrag() {
  const d = cdrag; cdrag = null; if (!d) return;
  if (d.moved) { hist.future = []; afterChange(false); toast('ย้าย ' + d.grp.map(t => t.text).join(' ') + ' แล้ว'); }
  else { hist.past.pop(); renderEditor(false); }
  updateHist();
}

/* ---------- section drag (editor grip + bottom chips) ---------- */
function sectionDragStart(e, si, mode) { sdrag = { from: si, to: si, mode, x0: e.clientX, y0: e.clientY }; e.preventDefault(); }
function sectionDragMove(e) {
  const d = sdrag;
  if (d.mode === 'grip') {
    const cards = $$('.sec', linesEl); let to = cards.length;
    for (let k = 0; k < cards.length; k++) { const r = cards[k].getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { to = k; break; } }
    d.to = to;
    cards.forEach((c, k) => { c.classList.toggle('dragging', k === d.from); c.classList.toggle('drop-before', k === to && to !== d.from && to !== d.from + 1); c.classList.toggle('drop-after', to === cards.length && k === cards.length - 1 && d.from !== cards.length - 1); });
    const er = edscroll.getBoundingClientRect();
    if (e.clientY < er.top + 40) edscroll.scrollTop -= 12; else if (e.clientY > er.bottom - 40) edscroll.scrollTop += 12;
  } else {
    const chips = $$('.chipsec', bbEl); let to = chips.length;
    for (let k = 0; k < chips.length; k++) { const r = chips[k].getBoundingClientRect(); if (e.clientX < r.left + r.width / 2) { to = k; break; } }
    d.to = to; chips.forEach((c, k) => { c.classList.toggle('dragging', k === d.from); c.style.boxShadow = k === to && to !== d.from ? '-3px 0 0 var(--accent)' : ''; });
  }
}
function sectionDragEnd(cancel) {
  const d = sdrag; sdrag = null;
  $$('.sec', linesEl).forEach(c => c.classList.remove('dragging', 'drop-before', 'drop-after'));
  if (!cancel && d.to !== d.from && d.to !== d.from + 1) moveSection(d.from, d.to); else { renderEditor(false); renderBar(); }
}
linesEl.addEventListener('pointerdown', e => { const g = e.target.closest('[data-grip]'); if (g) sectionDragStart(e, +g.dataset.grip, 'grip'); });

/* =====================================================================
   BOTTOM BAR (context: chord row / lyric row / selection)
   ===================================================================== */
const BB = (act, label, tip, cls = '', extra = '') => `<button class="bb ${cls}" data-keep data-act="${act}" data-tip="${esc(tip)}"${extra}>${label}</button>`;
const BI = (act, icon, fb, tip, cls = '') => BB(act, I(icon, fb), tip, 'ic ' + cls);
function renderBar() {
  let row1 = '', row2 = '';
  const pasteBtn = clip ? BI('paste', 'content_paste', '📋', 'วาง|' + K_MOD + 'V') : '';
  if (sel && !sel.chordTok) {
    row1 = BI('sel-copy', 'content_copy', '⧉', 'คัดลอก|' + K_MOD + 'C', 'pri') + BI('sel-cut', 'content_cut', '✂', 'ตัด|' + K_MOD + 'X') + BI('paste', 'content_paste', '📋', 'วาง|' + K_MOD + 'V') +
      BI('sel-del', 'delete', '🗑', 'ลบ|Delete', 'warn') + BI('sel-cancel', 'close', '✕', 'ยกเลิกการคลุม|Esc') +
      (sel.type === 'lyric' || sel.type === 'pairs' ? '<span class="bsep"></span>' + ['', ...HUES].map(k => `<button class="bb hue-sw${k ? ' h-' + k : ''}" data-keep data-act="hue" data-hue="${k}" data-tip="${k ? 'สีตัวอักษร' : 'สีปกติ'}|ส่วนที่คลุม"><span></span></button>`).join('') : '');
  } else if (cur.row === 'chord') {
    const sk = secKey(song, cur.s), dia = sk ? diatonic(sk) : [];
    row1 = dia.map(d => `<button class="bb pad" data-keep data-chord="${esc(d.name)}" data-tip="${esc(d.name)} (${esc(d.num)})">${esc(d.name)}<small>${esc(d.num)}</small></button>`).join('') +
      (dia.length ? '<span class="bsep"></span>' : '') +
      BI('custom', 'library_add', '+C', 'คอร์ด Custom|เลือก Root · Quality · Tension · Bass') + BB('bar', '[|]', 'เส้นแบ่งห้อง', 'mono') + BB('free', '[ ]', 'พิมพ์ข้อความเองบนบรรทัดคอร์ด', 'mono') + BB('times', '[(…times)]', 'เล่นซ้ำกี่ครั้ง', 'mono') +
      songCustomChords().map(c => `<button class="bb pad cust" data-keep data-chord="${esc(c)}" data-tip="คอร์ดที่ใช้ในเพลงนี้">${esc(c)}</button>`).join('') +
      BI('del-chord', 'delete', '✕', 'ลบคอร์ด ณ เคอร์เซอร์', 'warn') + pasteBtn;
  } else {
    const names = displayNames(song);
    row1 = `<div class="chiprow">${song.sections.map((s, i) => `<button class="chipsec${i === cur.s ? ' cur' : ''}" data-keep data-chip="${i}" style="--gc:${GROUP_COLOR[sectionGroup(s.name)]}" data-tip="แตะ = ไปที่ท่อน|แตะค้างแล้วลาก = สลับท่อน">${esc(names[i] || 'ไม่ระบุท่อน')}</button>`).join('')}</div>` +
      BI('addsec-pop', 'add', '＋', 'เพิ่มท่อน') + pasteBtn;
  }
  bbEl.innerHTML = `<div class="bbrow">${row1}</div>` + (row2 ? `<div class="bbrow">${row2}</div>` : '');
  renderRail();
  requestAnimationFrame(() => document.documentElement.style.setProperty('--barH', bbar.offsetHeight + 'px'));
}
/* left rail tools (once in ⋯): one button per group, its tools in a fly-out beside it; a group that does not fit where the caret is stays dimmed */
const RAIL_GROUPS = {
  cur: ['chevron_right', '›', 'เลื่อนเคอร์เซอร์', () => !sel, () => BI('left', 'chevron_left', '‹', 'เคอร์เซอร์ซ้าย|←') + BI('right', 'chevron_right', '›', 'เคอร์เซอร์ขวา|→') + (cur.row === 'chord' ? BI('edge-left', 'first_page', '⇠', 'ไปหน้าคอร์ด|⌥←') + BI('edge-right', 'last_page', '⇢', 'ไปท้ายคอร์ด|⌥→') : '')],
  nudge: ['arrow_forward', '▸', 'ขยับคอร์ด', () => !sel && cur.row === 'chord', () => BI('pull', 'arrow_back', '◂', 'ดึงคอร์ดไปซ้าย 1 ช่อง|Backspace') + BI('push', 'arrow_forward', '▸', 'ดันคอร์ดไปขวา 1 ช่อง|Space') +
    BI('line-left', 'keyboard_double_arrow_left', '⇤', 'ขยับคอร์ดทั้งบรรทัดไปซ้าย') + BI('line-right', 'keyboard_double_arrow_right', '⇥', 'ขยับคอร์ดทั้งบรรทัดไปขวา')],
  line: ['keyboard_return', '↵', 'บรรทัด', () => !sel && cur.row !== 'chord', () => BI('newline', 'keyboard_return', '↵', 'ขึ้นบรรทัดใหม่|Enter') + BI('newpair', 'add_row_below', '＋', 'แทรกคู่บรรทัดว่างด้านล่าง') + BI('bksp', 'backspace', '⌫', 'ลบถอยหลัง|Backspace')],
  seltp: ['unfold_more', '♯', 'Transpose ส่วนที่คลุม', () => sel && !sel.chordTok, () => BI('sel-tp-', 'remove', '−', 'Transpose ส่วนที่คลุม ลงครึ่งเสียง') + BI('sel-tp+', 'add', '+', 'Transpose ส่วนที่คลุม ขึ้นครึ่งเสียง') + BB('sel-enh', '♯↔♭', 'สลับ # / b ในส่วนที่คลุม', 'mono')],
};
let railFly = null;
function renderRail() {
  $('#r-tools').innerHTML = Object.entries(RAIL_GROUPS).map(([k, g]) => `<button class="rb${railFly === k ? ' on' : ''}" data-keep data-rgrp="${k}" data-tip="${esc(g[2])}"${g[3]() ? '' : ' disabled'}>${I(g[0], g[1])}</button>`).join('') +
    `<button class="rb" data-keep data-act="dedupe" data-tip="ลบคอร์ดซ้ำที่ติดกัน และ |  ทั้งเพลง|เฉพาะท่อนที่มีเนื้อร้อง · ท่อนที่ไม่มีเนื้อร้องไม่แตะ"><b class="rtx">C C</b></button>`;
  const f = $('#p-rfly');
  if (railFly && !f.hidden && RAIL_GROUPS[railFly][3]()) f.innerHTML = RAIL_GROUPS[railFly][4]();
  else if (railFly) { f.hidden = true; railFly = null; renderRail(); }
}
$('#r-tools').addEventListener('click', e => {
  const b = e.target.closest('[data-rgrp]'); if (!b) return;
  const f = $('#p-rfly'), k = b.dataset.rgrp, was = railFly === k && !f.hidden;
  closeAllPops(); railFly = null;
  if (!was) { railFly = k; f.innerHTML = RAIL_GROUPS[k][4](); f.hidden = false; const r = b.getBoundingClientRect(); f.style.left = r.right + 8 + 'px'; f.style.top = Math.min(r.top, innerHeight - f.offsetHeight - 8) + 'px'; }
  renderRail();
});
new MutationObserver(() => { if (railFly && $('#p-rfly').hidden) { railFly = null; renderRail(); } }).observe($('#p-rfly'), { attributes: true, attributeFilter: ['hidden'] });
/** ลบคอร์ดซ้ำ: in every section that has lyrics, a chord equal to the one before it (same section, across lines) goes, and so does every "|" */
function dedupeChords() {
  let n = 0;
  const next = song.sections.map(s => {
    if (!s.lines.some(l => l.lyrics.trim())) return null;
    let prev = null;
    return s.lines.map(l => [...l.chords].sort((a, b) => a.col - b.col).filter(t => {
      if (t.text === '|') { n++; return false; }
      if (!isChordName(t.text)) return true;
      if (t.text === prev) { n++; return false; }
      prev = t.text; return true;
    }));
  });
  if (!n) return toast('ไม่มีคอร์ดซ้ำหรือ | ให้ลบ');
  edit('dedupe', () => song.sections.forEach((s, si) => next[si] && s.lines.forEach((l, li) => { l.chords = next[si][li]; normalizeChords(l.chords); })), false);
  toast(`ลบคอร์ดซ้ำและ | แล้ว ${n} ตัว`);
}
/* chips: tap = jump, long-press + drag = reorder */
let chipPress = null;
bbEl.addEventListener('pointerdown', e => {
  const c = e.target.closest('[data-chip]'); if (!c) return;
  const si = +c.dataset.chip;
  chipPress = { si, x: e.clientX, y: e.clientY, timer: setTimeout(() => { if (chipPress) { chipPress.long = true; sectionDragStart(e, si, 'chip'); navigator.vibrate && navigator.vibrate(15); } }, 380) };
});
bbEl.addEventListener('pointermove', e => { if (chipPress && !chipPress.long && Math.hypot(e.clientX - chipPress.x, e.clientY - chipPress.y) > 8) { clearTimeout(chipPress.timer); chipPress = null; } });
bbEl.addEventListener('pointerup', e => { if (!chipPress) return; clearTimeout(chipPress.timer); if (!chipPress.long) jumpToSection(chipPress.si); chipPress = null; });

/* =====================================================================
   ACTIONS
   ===================================================================== */
const ACTIONS = {
  dedupe: dedupeChords,
  custom: () => openChordModal(), bar: () => insertChord('|'),
  free: async () => { const s = cur.s, l = cur.l, row = cur.row, col = cur.col; const v = await ask('ข้อความบนบรรทัดคอร์ด', 'เช่น N.C. · Riff · ↑Key', ''); if (!v) return; Object.assign(cur, { s, l, row, col }); insertChord(v); },
  times: async () => { const s = cur.s, l = cur.l, row = cur.row, col = cur.col; const v = await ask('เล่นซ้ำกี่ครั้ง?', 'เช่น 2', '2', 'numeric'); if (v == null) return; const n = parseInt(String(v).replace(/[^\d]/g, ''), 10); if (!n) return toast('ใส่จำนวนเป็นตัวเลข', true); Object.assign(cur, { s, l, row, col }); insertChord(`(${n} times)`); },
  'del-chord': deleteChordAtCaret, left: () => moveH(-1), right: () => moveH(1),
  pull: () => chordMoveBtn(-1), push: () => chordMoveBtn(1), 'line-left': () => shiftLine(-1), 'line-right': () => shiftLine(1),
  'edge-left': () => chordEdgeJump(-1), 'edge-right': () => chordEdgeJump(1),
  newline: () => doEnter(), newpair: insertEmptyPairBelow, bksp: doBackspace,
  paste: () => pasteClip(),
  hue: b => applyHue(b.dataset.hue || ''), 'sel-copy': () => copySel(), 'sel-cut': () => cutSel(), 'sel-del': deleteSel, 'sel-cancel': clearSel,
  'sel-tp-': () => transposeSel(-1), 'sel-tp+': () => transposeSel(1), 'sel-enh': enharmonicSel,
  'addsec-pop': (b) => openSecName(b, null),
  savefile: () => { closeAllPops(); saveSong(); }, 'folder-setup': () => { closeAllPops(); setupFolder(true); },
  new: () => { closeAllPops(); closeModal('m-lib'); save(); openModal('m-new'); },
  'new-blank': () => { closeModal('m-new'); newSong(); go('edit'); },
  'new-import': () => { closeModal('m-new'); openImport('', true); },
  'new-lsh': () => { closeModal('m-new'); lshFindOpen(); },
  library: () => { closeAllPops(); openLibrary(); }, open: () => { closeAllPops(); openFile(); },
  find: () => { closeAllPops(); openFind(); }, help: () => { closeAllPops(); openModal('m-help'); },
  'key-none': () => keyTarget == null ? setKey('') : setSectionKey(keyTarget, ''),
  'key-guess': () => { const k = keyTarget == null ? guessKeySong(song) : guessKey(song.sections[keyTarget].lines); if (!k) return toast('ยังไม่มีคอร์ดให้เดา'); keyTarget == null ? setKey(k) : setSectionKey(keyTarget, k); toast('คีย์ที่น่าจะเป็น: ' + k); },
  'tp-': () => { ui.transpose = ((ui.transpose - 1 + 17) % 12) - 5; renderPreviewNow(); scheduleSave(); },
  'tp+': () => { ui.transpose = ((ui.transpose + 1 + 17) % 12) - 5; renderPreviewNow(); scheduleSave(); },
  'tp-reset': () => { ui.transpose = 0; renderPreviewNow(); scheduleSave(); },
  'tp-apply': () => applyTranspose(ui.transpose),
  copy: copyChordPro, 'export-txt': () => { closeAllPops(); exportTxt(); }, 'export-img': () => { closeAllPops(); openImgExport(); },
  print: () => { closeAllPops(); doPrint(); },
  'pfs-': () => { ui.pfs = clamp(ui.pfs - 1, 12, 40); applyFonts(false); renderPreviewNow(); scheduleSave(); if (!$('#m-img').hidden) updateImgPreview(); }, 'pfs+': () => { ui.pfs = clamp(ui.pfs + 1, 12, 40); applyFonts(false); renderPreviewNow(); scheduleSave(); if (!$('#m-img').hidden) updateImgPreview(); }
};
document.addEventListener('mousedown', e => { if (e.target.closest('[data-keep]')) e.preventDefault(); });
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act]'); if (a && ACTIONS[a.dataset.act]) { ACTIONS[a.dataset.act](a); return; }
  const c = e.target.closest('[data-chord]'); if (c) { insertChord(c.dataset.chord); return; }
  const ad = e.target.closest('[data-addsec]'); if (ad) { closeAllPops(); addSection(ad.dataset.addsec); return; }
  const cp = e.target.closest('[data-copysec]'); if (cp) { const at = snCtx ? snCtx.at : null; closeAllPops(); snCtx = null; copySectionToEnd(+cp.dataset.copysec, at); return; }
  const v = e.target.closest('[data-view]'); if (v) { ui.view = v.dataset.view; renderPreviewNow(); scheduleSave(); return; }
  const pm = e.target.closest('[data-pmode]'); if (pm) { ui.compact = pm.dataset.pmode === 'compact'; renderPreviewNow(); scheduleSave(); return; }
  const lb = e.target.closest('[data-lbl]'); if (lb) { const s = song.sections[+lb.dataset.lbl]; pushHistory('label'); s.showLabel = !labelShown(s); if (s.showLabel === labelDefault(s)) s.showLabel = null; schedulePreview(); scheduleSave(); return; }
  const ind = e.target.closest('[data-ind]'); if (ind) { const [si, d] = ind.dataset.ind.split(':'); const s = song.sections[+si]; setIndent(+si, d === 'r' ? null : sectionIndent(s) + (+d)); return; }
  const cl = e.target.closest('[data-close]'); if (cl) closeModal(cl.closest('.modal').id);
});
function toggleSelLines() { ui.selLines = !ui.selLines; if (ui.selLines) ui.move = false; sel = null; renderTop(); renderEditor(false); renderBar(); renderStatus(); toast(ui.selLines ? 'เลือกทั้งบรรทัด: เปิด (⌥1)' : 'เลือกทั้งบรรทัด: ปิด (⌥1)'); focusInput(); }
$('#r-sel').addEventListener('click', toggleSelLines);
function toggleMove() { ui.move = !ui.move; if (ui.move) ui.selLines = false; sel = null; renderTop(); renderEditor(false); renderBar(); toast(ui.move ? 'ย้ายคอร์ด: เปิด — ลากคอร์ดไปวางที่พยางค์ใหม่ (⌥2)' : 'ย้ายคอร์ด: ปิด (⌥2)'); focusInput(); }
$('#r-move').addEventListener('click', toggleMove);
$('#r-undo').addEventListener('click', undo); $('#r-redo').addEventListener('click', redo);
$('#b-prev').addEventListener('click', () => { ui.preview = !ui.preview; renderTop(); renderPreviewNow(); scheduleSave(); });
$('#b-pvclose').addEventListener('click', () => { ui.preview = false; renderTop(); scheduleSave(); });
/* =====================================================================
   POPOVERS
   ===================================================================== */
function closeAllPops() { $$('.pop').forEach(p => p.hidden = true); }
function openPop(id, anchor, alignRight) {
  const p = $('#' + id), was = !p.hidden; closeAllPops(); if (was) return;
  p.hidden = false; const r = anchor.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  let x = alignRight ? r.right - w : r.left; x = clamp(x, 8, innerWidth - w - 8);
  let y = r.bottom + 6; if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  p.style.left = x + 'px'; p.style.top = y + 'px';
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('.pop') && !e.target.closest('#b-logo,#b-libmenu,#b-key,#b-adv,#b-pvmore,#b-vwmore,#b-vwkey,[data-act="addsec-pop"],[data-rgrp],[data-sname],[data-skey],[data-gap]')) closeAllPops(); });
$('#b-logo').addEventListener('click', goBack);
$('#b-pvmore').addEventListener('click', e => { harmTogUI(); openPop('p-pvmore', e.currentTarget, true); });
/** ซ่อน/แสดงไลน์ประสาน menu items: only for a song whose tabs have a harmony line */
function harmTogUI() {
  const has = song.sections.some(x => (x.tabs || []).some(b => b.harm));
  $$('.harm-tog').forEach(m => { m.classList.toggle('hide', !has); m.querySelector('.t').textContent = ui.noHarm ? 'แสดงไลน์ประสาน' : 'ซ่อนไลน์ประสาน'; m.querySelector('.ms').textContent = ui.noHarm ? 'visibility' : 'visibility_off'; });
}
$('#b-vwmore').addEventListener('click', e => openPop('p-vwmore', e.currentTarget, true));
$('#b-vwkey').addEventListener('click', e => openPop('p-vwkey', e.currentTarget, true));
let keyTarget = null;      // null = song key · number = section index (key change for that section)
$('#b-key').addEventListener('click', e => { keyTarget = null; renderKeyPop(); openPop('p-key', e.currentTarget); });
function openSectionKey(btn, si) { const was = !$('#p-key').hidden && keyTarget === si; keyTarget = si; renderKeyPop(); $('#p-key').hidden = true; if (!was) openPop('p-key', btn, true); }
$('#b-adv').addEventListener('click', e => { renderAdv(); openPop('p-adv', e.currentTarget); });
function renderKeyPop() {
  const kk = keyTarget == null ? song.key : secKey(song, keyTarget), k = kk ? parseKey(kk) : null;
  const names = displayNames(song);
  $('#pk-head').textContent = keyTarget == null ? '' : 'คีย์ของท่อน ' + (names[keyTarget] || 'ไม่ระบุท่อน') + (song.sections[keyTarget].key ? '' : ' (ตามคีย์เพลง' + (song.key ? ' ' + song.key : '') + ')');
  $('#pk-none').textContent = keyTarget == null ? 'ไม่ระบุคีย์' : 'ใช้คีย์ของเพลง';
  $('#kg-maj').innerHTML = KEY_ROOTS.map((n, i) => `<button class="kb${k && !k.minor && k.idx === i ? ' on' : ''}" data-setkey="${n}">${n}</button>`).join('');
  $('#kg-min').innerHTML = MINOR_NAME.map((n, i) => `<button class="kb${k && k.minor && k.idx === i ? ' on' : ''}" data-setkey="${n}m">${n}m</button>`).join('');
}
$('#p-key').addEventListener('click', e => { const b = e.target.closest('[data-setkey]'); if (b) keyTarget == null ? setKey(b.dataset.setkey) : setSectionKey(keyTarget, b.dataset.setkey); });
const keyDelta = (from, to) => { const d = ((parseKey(to).idx - parseKey(from).idx) % 12 + 12) % 12; return d > 6 ? d - 12 : d; };
const transposeSection = (s, n, key) => { const fl = key ? useFlats(key) : n < 0; s.lines.forEach(l => { l.chords.forEach(t => t.text = transposeChord(t.text, n, fl)); normalizeChords(l.chords); }); if (n && s.tabs) s.tabs = s.tabs.map(b => FFTab.transposeBlock(b, n, song.meta.tuning, c => transposeChord(c, n, fl)).block); };
/** key change for one section — asks whether to transpose that section's chords too */
function setSectionKey(si, nk) {
  closeAllPops();
  const s = song.sections[si], names = displayNames(song), old = secKey(song, si), target = nk || song.key || '';
  const hasChords = s.lines.some(l => l.chords.some(t => CHORD_RE.test(t.text)));
  let n = 0;
  if (old && target && old !== target && hasChords && keyDelta(old, target) &&
      confirm(`เปลี่ยนคีย์ท่อน ${names[si] || 'ไม่ระบุท่อน'}: ${old} → ${target}\nต้องการ Transpose คอร์ดในท่อนนี้ตามไปด้วยไหม?\n(ตกลง = Transpose · ยกเลิก = เปลี่ยนแค่คีย์)`)) n = keyDelta(old, target);
  edit('meta', () => { if (n) transposeSection(s, n, target); s.key = target === (song.key || '') ? '' : target; });
  hist.lastKind = null;
  toast(s.key ? `ท่อน ${names[si] || 'ไม่ระบุท่อน'} เปลี่ยนเป็นคีย์ ${s.key}` + (n ? ' (Transpose คอร์ดแล้ว)' : '') : 'ท่อนนี้ใช้คีย์ของเพลง');
}
function setKey(nk) {
  closeAllPops();
  const old = song.key, hasChords = song.sections.some(s => s.lines.some(l => l.chords.some(t => CHORD_RE.test(t.text))));
  let n = 0;
  if (old && nk && old !== nk && hasChords) {
    const d = ((parseKey(nk).idx - parseKey(old).idx) % 12 + 12) % 12;
    if (d && confirm(`เปลี่ยนคีย์ ${old} → ${nk}\nต้องการ Transpose คอร์ดทั้งเพลงตามไปด้วยไหม?\n(ตกลง = Transpose · ยกเลิก = เปลี่ยนแค่คีย์)`)) n = d > 6 ? d - 12 : d;
  }
  edit('meta', () => {
    if (n) song.sections.forEach(s => { if (s.key) s.key = transposeKey(s.key, n); transposeSection(s, n, s.key || nk); });
    song.key = nk;
    song.sections.forEach(s => { if (s.key === nk) s.key = ''; });
  });
  hist.lastKind = null;
}
function applyTranspose(n) {
  if (!n) return;
  const nk = song.key ? transposeKey(song.key, n) : '', fl = nk ? useFlats(nk) : n < 0;
  edit('transpose', () => { song.sections.forEach(s => { if (s.key) s.key = transposeKey(s.key, n); transposeSection(s, n, s.key || nk || (fl ? 'F' : 'C')); }); song.key = nk; });
  ui.transpose = 0; renderPreviewNow(); toast(nk ? 'เปลี่ยนคีย์เพลงเป็น ' + nk + ' แล้ว' : 'Transpose คอร์ดทั้งเพลงแล้ว');
}
function renderAdv() {
  const m = song.meta;
  $('#a-time').value = m.time || ''; $('#a-tempo').value = m.tempo || '';
  $('#a-capo').innerHTML = '<option value="">ไม่ใช้</option>' + Array.from({ length: 11 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  $('#a-capo').value = m.capo || '';
  $('#a-tune').value = m.tuning ? FFTab.tuningName(m.tuning) : '';
}
const setMeta = (k, v) => { pushHistory('meta'); song.meta[k] = v; schedulePreview(); scheduleSave(); };
$('#a-time').addEventListener('input', e => setMeta('time', e.target.value.trim()));
$('#a-tempo').addEventListener('input', e => setMeta('tempo', e.target.value.trim()));
$('#a-capo').addEventListener('change', e => setMeta('capo', e.target.value));
$('#a-tune').addEventListener('change', e => { setMeta('tuning', e.target.value); renderAdv(); });
$('#t-title').addEventListener('input', e => { pushHistory('meta'); song.title = e.target.value; schedulePreview(); scheduleSave(); document.title = (song.title || 'FretFlow'); });
$('#t-artist').addEventListener('input', e => { pushHistory('meta'); song.artist = e.target.value; schedulePreview(); scheduleSave(); });
['#t-title', '#t-artist'].forEach(s => $(s).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); focusInput(); } }));

/* =====================================================================
   PREVIEW
   ===================================================================== */
let pvPending = false;
function schedulePreview() { if (pvPending) return; pvPending = true; requestAnimationFrame(() => { pvPending = false; renderPreviewNow(); }); }
function renderPreviewNow() {
  renderView();
  const n = ui.transpose, tk = song.key ? transposeKey(song.key, n) : '';
  $('#tp-key').textContent = n ? `${tk || 'คีย์'} (${n > 0 ? '+' : ''}${n})` : (song.key ? 'Key ' + song.key : 'Transpose');
  $('#tp-apply').classList.toggle('hide', !n); $('#tp-reset').classList.toggle('hide', !n);
  $$('#seg-view button').forEach(b => b.classList.toggle('on', b.dataset.view === ui.view));
  $$('#seg-mode button').forEach(b => b.classList.toggle('on', (b.dataset.pmode === 'compact') === ui.compact));
  $('#seg-mode').classList.toggle('hide', ui.view === 'raw');
  if (!ui.preview) return;
  applySongFonts();
  pvEl.innerHTML = ui.view === 'raw' ? `<pre class="raw">${highlightRaw(compileSong(song, n))}</pre>` : buildPreview(n, pvEl.clientWidth - (narrow() ? 28 : 52));
}
function metaLine(opts) {
  const m = song.meta, parts = [];
  if (opts.capo && +m.capo) parts.push('Capo ' + (+m.capo));
  if (opts.tune && m.tuning) parts.push(m.tuning);
  return parts.join(' · ');
}
/** full = width for tabs that ignore page margins / section indent (view page: edge to edge) */
function buildPreview(n, width, full) {
  const pm = previewModel(song, n, ui.compact);
  let h = '<div class="pv">';
  if (song.title || song.artist) h += `<div class="pv-head">${song.title ? `<div class="pv-title">${esc(song.title)}</div>` : ''}${song.artist ? `<div class="pv-artist">${esc(song.artist)}</div>` : ''}</div><hr class="pv-rule">`;
  const ml = metaLine({ capo: true, tune: true }); if (ml) h += `<div class="pv-meta">${esc(ml)}</div>`;
  for (const it of pm.items) {
    if (it.kind === 'repeat') { h += `<div class="pv-rep">${esc(it.text)}</div>`; continue; }
    const col = GROUP_COLOR[it.group];
    const eye = ui.compact && it.name ? `<button data-lbl="${it.index}" class="${it.labelOn ? '' : 'off'}" data-tip="${it.labelOn ? 'ซ่อนป้ายชื่อท่อน' : 'แสดงป้ายชื่อท่อน'}|เฉพาะแบบย่อ">${I(it.labelOn ? 'visibility' : 'visibility_off', it.labelOn ? '👁' : '◌')}</button>` : '';
    h += `<div class="pv-sec" style="--lv:${it.indent};--gc:${col}"><div class="pv-ctl">${eye}<button data-ind="${it.index}:-1" data-tip="เยื้องน้อยลง">${I('format_indent_decrease', '◂')}</button><button data-ind="${it.index}:1" data-tip="เยื้องมากขึ้น">${I('format_indent_increase', '▸')}</button><button data-ind="${it.index}:r" data-tip="กลับค่าเริ่มต้น">${I('restart_alt', '↺')}</button></div>`;
    if (it.keyChange) h += `<div><span class="pv-key">Key ${esc(it.keyChange)}</span></div>`;
    if (it.label === 'above') h += `<div><span class="pv-badge">${esc(it.name)}</span></div>`;
    const tg = tabGroups(it, tabPieces(it.tabs, b => tabLayout(b, n, Math.max(230, full ? full : (width || 600) - it.indent * ui.pfs * 2.65), tabScale(), false), it.nLines));
    const vt = list => list.map(p => vtabPieceHTML(it, p)).join('');
    h += vt(tg.before);
    const ps = { d: 0 };   // "(" still open from an earlier line of this section
    it.lines.forEach((ln, k) => {
      if (k) h += vt(tg.after[k - 1]);
      const pre = (k === 0 && it.label === 'inline' ? `<span class="pv-badge inl">${esc(it.name)}</span>` : '') + (k === 0 && it.star ? `<span class="pv-star">${it.star}</span>` : '');
      if (ln.plain) { h += `<div class="pl"><span class="ck"><span class="ly">${pre}${lyrHTML(ln.chunks[0].text, 0, ln.hue, ps) || '&nbsp;'}</span></span></div>`; return; }
      h += `<div class="pl${ln.chordOnly ? ' conly' : ''}">`;
      if (pre) h += ln.chordOnly ? `<span class="ck"><span class="ch">${pre}</span></span>` : `<span class="ck"><span class="ch">&nbsp;</span><span class="ly">${pre}</span></span>`;
      ln.chunks.forEach(c => {
        h += `<span class="ck"${c.extra > 0 ? ` style="min-width:${(c.extra * 0.55).toFixed(2)}em"` : ''}><span class="ch">${c.chords.length ? c.chords.map(x => `<span class="${isChordName(x) || isBar(x) || /^\(\d+ times\)$/.test(x) ? '' : 'tx'}">${esc(x)}</span>`).join(' ') : '&nbsp;'}</span><span class="ly">${c.text ? lyrHTML(c.text, c.g0, ln.hue, ps) : '&nbsp;'}</span></span>`;
      });
      h += '</div>';
    });
    if (!it.lines.length && it.label === 'inline') h += `<div><span class="pv-badge">${esc(it.name)}</span></div>`;
    if (it.lines.length) h += vt(tg.after[it.lines.length - 1]);
    h += vt(tg.end) + '</div>';
  }
  return h + '</div>';
}
pvEl.addEventListener('pointerdown', e => { const s = e.target.closest('.pv-sec'); $$('.pv-sec.touched', pvEl).forEach(x => x !== s && x.classList.remove('touched')); if (s && e.pointerType !== 'mouse') s.classList.add('touched'); });
/* ---- tabs (view / preview / editor / PNG) ---- */
const tabScale = () => ui.pfs / 18;
const tabChordFn = n => c => transposeChord(c, n, song.key ? useFlats(transposeKey(song.key, n)) : n < 0);
function tabLayout(block, n, width, scale, phrases) {
  if (ui.noHarm && block.harm) block = { ...block, harm: null };   // ซ่อนไลน์ประสาน: view, preview, PNG and print
  const r = FFTab.transposeBlock(block, n, song.meta.tuning, tabChordFn(n)), o = { width, scale, time: song.meta.time, phrases, warn: r.warn };
  let L = FFTabView.layout(r.block, o);
  if (!n) return L;
  // tab lines the user moved up a string set in this key (block.lift[n] = first bar of each line)
  // shortcut: a line is known by its first bar, so it changes if the bars per line change; upgrade to bar ranges if that bites
  const lift = (block.lift && block.lift[n]) || [], range = sy => Array.from({ length: sy.n }, (_, i) => sy.first + i);
  const on = L.systems.filter(sy => lift.includes(sy.first));
  if (on.length) { FFTab.liftBars(r.block, new Set(on.flatMap(range)), song.meta.tuning); L = FFTabView.layout(r.block, o); }
  const open0 = sy => [r.block, r.block.harm].some(v => v && range(sy).some(bi => v.bars[bi] && v.bars[bi].beats.some(bt => bt.notes.some(x => !x.dead && x.f === 0))));
  L.lift = L.systems.map(sy => ({ first: sy.first, on: lift.includes(sy.first), open: open0(sy) }));
  return L;
}
/** tab pieces of a preview item by where they go: before the first shown line, after shown line k (up to the next shown line), at the end */
function tabGroups(it, pcs) {
  const src = it.lines.map(l => l.src), g = { before: [], after: it.lines.map(() => []), end: [] };
  for (const p of pcs) {
    if (p.pos === Infinity || !src.length) { g.end.push(p); continue; }
    let k = -1; src.forEach((s0, j) => { if (s0 <= p.pos) k = j; });
    (k < 0 ? g.before : g.after[k]).push(p);
  }
  return g;
}
/** read-only tab piece (view / preview), transposed; the header (collapse / expand) comes with the first system */
function vtabPieceHTML(it, p) {
  const b = p.b, si = it.index, many = it.tabs.length > 1;
  const head = p.head ? `<button class="tabtog" data-tabtog="${si}:${b.id}" data-tip="${b.collapsed ? 'แสดงแทป' : 'ย่อแทป'}">${I(b.collapsed ? 'expand_more' : 'expand_less', b.collapsed ? '▸' : '▾')}<span>TAB${many ? ' ' + (p.k + 1) : ''}</span></button>` : '';
  // a line with open strings after transposing gets a button to move it up a string set (on = already moved, tap to undo)
  const lifts = p.L && p.L.lift ? p.L.lift.slice(p.i0, p.i1 + 1).map((x, j) => { const sy = p.L.systems[p.i0 + j];
    return x.on || x.open ? `<button class="tlift${x.on ? ' on' : ''}" data-tablift="${si}:${b.id}:${x.first}" style="top:${Math.round(sy.stT - 13)}px" data-tip="${x.on ? 'กลับไปใช้สายเปล่า' : 'ขยับขึ้นยกชุด'}|${x.on ? '' : 'ไม่ใช้สายเปล่าในบรรทัดนี้ · จำไว้กับคีย์นี้'}">${x.on ? '↺ สายเปล่า' : '↑ ยกชุด'}</button>` : ''; }).join('') : '';
  return `<div class="tabblk${b.collapsed ? ' shut' : ''}${p.head ? '' : ' cont'}">${head}${p.L ? `<div class="tabwrap">${tsliceHTML(p, `<div class="tlift-box">${FFTabView.toSVG(p.L)}${lifts}</div>`)}</div>` : ''}</div>`;
}
const LINE_BTN_W = 34;
const etabLayout = b => FFTabView.layout(b, { width: Math.max(300, Math.min(1100, edscroll.clientWidth - 70)) - LINE_BTN_W, scale: 1, time: song.meta.time, phrases: true });
/** the beat / string under a tap on an edit-page tab, so the editor opens there */
function tabTapAt(b, wrap, e) {
  if (!wrap.isConnected) wrap = linesEl.querySelector(`.tabwrap[data-tabedit="${wrap.dataset.tabedit}"]`) || wrap;   // the editor may have re-rendered on this click
  const svg = wrap.querySelector('svg'); if (!svg || !e.clientX) return null;
  const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const h = etabLayout(b).hits.find(q => x >= q.x0 && x < q.x1 && y >= q.top && y < q.bottom);
  return h && { id: h.id, v: h.v || 0, s: clamp(Math.round((y - h.stT) / h.G) + 1, 1, 6) };
}
/** after a tab change: the page stays put, only nudged so that tab block is on screen */
function showTab(id) {
  const el = linesEl.querySelector(`.etab[data-etab="${id}"]`); if (!el) return;
  const r = el.getBoundingClientRect(), v = edscroll.getBoundingClientRect();
  if (r.bottom < v.top + 40 || r.top > v.bottom - 40) el.scrollIntoView({ block: 'nearest' });
}
/** tab svg plus a + / − pair at the end of every system (bars on that line); edit = tapping the tab opens the editor */
function tabSheetHTML(si, b, L, edit) {
  const k = si + ':' + b.id, last = L.systems.length - 1;
  const btns = L.systems.map((sy, li) => `<span class="tabline" style="left:${Math.round(sy.x1 + 6)}px;top:${Math.round((sy.stT + sy.stB) / 2)}px"><button data-tabline="${k}:${li}:1" data-tip="เพิ่มห้องในบรรทัดนี้"${li === last ? ' disabled' : ''}>+</button><button data-tabline="${k}:${li}:-1" data-tip="ลดห้องในบรรทัดนี้"${sy.n <= 1 ? ' disabled' : ''}>−</button></span>`).join('');
  return `<div class="tabwrap"${edit ? ` data-tabedit="${k}"` : ''}><div class="tabsheet" style="width:${L.width + LINE_BTN_W}px">${FFTabView.toSVG(L)}${btns}</div></div>`;
}
function setLineBars(si, id, li, d) {
  const b = findTab(si, id); if (!b) return;
  const nl = FFTabView.shiftLine(b, li, d); if (!nl) return;
  b.lines = nl; scheduleSave(); renderEditor(false); renderPreviewNow();
}
function findTab(si, id) { const s = song.sections[si]; return s && (s.tabs || []).find(b => b.id === id); }
function toggleTab(si, id) { const b = findTab(si, id); if (!b) return; b.collapsed = !b.collapsed; scheduleSave(); renderEditor(false); renderPreviewNow(); if (window.FFView) FFView.refresh(); }
function allTabsCollapsed(v) { song.sections.forEach(s => (s.tabs || []).forEach(b => { b.collapsed = v; })); scheduleSave(); renderEditor(false); renderPreviewNow(); }
function openTabEditor(si, id, opt = {}) {
  const s = song.sections[si]; if (!s) return;
  const blk = id ? findTab(si, id) : opt.block || FFTab.mkBlock(); if (!blk) return;
  ta.blur(); closeAllPops();
  FFTabEditor.open(blk, { tuning: song.meta.tuning, time: song.meta.time, tempo: song.meta.tempo, capo: song.meta.capo, text: opt.text, at: opt.at, title: 'แทป · ' + (displayNames(song)[si] || 'ไม่ระบุท่อน'),
    onDone: nb => { edit('tab', () => { const t = s.tabs || (s.tabs = []); const k = t.findIndex(b => b.id === nb.id); if (k >= 0) t[k] = nb; else t.push(nb); }, false); showTab(nb.id); } });
}
function addTabBlock(si, blk) { edit('tab', () => { const s = song.sections[si]; (s.tabs || (s.tabs = [])).push(blk); s.collapsed = false; }, false); showTab(blk.id); }
function deleteTab(si, id) { if (!confirm('ลบแทปบล็อกนี้?')) return; edit('tab', () => { const s = song.sections[si]; s.tabs = (s.tabs || []).filter(b => b.id !== id); }, false); }
function highlightRaw(src) {
  return src.split('\n').map(l => {
    const t = l.trim();
    if (DIR_RE.test(t)) { const { name } = dirInfo(t); return `<span class="${['title', 't', 'artist', 'key', 'capo', 'tempo', 'time'].includes(name) ? 'r-meta' : 'r-dir'}">${esc(l)}</span>`; }
    return esc(l).replace(/\[([^\]]*)\]/g, '<span class="r-ch">[$1]</span>');
  }).join('\n');
}

/* =====================================================================
   EXPORT: copy / txt / print / PNG
   ===================================================================== */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (_) {} t.remove(); return ok; }
}
async function copyChordPro() { const ok = await copyText(compileSong(song, ui.transpose)); ok ? toast('คัดลอก ChordPro แล้ว' + (ui.transpose ? ' (คีย์ที่ Transpose)' : '')) : toast('คัดลอกไม่สำเร็จ', true); }
const fileBase = () => ([song.title || 'ไม่มีชื่อเพลง', song.artist].filter(Boolean).join(' ')).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 100) || 'ไม่มีชื่อเพลง';
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); }
function exportTxt() { download(new Blob([compileSong(song, ui.transpose)], { type: 'text/plain;charset=utf-8' }), fileBase() + '.txt'); toast('ดาวน์โหลด ' + fileBase() + '.txt'); }
function doPrint() { const pv = ui.preview, v = ui.view; ui.preview = true; ui.view = 'rendered'; renderTop(); renderPreviewNow(); setTimeout(() => { window.print(); ui.preview = pv; ui.view = v; renderTop(); renderPreviewNow(); }, 60); }

/* ---- PNG renderer (canvas) — same model as the Rendered preview ---- */
const IMG_W = 1032, IMG_PAGE = 1376, IMG_MAXPX = 16_700_000;
function imgOpts() {
  return { title: $('#x-title').checked, capo: $('#x-capo').checked, tune: $('#x-tune').checked,
    wm: $('#x-wm').checked && $('#wm-text').value.trim(), wmText: $('#wm-text').value.trim(), wmColor: $('#wm-color').value,
    wmWeight: $('#wm-weight').value, wmOp: +$('#wm-op').value / 100, wmSize: +$('#wm-size').value };
}
function renderSongImage(opts) {
  const FS = Math.round(22 * ui.pfs / 18), CH = FS * 1.2, LY = FS * 1.5, IND = FS * 2.65, M = 56, W = IMG_W, inner = W - M * 2;
  const LF = songFontStack(false), CF = songFontStack(true);
  const font = (w, s, chord) => `${w} ${s}px ${chord ? CF : LF}`;
  const pm = previewModel(song, ui.transpose, ui.compact);
  const mctx = document.createElement('canvas').getContext('2d');
  const tw = (t, f) => { mctx.font = f; return mctx.measureText(t).width; };
  const ops = []; let y = M;
  if (opts.title && (song.title || song.artist)) {
    if (song.title) { ops.push({ t: 'text', s: song.title, x: W / 2, y: y + 46, f: font(700, 46), al: 'center' }); y += 62; }
    if (song.artist) { ops.push({ t: 'text', s: song.artist, x: W / 2, y: y + 26, f: font(600, 26), al: 'center' }); y += 40; }
    y += 6; ops.push({ t: 'rule', y }); y += 22;
  }
  const ml = metaLine(opts);
  if (ml) { ops.push({ t: 'text', s: ml, x: M, y: y + 20, f: font(700, 20) }); y += 36; }
  const fC = font(700, FS - 1, true), fL = font(700, FS), fB = font(600, Math.max(12, FS - 6));
  for (const it of pm.items) {
    if (it.kind === 'repeat') { ops.push({ t: 'text', s: it.text, x: M, y: y + LY * 0.8, f: fL }); y += LY + FS * 0.8; continue; }
    const x0 = M + it.indent * IND, maxX = M + inner;
    if (it.keyChange) { const s = 'Key ' + it.keyChange, bw = tw(s, fB) + 20; ops.push({ t: 'kbadge', s, x: x0, y: y + 2, w: bw, h: FS + 4, f: fB }); y += FS + 12; }
    if (it.label === 'above') { const bw = tw(it.name, fB) + 20; ops.push({ t: 'badge', s: it.name, x: x0, y: y + 2, w: bw, h: FS + 4, c: GROUP_COLOR[it.group], f: fB }); y += FS + 12; }
    if (!it.lines.length && it.label === 'inline') { const bw = tw(it.name, fB) + 20; ops.push({ t: 'badge', s: it.name, x: x0, y: y + 2, w: bw, h: FS + 4, c: GROUP_COLOR[it.group], f: fB }); y += FS + 12; }
    const tg = tabGroups(it, tabPieces(it.tabs, tb => tabLayout(tb, ui.transpose, maxX - x0, FS / 22 * 1.15, false), it.nLines));
    const putTabs = list => { for (const p of list) { if (!p.L) continue; y += 6; ops.push({ t: 'tab', L: p.L, x: x0, y: y - p.y0, clip: [y, p.y1 - p.y0] }); y += p.y1 - p.y0; } };
    putTabs(tg.before);
    const ps = { d: 0 };
    it.lines.forEach((ln, k) => {
      if (k) putTabs(tg.after[k - 1]);
      let pre = '', badge = null;
      if (k === 0 && it.label === 'inline') badge = it.name;
      if (k === 0 && it.star) pre = it.star + ' ';
      // build drawable chunks
      const parts = [];
      if (badge) parts.push({ badge, w: tw(badge, fB) + 20 + 10 });
      if (ln.plain) parts.push({ c: '', l: pre + ln.chunks[0].text, seg: [[pre, false, '']].concat(lyrSegs(ln.chunks[0].text, 0, ln.hue, ps)) });
      else { if (pre) parts.push({ c: '', l: pre }); ln.chunks.forEach(c => parts.push({ c: c.chords.join(' '), l: c.text, extra: c.extra, seg: lyrSegs(c.text, c.g0, ln.hue, ps) })); }
      const hasCh = !ln.plain, hasLy = !ln.chordOnly;
      let x = x0, rowTop = y;
      const rowH = (hasCh ? CH : 0) + (hasLy ? LY : 0) || LY;
      const place = [];
      for (const p of parts) {
        const wC = p.c ? tw(p.c, fC) + FS * 0.45 : 0, wL = p.l ? tw(p.l, fL) : 0;
        const w = p.badge ? p.w : Math.max(wC, wL, (p.extra || 0) * FS * 0.55) + (ln.chordOnly && p.c ? FS * 0.6 : 0);
        if (x + w > maxX && x > x0) { y += rowH; x = x0; }
        place.push({ p, x, y }); x += w;
      }
      for (const q of place) {
        const cy = q.y + (hasCh ? CH * 0.82 : 0), ly = q.y + (hasCh ? CH : 0) + LY * 0.78;
        if (q.p.badge) ops.push({ t: 'badge', s: q.p.badge, x: q.x, y: q.y + (hasCh ? CH - FS * 0.95 : 4), w: q.p.w - 10, h: FS + 4, c: GROUP_COLOR[it.group], f: fB });
        if (q.p.c) ops.push({ t: 'text', s: q.p.c, x: q.x, y: cy, f: fC });
        const lyr = yy => { let xx = q.x; for (const [t, itl, hk] of q.p.seg || [[q.p.l, false, '']]) { if (!t) continue; const f = itl ? 'italic ' + fL : fL; ops.push({ t: 'text', s: t, x: xx, y: yy, f, c: hk && HUE_PNG[hk] }); xx += tw(t, f); } };
        if (q.p.l && hasLy) lyr(ly);
        if (q.p.l && !hasLy && !hasCh) lyr(q.y + LY * 0.78);
      }
      y += rowH + 2;
    });
    if (it.lines.length) putTabs(tg.after[it.lines.length - 1]);
    putTabs(tg.end);
    y += FS * 0.9;
  }
  const H = Math.ceil(y + M);
  let scale = 1; if (W * H > IMG_MAXPX) scale = Math.sqrt(IMG_MAXPX / (W * H));
  const cv = document.createElement('canvas'); cv.width = Math.floor(W * scale); cv.height = Math.floor(H * scale);
  const ctx = cv.getContext('2d'); ctx.scale(scale, scale);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); ctx.textBaseline = 'alphabetic';
  for (const o of ops) {
    if (o.t === 'tab') { ctx.save(); ctx.beginPath(); ctx.rect(0, o.clip[0], 1e6, o.clip[1]); ctx.clip(); FFTabView.draw(ctx, o.L, o.x, o.y, { fg: '#111', num: '#111', num2: '#9B1C1C', muted: '#8a8a8a', acc: '#111', bg: '#fff' }); ctx.restore(); continue; }
    if (o.t === 'rule') { ctx.fillStyle = '#333'; ctx.fillRect(M - 16, o.y, W - (M - 16) * 2, 4); continue; }
    if (o.t === 'kbadge') { ctx.strokeStyle = '#b45309'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(o.x, o.y, o.w, o.h, 6) : ctx.rect(o.x, o.y, o.w, o.h); ctx.stroke(); ctx.fillStyle = '#b45309'; ctx.font = o.f; ctx.textAlign = 'left'; ctx.fillText(o.s, o.x + 10, o.y + o.h * 0.78); continue; }
    if (o.t === 'badge') { ctx.fillStyle = o.c; const r = o.h / 2; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(o.x, o.y, o.w, o.h, r) : ctx.rect(o.x, o.y, o.w, o.h); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = o.f; ctx.textAlign = 'left'; ctx.fillText(o.s, o.x + 10, o.y + o.h * 0.78); continue; }
    ctx.fillStyle = o.c || '#111'; ctx.font = o.f; ctx.textAlign = o.al || 'left'; ctx.fillText(o.s, o.x, o.y);
  }
  if (opts.wm) {
    ctx.save(); ctx.globalAlpha = opts.wmOp; ctx.fillStyle = opts.wmColor; ctx.font = `${opts.wmWeight} ${opts.wmSize}px ${LF}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const ys = []; for (let cy = IMG_PAGE / 2; cy < H; cy += IMG_PAGE) ys.push(cy); if (!ys.length) ys.push(H / 2);
    for (const cy of ys) { ctx.save(); ctx.translate(W / 2, cy); ctx.rotate(-Math.PI / 6); ctx.fillText(opts.wmText, 0, 0); ctx.restore(); }
    ctx.restore();
  }
  return { canvas: cv, scaled: scale < 1, H };
}
let imgTimer = null;
function updateImgPreview() {
  clearTimeout(imgTimer);
  imgTimer = setTimeout(async () => {
    await loadSongFonts();
    $('#img-fs').textContent = ui.pfs + ' pt';
    $('#wm-opts').style.opacity = $('#x-wm').checked ? 1 : .45;
    const r = renderSongImage(imgOpts()); const box = $('#img-prev'); box.innerHTML = ''; box.appendChild(r.canvas);
    $('#img-sub').textContent = `${ui.compact ? 'แบบย่อ' : 'แบบเต็ม'} · ${ui.transpose ? 'คีย์ที่ Transpose ในพรีวิว' : (song.key ? 'Key ' + song.key : 'ไม่ระบุคีย์')} · กว้าง ${IMG_W} px สูง ${r.H} px` + (r.scaled ? ' · ภาพยาวมาก จะลดความคมชัดลงอัตโนมัติ' : '');
  }, 60);
}
function openImgExport() {
  $('#x-capo').disabled = !+song.meta.capo; $('#x-tune').disabled = !song.meta.tuning;
  if (!+song.meta.capo) $('#x-capo').checked = false; if (!song.meta.tuning) $('#x-tune').checked = false;
  openModal('m-img'); updateImgPreview();
}
$('#m-img').addEventListener('input', updateImgPreview); $('#m-img').addEventListener('change', updateImgPreview);
$('#img-ok').addEventListener('click', async () => {
  await loadSongFonts();
  const r = renderSongImage(imgOpts());
  r.canvas.toBlob(async b => {
    if (!b) return toast('สร้างรูปไม่สำเร็จ', true);
    const ok = await saveImageToFolder(b, fileBase() + '.png');
    if (ok === 'cancel') return;
    if (ok) toast('บันทึก ' + ok + ' ในโฟลเดอร์ Images แล้ว' + (r.scaled ? ' (ลดความคมชัดเพราะเพลงยาวมาก)' : ''));
    else { download(b, fileBase() + '.png'); toast('ดาวน์โหลด ' + fileBase() + '.png' + (r.scaled ? ' (ลดความคมชัดเพราะเพลงยาวมาก)' : '')); }
    closeModal('m-img');
  }, 'image/png');
});

/* =====================================================================
   MODALS: generic, ask, custom chord, import, new song, find, library
   ===================================================================== */
function openModal(id) { $('#' + id).hidden = false; }
function closeModal(id) { $('#' + id).hidden = true; if (id === 'm-conf' && confResolve) { const r = confResolve; confResolve = null; r('cancel'); } if (!$$('.modal').some(m => !m.hidden)) focusInput(); }
const topModal = () => $$('.modal').filter(m => !m.hidden).pop();
let askResolve = null;
function ask(title, ph, val, inputmode) {
  $('#ask-h').textContent = title; $('#ask-in').placeholder = ph || ''; $('#ask-in').value = val || ''; $('#ask-in').setAttribute('inputmode', inputmode || 'text');
  openModal('m-ask'); setTimeout(() => { $('#ask-in').focus(); $('#ask-in').select(); }, 30);
  return new Promise(res => { askResolve = res; });
}
function finishAsk(v) { const r = askResolve; askResolve = null; closeModal('m-ask'); if (r) r(v); }
$('#ask-ok').addEventListener('click', () => finishAsk($('#ask-in').value.trim()));
$('#ask-in').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finishAsk($('#ask-in').value.trim()); } });
$('#m-ask').addEventListener('click', e => { if (e.target.closest('[data-close]') && askResolve) { const r = askResolve; askResolve = null; r(null); } });

/* custom chord picker */
const CP_ROOTS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
const CP_Q = [['', 'maj'], ['m', 'm'], ['7', '7'], ['maj7', 'maj7'], ['m7', 'm7'], ['m(maj7)', 'm(maj7)'], ['6', '6'], ['m6', 'm6'], ['9', '9'], ['m9', 'm9'], ['maj9', 'maj9'], ['11', '11'], ['m11', 'm11'], ['13', '13'], ['sus2', 'sus2'], ['sus4', 'sus4'], ['7sus4', '7sus4'], ['dim', 'dim'], ['dim7', 'dim7'], ['m7b5', 'm7b5'], ['aug', 'aug'], ['5', '5']];
const CP_T = ['b9', '9', '#9', '11', '#11', 'b13', '13', 'b5', '#5'];
const cp = { root: 'C', q: '', tens: new Set(), bass: '' };
function cpBuild() { let n = cp.root + cp.q; const t = CP_T.filter(x => cp.tens.has(x)); if (t.length) n += (!/7|6|9|11|13/.test(cp.q) && t.length === 1 && (t[0] === '9' || t[0] === '11')) ? 'add' + t[0] : '(' + t.join(',') + ')'; if (cp.bass) n += '/' + cp.bass; return n; }
function cpRender() {
  $('#cp-root').innerHTML = CP_ROOTS.map(r => `<button class="chip${cp.root === r ? ' on' : ''}" data-cpr="${r}">${r}</button>`).join('');
  $('#cp-q').innerHTML = CP_Q.map(([v, l]) => `<button class="chip${cp.q === v ? ' on' : ''}" data-cpq="${esc(v)}">${esc(l)}</button>`).join('');
  $('#cp-t').innerHTML = CP_T.map(v => `<button class="chip${cp.tens.has(v) ? ' on' : ''}" data-cpt="${esc(v)}">${esc(v)}</button>`).join('');
  $('#cp-b').innerHTML = `<button class="chip${!cp.bass ? ' on' : ''}" data-cpb="">—</button>` + CP_ROOTS.map(r => `<button class="chip${cp.bass === r ? ' on' : ''}" data-cpb="${r}">/${r}</button>`).join('');
}
function validateChordIn() { const v = $('#chord-in').value.trim(), ok = !v || isChordName(v); $('#chord-msg').textContent = ok ? '' : 'ชื่อคอร์ดไม่ถูกต้อง — ถ้าต้องการข้อความอิสระใช้ปุ่ม [ ]'; return ok && !!v; }
function cpSync() { $('#chord-in').value = cpBuild(); cpRender(); validateChordIn(); }
let chordCaret = null;
function openChordModal() { chordCaret = { ...cur }; cp.root = song.key ? parseKey(song.key).root : 'C'; cp.q = ''; cp.tens.clear(); cp.bass = ''; cpSync(); openModal('m-chord'); }
$('#m-chord').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cpr !== undefined) cp.root = b.dataset.cpr; else if (b.dataset.cpq !== undefined) cp.q = b.dataset.cpq;
  else if (b.dataset.cpt !== undefined) { const v = b.dataset.cpt; cp.tens.has(v) ? cp.tens.delete(v) : cp.tens.add(v); } else if (b.dataset.cpb !== undefined) cp.bass = b.dataset.cpb; else return;
  cpSync();
});
$('#chord-in').addEventListener('input', () => { const el = $('#chord-in'), v = el.value.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s/g, ''); el.value = v ? v[0].toUpperCase() + v.slice(1) : v; validateChordIn(); });
function submitChord() { if (!validateChordIn()) return; const v = $('#chord-in').value.trim(); closeModal('m-chord'); if (chordCaret) Object.assign(cur, chordCaret); insertChord(v); }
$('#chord-ok').addEventListener('click', submitChord);
$('#chord-in').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitChord(); } });

/* new song / import */
function newSong() {
  save(); editing = false; baseSig = null; songId = newSongId(); song = blankSong(); linkHandle = null; Object.assign(cur, { s: 0, l: 0, row: 'lyric', col: 0 }); sel = null; resetHistory();
  renderAll(); save(); setTimeout(() => $('#t-title').focus(), 50);
}
let importAsNew = false, impTimer = null;
function openImport(text, asNew) { importAsNew = !!asNew; $('#imp-ta').value = text || ''; updateImpSum(); openModal('m-import'); setTimeout(() => $('#imp-ta').focus(), 30); }
function updateImpSum() {
  const t = $('#imp-ta').value; if (!t.trim()) { $('#imp-sum').textContent = ''; return; }
  const r = textToSong(t), names = r.sections.map(s => s.name || 'ไม่ระบุ');
  $('#imp-sum').textContent = `${r.format === 'chordpro' ? 'ChordPro' : 'คอร์ดบน/เนื้อร้องล่าง'} · ${r.sections.length} ท่อน: ${names.join(', ')}`.slice(0, 220);
}
$('#imp-ta').addEventListener('input', () => { clearTimeout(impTimer); impTimer = setTimeout(updateImpSum, 200); });
$('#imp-ok').addEventListener('click', () => {
  const text = $('#imp-ta').value; if (!text.trim()) return toast('ยังไม่ได้วางข้อความ', true);
  const r = textToSong(text);
  if (importAsNew) { save(); editing = false; baseSig = null; songId = newSongId(); resetHistory(); song = blankSong(); } else pushHistory('import');
  song.sections = r.sections;
  if (r.meta.title) song.title = r.meta.title; if (r.meta.artist) song.artist = r.meta.artist;
  Object.assign(song.meta, r.songMeta);
  if (importAsNew) { song.file = ''; linkHandle = null; }
  if (r.meta.key) song.key = normKey(r.meta.key); else if ($('#imp-guess').checked) song.key = guessKeySong(song) || song.key;
  Object.assign(cur, { s: 0, l: 0, row: 'lyric', col: 0 }); sel = null;
  closeModal('m-import'); go('edit'); renderAll(); save(); toast(`นำเข้าแล้ว ${song.sections.length} ท่อน` + (song.key ? ' · Key ' + song.key : ''));
});
$('#file-in').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const text = await f.text(); openImport(text, true);
  if (!/\{\s*title/i.test(text)) toast('ตรวจสอบแล้วกด “นำเข้า” — จะเปิดเป็นเพลงใหม่');
  else $('#imp-ok').click();
});

/* find / replace */
let findScope = 'both', findSecs = null;   // findSecs: Set of section indexes, null = every section
function openFind() {
  findSecs = null;
  $$('#f-scope button').forEach(b => b.classList.toggle('on', b.dataset.fs === findScope));
  $('#f-sum').textContent = ''; renderFindSecs(); openModal('m-find'); setTimeout(() => { $('#f-q').focus(); $('#f-q').select(); }, 30);
}
$('#f-scope').addEventListener('click', e => { const b = e.target.closest('[data-fs]'); if (!b) return; findScope = b.dataset.fs; $$('#f-scope button').forEach(x => x.classList.toggle('on', x === b)); updateFindSum(); });
const findPairs = () => song.sections.flatMap((s, si) => (!findSecs || findSecs.has(si) ? s.lines.map((_, li) => ({ s: si, l: li })) : []));
function lineMatches(l, q) { return (findScope !== 'chords' ? l.lyrics.split(q).length - 1 : 0) + (findScope !== 'lyrics' ? l.chords.filter(t => t.text === q).length : 0); }
/** section chips: [ทุกท่อน] [Intro 2] [Verse 1] … with the match count of each */
function renderFindSecs() {
  const q = $('#f-q').value, names = displayNames(song);
  $('#f-secs').innerHTML = `<button data-fsec="all" class="${findSecs ? '' : 'on'}">ทุกท่อน</button>` + song.sections.map((s, i) => {
    const n = q ? s.lines.reduce((a, l) => a + lineMatches(l, q), 0) : 0;
    return `<button data-fsec="${i}" class="${findSecs && findSecs.has(i) ? 'on' : ''}">${esc(names[i] || 'ไม่ระบุท่อน')}${n ? `<i>${n}</i>` : ''}</button>`;
  }).join('');
}
$('#f-secs').addEventListener('click', e => {
  const b = e.target.closest('[data-fsec]'); if (!b) return;
  if (b.dataset.fsec === 'all') findSecs = null;
  else { const i = +b.dataset.fsec; if (!findSecs) findSecs = new Set(); if (findSecs.has(i)) findSecs.delete(i); else findSecs.add(i); if (!findSecs.size || findSecs.size === song.sections.length) findSecs = null; }
  updateFindSum();
});
function countMatches(q) { if (!q) return 0; let n = 0; findPairs().forEach(p => { const l = LN(p.s, p.l); if (findScope !== 'chords') n += l.lyrics.split(q).length - 1; if (findScope !== 'lyrics') n += l.chords.filter(t => t.text === q).length; }); return n; }
function updateFindSum() { renderFindSecs(); const q = $('#f-q').value; $('#f-sum').textContent = q ? `พบ ${countMatches(q)} จุด` + (findScope !== 'lyrics' ? ' (คอร์ดต้องตรงทั้งชื่อ)' : '') : ''; }
$('#f-q').addEventListener('input', updateFindSum);
function replaceInLyrics(line, f, r) {
  let s2 = line.lyrics, idx = s2.indexOf(f); const oldG = gLen(f), newG = gLen(r), delta = newG - oldG;
  while (idx >= 0) {
    const gs = gLen(s2.slice(0, idx));
    for (const t of line.chords) { if (t.chain) continue; if (t.col >= gs + oldG) t.col += delta; else if (t.col > gs) t.col = gs + Math.min(t.col - gs, newG); }
    s2 = s2.slice(0, idx) + r + s2.slice(idx + f.length); idx = s2.indexOf(f, idx + r.length);
  }
  line.lyrics = s2; normalizeChords(line.chords);
}
$('#f-all').addEventListener('click', () => {
  const q = $('#f-q').value, r = $('#f-r').value; if (!q) return toast('พิมพ์คำที่ต้องการค้นหา', true);
  const total = countMatches(q); if (!total) return toast('ไม่พบ “' + q + '”', true);
  const ps = findPairs();
  edit('replace', () => ps.forEach(p => { const l = LN(p.s, p.l); if (findScope !== 'chords' && l.lyrics.includes(q)) replaceInLyrics(l, q, r); if (findScope !== 'lyrics') { l.chords.forEach(t => { if (t.text === q) t.text = r; }); l.chords.filter(t => !t.text).forEach(t => removeToken(l, t)); normalizeChords(l.chords); } }));
  updateFindSum(); toast(`แทนที่ ${total} จุดแล้ว`);
});
$('#f-next').addEventListener('click', () => {
  const q = $('#f-q').value; if (!q) return;
  const all = findPairs(), n = all.length; if (!n) return;
  // start after the caret: its own pair if it's in the chosen sections, else the last pair before it
  let k0 = all.findIndex(p => p.s > cur.s || (p.s === cur.s && p.l >= cur.l)); if (k0 < 0) k0 = n;
  if (!(all[k0] && all[k0].s === cur.s && all[k0].l === cur.l)) k0 = (k0 - 1 + n) % n;
  for (let d = 1; d <= n; d++) {
    const p = all[(k0 + d) % n], l = LN(p.s, p.l);
    const inL = findScope !== 'chords' && l.lyrics.includes(q), tok = findScope !== 'lyrics' && l.chords.find(t => t.text === q);
    if (inL || tok) {
      song.sections[p.s].collapsed = false; cur.s = p.s; cur.l = p.l; sel = null;
      if (inL) { cur.row = 'lyric'; cur.col = gLen(l.lyrics.slice(0, l.lyrics.indexOf(q))); } else { cur.row = 'chord'; layoutLine(l, p.s, p.l); cur.col = tok.vc; }
      caretMoved(); $('#f-sum').textContent = `${displayNames(song)[p.s] || 'ไม่ระบุท่อน'} · คู่ที่ ${p.l + 1}`; return;
    }
  }
  toast('ไม่พบ “' + q + '”', true);
});
$('#f-q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#f-next').click(); } });

/* =====================================================================
   SAVE / LIBRARY
   ===================================================================== */
const newSongId = () => 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/* library: IndexedDB, one record per song ('song:<id>'), mirrored in memory */
let libCache = {}; const libSig = {};
const loadLib = () => libCache;
/** entry: { song: the saved version (what the app shows), updated, draft?: edits not saved yet }. An entry without a
    draft key keeps the draft it had; draft: null drops it */
function libPut(id, entry) {
  const old = libCache[id]; if (!('draft' in entry) && old && old.draft) entry = { ...entry, draft: old.draft };
  if (!entry.draft) { entry = { ...entry }; delete entry.draft; }
  const json = JSON.stringify([entry.song, entry.draft || null], noVC); if (libSig[id] === json && libCache[id]) return;
  libSig[id] = json; libCache[id] = entry;
  const [sv, dr] = JSON.parse(json); idb.set('song:' + id, dr ? { song: sv, updated: entry.updated, draft: dr } : { song: sv, updated: entry.updated });
}
function libDel(id) { delete libCache[id]; delete libSig[id]; idb.del('song:' + id); idb.del('gp:' + id); }
/** the .gp file imported into this song, kept on this device only (not in backups) */
const gpStore = () => songId ? { load: () => idb.get('gp:' + songId), save: f => idb.set('gp:' + songId, f) } : null;
async function libBoot() {
  const rows = await idb.all('song:');
  rows.forEach(([k, v]) => { if (v && v.song) { const id = k.slice(5); libCache[id] = v; libSig[id] = JSON.stringify([v.song, v.draft || null], noVC); } });
  if (rows.length) return;
  // first run: move songs from ChordPro Studio's localStorage (if this browser has them)
  try {
    const old = JSON.parse(localStorage.getItem(OLD_LIB) || '{}'); let n = 0;
    for (const [id, v] of Object.entries(old || {})) { const s2 = v && sanitizeSong(v.song); if (s2) { libPut(id, { song: s2, updated: v.updated || Date.now() }); n++; } }
    const cur0 = JSON.parse(localStorage.getItem(OLD_STORE) || 'null');
    if (cur0 && cur0.song && !libCache[cur0.id]) { const s2 = sanitizeSong(cur0.song); if (s2) { libPut(cur0.id || newSongId(), { song: s2, updated: Date.now() }); n++; } }
    if (n) setTimeout(() => toast('ย้ายเพลงเดิม ' + n + ' เพลงเข้าคลังแล้ว'), 600);
  } catch (e) {}
}
/** a stored colour set, checked (keys, ranges) */
function withHue(line, h) {
  if (h && typeof h.t === 'string' && Array.isArray(h.r)) { const r = h.r.filter(x => Array.isArray(x) && HUES.includes(x[2]) && x[0] >= 0 && x[1] > x[0]).map(x => [+x[0], +x[1], x[2]]); if (r.length) line.hue = { t: h.t, r }; }
  return line;
}
/** accepts v7 songs and older line-based songs (v1–v6) */
function sanitizeSong(s) {
  if (!s) return null;
  const meta = Object.assign({ time: '', tempo: '', capo: '', tuning: '' }, s.meta || {});
  let sections;
  if (Array.isArray(s.sections)) {
    sections = s.sections.map(sc => ({ id: sc.id || uid(), name: String(sc.name || ''), key: sc.key ? normKey(sc.key) : '', indent: sc.indent == null ? null : clamp(+sc.indent, 0, 3), showLabel: sc.showLabel == null ? null : !!sc.showLabel, collapsed: !!sc.collapsed, tabs: sanitizeTabs(sc.tabs),
      lines: (sc.lines || []).map(l => withHue(mkLine(String(l.lyrics || ''), normalizeChords((l.chords || []).filter(t => t && typeof t.text === 'string').map(t => t.chain ? { col: +t.col || 0, text: t.text, chain: true } : { col: Math.max(0, +t.col || 0), text: t.text }))), l.hue)) }));
    sections.forEach(sc => { if (!sc.lines.length) sc.lines.push(mkLine('')); });
  } else if (Array.isArray(s.lines)) {
    const lines = s.lines.map(l => mkLine(String(l.lyrics || ''), normalizeChords((l.chords || []).map(t => t.chain ? { col: +t.col || 0, text: t.text, chain: true } : { col: +t.col || 0, text: t.text }))));
    sections = linesToSections(lines, meta);
  } else return null;
  const st = s.style || {};
  return { title: String(s.title || ''), artist: String(s.artist || ''), key: s.key ? normKey(s.key) : '', meta, style: { font: String(st.font || ''), chordFont: st.chordFont ? String(st.chordFont) : '' }, file: s.file ? String(s.file) : '', fileHash: s.fileHash ? String(s.fileHash) : '', transpose: clamp(Math.round(+s.transpose || 0), -11, 11), sections: sections.length ? sections : [mkSection('')], ...(s.lsh ? { lsh: String(s.lsh) } : {}), ...(s.lshMedley ? { lshMedley: String(s.lshMedley) } : {}) };
}
/** tab blocks from storage / files / backups: keep only well-formed data */
function sanitizeTabs(t) {
  if (!Array.isArray(t)) return [];
  const DUR = [1, 2, 4, 8, 16, 32, 64];
  const phr = ps => Array.isArray(ps) ? ps.filter(p => p && p.a && p.b).map(p => ({ a: String(p.a), b: String(p.b) })) : [];
  const bars = list => list.filter(x => x && Array.isArray(x.beats)).map(x => ({ ts: Array.isArray(x.ts) ? [clamp(+x.ts[0] || 4, 1, 32), DUR.includes(+x.ts[1]) ? +x.ts[1] : 4] : null,
      ...(x.rs ? { rs: true } : {}), ...(+x.re >= 2 ? { re: clamp(Math.round(+x.re), 2, 99) } : {}),
      ...(Array.isArray(x.alt) && x.alt.length ? { alt: [...new Set(x.alt.map(n => Math.round(+n)).filter(n => n >= 1 && n <= 99))].sort((a, c) => a - c) } : {}),
      ...(+x.tempo > 0 ? { tempo: clamp(Math.round(+x.tempo), 20, 400) } : {}), ...(x.dbl ? { dbl: true } : {}), ...(+x.w > 0 ? { w: clamp(+x.w, 0.05, 20) } : {}), ...(x.pickup ? { pickup: true } : {}),
      ...(x.mark ? { mark: String(x.mark).slice(0, 40) } : {}),
      beats: x.beats.filter(Boolean).map(bt => ({ ...bt, id: String(bt.id || FFTab.id()), dur: DUR.includes(+bt.dur) ? +bt.dur : 8, dot: bt.dot === 2 ? 2 : bt.dot ? 1 : 0, tup: FFTab.TUP[bt.tup] ? +bt.tup : 0,
        notes: Array.isArray(bt.notes) ? bt.notes.filter(n => n && +n.s >= 1 && +n.s <= 6).map(n => ({ ...n, s: +n.s, f: clamp(Math.round(+n.f || 0), 0, 30) })) : [] })) })).filter(x => x.beats.length);
  return t.filter(b => b && Array.isArray(b.bars)).map(b => {
    const lift = b.lift && typeof b.lift === 'object' ? Object.fromEntries(Object.entries(b.lift).filter(([k, v]) => /^-?\d+$/.test(k) && Array.isArray(v)).map(([k, v]) => [k, v.map(Math.round).filter(x => x >= 0)]).filter(([, v]) => v.length)) : null;
    const o = { ...(lift && Object.keys(lift).length ? { lift } : {}), id: String(b.id || FFTab.id()), collapsed: !!b.collapsed, perLine: clamp(Math.round(+b.perLine || 4), 1, 16), ...(Array.isArray(b.lines) && b.lines.length ? { lines: b.lines.map(n => clamp(Math.round(+n || 1), 1, 64)) } : {}),
      phrases: phr(b.phrases), bars: bars(b.bars), ...(b.mrest ? { mrest: true } : {}) };
    if (b.at && typeof b.at === 'object') { const at = {}; for (const [k, v] of Object.entries(b.at)) if (/^\d+$/.test(k) && Number.isInteger(+v) && +v >= -1) at[k] = +v; if (Object.keys(at).length) o.at = at; }
    if (b.harm && Array.isArray(b.harm.bars)) { o.harm = { bars: bars(b.harm.bars), phrases: phr(b.harm.phrases) }; FFTab.syncHarm(o, song && song.meta && song.meta.time); }
    return o;
  }).filter(b => b.bars.length);
}
let saveTimer = null;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }
function save() {
  clearTimeout(saveTimer); const ind = $('#save-ind');
  try {
    if (!songId) { renderSaveInd(); return; }
    const empty = !song.title && song.sections.every(s => s.lines.every(isEmptyLine) && !(s.tabs || []).length);
    if (!empty) {
      if (editing) { const e = libCache[songId], base = e ? e.song : blankSong(); libPut(songId, { song: base, updated: Date.now(), draft: canon(song) === (baseSig || (baseSig = canon(base))) ? null : song }); }
      else libPut(songId, { song, updated: Date.now() });
    }
    localStorage.setItem(STORE_KEY, JSON.stringify({ v: 8, id: songId, cur: { s: cur.s, l: cur.l, row: cur.row, col: cur.col },
      ui: { selLines: ui.selLines, preview: ui.preview, view: ui.view, compact: ui.compact, pfs: ui.pfs, noHarm: ui.noHarm } }, noVC));
    renderSaveInd();
  } catch (e) { ind.textContent = 'บันทึกไม่ได้'; }
}
function load() {
  try {
    const o = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (o) Object.assign(ui, o.ui || {});
    if (narrow()) ui.preview = false;
    const e = o && libCache[o.id], s2 = e && sanitizeSong(e.song);
    if (s2) { song = s2; songId = o.id; Object.assign(cur, o.cur || {}); return true; }
  } catch (e) {}
  return false;
}
async function openLibrary() { save(); $('#lib-q').value = ''; libFiles = null; openModal('m-lib'); renderLibrary(); libFiles = await listFolderSongs(); renderLibrary(); }
const fmtDate = t => { const d = new Date(t); return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
let libFiles = null;   // null = loading / not connected, [] = empty, [{name, modified}]
function renderLibrary() {
  const lib = loadLib(), q = $('#lib-q').value.trim().toLowerCase();
  let h = '';
  if (FS_OK) {
    h += `<div class="lib-h">ในโฟลเดอร์ FretFlow / ChordPro</div>`;
    if (!rootDir) h += `<div class="lib-row"><div class="lt"><b>ยังไม่ได้ตั้งโฟลเดอร์เก็บเพลง</b><span>เลือกที่ตั้งครั้งเดียว แอพจะสร้างโฟลเดอร์ให้</span></div><button class="mini pri" data-lib-setup>ตั้งค่าโฟลเดอร์</button></div>`;
    else if (libFiles === null) h += `<div class="lib-row"><div class="lt"><b>ต้องอนุญาตให้แอพเข้าถึงโฟลเดอร์</b><span>${esc(rootDir.name)}</span></div><button class="mini pri" data-lib-connect>อนุญาต</button></div>`;
    else {
      const fl = libFiles.filter(f => !q || f.name.toLowerCase().includes(q));
      h += fl.length ? fl.map(f => `<div class="lib-row${f.name === song.file && linkHandle ? ' cur' : ''}"><div class="lt"><b>${esc(f.name.replace(/\.[^.]+$/, ''))}</b><span>${esc(f.name)} · ${fmtDate(f.modified)}${f.name === song.file && linkHandle ? ' · กำลังเปิดอยู่' : ''}</span></div>${f.name === song.file && linkHandle ? '' : `<button class="mini ic" data-lib-file="${esc(f.name)}" data-tip="เปิดไฟล์นี้">${I('folder_open', 'เปิด')}</button>`}</div>`).join('') : '<p class="muted">ยังไม่มีไฟล์เพลงในโฟลเดอร์</p>';
    }
  }
  const items = Object.entries(lib).filter(([, v]) => v && v.song).sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0))
    .filter(([, v]) => !q || ((v.song.title || '') + ' ' + (v.song.artist || '')).toLowerCase().includes(q));
  h += `<div class="lib-h">สำรองอัตโนมัติในเบราว์เซอร์</div>`;
  h += items.length ? items.map(([id, v]) => `<div class="lib-row${id === songId ? ' cur' : ''}"><div class="lt"><b>${esc(v.song.title || 'ไม่มีชื่อเพลง')}</b><span>${esc([v.song.artist, v.song.key && 'Key ' + v.song.key, fmtDate(v.updated)].filter(Boolean).join(' · '))}${id === songId ? ' · กำลังเปิดอยู่' : ''}</span></div>
    ${id === songId ? '' : `<button class="mini ic" data-lib-open="${id}" data-tip="เปิด">${I('open_in_new', 'เปิด')}</button>`}<button class="mini ic" data-lib-dup="${id}" data-tip="ทำสำเนา">${I('content_copy', '⧉')}</button>${id === songId ? '' : `<button class="mini ic" data-lib-del="${id}" data-tip="ลบสำเนาสำรองนี้" style="color:var(--danger)">${I('delete', '🗑')}</button>`}</div>`).join('') : '<p class="muted">ไม่พบเพลง</p>';
  $('#lib-sub').textContent = FS_OK ? 'เปิดไฟล์จากโฟลเดอร์ หรือจากสำเนาสำรองที่แอพเก็บไว้ให้อัตโนมัติ' : 'สำเนาสำรองที่แอพเก็บไว้ให้อัตโนมัติในเบราว์เซอร์นี้';
  $('#lib-list').innerHTML = h;
}
$('#lib-q').addEventListener('input', renderLibrary);
$('#lib-list').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const lib = loadLib();
  if (b.dataset.libSetup !== undefined) { setupFolder(true).then(async ok => { if (ok) { libFiles = await listFolderSongs(); renderLibrary(); } }); return; }
  if (b.dataset.libConnect !== undefined) { ensureFolder(true).then(async ok => { if (ok) { libFiles = await listFolderSongs(); renderLibrary(); } }); return; }
  if (b.dataset.libFile) { openFolderFile(b.dataset.libFile).then(ok => ok && closeModal('m-lib')); return; }
  if (b.dataset.libOpen) { const s = sanitizeSong(lib[b.dataset.libOpen] && lib[b.dataset.libOpen].song); if (!s) return toast('เปิดเพลงนี้ไม่ได้', true); save(); song = s; songId = b.dataset.libOpen; Object.assign(cur, { s: 0, l: 0, row: 'lyric', col: 0 }); sel = null; resetHistory(); closeModal('m-lib'); go('edit'); renderAll(); restoreLink(); save(); toast('เปิด “' + (song.title || 'ไม่มีชื่อเพลง') + '” แล้ว'); }
  else if (b.dataset.libDup) { const v = lib[b.dataset.libDup]; if (!v) return; const c = JSON.parse(JSON.stringify(v.song)); c.title = (c.title || '') + ' (สำเนา)'; c.file = ''; libPut(newSongId(), { song: c, updated: Date.now() }); renderLibrary(); toast('ทำสำเนาแล้ว'); }
  else if (b.dataset.libDel) { const v = lib[b.dataset.libDel]; if (!v || !confirm('ลบ “' + (v.song.title || 'ไม่มีชื่อเพลง') + '” ออกจากคลัง?')) return; libDel(b.dataset.libDel); renderLibrary(); }
});

/* =====================================================================
   GLOBAL KEYS / TOAST / VIEWPORT / BOOT
   ===================================================================== */
document.addEventListener('keydown', e => {
  const m = topModal();
  if (e.key === 'Escape') { if (!$$('.pop').every(p => p.hidden)) { closeAllPops(); return; } if (m) { if (m.id === 'm-ask') return finishAsk(null); closeModal(m.id); return; } }
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (!m && e.target !== ta && mod && (k === 's' || k === 'o')) { e.preventDefault(); k === 's' ? saveSong() : openFile(); return; }
  if (!m && e.altKey && !mod && (e.code === 'Digit1' || e.code === 'Digit2') && !/input|textarea|select/i.test(e.target.tagName)) { e.preventDefault(); e.code === 'Digit1' ? toggleSelLines() : toggleMove(); return; }
  if (m || e.target === ta || /input|textarea|select/i.test(e.target.tagName)) return;
  if (mod && k === 'f') { e.preventDefault(); openFind(); }
  else if (mod && k === 'p') { e.preventDefault(); doPrint(); }
  else if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
});
let toastTimer = null;
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = 'show' + (err ? ' err' : ''); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = '', 2200); }
function updateVV() {
  const vv = window.visualViewport; if (!vv) return;
  const off = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  document.documentElement.style.setProperty('--kb', off + 'px');
  bbar.style.transform = off > 0 && narrow() ? `translateY(${-off}px)` : '';
}
if (window.visualViewport) { visualViewport.addEventListener('resize', updateVV); visualViewport.addEventListener('scroll', updateVV); }
window.addEventListener('resize', () => { updateVV(); renderBar(); clearTimeout(rzT); rzT = setTimeout(() => { renderEditor(false); renderPreviewNow(); }, 150); });
let rzT = null;
window.addEventListener('beforeunload', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
edscroll.addEventListener('pointerdown', e => { if (e.target === edscroll || e.target === edinner) { if (e.pointerType === 'mouse') e.preventDefault(); focusInput(); } });


/* =====================================================================
   v8 — IndexedDB key/value store (handles, cached fonts & icons)
   ===================================================================== */
const idb = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('fretflow', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => { const t = db.transaction('kv', mode), rq = fn(t.objectStore('kv')); t.oncomplete = () => res(rq ? rq.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  };
  return {
    get: k => tx('readonly', s => s.get(k)).catch(() => undefined),
    set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(e => console.warn('idb', e)),
    del: k => tx('readwrite', s => s.delete(k)).catch(() => {}),
    all: prefix => open().then(db => new Promise(res => {
      const out = [], r = db.transaction('kv').objectStore('kv').openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      r.onsuccess = () => { const c = r.result; if (c) { out.push([c.key, c.value]); c.continue(); } else res(out); };
      r.onerror = () => res(out);
    })).catch(() => [])
  };
})();
const hashStr = str => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + ':' + str.length; };

/* =====================================================================
   OFFLINE ASSETS — icon font + text fonts are local files (css/app.css), cached by the service worker
   ===================================================================== */
function assetsBoot() {
  if (!document.fonts) return;
  document.fonts.load('20px "Material Symbols Outlined"', 'add').then(f => { if (f && f.length) document.documentElement.classList.add('ms-ok'); scaleCache.clear(); renderEditor(false); schedulePreview(); }).catch(() => {});
}
/* =====================================================================
   TOOLTIPS — hover (mouse) / long-press (touch) on any [data-tip]
   ===================================================================== */
const tipEl = $('#tip');
let tipTimer = null, tipFor = null, lpTimer = null, swallowClick = false;
const KEY_LIKE = /^(⌘|⌥|⇧|⌃|Ctrl|Esc|Enter|Delete|Backspace|Space|Tab|←|→|↑|↓|F\d)/;
const fmtKey = k => isMac ? k : k.replace(/⌘/g, 'Ctrl+').replace(/⌥/g, 'Alt+').replace(/⇧/g, 'Shift+');
function tipTextOf(el) { let t = el.dataset.tip; if (!t && el.title) { t = el.title; el.dataset.tip = t; el.removeAttribute('title'); } return t || ''; }
function showTip(el) {
  const t = tipTextOf(el); if (!t) return;
  const p = t.split('|'); let n = p[0], d = '', k = '';
  if (p.length >= 3) { d = p[1]; k = p[2]; } else if (p.length === 2) { if (KEY_LIKE.test(p[1])) k = p[1]; else d = p[1]; }
  tipEl.innerHTML = `<b>${esc(n)}</b>${k ? `<span class="tk">${esc(fmtKey(k))}</span>` : ''}${d ? `<span class="td">${esc(d)}</span>` : ''}`;
  tipEl.classList.add('show');
  const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  let x, y;
  if (el.closest('#rail')) { x = r.right + 10; y = r.top + r.height / 2 - h / 2; }
  else { x = r.left + r.width / 2 - w / 2; y = r.bottom + 8; if (y + h > innerHeight - 6) y = r.top - h - 8; }
  tipEl.style.left = clamp(x, 6, innerWidth - w - 6) + 'px'; tipEl.style.top = clamp(y, 6, innerHeight - h - 6) + 'px';
  tipFor = el;
}
function hideTip() { clearTimeout(tipTimer); tipEl.classList.remove('show'); tipFor = null; }
document.addEventListener('pointerover', e => {
  const el = e.target.closest('[data-tip],button[title],.tb[title]');
  if (el) tipTextOf(el);                                   // move native title into data-tip (no double tooltip)
  if (e.pointerType !== 'mouse') return;
  if (!el) { hideTip(); return; }
  if (el === tipFor) return;
  clearTimeout(tipTimer); tipTimer = setTimeout(() => showTip(el), tipEl.classList.contains('show') ? 60 : 380);
});
document.addEventListener('pointerout', e => { const el = e.target.closest('[data-tip]'); if (el && !el.contains(e.relatedTarget)) hideTip(); });
document.addEventListener('pointerdown', e => {
  hideTip();
  if (e.pointerType === 'mouse') return;
  const el = e.target.closest('[data-tip]'); if (!el || el.closest('[data-chip]') || el.closest('[data-grip]')) return;
  const x = e.clientX, y = e.clientY;
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => { showTip(el); swallowClick = true; navigator.vibrate && navigator.vibrate(10); }, 500);
  const cancel = ev => { if (ev.type === 'pointermove' && Math.hypot(ev.clientX - x, ev.clientY - y) < 10) return; clearTimeout(lpTimer); off(); };
  const up = () => { clearTimeout(lpTimer); off(); if (swallowClick) setTimeout(hideTip, 1400); };
  const off = () => { removeEventListener('pointermove', cancel); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); };
  addEventListener('pointermove', cancel); addEventListener('pointerup', up); addEventListener('pointercancel', cancel);
}, true);
document.addEventListener('click', e => { if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-tip]') && isTouch) e.preventDefault(); });

/* =====================================================================
   SECTION NAME BOX — add / rename (type, pick from the list, Cancel / Apply)
   ===================================================================== */
let snCtx = null;
function openSecName(anchor, si, at) {
  const isAdd = si == null, curName = isAdd ? '' : song.sections[si].name, names = displayNames(song);
  const p = $('#p-secname');
  p.innerHTML = `<input class="inp sn-in" id="sn-in" placeholder="พิมพ์หรือเลือกชื่อท่อน" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(curName)}">
    <div class="sn-list" id="sn-list"></div>
    <div class="sn-hint">เว้นว่างแล้วกด Apply = ท่อนแบบไม่ระบุชื่อ · พิมพ์ชื่ออื่นได้</div>
    <div class="sn-btns"><button class="btn" data-sn="cancel">Cancel</button><button class="btn pri" data-sn="apply">Apply</button></div>` +
    (isAdd ? `<div class="sn-copy"><div class="lbl">หรือทำสำเนาท่อนที่มีอยู่ (${at == null ? 'ไปอยู่ท้ายเพลง' : 'แทรกตรงนี้'})</div>${song.sections.map((s, i) => `<button class="mi" data-copysec="${i}">${I('content_copy', '⧉')} ${esc(names[i] || 'ไม่ระบุท่อน')} <span class="mk">${esc((s.lines.find(l => l.lyrics.trim()) || { lyrics: '' }).lyrics.trim().slice(0, 14))}</span></button>`).join('')}</div>` : '');
  snCtx = { si, at: at == null ? null : at, hi: -1 };
  renderSnList(true);
  p.hidden = true; openPop('p-secname', anchor, !narrow() && isAdd);
  const inp = $('#sn-in'); inp.focus(); inp.select();
}
function snMatches(all) { const q = all ? '' : $('#sn-in').value.trim().toLowerCase(); return SECTION_NAMES.filter(n => !q || n.toLowerCase().includes(q)); }
function renderSnList(all) {
  const list = snMatches(all), box = $('#sn-list'); if (snCtx.hi >= list.length) snCtx.hi = list.length - 1;
  box.innerHTML = list.map((n, i) => `<button class="${i === snCtx.hi ? 'hi' : ''}" data-snpick="${esc(n)}"><span class="dot" style="background:${GROUP_COLOR[sectionGroup(n)]}"></span>${esc(n)}</button>`).join('');
  box.style.display = list.length ? '' : 'none';
}
function snApply() {
  const v = $('#sn-in').value.trim(), name = SECTION_NAMES.find(n => n.toLowerCase() === v.toLowerCase()) || v;
  const ctx = snCtx; closeAllPops(); snCtx = null;
  if (ctx.si == null) addSection(name, ctx.at); else renameSection(ctx.si, name);
  focusInput();
}
$('#p-secname').addEventListener('input', e => { if (e.target.id === 'sn-in') { snCtx.hi = -1; renderSnList(false); } });
$('#p-secname').addEventListener('keydown', e => {
  if (e.target.id !== 'sn-in' || !snCtx) return;
  const list = snMatches(false);
  if (e.key === 'ArrowDown') { e.preventDefault(); snCtx.hi = Math.min(list.length - 1, snCtx.hi + 1); renderSnList(false); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); snCtx.hi = Math.max(-1, snCtx.hi - 1); renderSnList(false); }
  else if (e.key === 'Enter') { e.preventDefault(); if (snCtx.hi >= 0 && list[snCtx.hi]) { e.target.value = list[snCtx.hi]; snCtx.hi = -1; renderSnList(false); } else snApply(); }
});
$('#p-secname').addEventListener('click', e => {
  const pk = e.target.closest('[data-snpick]'); if (pk) { $('#sn-in').value = pk.dataset.snpick; snCtx.hi = -1; renderSnList(false); $('#sn-in').focus(); return; }
  const b = e.target.closest('[data-sn]'); if (!b) return;
  if (b.dataset.sn === 'apply') snApply(); else { closeAllPops(); snCtx = null; focusInput(); }
});

/* =====================================================================
   FONTS — fixed: Sarabun (lyrics) + JetBrains Mono (chords), bundled in /fonts
   ===================================================================== */
const songFontStack = () => THAI_FONT;
function applySongFonts() { pvEl.style.setProperty('--pvfont', THAI_FONT); pvEl.style.setProperty('--pvcfont', THAI_FONT); }
async function loadSongFonts() { try { await Promise.all([document.fonts.load(`700 22px ${THAI_FONT}`, 'กขA'), document.fonts.load(`600 16px ${THAI_FONT}`, 'Verse'), document.fonts.load('700 16px "JetBrains Mono"', 'Am7')]); } catch (e) {} }
/* =====================================================================
   FOLDER STORAGE (File System Access API)
   FretFlow/ChordPro (*.txt) · Images (*.png) · .settings (*.json)
   ===================================================================== */
const FS_OK = typeof window.showDirectoryPicker === 'function' && typeof window.showOpenFilePicker === 'function';
const SONG_EXT = ['.txt', '.cho', '.chopro', '.chordpro', '.crd', '.pro'];
let rootDir = null, dirCP = null, dirImg = null, dirSet = null, linkHandle = null, saving = false, confResolve = null;
async function fsBoot() { if (!FS_OK) return; rootDir = (await idb.get('rootDir')) || null; }
async function restoreLink() {
  linkHandle = null; if (!FS_OK || !songId) return;
  const h = await idb.get('link:' + songId);
  if (h && song.file) { linkHandle = h; song.file = h.name; }
  renderSaveInd();
}
async function ensureFolder(interactive) {
  if (!FS_OK) { if (interactive) openModal('m-fsa'); return false; }
  if (!rootDir) return interactive ? setupFolder(true) : false;
  let p = 'denied';
  try { p = await rootDir.queryPermission({ mode: 'readwrite' }); if (p !== 'granted' && interactive) p = await rootDir.requestPermission({ mode: 'readwrite' }); }
  catch (e) { if (interactive) toast('เข้าถึงโฟลเดอร์ไม่ได้: ' + e.message, true); return false; }
  if (p !== 'granted') { if (interactive) toast('ยังไม่ได้อนุญาตให้แอพเข้าถึงโฟลเดอร์', true); return false; }
  try {
    dirCP = await rootDir.getDirectoryHandle('ChordPro', { create: true });
    dirImg = await rootDir.getDirectoryHandle('Images', { create: true });
    dirSet = await rootDir.getDirectoryHandle('.settings', { create: true });
  } catch (e) {
    if (interactive) { toast('ไม่พบโฟลเดอร์เดิม — กรุณาเลือกที่ตั้งใหม่', true); rootDir = null; await idb.del('rootDir'); return setupFolder(true); }
    return false;
  }
  return true;
}
async function setupFolder(interactive) {
  if (!FS_OK) { openModal('m-fsa'); return false; }
  toast('เลือกที่ตั้ง (เช่น Documents) — แอพจะสร้างโฟลเดอร์ “FretFlow” ให้');
  let h;
  try { h = await window.showDirectoryPicker({ id: 'cps-root', mode: 'readwrite', startIn: 'documents' }); }
  catch (e) { if (e.name !== 'AbortError') toast('เปิดตัวเลือกโฟลเดอร์ไม่ได้: ' + e.message, true); return false; }
  try { rootDir = h.name === 'FretFlow' ? h : await h.getDirectoryHandle('FretFlow', { create: true }); }
  catch (e) { toast('สร้างโฟลเดอร์ไม่ได้: ' + e.message, true); return false; }
  await idb.set('rootDir', rootDir);
  const ok = await ensureFolder(false);
  if (ok && interactive) toast('พร้อมแล้ว — เพลงเก็บที่ ' + h.name + (h === rootDir ? '' : ' / FretFlow'));
  return ok;
}
async function writeFile(h, data) { const w = await h.createWritable(); await w.write(data); await w.close(); }
async function exists(dir, name) { try { await dir.getFileHandle(name); return true; } catch (e) { return false; } }
async function uniqueName(dir, name) { const m = /^(.*?)(\.[^.]*)?$/.exec(name), base = m[1], ext = m[2] || ''; for (let i = 2; i < 1000; i++) { const n = `${base} ${i}${ext}`; if (!(await exists(dir, n))) return n; } return base + ' ' + Date.now() + ext; }
function askConflict(name, where) {
  $('#conf-sub').textContent = `“${name}” มีอยู่ในโฟลเดอร์ ${where} แล้ว — จะเขียนทับไฟล์เดิม หรือเก็บไว้ทั้งคู่ (ไฟล์ใหม่จะมีเลขต่อท้าย)?`;
  openModal('m-conf');
  return new Promise(r => { confResolve = r; });
}
$('#m-conf').addEventListener('click', e => { const b = e.target.closest('[data-conf]'); if (!b) return; const r = confResolve; confResolve = null; $('#m-conf').hidden = true; if (r) r(b.dataset.conf); });
/** pick the final name in a folder: same name → ask overwrite / keep both; returns null on cancel */
async function resolveName(dir, name, where, selfName) {
  if (name === selfName || !(await exists(dir, name))) return name;
  const c = await askConflict(name, where);
  if (c === 'cancel') return null;
  return c === 'both' ? uniqueName(dir, name) : name;
}
const sidecarData = () => ({ v: 2, app: 'FretFlow', transpose: song.transpose || 0, sections: song.sections.map(s => ({ name: s.name, indent: s.indent, showLabel: s.showLabel, tabs: s.tabs || [], ...(s.lines.some(l => l.hue) ? { hue: s.lines.map(l => l.hue || null) } : {}) })) });
const fileSig = () => hashStr(compileSong(song, 0) + '\u0001' + JSON.stringify(sidecarData()));
async function writeSidecar(name) { if (!dirSet) return; try { await writeFile(await dirSet.getFileHandle(name + '.json', { create: true }), JSON.stringify(sidecarData(), null, 1)); } catch (e) { console.warn('sidecar', e); } }
async function readSidecar(name) { if (!dirSet) return null; try { return JSON.parse(await (await (await dirSet.getFileHandle(name + '.json')).getFile()).text()); } catch (e) { return null; } }
async function moveSidecar(oldName, newName) { if (!dirSet || oldName === newName) return; try { await dirSet.removeEntry(oldName + '.json'); } catch (e) {} }
function applySidecar(d) {
  if (!d) return;
  if (d.transpose != null) song.transpose = clamp(Math.round(+d.transpose || 0), -11, 11);
  (d.sections || []).forEach((x, i) => {
    const s = song.sections[i]; if (!s || sectionBase(s.name).toLowerCase() !== sectionBase(x.name || '').toLowerCase()) return;
    s.indent = x.indent == null ? null : clamp(+x.indent, 0, 3); s.showLabel = x.showLabel == null ? null : !!x.showLabel; s.tabs = sanitizeTabs(x.tabs);
    if (Array.isArray(x.hue)) s.lines.forEach((l, li) => { const h = x.hue[li]; if (h && h.t === l.lyrics) withHue(l, h); });
  });
}
async function inFolder(dir, h) { if (!dir || !h) return false; try { const p = await dir.resolve(h); return !!p && p.length === 1; } catch (e) { return false; } }

async function saveToFolder() {
  if (saving) return;
  if (!FS_OK) { exportTxt(); openModal('m-fsa'); return; }
  saving = true; hideTip();
  try {
    const text = compileSong(song, 0);
    let h = linkHandle;
    const folderOk = await ensureFolder(!h || !!rootDir);
    if (!h && !folderOk) return;
    if (h) {
      let p = await h.queryPermission({ mode: 'readwrite' });
      if (p !== 'granted') p = await h.requestPermission({ mode: 'readwrite' });
      if (p !== 'granted') return toast('ยังไม่ได้อนุญาตให้เขียนไฟล์ ' + h.name, true);
      const ext = (/\.[^.]+$/.exec(h.name) || ['.txt'])[0], want = fileBase() + ext;
      if (folderOk && h.name !== want && await inFolder(dirCP, h)) {           // title / artist changed → rename the file
        const name = await resolveName(dirCP, want, 'ChordPro', h.name); if (!name) return;
        const nh = await dirCP.getFileHandle(name, { create: true }); await writeFile(nh, text);
        const old = h.name; if (old !== name) { try { await dirCP.removeEntry(old); } catch (e) {} await moveSidecar(old, name); }
        h = nh;
      } else await writeFile(h, text);
    } else {
      const name = await resolveName(dirCP, fileBase() + '.txt', 'ChordPro'); if (!name) return;
      h = await dirCP.getFileHandle(name, { create: true }); await writeFile(h, text);
    }
    linkHandle = h; song.file = h.name;
    if (folderOk && await inFolder(dirCP, h)) await writeSidecar(h.name);
    song.fileHash = fileSig(); await idb.set('link:' + songId, h);
    commit(); toast('บันทึก ' + h.name + ' แล้ว'); return true;
  } catch (e) { toast('บันทึกไม่สำเร็จ: ' + e.message, true); }
  finally { saving = false; }
}
async function openFile() {
  if (!FS_OK) { $('#file-in').click(); return; }
  hideTip();
  if (rootDir) await ensureFolder(true);
  let hs;
  try {
    hs = await window.showOpenFilePicker({ startIn: dirCP || 'documents', multiple: false, excludeAcceptAllOption: false,
      types: [{ description: 'เพลง ChordPro / ข้อความ', accept: { 'text/plain': SONG_EXT } }] });
  } catch (e) { if (e.name !== 'AbortError') toast('เปิดไฟล์ไม่ได้: ' + e.message, true); return; }
  return openHandle(hs[0]);
}
async function openFolderFile(name) {
  if (!(await ensureFolder(true))) return false;
  try { return await openHandle(await dirCP.getFileHandle(name)); } catch (e) { toast('เปิด ' + name + ' ไม่ได้', true); return false; }
}
async function openHandle(h) {
  const text = await (await h.getFile()).text();
  const r = textToSong(text);
  if (r.format !== 'chordpro') { openImport(text, true); toast('ไฟล์นี้ไม่ใช่ ChordPro — ตรวจแล้วกด “นำเข้า” (จะเป็นเพลงใหม่)'); return false; }
  save();
  const inCP = await inFolder(dirCP, h);
  const s2 = blankSong();
  s2.sections = r.sections; s2.title = r.meta.title || ''; s2.artist = r.meta.artist || ''; s2.key = r.meta.key ? normKey(r.meta.key) : '';
  Object.assign(s2.meta, r.songMeta); s2.file = h.name;
  song = s2; songId = inCP ? 'file:' + h.name : newSongId(); linkHandle = h;
  if (inCP) applySidecar(await readSidecar(h.name));
  song.fileHash = fileSig(); await idb.set('link:' + songId, h);
  Object.assign(cur, { s: 0, l: 0, row: 'lyric', col: 0 }); sel = null; resetHistory();
  go('edit'); renderAll(); save(); toast('เปิด ' + h.name + ' แล้ว — ⌘S จะบันทึกทับไฟล์นี้');
  return true;
}
async function listFolderSongs() {
  if (!FS_OK || !rootDir) return null;
  try { if ((await rootDir.queryPermission({ mode: 'readwrite' })) !== 'granted') return null; } catch (e) { return null; }
  if (!(await ensureFolder(false))) return null;
  const out = [];
  for await (const [name, h] of dirCP.entries()) {
    if (h.kind !== 'file' || !SONG_EXT.some(x => name.toLowerCase().endsWith(x))) continue;
    try { out.push({ name, modified: (await h.getFile()).lastModified }); } catch (e) {}
  }
  return out.sort((a, b) => b.modified - a.modified);
}
/** returns saved file name, 'cancel', or null when folder saving is unavailable (caller downloads instead) */
async function saveImageToFolder(blob, name) {
  if (!FS_OK || !(await ensureFolder(true))) return null;
  try {
    const n = await resolveName(dirImg, name, 'Images'); if (!n) return 'cancel';
    await writeFile(await dirImg.getFileHandle(n, { create: true }), blob); return n;
  } catch (e) { toast('บันทึกรูปไม่สำเร็จ: ' + e.message, true); return null; }
}
function renderSaveInd() {
  const ind = $('#save-ind'); if (!ind) return;
  const empty = !song.title && song.sections.every(s => s.lines.every(isEmptyLine));
  const dirty = editing && hasDraft(songId), fileOld = !dirty && FS_OK && !!song.file && !!linkHandle && song.fileHash !== fileSig();
  ind.textContent = dirty ? '● ยังไม่ได้บันทึก' + (isTouch ? '' : ` (${K_MOD}S)`) : empty ? '' : fileOld ? '● ' + song.file + ' — ยังไม่ได้เขียนลงไฟล์' : '✓ บันทึกแล้ว' + (song.file ? ' · ' + song.file : '');
  ind.classList.toggle('dirty', dirty || fileOld);
  $('#b-save').classList.toggle('on', dirty || fileOld);
  $('#r-discard').disabled = !dirty;
}
$('#b-save').addEventListener('click', async () => { if (await saveSong() && page === 'edit') goBack(); });   // ⌘S stays on the edit page
$('#r-discard').addEventListener('click', discardDraft);
$('#fsa-copy').addEventListener('click', async () => { (await copyText('brave://flags/#file-system-access-api')) ? toast('คัดลอกแล้ว — วางในช่องที่อยู่ของ Brave') : toast('คัดลอกไม่ได้', true); });


/* =====================================================================
   FRETFLOW SHELL — pages (library / view / edit), theme, auto-scroll, wake lock, backup, boot
   ===================================================================== */
document.documentElement.classList.toggle('touch', isTouch);          // .desk items (PNG, folders, .gp) are computer-only
window.FFToast = toast;
let page = 'lib';
/* ---------- drafts: the edit page works on a draft; the view page, sets and exports use the saved version ---------- */
function canon(s) { return JSON.stringify(sanitizeSong(JSON.parse(JSON.stringify(s, noVC))), noVC); }
function hasDraft(id) { return !!(libCache[id] && libCache[id].draft); }
function enterEdit() {
  if (editing) return; editing = true;
  const e = libCache[songId], s2 = e && sanitizeSong(e.draft || e.song); if (s2) song = s2;   // always a copy: the saved version stays untouched
  baseSig = e ? canon(e.song) : null; renderSaveInd();
}
function leaveEdit() {
  if (!editing) return; save(); editing = false;
  const e = libCache[songId], s2 = e && sanitizeSong(e.song); if (s2) song = s2;
}
/** 💾: the draft becomes the saved version */
function commit() {
  if (!songId) return;
  if (!editing) { save(); return; }
  clearTimeout(saveTimer);
  const c = sanitizeSong(JSON.parse(JSON.stringify(song, noVC)));
  libPut(songId, { song: c, updated: Date.now(), draft: null }); baseSig = canon(c); renderSaveInd();
}
async function saveSong() { commit(); if (FS_OK) return saveToFolder(); toast('บันทึกแล้ว'); return true; }
function discardDraft() {
  if (!hasDraft(songId)) return toast('ไม่มีส่วนที่ยังไม่บันทึก');
  if (!confirm('ทิ้งส่วนที่แก้ไขแต่ยังไม่บันทึก แล้วกลับไปเป็นฉบับที่บันทึกล่าสุด?')) return;
  const e = libCache[songId], s2 = sanitizeSong(e.song); if (!s2) return;
  song = s2; libPut(songId, { song: e.song, updated: e.updated, draft: null }); baseSig = canon(e.song);
  sel = null; resetHistory(); afterChange(false); toast('ทิ้งฉบับร่างแล้ว');
}
function goBack() { const from = editFrom; go('view'); if (from === 'list') openDrawer(); }
let vwTop = false;   // scroll the view to the top at its next render (a hidden box ignores scrollTop)
function openSong(id) {
  const e = libCache[id], s2 = e && sanitizeSong(e.song); if (!s2) { toast('เปิดเพลงนี้ไม่ได้', true); return false; }
  if (id === songId) return true;
  vwTop = true;   // a new song starts at the top
  save(); editing = false; song = s2; songId = id; Object.assign(cur, { s: 0, l: 0, row: 'lyric', col: 0 }); sel = null; resetHistory(); restoreLink();
  return true;
}
function go(p, push = true) {
  if (p !== 'lib' && !songId) p = 'lib';
  if (p === 'edit' && page !== 'edit') editFrom = page === 'lib' || $('#drawer').classList.contains('open') ? 'list' : 'view';
  if (page === 'edit' && p !== 'edit') { leaveEdit(); vwTop = true; }
  if (p === 'edit') enterEdit();
  page = p; closeAllPops(); hideTip();
  if (p !== 'lib') closeDrawer();
  ['lib', 'view', 'edit'].forEach(x => { $('#page-' + x).hidden = x !== p; });
  document.body.dataset.page = p;
  if (p !== 'view') scrollToggle(false);
  wake(p === 'view');
  if (p === 'lib') { save(); openDrawer(); }
  else if (p === 'view') renderView();
  else { renderAll(); if (!isTouch) setTimeout(focusInput, 60); }
  const h = p === 'lib' ? '#/' : `#/${p}/${songId}`;
  if (push && location.hash !== h) history.pushState(null, '', h);
}
function route() {
  const m = /^#\/(view|edit)\/(.+)$/.exec(location.hash);
  if (m && (m[2] === songId || openSong(m[2]))) return go(m[1], false);
  // no song in the address: the last song stays behind, the song list slides over it
  if (songId && libCache[songId]) { go('view', false); history.replaceState(null, '', '#/view/' + songId); openDrawer(); }
  else go('lib', false);
}
window.addEventListener('popstate', route);

/* ---------- song list: drawer from the left ---------- */
let libSel = null, lpCtx = null, lpPress = null, lpSwallow = false;   // libSel: Set of ids while selecting
function openDrawer() { save(); closeAllPops(); showDrTab(drTab); $('#drawer').classList.add('open'); $('#scrim').hidden = false; }
function closeDrawer() { $('#drawer').classList.remove('open'); $('#scrim').hidden = true; libSel = null; }
$('#scrim').addEventListener('click', closeDrawer);
function renderLibPage() {
  const q = $('#lp-q').value.trim().toLowerCase(), by = $('#lp-sort').value;
  const key = v => (by === 'artist' ? (v.song.artist || '') + ' ' : '') + (v.song.title || '');
  const items = Object.entries(libCache).filter(([, v]) => v && v.song && !v.song.lshMedley)
    .filter(([, v]) => !q || ((v.song.title || '') + ' ' + (v.song.artist || '')).toLowerCase().includes(q))
    .sort((a, b) => by === 'recent' ? (b[1].updated || 0) - (a[1].updated || 0) : key(a[1]).localeCompare(key(b[1]), 'th'));
  $('#lp-list').innerHTML = items.length ? items.map(([id, v]) => {
    const sg = v.song, tabs = (sg.sections || []).reduce((n, x) => n + ((x.tabs || []).length), 0), on = libSel && libSel.has(id);
    return `<div class="lp-row${id === songId ? ' cur' : ''}${on ? ' sel' : ''}" data-lp-open="${id}">${libSel ? `<span class="lp-ck">${on ? I('check_circle', '✓') : I('radio_button_unchecked', '○')}</span>` : ''}<div class="lt"><b>${v.draft ? '<span class="lp-draft" title="มีส่วนที่แก้ไขแต่ยังไม่บันทึก">●</span> ' : ''}${esc(sg.title || (v.draft && v.draft.title) || 'ไม่มีชื่อเพลง')}</b><span>${esc([sg.artist, sg.key && 'Key ' + sg.key, sg.meta && sg.meta.tuning && FFTab.tuningName(sg.meta.tuning) !== 'E Standard' ? FFTab.tuningName(sg.meta.tuning) : ''].filter(Boolean).join(' · '))}</span></div>` +
      (tabs ? `<span class="lp-tab">TAB</span>` : '') + '</div>';
  }).join('') : `<div class="lp-empty">${q ? 'ไม่พบเพลงที่ค้นหา' : 'ยังไม่มีเพลง — กด ＋ เพื่อเริ่ม หรือนำเข้าเพลงจากเมนู ⋯'}</div>`;
  $('#lp-selbar').classList.toggle('hide', !libSel);
  if (libSel) $('#lp-selcount').textContent = `เลือก ${libSel.size} เพลง`;
  $('#lp-list').scrollTop = lpTop;
}
let lpTop = 0;   // the song list keeps its scroll until a new search or sort
$('#lp-list').addEventListener('scroll', e => { if (e.target.offsetParent) lpTop = e.target.scrollTop; });
$('#lp-q').addEventListener('input', () => { lpTop = 0; renderLibPage(); });
$('#lp-sort').addEventListener('change', () => { lpTop = 0; renderLibPage(); });
function startSelect(id) { libSel = new Set(id ? [id] : []); renderLibPage(); }
function dupSong(id) { const v = libCache[id]; if (!v) return; const c = JSON.parse(JSON.stringify(v.song)); c.title = (c.title || '') + ' (สำเนา)'; c.file = ''; libPut(newSongId(), { song: c, updated: Date.now() }); renderLibPage(); toast('ทำสำเนาแล้ว'); }
function deleteSongs(ids) {
  if (!ids.length) return;
  const one = ids.length === 1 && libCache[ids[0]];
  if (!confirm((one ? 'ลบ “' + (one.song.title || 'ไม่มีชื่อเพลง') + '”' : `ลบ ${ids.length} เพลง`) + ' ออกจากคลัง?\nลบแล้วกู้คืนไม่ได้ (ยกเว้นมีไฟล์สำรอง)')) return;
  ids.forEach(id => { libDel(id); if (id === songId) { songId = null; song = blankSong(); } });
  libSel = null; renderLibPage();
  if (!songId && page !== 'lib') { page = 'lib'; ['lib', 'view', 'edit'].forEach(x => { $('#page-' + x).hidden = x !== 'lib'; }); history.replaceState(null, '', '#/'); }
}
/** share songs as one .txt file (FretFlow JSON inside) through the share sheet; the other device imports it from ⋯ → นำเข้าเพลง */
async function shareSongs(ids) {
  save();
  const songs = ids.filter(id => libCache[id]).map(id => ({ id, updated: libCache[id].updated, song: libCache[id].song }));
  if (!songs.length) return;
  const base = songs.length === 1 ? (songs[0].song.title || '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'เพลง' : `FretFlow ${songs.length} เพลง`;
  const file = new File([JSON.stringify({ app: 'FretFlow', v: 1, exported: new Date().toISOString(), songs }, noVC)], base + '.txt', { type: 'text/plain' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: base }); } catch (e) { if (e && e.name !== 'AbortError') download(file, file.name); }
  } else download(file, file.name);
}
const lpList = $('#lp-list');
lpList.addEventListener('click', e => {
  if (lpSwallow) { lpSwallow = false; return; }
  const r = e.target.closest('[data-lp-open]'); if (!r) return;
  const id = r.dataset.lpOpen;
  if (libSel) { libSel.has(id) ? libSel.delete(id) : libSel.add(id); renderLibPage(); return; }
  if (openSong(id)) { setPlay = null; closeDrawer(); go('view'); }
});
// right click → row menu · long press → select mode
lpList.addEventListener('contextmenu', e => {
  e.preventDefault();
  const r = e.target.closest('[data-lp-open]'); if (!r || lpSwallow || libSel) return;
  lpCtx = r.dataset.lpOpen; openPop('p-lprow', { getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }) });
});
lpList.addEventListener('pointerdown', e => {
  lpSwallow = false;   // a new press: the click after a long press (if the browser sends one) is over
  const r = e.target.closest('[data-lp-open]'); if (!r || e.button !== 0 || libSel) return;
  lpPress = { x: e.clientX, y: e.clientY, t: setTimeout(() => { lpPress = null; lpSwallow = true; closeAllPops(); startSelect(r.dataset.lpOpen); if (navigator.vibrate) navigator.vibrate(15); }, 450) };
});
lpList.addEventListener('pointermove', e => { if (lpPress && Math.abs(e.clientX - lpPress.x) + Math.abs(e.clientY - lpPress.y) > 8) { clearTimeout(lpPress.t); lpPress = null; } });
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => lpList.addEventListener(ev, () => { if (lpPress) { clearTimeout(lpPress.t); lpPress = null; } }));
$('#p-lprow').addEventListener('click', e => {
  const b = e.target.closest('[data-lprow]'); if (!b || !lpCtx) return;
  const id = lpCtx, a = b.dataset.lprow; closeAllPops();
  if (a === 'edit') { if (openSong(id)) { closeDrawer(); go('edit'); } }
  else if (a === 'dup') dupSong(id);
  else if (a === 'share') shareSongs([id]);
  else if (a === 'select') startSelect(id);
  else if (a === 'del') deleteSongs([id]);
});
/* ---------- sets: ordered song lists (drawer tab "Sets"), played with edge taps / swipes ---------- */
let sets = [], drTab = 'songs', drSet = null, setPlay = null;   // setPlay: { id, i } while reading a set
const saveSets = () => idb.set('sets', sets);
const setById = id => id === 'lsh' ? lshSet : sets.find(x => x.id === id);
const setSongs = st => st.songs.filter(id => libCache[id]);         // songs deleted from the library drop out
function showDrTab(t) {
  drTab = t; $$('.dr-tabs [data-drtab]').forEach(b => b.classList.toggle('on', b.dataset.drtab === t));
  $('#dr-songs').classList.toggle('hide', t !== 'songs'); $('#dr-sets').classList.toggle('hide', t !== 'sets'); $('#dr-lsh').classList.toggle('hide', t !== 'lsh');
  if (t === 'sets') renderSets(); else if (t === 'lsh') lshOpen(); else renderLibPage();
}
$$('.dr-tabs [data-drtab]').forEach(b => b.addEventListener('click', () => showDrTab(b.dataset.drtab)));
function renderSets() {
  const st = drSet && setById(drSet); if (!st) drSet = null;
  if (!st) {
    $('#st-head').innerHTML = `<b>เซ็ต</b><span class="sp"></span><button class="tb ic" data-act="set-new" data-tip="เซ็ตใหม่">${I('add', '＋')}</button>`;
    $('#st-list').innerHTML = sets.length ? sets.map(x => `<div class="lp-row" data-set-open="${x.id}"><div class="lt"><b>${esc(x.name)}</b><span>${setSongs(x).length} เพลง</span></div></div>`).join('')
      : '<div class="lp-empty">ยังไม่มีเซ็ต — กด ＋ เพื่อสร้าง</div>';
    return;
  }
  const ids = setSongs(st);
  $('#st-head').innerHTML = `<button class="tb ic" data-act="set-back" data-tip="เซ็ตทั้งหมด">${I('chevron_left', '‹')}</button><b class="st-name">${esc(st.name)}</b><span class="sp"></span><button class="tb ic" data-act="set-add" data-tip="เพิ่ม / เรียงเพลง">${I('edit', '✎')}</button>`;
  $('#st-list').innerHTML = ids.length ? ids.map((id, i) => { const sg = libCache[id].song; return `<div class="lp-row${setPlay && setPlay.id === st.id && setPlay.i === i ? ' cur' : ''}" data-set-song="${i}"><span class="st-n">${i + 1}</span><div class="lt"><b>${esc(sg.title || 'ไม่มีชื่อเพลง')}</b><span>${esc([sg.artist, sg.key && 'Key ' + sg.key].filter(Boolean).join(' · '))}</span></div></div>`; }).join('')
    : '<div class="lp-empty">เซ็ตนี้ยังไม่มีเพลง — กด ✎ เพื่อเพิ่ม</div>';
}
async function newSet() {
  const name = await ask('ชื่อเซ็ตใหม่', 'เช่น งานวันศุกร์'); if (!name) return;
  const st = { id: newSongId(), name, songs: [], updated: Date.now() }; sets.push(st); saveSets();
  drSet = st.id; renderSets(); openSetAdd();
}
const stList = $('#st-list');
let stPress = null, stCtx = null, stSwallow = false;
stList.addEventListener('click', e => {
  if (stSwallow) { stSwallow = false; return; }
  const o = e.target.closest('[data-set-open]'); if (o) { drSet = o.dataset.setOpen; renderSets(); return; }
  const r = e.target.closest('[data-set-song]'); if (r) playSet(drSet, +r.dataset.setSong);
});
// right click / long press on a set → rename / delete
const setMenu = (id, x, y) => { stCtx = id; openPop('p-setrow', { getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y }) }); };
stList.addEventListener('contextmenu', e => { e.preventDefault(); const o = e.target.closest('[data-set-open]'); if (o && !stSwallow) setMenu(o.dataset.setOpen, e.clientX, e.clientY); });
stList.addEventListener('pointerdown', e => {
  stSwallow = false; const o = e.target.closest('[data-set-open]'); if (!o || e.button !== 0) return;
  stPress = { x: e.clientX, y: e.clientY, t: setTimeout(() => { stPress = null; stSwallow = true; setMenu(o.dataset.setOpen, e.clientX, e.clientY); }, 450) };
});
stList.addEventListener('pointermove', e => { if (stPress && Math.abs(e.clientX - stPress.x) + Math.abs(e.clientY - stPress.y) > 8) { clearTimeout(stPress.t); stPress = null; } });
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => stList.addEventListener(ev, () => { if (stPress) { clearTimeout(stPress.t); stPress = null; } }));
$('#p-setrow').addEventListener('click', async e => {
  const b = e.target.closest('[data-setrow]'), st = stCtx && setById(stCtx); if (!b || !st) return; closeAllPops();
  if (b.dataset.setrow === 'rename') { const n = await ask('เปลี่ยนชื่อเซ็ต', '', st.name); if (n) { st.name = n; st.updated = Date.now(); saveSets(); renderSets(); } }
  else if (confirm('ลบเซ็ต “' + st.name + '”?\n(เพลงในคลังไม่ถูกลบ)')) { sets = sets.filter(x => x !== st); if (setPlay && setPlay.id === st.id) setPlay = null; saveSets(); renderSets(); renderView(); }
});

/* add / order songs: left = every song (tap adds to the end, repeats allowed), right = the set, drag ≡ to reorder */
let saList = null;
function openSetAdd() {
  const st = setById(drSet); if (!st) return;
  saList = setSongs(st).slice(); $('#sa-title').textContent = st.name; $('#sa-q').value = '';
  renderSetAdd(); openModal('m-setadd');
}
function renderSetAdd() {
  const q = $('#sa-q').value.trim().toLowerCase();
  const all = Object.entries(libCache).filter(([, v]) => v && v.song && !v.song.lshMedley && (!q || ((v.song.title || '') + ' ' + (v.song.artist || '')).toLowerCase().includes(q)))
    .sort((a, b) => (a[1].song.title || '').localeCompare(b[1].song.title || '', 'th'));
  const row = (sg, extra) => `<div class="lt"><b>${esc(sg.title || 'ไม่มีชื่อเพลง')}</b><span>${esc([sg.artist, sg.key].filter(Boolean).join(' · '))}</span></div>${extra}`;
  $('#sa-all').innerHTML = all.map(([id, v]) => { const n = saList.filter(x => x === id).length; return `<div class="sa-row" data-sa-add="${id}">${row(v.song, n ? `<span class="sa-cnt">✓${n > 1 ? ' ×' + n : ''}</span>` : '')}</div>`; }).join('') || '<div class="lp-empty">ไม่พบเพลง</div>';
  $('#sa-set').innerHTML = saList.map((id, i) => `<div class="sa-row" data-sa-i="${i}"><span class="sa-grip" data-sa-grip="${i}">${I('drag_indicator', '≡')}</span><span class="st-n">${i + 1}</span>${row(libCache[id].song, `<button class="mini ic" data-sa-del="${i}" data-tip="เอาออกจากเซ็ต">${I('close', '✕')}</button>`)}</div>`).join('') || '<div class="lp-empty">แตะเพลงทางซ้ายเพื่อเพิ่ม</div>';
  $('#sa-cap').textContent = `ลำดับในเซ็ต · ${saList.length} เพลง`;
}
$('#sa-q').addEventListener('input', renderSetAdd);
$('#sa-all').addEventListener('click', e => { const r = e.target.closest('[data-sa-add]'); if (!r) return; saList.push(r.dataset.saAdd); renderSetAdd(); const L = $('#sa-set'); L.scrollTop = L.scrollHeight; });
$('#sa-set').addEventListener('click', e => { const d = e.target.closest('[data-sa-del]'); if (d) { saList.splice(+d.dataset.saDel, 1); renderSetAdd(); } });
$('#sa-set').addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-sa-grip]'); if (!g) return; e.preventDefault();
  let from = +g.dataset.saGrip; const L = $('#sa-set');
  L.querySelector(`[data-sa-i="${from}"]`).classList.add('drag');
  const mv = ev => {
    const rows = [...L.querySelectorAll('[data-sa-i]')];
    let to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }); if (to < 0) to = rows.length - 1; else if (to > from) to--;
    if (to !== from) { const [x] = saList.splice(from, 1); saList.splice(to, 0, x); from = to; renderSetAdd(); L.querySelector(`[data-sa-i="${from}"]`).classList.add('drag'); }
    const b = L.getBoundingClientRect(); if (ev.clientY < b.top + 30) L.scrollTop -= 12; else if (ev.clientY > b.bottom - 30) L.scrollTop += 12;
  };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); renderSetAdd(); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
});
$('#sa-ok').addEventListener('click', () => { const st = setById(drSet); if (st) { st.songs = saList.slice(); st.updated = Date.now(); saveSets(); } closeModal('m-setadd'); renderSets(); renderView(); });

/* ---------- LSH: the band's live queue from Live Stage Hub ----------
   Same origin as LSH (teerat2539.github.io), so its login (localStorage 'lsh_session') is read directly.
   Read-only: the queue streams over Firebase REST (EventSource); songs missing here are copied in once
   (band's own chords songContent/{id} first, else the chord bank), then the local copy always wins. */
const LSH_DB = 'https://pgl8vtb-default-rtdb.asia-southeast1.firebasedatabase.app', LSH_CHORDS = 'https://live-stage-chords-default-rtdb.asia-southeast1.firebasedatabase.app';
const lshUrl = (db, path) => db + '/' + path.split('/').map(encodeURIComponent).join('/') + '.json';
const lshGet = async (db, path) => { const r = await fetch(lshUrl(db, path)); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
const lshSet = { id: 'lsh', name: 'LSH', songs: [] };
const lsh = { band: '', items: [], at: 0, live: false, es: null, map: [], busy: new Set(), none: new Set() };
const lshNorm = s => String(s || '').toLowerCase().replace(/[\s\-–—_.,'"()!?]/g, '');
const lshSemis = (from, to) => (((parseKey(to).idx - parseKey(from).idx) % 12 + 12) % 12 + 17) % 12 - 5;
function lshSession() {
  try { const s = JSON.parse(localStorage.getItem('lsh_session') || 'null'); return s && s.userType === 'member' && s.username && +s.expiresAt > Date.now() ? s : null; } catch (e) { return null; }
}
const lshBands = s => [...new Set([s.room, ...(s.bands || [])].filter(Boolean))];
function lshQueue(q) {
  let a = (q && q.songs) || [];
  if (!Array.isArray(a)) a = Object.keys(a).sort((x, y) => x - y).map(k => a[k]);
  return a.filter(x => x && x.status !== 'removed' && x.type !== 'dummy_start' && x.type !== 'dummy_end')
    .map(x => ({ id: String(x.id || ''), songId: String(x.songId || ''), title: String(x.title || ''), artist: String(x.artist || ''), key: x.key && x.key !== '-' ? String(x.key) : '',
      type: x.type === 'break' ? 'break' : 'song', parts: Array.isArray(x.parts) && x.parts.length ? x.parts.filter(p => p && p.songId) : null }));
}
function lshMark(id, sid) { const e = libCache[id]; e.song.lsh = sid; if (id === songId) song.lsh = sid; libPut(id, { song: e.song, updated: e.updated }); }
/** local song for an LSH song id: linked before, else same title (+ artist) — linked from then on */
function lshFind(sid, title, artist) {
  const ids = Object.keys(libCache).filter(id => libCache[id] && libCache[id].song);
  let hit = ids.find(id => libCache[id].song.lsh === sid); if (hit || !title) return hit || null;
  const t = lshNorm(title), a = lshNorm(artist);
  hit = lshLocal(title, artist, true);
  if (hit) lshMark(hit, sid);
  return hit || null;
}
/** local song with this title (and artist, when both have one); unlinked: skip songs already linked to another LSH song */
function lshLocal(title, artist, unlinked) {
  const t = lshNorm(title), a = lshNorm(artist);
  return Object.keys(libCache).find(id => { const s = libCache[id] && libCache[id].song; return s && !s.lshMedley && !(unlinked && s.lsh) && lshNorm(s.title) === t && (!a || !s.artist || lshNorm(s.artist) === a); }) || null;
}
/** LSH lines {c: chord line, l: lyrics, a: chord offsets in l} → FretFlow lines (columns are graphemes) */
function lshLines(lines) {
  const out = [];
  (lines || []).forEach(ln => {
    if (!ln) return;
    const c = String(ln.c || '').replace(/\[([x×X]\s?\d+)\]/g, ' $1 '), l = String(ln.l || ''), a = Array.isArray(ln.a) ? ln.a : null;
    const cl = c.trim() ? analyzeChordLine(c) : null, chs = cl ? cl.chords.filter(x => !isBar(x.text)) : [];
    if (cl && l && a && a.length === chs.length && chs.length) {
      const pos = a.map(x => gLen(l.slice(0, +x || 0))), g = graphemes(l);
      let j = 0; const placed = cl.chords.map(x => {
        if (!isBar(x.text)) return { col: pos[j++], text: x.text };
        // a bar sits between its two chords in the same proportion as on the chord line
        const p = chs[j - 1], q = chs[j];
        const lo = p ? pos[j - 1] + 1 : 0, hi = q ? pos[j] - 1 : Infinity;
        const want = !p ? pos[0] - (q.col - x.col) : !q ? pos[j - 1] + (x.col - p.col) : pos[j - 1] + Math.round((x.col - p.col) * (pos[j] - pos[j - 1]) / Math.max(1, q.col - p.col));
        // never inside a word (Thai would split): the nearest space between the chords, past the lyrics, or dropped
        let best = -1; for (let k = lo; k <= Math.min(hi, g.length); k++) if ((k === g.length || g[k] === ' ' || (!p && k === 0)) && (best < 0 || Math.abs(k - want) < Math.abs(best - want))) best = k;
        if (best < 0 && !q && want >= g.length) best = want;
        return best < 0 ? null : { col: best, text: x.text };
      }).filter(Boolean);
      out.push(mkLine(l, normalizeChords(placed)));
      cl.repeats.forEach(r => out.push(mkLine('{c: ' + r + '}')));
    } else if (c.trim() || l.trim()) out.push(...importText([c, l].filter(x => x.trim()).join('\n')).lines);
  });
  return out;
}
function lshToSong(rec, sid, title, artist) {
  const s = blankSong(); s.title = title || rec.t || ''; s.artist = artist || rec.a || ''; s.key = rec.k ? normKey(rec.k) : ''; s.lsh = sid;
  if (rec.ts) s.meta.time = String(rec.ts); if (+rec.b > 0) s.meta.tempo = String(rec.b);
  // through the importer's own section step, so repeat marks ([x2]) become "(2 times)" as on any import
  const lines = (rec.s || []).filter(x => x && !x.div).flatMap(x => [mkLine('{c: ' + String(x.name || '').replace(/[{}]/g, '') + '}'), ...lshLines(x.lines), mkLine('')]);
  s.sections = linesToSections(lines, {}); s.sections.forEach(x => x.lines.forEach(barsFromLyrics));
  return sanitizeSong(s);
}
/** copy in queue songs this device doesn't have yet (once each) */
async function lshFill() {
  if (!navigator.onLine) return;
  const want = [];
  lsh.items.forEach(it => { if (it.type !== 'song') return; if (it.parts) it.parts.forEach(p => want.push({ sid: String(p.songId) })); else if (it.songId) want.push({ sid: it.songId, title: it.title, artist: it.artist }); });
  const todo = want.filter(w => !lsh.busy.has(w.sid) && !lsh.none.has(w.sid) && !lshFind(w.sid, w.title, w.artist));
  if (!todo.length) return;
  todo.forEach(w => lsh.busy.add(w.sid)); lshRender();
  for (const w of todo) {
    try {
      const [sg, own] = await Promise.all([lshGet(LSH_DB, 'songs/' + w.sid), lshGet(LSH_DB, 'songContent/' + w.sid)]);
      const meta = sg || {};
      if (!lshFind(w.sid, w.title || meta.title, w.artist || meta.artist)) {
        const rec = own && own.s ? own : meta.bk ? await lshGet(LSH_CHORDS, 'chordBank/' + meta.bk) : null;
        if (rec && rec.s) libPut(newSongId(), { song: lshToSong(rec, w.sid, w.title || meta.title, w.artist || meta.artist), updated: Date.now() });
        else lsh.none.add(w.sid);
      }
    } catch (e) {}   // offline / slow: tried again on the next queue change
    lsh.busy.delete(w.sid);
  }
  lshSync(false);
}
/* ---------- new song from LSH: search the band's songs (main) and the chord catalog (second) ---------- */
let lshCat = null;   // [{src: 'main'|'cat', sid, bk, t, a, k, n}] — kept in IndexedDB, refreshed once a day when online
async function lshCatLoad() {
  if (!lshCat) { const c = await idb.get('lshcat'); if (c && c.rows) { lshCat = c.rows; lshCat.at = c.at; } }
  if ((!lshCat || Date.now() - lshCat.at > 864e5) && navigator.onLine) {
    $('#lf-st').textContent = 'กำลังโหลดรายชื่อเพลงจาก LSH… (ครั้งแรกอาจนานสักครู่)';
    try {
      const [main, cat] = await Promise.all([lshGet(LSH_DB, 'songs'), lshGet(LSH_CHORDS, 'catalogIndex')]);
      const rows = [], bks = new Set();
      Object.entries(main || {}).forEach(([sid, x]) => { if (!x || !x.title) return; rows.push({ src: 'main', sid, bk: x.bk || '', t: String(x.title), a: String(x.artist || ''), k: String(x.key || '') }); if (x.bk) bks.add(x.bk); });
      Object.values(cat || {}).forEach(x => { if (Array.isArray(x) && x[0] && x[1] && !bks.has(x[0])) rows.push({ src: 'cat', bk: String(x[0]), t: String(x[1]), a: String(x[2] || ''), k: String(x[3] || '') }); });
      const at = Date.now(); idb.set('lshcat', { at, rows }); lshCat = rows; lshCat.at = at;
    } catch (e) { if (!lshCat) { $('#lf-st').textContent = 'โหลดรายชื่อเพลงไม่สำเร็จ — ลองใหม่อีกครั้ง'; return; } }
  }
  if (!lshCat) { $('#lf-st').textContent = 'ต่ออินเทอร์เน็ตก่อน เพื่อโหลดรายชื่อเพลงจาก LSH'; return; }
  lshCat.forEach(r => { if (!r.n) r.n = lshNorm(r.t + r.a); });
  $('#lf-st').textContent = `ฐานหลัก ${lshCat.filter(r => r.src === 'main').length} · คลังคอร์ด ${lshCat.filter(r => r.src === 'cat').length} เพลง`;
  lshFindRender();
}
function lshFindOpen() {
  if (!lshSession()) { toast('ล็อกอินแอป LSH ก่อน (สมาชิก) แล้วกลับมาใหม่', true); return; }
  $('#lf-q').value = ''; $('#lf-list').innerHTML = ''; $('#lf-st').textContent = '';
  openModal('m-lshfind'); setTimeout(() => $('#lf-q').focus(), 30);
  lshCatLoad();
}
function lshFindRender() {
  const q = lshNorm($('#lf-q').value), L = $('#lf-list');
  if (!lshCat || !q) { L.innerHTML = lshCat ? '<div class="lp-empty">พิมพ์ชื่อเพลงหรือศิลปิน</div>' : ''; return; }
  const hits = lshCat.filter(r => r.n.includes(q)).sort((x, y) => (x.src === 'main' ? 0 : 1) - (y.src === 'main' ? 0 : 1)).slice(0, 60);
  L.innerHTML = hits.map(r => {
    const have = (r.sid && Object.values(libCache).some(e => e && e.song && e.song.lsh === r.sid)) || lshLocal(r.t, r.a);
    return `<div class="lp-row" data-lf="${lshCat.indexOf(r)}"><div class="lt"><b>${esc(r.t)}</b><span>${esc([r.a, r.k && 'Key ' + r.k].filter(Boolean).join(' · '))}</span></div>` +
      (have ? '<span class="lf-have">มีในเครื่องแล้ว</span>' : '') + `<span class="lf-src${r.src === 'main' ? ' main' : ''}">${r.src === 'main' ? 'หลัก' : 'รอง'}</span></div>`;
  }).join('') || '<div class="lp-empty">ไม่พบเพลงนี้ใน LSH</div>';
}
async function lshFindPick(r) {
  // already here → open it (a main-list song gets linked, so the LSH queue opens this one too)
  let id = r.src === 'main' ? lshFind(r.sid, r.t, r.a) : lshLocal(r.t, r.a);
  if (!id) {
    if (!navigator.onLine) return toast('ต่ออินเทอร์เน็ตก่อน เพื่อดึงคอร์ด', true);
    toast('กำลังดึงคอร์ด ' + r.t + '…');
    try {
      const own = r.src === 'main' ? await lshGet(LSH_DB, 'songContent/' + r.sid) : null;
      const rec = own && own.s ? own : r.bk ? await lshGet(LSH_CHORDS, 'chordBank/' + r.bk) : null;
      if (!rec || !rec.s) return toast('เพลงนี้ไม่มีคอร์ดใน LSH', true);
      id = newSongId(); libPut(id, { song: lshToSong(rec, r.src === 'main' ? r.sid : '', r.t, r.a), updated: Date.now() });
    } catch (e) { return toast('ดึงคอร์ดไม่สำเร็จ ลองใหม่อีกครั้ง', true); }
  }
  closeModal('m-lshfind');
  if (openSong(id)) { setPlay = null; closeDrawer(); go('view'); }
}
$('#lf-q').addEventListener('input', lshFindRender);
$('#lf-list').addEventListener('click', e => { const r = e.target.closest('[data-lf]'); if (r && lshCat) lshFindPick(lshCat[+r.dataset.lf]); });
function lshPickSec(src, x) {
  const n = String(x.n || '').trim().toLowerCase(), i = +x.i || 0;
  const c = src.sections.map((sc, k) => [sc, k]).filter(([sc]) => n && sc.name.trim().toLowerCase() === n);
  return c.length ? c.sort((p, q) => Math.abs(p[1] - i) - Math.abs(q[1] - i))[0][0] : src.sections[i] || null;
}
/** a medley = one page: the chosen sections of each song, each song in its queue key */
function lshMedley(it) {
  const id = 'lshm_' + lshNorm(lsh.band) + '_' + it.id, s = blankSong(); s.title = it.title || 'เมดเลย์'; s.lshMedley = it.id; s.sections = [];
  it.parts.forEach((pt, pi) => {
    const lid = lshFind(String(pt.songId)), src = lid && libCache[lid].song; if (!src) return;
    const secs = (pt.secs && pt.secs.length ? pt.secs.map(x => lshPickSec(src, x)) : src.sections).filter(Boolean);
    const n = pt.key && src.key ? lshSemis(src.key, pt.key) : 0, pk = src.key ? (n ? transposeKey(src.key, n) : src.key) : '';
    secs.forEach((sc, k) => {
      const c = JSON.parse(JSON.stringify(sc)); c.id = 'm' + pi + '_' + k;
      if (k === 0) c.name = src.title + (c.name ? ' · ' + c.name : '');
      const sk = c.key ? transposeKey(c.key, n) : pk; transposeSection(c, n, sk); c.key = sk;
      s.sections.push(c);
    });
    if (!s.key) s.key = pk;
  });
  if (!s.sections.length) return null;
  s.sections.forEach(c => { if (c.key === s.key) c.key = ''; });
  const s2 = sanitizeSong(s);
  libPut(id, { song: s2, updated: Date.now() });
  // shortcut: rebuilt on every queue change, so edits made on the medley page itself are replaced — edit the songs instead
  if (id === songId && JSON.stringify(s2.sections) !== JSON.stringify(song.sections)) { song = sanitizeSong(s2); renderView(); }
  return id;
}
/** queue → the 'lsh' set played like any set (edge taps / swipes) */
function lshSync(fill = true) {
  lsh.map = []; lshSet.songs = [];
  lsh.items.forEach(it => {
    if (it.type !== 'song') return;
    const id = it.parts ? lshMedley(it) : it.songId ? lshFind(it.songId, it.title, it.artist) : null;
    if (id) { lsh.map.push(it); lshSet.songs.push(id); }
  });
  lshSet.name = 'LSH · ' + lsh.band;
  // medley pages that left the live queue are dropped
  const mp = 'lshm_' + lshNorm(lsh.band) + '_';
  if (lsh.live) Object.keys(libCache).forEach(id => { if (id.startsWith(mp) && id !== songId && !lshSet.songs.includes(id)) libDel(id); });
  if (setPlay && setPlay.id === 'lsh') {
    const k = lshSet.songs.indexOf(songId);
    if (k < 0) setPlay = null; else { setPlay.i = k; lshKey(); }
    renderView();
  }
  lshRender();
  if (fill) lshFill();
}
/** the open song follows the key chosen in the queue (medleys are built in their keys already) */
function lshKey() {
  const it = setPlay && setPlay.id === 'lsh' && lsh.map[setPlay.i];
  if (!it || it.parts || !it.key || !song.key) return;
  const n = lshSemis(song.key, it.key); if (n !== ui.transpose) { ui.transpose = n; scheduleSave(); }
}
function lshSetQueue(q) {
  lsh.items = lshQueue(q); lsh.at = Date.now(); lsh.live = true;
  try { localStorage.setItem('fretflow:lsh:q:' + lsh.band, JSON.stringify({ items: lsh.items, at: lsh.at })); } catch (e) {}
  lshSync();
}
function lshConnect(band) {
  if (lsh.es) { lsh.es.close(); lsh.es = null; }
  lsh.band = band; lsh.live = false; lsh.items = []; lsh.at = 0;
  try { const c = JSON.parse(localStorage.getItem('fretflow:lsh:q:' + band) || 'null'); if (c) { lsh.items = c.items || []; lsh.at = c.at || 0; } } catch (e) {}
  lshSync(false);
  const path = 'rooms/' + band + '/queue', es = new EventSource(lshUrl(LSH_DB, path)); lsh.es = es;
  const on = e => { let d; try { d = JSON.parse(e.data); } catch (x) { return; } if (lsh.es !== es) return;
    if (d.path === '/') lshSetQueue(d.data); else lshGet(LSH_DB, path).then(q => { if (lsh.es === es) lshSetQueue(q); }).catch(() => {}); };
  es.addEventListener('put', on); es.addEventListener('patch', on);
  es.onerror = () => { if (lsh.es === es) { lsh.live = false; lshRender(); } };   // EventSource reconnects by itself
}
function lshOpen() {
  const s = lshSession();
  if (!s) {
    if (lsh.es) { lsh.es.close(); lsh.es = null; }
    $('#lsh-head').innerHTML = '<b>LSH</b>';
    $('#lsh-list').innerHTML = `<div class="lp-empty">ล็อกอินแอป LSH ด้วย Username และ PIN ของสมาชิกก่อน<br>แล้วกลับมาที่แท็บนี้<br><br><a class="btn" href="../live-stage-hub/" target="_blank" rel="noopener">${I('open_in_new', '↗')} เปิดแอป LSH</a></div>`;
    return;
  }
  const bands = lshBands(s); let b = localStorage.getItem('fretflow:lshBand');
  if (!bands.includes(b)) b = s.room || bands[0];
  if (b !== lsh.band || !lsh.es) lshConnect(b); else lshRender();
}
function lshRender() {
  if (drTab !== 'lsh') return;
  const s = lshSession(); if (!s) return lshOpen();
  const bands = lshBands(s), t = lsh.at ? new Date(lsh.at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '';
  $('#lsh-head').innerHTML = (bands.length > 1 ? `<select class="inp lsh-band" id="lsh-band">${bands.map(x => `<option${x === lsh.band ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>` : `<b class="st-name">${esc(lsh.band)}</b>`)
    + `<span class="sp"></span><span class="lsh-st${lsh.live ? ' on' : ''}">${lsh.live ? 'คิวสด' : 'ออฟไลน์' + (t ? ' · คิวเมื่อ ' + t : '')}</span>`;
  let n = 0;
  $('#lsh-list').innerHTML = lsh.items.length ? lsh.items.map(it => {
    if (it.type === 'break') return `<div class="lsh-brk">${esc(it.title || 'พัก')}</div>`;
    n++;
    const k = lsh.map.indexOf(it), id = k >= 0 ? lshSet.songs[k] : null, sg = id && libCache[id].song;
    const tabs = sg ? sg.sections.reduce((m, x) => m + (x.tabs || []).length, 0) : 0;
    const sids = it.parts ? it.parts.map(p => String(p.songId)) : [it.songId];
    const note = id ? '' : sids.some(x => lsh.busy.has(x)) ? 'กำลังดึงคอร์ด…' : sids.every(x => lsh.none.has(x)) ? 'ไม่มีคอร์ดใน LSH' : 'ยังไม่มีในเครื่อง · ต่อเน็ตเพื่อดึงคอร์ด';
    const sub = it.parts ? 'เมดเลย์ ' + it.parts.length + ' เพลง' : [it.artist, it.key && 'Key ' + it.key].filter(Boolean).join(' · ');
    return `<div class="lp-row${id ? '' : ' off'}${setPlay && setPlay.id === 'lsh' && setPlay.i === k ? ' cur' : ''}" data-lsh-i="${k}"><span class="st-n">${n}</span><div class="lt"><b>${esc(it.title || 'ไม่มีชื่อเพลง')}</b><span>${esc(note || sub)}</span></div>${tabs ? '<span class="lp-tab">TAB</span>' : ''}</div>`;
  }).join('') : `<div class="lp-empty">${lsh.live ? 'คิวของวงนี้ยังว่าง' : 'ยังไม่มีคิวในเครื่อง — ต่อเน็ตเพื่อโหลดคิว'}</div>`;
}
$('#lsh-head').addEventListener('change', e => { if (e.target.id === 'lsh-band') { localStorage.setItem('fretflow:lshBand', e.target.value); lshConnect(e.target.value); } });
$('#lsh-list').addEventListener('click', e => {
  const r = e.target.closest('[data-lsh-i]'); if (!r) return;
  const k = +r.dataset.lshI; if (k < 0) return toast('เพลงนี้ยังไม่มีคอร์ดในเครื่อง', true);
  playSet('lsh', k);
});
// came back from logging in to LSH (other tab / app)
window.addEventListener('storage', e => { if (e.key === 'lsh_session' && drTab === 'lsh') lshOpen(); });
window.addEventListener('focus', () => { if (drTab === 'lsh') lshOpen(); });

/* reading a set: the outer quarter of the screen (tap) or a sideways swipe moves to the previous / next song */
function playSet(id, i) {
  const st = setById(id), ids = st ? setSongs(st) : []; if (!ids.length) return;
  i = Math.max(0, Math.min(ids.length - 1, i));
  if (!openSong(ids[i])) return;
  setPlay = { id, i }; if (id === 'lsh') lshKey(); closeDrawer(); go('view'); scrollToggle(false); $('#vw-scroll').scrollTop = 0;
}
function setStep(d) {
  const st = setPlay && setById(setPlay.id); if (!st) return;
  const n = setSongs(st).length, i = setPlay.i + d;
  if (i < 0) return toast('เพลงแรกของเซ็ต'); if (i >= n) return toast('จบเซ็ตแล้ว');
  playSet(st.id, i);
}
(() => {
  const box = $('#vw-scroll'); let p0 = null;
  box.addEventListener('pointerdown', e => { p0 = setPlay && e.isPrimary ? { x: e.clientX, y: e.clientY, t: Date.now() } : null; });
  box.addEventListener('pointerup', e => {
    if (!p0 || !setPlay) return; const dx = e.clientX - p0.x, dy = e.clientY - p0.y, dt = Date.now() - p0.t; p0 = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) return setStep(dx < 0 ? 1 : -1);   // swipe left = next
    if (Math.abs(dx) + Math.abs(dy) > 10 || dt > 500 || e.target.closest('button,a,input,[data-tabtog]')) return;
    const r = box.getBoundingClientRect(), q = (e.clientX - r.left) / r.width;
    if (q > 0.75) setStep(1); else if (q < 0.25) setStep(-1);
  });
  box.addEventListener('pointercancel', () => { p0 = null; });
})();
Object.assign(ACTIONS, { 'set-new': newSet, 'set-back': () => { drSet = null; renderSets(); }, 'set-add': openSetAdd });
$('#b-libmenu').addEventListener('click', e => openPop('p-libmenu', e.currentTarget, true));

/* ---------- view page ---------- */
const A4_W = 794;   // 210 mm at 96 dpi
function renderView() {
  if (page !== 'view') return;
  const n = ui.transpose, tk = song.key ? transposeKey(song.key, n) : '';
  const sp = setPlay && setById(setPlay.id), spIds = sp ? setSongs(sp) : [];
  if (sp && spIds[setPlay.i] !== songId) { const k = spIds.indexOf(songId); if (k >= 0) setPlay.i = k; else setPlay = null; }   // opened another song some other way
  const sub = setPlay ? `${sp.name} · ${setPlay.i + 1}/${spIds.length}` : song.artist;
  $('#page-view [data-act="go-edit"]').classList.toggle('has-draft', hasDraft(songId));
  $('#vw-title').innerHTML = `<b>${esc(song.title || 'ไม่มีชื่อเพลง')}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`;
  $('#vw-scroll').classList.toggle('setmode', !!setPlay);
  $('#vw-key').textContent = n ? `${tk || 'คีย์'} (${n > 0 ? '+' : ''}${n})` : (song.key ? 'Key ' + song.key : 'Key');
  $('#vw-key2').textContent = $('#vw-key').textContent;
  $('#vw-tpreset').disabled = !n;
  $$('#vw-mode button').forEach(b => b.classList.toggle('on', (b.dataset.pmode === 'compact') === ui.compact));
  const tabs = song.sections.flatMap(x => x.tabs || []);
  $('#vw-tabs').classList.toggle('hide', !tabs.length); harmTogUI();
  const anyOpen = tabs.some(b => !b.collapsed);
  $('#vw-tabs .ms').textContent = anyOpen ? 'unfold_less' : 'unfold_more';
  $('#vw-tabs .t').textContent = anyOpen ? 'ย่อแทปทั้งหมด' : 'ขยายแทปทั้งหมด';
  const box = $('#vw-scroll'), st = box.scrollTop;
  $('#vw').style.setProperty('--pvfont', THAI_FONT);
  // laid out as an A4-wide sheet, then zoomed to the screen width (same line breaks on every device)
  $('#vw').innerHTML = buildPreview(n, A4_W - 52, A4_W - 8);
  const z = Math.max(0.3, box.clientWidth / A4_W).toFixed(4);
  $('#vw').style.zoom = z; $('#vw').style.setProperty('--z', z);   // the end space is cut by z so it stays the same on screen
  box.scrollTop = vwTop && page === 'view' ? 0 : st; if (page === 'view') vwTop = false;
}
window.FFView = { refresh: renderView };

/* auto-scroll */
let scrRaf = null;
function scrollToggle(on = !scrRaf) {
  const el = $('#vw-scroll');
  if (on && !scrRaf) {
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) el.scrollTop = 0;
    let last = performance.now(), acc = 0;
    const step = t => {
      const v = +$('#vw-speed').value; acc += (t - last) / 1000 * (6 + v * v * 2.2); last = t;
      const px = Math.floor(acc); if (px) { el.scrollTop += px; acc -= px; }
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1) { scrollToggle(false); return; }
      scrRaf = requestAnimationFrame(step);
    };
    scrRaf = requestAnimationFrame(step);
  } else if (!on && scrRaf) { cancelAnimationFrame(scrRaf); scrRaf = null; }
  const b = $('#vw-play .ms'); if (b) { b.textContent = scrRaf ? 'pause' : 'play_arrow'; b.dataset.fb = scrRaf ? '❚❚' : '▶'; }
  $('#vw-play').classList.toggle('on', !!scrRaf);
}
$('#vw-speed').value = ui.speed || 3;
$('#vw-speed').addEventListener('input', e => { ui.speed = +e.target.value; scheduleSave(); });

/* keep the screen on while reading */
let wakeLock = null, wantWake = false;
async function wake(on) {
  wantWake = on;
  try {
    if (on && !wakeLock && navigator.wakeLock && !document.hidden) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && wantWake) wake(true); });

/* theme: system → light → dark */
const THEME_IC = { system: ['brightness_auto', '◐', 'ตามเครื่อง'], light: ['light_mode', '☀', 'สว่าง'], dark: ['dark_mode', '☾', 'มืด'] };
function applyTheme() {
  const t = document.documentElement.dataset.theme || 'system';
  $$('.theme-ic').forEach(el => { el.textContent = THEME_IC[t][0]; el.dataset.fb = THEME_IC[t][1]; });
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#F5EFE3';
}
function cycleTheme() {
  const order = ['system', 'light', 'dark'], t = order[(order.indexOf(document.documentElement.dataset.theme || 'system') + 1) % 3];
  document.documentElement.dataset.theme = t; try { localStorage.setItem('fretflow:theme', t); } catch (e) {}
  applyTheme(); toast('ธีม: ' + THEME_IC[t][2]);
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

/* backup: every song (with tabs) in one JSON file — move songs between computer and iPad */
function backupExport() {
  save();
  const songs = Object.entries(libCache).map(([id, v]) => ({ id, updated: v.updated, song: v.song }));
  const d = new Date(), stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  download(new Blob([JSON.stringify({ app: 'FretFlow', v: 1, exported: d.toISOString(), songs, sets }, noVC)], { type: 'application/json' }), `FretFlow-backup-${stamp}.json`);
  toast(`ส่งออก ${songs.length} เพลงแล้ว`);
}
$('#backup-in').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let o; try { o = JSON.parse(await f.text()); } catch (err) { return toast('ไฟล์นี้ไม่ใช่ไฟล์เพลงของ FretFlow', true); }
  if (!o || o.app !== 'FretFlow' || !Array.isArray(o.songs)) return toast('ไฟล์นี้ไม่ใช่ไฟล์เพลงของ FretFlow', true);
  let add = 0, skip = 0;
  for (const x of o.songs) {
    const s2 = x && sanitizeSong(x.song), id = x && typeof x.id === 'string' && x.id ? x.id : newSongId(); if (!s2) { skip++; continue; }
    const have = libCache[id];
    if (have && (have.updated || 0) >= (x.updated || 0)) { skip++; continue; }        // the copy on this device is newer
    libPut(id, { song: s2, updated: x.updated || Date.now() }); add++;
    if (id === songId) song = s2;
  }
  // sets from a backup: same id → the newer one wins
  let sAdd = 0;
  if (Array.isArray(o.sets)) for (const x of o.sets) {
    if (!x || typeof x.id !== 'string' || !Array.isArray(x.songs)) continue;
    const st = { id: x.id, name: String(x.name || 'เซ็ต').slice(0, 80), songs: x.songs.filter(i => typeof i === 'string'), updated: +x.updated || Date.now() };
    const k = sets.findIndex(y => y.id === st.id);
    if (k < 0) sets.push(st); else if ((sets[k].updated || 0) < st.updated) sets[k] = st; else continue;
    sAdd++;
  }
  if (sAdd) saveSets();
  renderLibPage(); renderSets(); renderView();
  toast(`นำเข้า ${add} เพลง` + (sAdd ? ` · ${sAdd} เซ็ต` : '') + (skip ? ` · ข้าม ${skip} เพลง (ในเครื่องใหม่กว่าหรือเหมือนกัน)` : ''));
});

Object.assign(ACTIONS, {
  'go-lib': () => openDrawer(), drawer: () => openDrawer(), 'go-view': () => go('view'), 'go-edit': () => go('edit'),
  theme: () => { closeAllPops(); cycleTheme(); },
  'harm-tog': () => { ui.noHarm = !ui.noHarm; closeAllPops(); harmTogUI(); renderPreviewNow(); scheduleSave(); },
  'tabs-all': () => { const any = song.sections.some(x => (x.tabs || []).some(b => !b.collapsed)); allTabsCollapsed(any); },
  'scroll-toggle': () => scrollToggle(),
  'share-song': () => { closeAllPops(); if (songId) shareSongs([songId]); },
  'lp-share': () => libSel && shareSongs([...libSel]), 'lp-del': () => libSel && deleteSongs([...libSel]), 'lp-selx': () => { libSel = null; renderLibPage(); },
  'backup-export': () => { closeAllPops(); backupExport(); }, 'backup-import': () => { closeAllPops(); $('#backup-in').click(); }
});

/* PWA: offline cache (only over https — GitHub Pages) */
// offline cache: show the running version, check for a new one on open / return, offer to reload when it's installed
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const sw = navigator.serviceWorker, had = !!sw.controller;
  sw.addEventListener('message', e => { if (e.data && e.data.version) $('#app-ver').textContent = 'FretFlow ' + e.data.version.replace('fretflow-', ''); });
  if (sw.controller) sw.controller.postMessage('version');
  sw.addEventListener('controllerchange', () => { if (had) $('#upd-bar').hidden = false; });
  sw.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
  $('#upd-bar').addEventListener('click', () => {
    if (document.body.classList.contains('te-open') && !confirm('กำลังแก้แทปอยู่ ถ้าโหลดใหม่ ส่วนที่ยังไม่กด "เสร็จ" จะหาย โหลดเลยไหม?')) return;
    location.reload();
  });
}

(async () => {
  await libBoot();
  sets = (await idb.get('sets')) || [];
  const hadSong = load();
  if (!hadSong) songId = null;
  fsBoot().then(() => { restoreLink(); renderSaveInd(); });
  assetsBoot(); applyTheme();
  applyFonts(false); resetTA();
  route();
})();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { scaleCache.clear(); renderEditor(false); });
window.__cps = { get song() { return song; }, cur, ui, get sel() { return sel; }, compileSong: () => compileSong(song, ui.transpose), renderSongImage, imgOpts, idb, get linkHandle() { return linkHandle; } };


})();
