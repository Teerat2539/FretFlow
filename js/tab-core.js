/* FretFlow — tab core: data model, ASCII import, smart transpose (pure logic, no DOM).
   Works in the browser (window.FFTab) and in Node (module.exports) for tests.

   block = { id, collapsed, perLine?, lines?:[bars per system], bars:[bar], phrases:[{a:beatId, b:beatId}],
             harm?:{ bars:[bar], phrases:[] } }   harm = second line played together (harmony); same bar count,
             its bars only hold beats — time signature / repeats / endings always come from the main bars
   bar   = { ts?:[num,den], rs?:true (repeat open), re?:2.. (repeat close, times played), alt?:[1,2..] (ending numbers),
             tempo?:bpm, dbl?:true (double bar line at the end), pickup?:true (first bar only, may be short), mark?:'section name', beats:[beat] }
           ts only where the time signature changes
   beat  = { id, dur:1|2|4|8|16|32|64, dot:0|1|2, tup:0|3|5|6|7|9|10|11|12|13, pm?, ring?, notes:[note],
             ferm?, stroke?:'d'|'u' (pick down ⊓ / up V), brush?:'d'|'u' (strum arrow), rasg?, fade?, sp?:'s'|'p' (slap / pop),
             trem?:8|16|32 (tremolo picking), wb?:{amt:tones like bends (<0 = down), dip?:true} (whammy bar),
             dyn?:'ppp'..'fff', hair?:'cr'|'dim' (crescendo / diminuendo, runs), text?:'…', chord?:{name, frets?:[6 frets, s1..s6, -1 = muted]} }
   note  = { s:1..6 (1 = high e), f:fret, hp?, sl?:true|'l' (shift / legato slide), slIn?:'u'|'d' (from below / above), slOut?:'d'|'u',
             bend?:{amt:.5|1|1.5|2, type:'b'|'br'|'pb'|'pbr'}, vib?:true|'w' (wide), ghost?, dead?, harm?:true|'a' (natural / artificial),
             tap?, tie?, acc?:1|2 (accent / heavy accent), stac?, trill?:fret, grace?:{f, l?:'h'|'s'} (before the beat, linked by H/P or slide) }
   hp = hammer-on/pull-off to the next note on the same string (H or P is read from the fret direction)
   sl = slide to the next note on the same string, tie = tied from the previous note on the same string */
(function (root) {
  'use strict';
  const MAX_FRET = 21, SPAN = 5;                 // 3NPS hand frame: lowest..highest fretted note ≤ 5 frets apart (6 frets)
  const TUNINGS = {                               // MIDI, index 0 = string 6 (low) … index 5 = string 1 (high)
    'E Standard': [40, 45, 50, 55, 59, 64],
    'Eb Standard': [39, 44, 49, 54, 58, 63],
    'Drop C#': [37, 44, 49, 54, 58, 63]
  };
  const TUNING_NAMES = Object.keys(TUNINGS);
  const STRING_LABELS = {
    'E Standard': ['e', 'B', 'G', 'D', 'A', 'E'],
    'Eb Standard': ['eb', 'Bb', 'Gb', 'Db', 'Ab', 'Eb'],
    'Drop C#': ['d#', 'A#', 'F#', 'C#', 'G#', 'C#']
  };
  /** accepts the 3 names plus older free-text values ("Tune to Eb", "Drop C#") */
  function tuningName(t) {
    const x = String(t || '').toLowerCase().replace(/\s+/g, '');
    if (/c#|db/.test(x) && /drop/.test(x)) return 'Drop C#';
    if (/eb|d#|e♭|ลดครึ่ง/.test(x)) return 'Eb Standard';
    return 'E Standard';
  }
  const openPitch = (tuning, s) => TUNINGS[tuningName(tuning)][6 - s];

  let seq = 0;
  const id = () => 'b' + Date.now().toString(36) + (++seq).toString(36);
  const clone = o => JSON.parse(JSON.stringify(o));
  const mkBeat = (dur = 8, notes = []) => ({ id: id(), dur, dot: 0, tup: 0, notes });
  const mkBlock = () => ({ id: id(), collapsed: false, bars: [{ ts: null, beats: [mkBeat(4)] }], phrases: [] });

  /** length of a beat in quarter notes */
  const TUP = { 3: 2, 5: 4, 6: 4, 7: 4, 9: 8, 10: 8, 11: 8, 12: 8, 13: 8 };   // n notes in the time of TUP[n]
  function beatLen(b) { let q = 4 / b.dur; if (b.dot === 2) q *= 1.75; else if (b.dot) q *= 1.5; if (TUP[b.tup]) q *= TUP[b.tup] / b.tup; return q; }
  /** how full each bar is, in quarter notes: [{ have, need }] — have !== need means the bar is short or too long */
  function barFill(block, songTime, meta = block) {
    const sigs = barSigs(meta, songTime);
    return block.bars.map((bar, i) => ({ have: bar.beats.reduce((a, b) => a + beatLen(b), 0), need: sigs[i][0] * 4 / sigs[i][1], pickup: !i && !!(meta.bars[0] && meta.bars[0].pickup) }));
  }
  const barOk = f => Math.abs(f.have - f.need) < 1e-6 || (f.pickup && f.have > 0 && f.have < f.need);
  /** a bar of rests filling the time signature: quarter rests (dotted-eighth meters get eighths) */
  function restBar(sig) { const [nu, de] = sig, d = de >= 8 ? de : 4, n = Math.max(1, Math.round(nu * d / de)); return { ts: null, beats: Array.from({ length: n }, () => mkBeat(d)) }; }
  /** keep harm.bars the same length as the main bars */
  function syncHarm(block, songTime) {
    if (!block.harm) return;
    const sigs = barSigs(block, songTime), hb = block.harm.bars;
    while (hb.length < block.bars.length) hb.push(restBar(sigs[hb.length]));
    hb.length = block.bars.length;
    hb.forEach((b, i) => { if (!b.beats.length) hb[i] = restBar(sigs[i]); });
    block.harm.phrases = block.harm.phrases || [];
  }
  function flatBeats(block) { const out = []; block.bars.forEach((bar, bi) => bar.beats.forEach((bt, k) => out.push({ beat: bt, bar: bi, k }))); return out; }
  /** time signature in effect for every bar */
  function barSigs(block, songTime) {
    let cur = parseTime(songTime);
    return block.bars.map(b => (b.ts ? (cur = b.ts) : cur));
  }
  function parseTime(t) { const m = /^\s*(\d+)\s*\/\s*(\d+)/.exec(t || ''); return m ? [+m[1], +m[2]] : [4, 4]; }

  /* ---------------- phrases ---------------- */
  /** phrases used for relocation: the user's own ranges, then every bar (|) for the beats outside them */
  function phraseGroups(block) {
    const flat = flatBeats(block), pos = new Map(flat.map((x, i) => [x.beat.id, i]));
    const owner = new Array(flat.length).fill(-1), groups = [];
    (block.phrases || []).forEach(p => {
      let a = pos.get(p.a), b = pos.get(p.b); if (a == null || b == null) return;
      if (a > b) [a, b] = [b, a];
      const g = []; for (let i = a; i <= b; i++) if (owner[i] < 0) { owner[i] = groups.length; g.push(flat[i].beat); }
      if (g.length) groups.push(g);
    });
    const byBar = new Map();
    flat.forEach((x, i) => { if (owner[i] >= 0) return; if (!byBar.has(x.bar)) { byBar.set(x.bar, []); groups.push(byBar.get(x.bar)); } byBar.get(x.bar).push(x.beat); });
    return groups;
  }
  /** phrase that contains a beat id (user phrases only) */
  function phraseAt(block, beatId) {
    const flat = flatBeats(block), pos = new Map(flat.map((x, i) => [x.beat.id, i])), at = pos.get(beatId);
    return (block.phrases || []).find(p => { const a = pos.get(p.a), b = pos.get(p.b); return a != null && b != null && at >= Math.min(a, b) && at <= Math.max(a, b); }) || null;
  }

  /* ---------------- transpose ---------------- */
  /** Transpose a whole block by n semitones. Returns a new block (input untouched) and a list of warnings. */
  function transposeBlock(block, n, tuning, chordFn) {
    const out = clone(block), warn = [];
    if (!n) return { block: out, warn };
    for (const v of [out, out.harm]) if (v) v.bars.forEach(bar => bar.beats.forEach(bt => {
      if (!bt.chord) return;
      if (chordFn) bt.chord.name = chordFn(bt.chord.name);
      const fr = bt.chord.frets;   // diagram shifted when it stays on the neck, else dropped (name only)
      if (fr) { if (fr.every(f => f < 0 || (f + n >= 0 && f + n <= MAX_FRET))) bt.chord.frets = fr.map(f => (f < 0 ? f : f + n)); else delete bt.chord.frets; }
    }));
    for (const g of phraseGroups(out)) relocatePhrase(g, n, tuning, warn);
    if (out.harm) for (const g of phraseGroups({ bars: out.harm.bars, phrases: out.harm.phrases || [] })) relocatePhrase(g, n, tuning, warn);
    return { block: out, warn };
  }
  function relocatePhrase(beats, n, tuning, warn) {
    const rel = [];
    beats.forEach(bt => bt.notes.forEach(nt => { if (nt.grace) rel.push([nt, 'g', nt.grace.f - nt.f]); if (nt.trill != null) rel.push([nt, 't', nt.trill - nt.f]); }));
    relocateNotes(beats, n, tuning, warn);
    rel.forEach(([nt, k, d]) => { const f = Math.max(0, nt.f + d); if (k === 'g') nt.grace.f = f; else nt.trill = f; });
  }
  function relocateNotes(beats, n, tuning, warn) {
    const notes = [];
    beats.forEach((bt, bi) => bt.notes.forEach(nt => { if (!nt.dead) notes.push({ nt, bi, p: openPitch(tuning, nt.s) + nt.f + n }); }));
    if (!notes.length) return;
    // 1) same strings, frets just shifted — kept whenever every fret stays on the neck
    if (notes.every(x => x.nt.f + n >= 0 && x.nt.f + n <= MAX_FRET)) { notes.forEach(x => { x.nt.f += n; }); return; }
    // a phrase with chords (3+ strings at once): chords keep their shape, or take a new form; the other notes follow them
    if (beats.some(bt => bt.notes.filter(x => !x.dead).length >= 3)) return relocateChords(beats, n, tuning, warn);
    // 2) whole phrase moved into one 3NPS hand position; 3) octave up / down when no position fits
    const lo = openPitch(tuning, 6), hi = openPitch(tuning, 1) + MAX_FRET;
    const pMin = Math.min(...notes.map(x => x.p)), pMax = Math.max(...notes.map(x => x.p));
    const tries = [0];
    if (pMin < lo) tries.push(12); else if (pMax > hi) tries.push(-12);
    for (const oct of tries) {
      const sol = bestPosition(notes, beats.length, oct, tuning);
      if (sol) { notes.forEach((x, i) => { x.nt.s = sol[i].s; x.nt.f = sol[i].f; }); if (oct) warn.push({ kind: 'octave', oct, beat: beats[0].id }); return; }
    }
    // last resort: every note on its own nearest playable spot (span rule broken) — flagged
    const oct = tries[tries.length - 1];
    notes.forEach(x => { const c = candidates(x.p + oct, tuning).sort((a, b) => Math.abs(a.s - x.nt.s) - Math.abs(b.s - x.nt.s))[0]; if (c) { x.nt.s = c.s; x.nt.f = c.f; } });
    warn.push({ kind: 'span', beat: beats[0].id });
  }
  /** "ขยับขึ้นยกชุด" for the bars of one tab line: every note one string lower, same pitch (no open strings);
      when a note is already on string 6, the whole set goes an octave up and one string higher instead. Off-neck notes stay. */
  function liftBars(block, bars, tuning) {
    for (const v of [block, block.harm]) {
      if (!v) continue;
      const ns = v.bars.flatMap((b, bi) => (bars.has(bi) ? b.beats.flatMap(bt => bt.notes.filter(x => !x.dead)) : []));
      const oct = ns.some(x => x.s === 6);
      ns.forEach(x => {
        const s = oct ? Math.max(1, x.s - 1) : x.s + 1, f = openPitch(tuning, x.s) + x.f + (oct ? 12 : 0) - openPitch(tuning, s);
        if (f >= 0 && f <= MAX_FRET) { x.s = s; x.f = f; }
      });
    }
  }
  const pcOf = p => ((p % 12) + 12) % 12;
  /** chords that still fit after the shift keep their shape; one that falls off the neck takes a new form (CAGED-like:
      same note names, same bass note, within 4 frets) as near the old spot as possible, on the same strings when it can.
      Single notes / arpeggios of the phrase move next to the nearest chord. Tied / H-P / slide notes stay linked or lose the link (flagged). */
  function relocateChords(beats, n, tuning, warn) {
    beats.forEach(bt => bt.notes.forEach(x => { x._s0 = x.s; }));
    const anchors = [];
    beats.forEach((bt, bi) => {
      const ns = bt.notes.filter(x => !x.dead); if (ns.length < 3) return;
      if (ns.every(x => x.f + n >= 0 && x.f + n <= MAX_FRET)) ns.forEach(x => { x.f += n; });
      else {
        const form = chordForm(ns, n, tuning);
        if (!form) { warn.push({ kind: 'span', beat: bt.id }); ns.forEach(x => placeNear(x, openPitch(tuning, x.s) + x.f + n, x.f + n, new Set(), tuning, warn, bt.id)); }
        else {   // lowest new note takes over the lowest old note's techniques, and so on
          const old = ns.slice().sort((a, b) => openPitch(tuning, a.s) + a.f - openPitch(tuning, b.s) - b.f);
          form.forEach((c, i) => { const o = old[Math.min(i, old.length - 1)]; if (i < old.length) { o.s = c.s; o.f = c.f; } else bt.notes.push({ ...o, s: c.s, f: c.f }); });
          old.slice(form.length).forEach(o => { bt.notes.splice(bt.notes.indexOf(o), 1); });
          bt.notes.sort((a, b) => a.s - b.s);
        }
      }
      const fr = bt.notes.filter(x => !x.dead && x.f > 0).map(x => x.f);
      anchors.push({ bi, c: fr.length ? fr.reduce((a, b) => a + b, 0) / fr.length : 0 });
    });
    beats.forEach((bt, bi) => {
      const ns = bt.notes.filter(x => !x.dead); if (ns.length >= 3 || !ns.length) return;
      const a = anchors.reduce((m, x) => (!m || Math.abs(x.bi - bi) < Math.abs(m.bi - bi) ? x : m), null), used = new Set();
      ns.forEach(x => { placeNear(x, openPitch(tuning, x.s) + x.f + n, a.c, used, tuning, warn, bt.id); used.add(x.s); });
    });
    // links: a tied note repeats its note; H/P and slide need the next note on the same string
    const flat = beats.flatMap((bt, bi) => bt.notes.filter(x => !x.dead).map(x => ({ x, bi, bt })));
    flat.forEach(({ x, bi, bt }) => {
      if (!x.tie) return;
      const prev = [...flat].reverse().find(q => q.bi < bi && q.x._s0 === x._s0);
      if (!prev || (x.s === prev.x.s && x.f === prev.x.f)) return;
      if (!bt.notes.some(o => o !== x && o.s === prev.x.s)) { x.s = prev.x.s; x.f = prev.x.f; } else { delete x.tie; warn.push({ kind: 'link', beat: bt.id }); }
    });
    flat.forEach(({ x, bi, bt }) => {
      const next = flat.find(q => q.bi > bi && q.x._s0 === x._s0);
      if (!(x.hp || x.sl) || !next || next.x.s === x.s) return;
      const f = openPitch(tuning, next.x.s) + next.x.f - openPitch(tuning, x.s);
      if (f >= 0 && f <= MAX_FRET && !next.bt.notes.some(o => o !== next.x && o.s === x.s)) { next.x.s = x.s; next.x.f = f; }
      else { delete x.hp; delete x.sl; warn.push({ kind: 'link', beat: bt.id }); }
    });
    beats.forEach(bt => bt.notes.forEach(x => { delete x._s0; }));
  }
  /** a note of pitch p onto the free string whose fret is nearest `at` (octave up / down when off the neck) */
  function placeNear(x, p, at, used, tuning, warn, beatId) {
    for (const oct of [0, 12, -12]) {
      const cs = candidates(p + oct, tuning).filter(c => !used.has(c.s)); if (!cs.length) continue;
      const c = cs.sort((a, b) => cost(a) - cost(b))[0];
      x.s = c.s; x.f = c.f; if (oct) warn.push({ kind: 'octave', oct, beat: beatId }); return;
    }
    function cost(c) { return Math.max(0, Math.abs(c.f - at) - 2) * 2 + Math.abs(c.s - x._s0); }
  }
  /** new form for chord notes ns moved n semitones: [{s, f}] low → high, or null */
  function chordForm(ns, n, tuning) {
    const P = ns.map(x => openPitch(tuning, x.s) + x.f + n), pcs = new Set(P.map(pcOf)), bass = Math.min(...P), bpc = pcOf(bass);
    const strs0 = ns.map(x => x.s).sort().join(), fr0 = ns.filter(x => x.f > 0).map(x => x.f);
    const c0 = fr0.length ? fr0.reduce((a, b) => a + b, 0) / fr0.length : 0;   // where the hand was
    let best = null, bc = Infinity;
    for (let w = 0; w + 3 <= MAX_FRET; w++) {
      const opt = {};
      for (let st = 1; st <= 6; st++) opt[st] = [0, w, w + 1, w + 2, w + 3].filter((f, i, a) => a.indexOf(f) === i && pcs.has(pcOf(openPitch(tuning, st) + f)));
      for (let top = 1; top + ns.length - 1 <= 6; top++) {   // sounding strings side by side, as many as before
        const strs = Array.from({ length: ns.length }, (_, i) => top + i), pick = [];
        (function go(i) {
          if (i < strs.length) { for (const f of opt[strs[i]]) { pick[i] = { s: strs[i], f }; go(i + 1); } return; }
          const low = pick[pick.length - 1], have = new Set(pick.map(c => pcOf(openPitch(tuning, c.s) + c.f)));
          if (pcOf(openPitch(tuning, low.s) + low.f) !== bpc || have.size !== pcs.size) return;
          const fr = pick.filter(c => c.f > 0).map(c => c.f), cen = fr.length ? fr.reduce((a, b) => a + b, 0) / fr.length : 0;
          // open strings belong to first-position forms only; a smaller stretch is easier
          const mx = fr.length ? Math.max(...fr) : 0, span = fr.length ? mx - Math.min(...fr) : 0, openHigh = mx > 3 && pick.some(c => c.f === 0);
          const fingers = fr.length ? fr.filter(f => f > mx - span).length + 1 : 0;   // the lowest fret as one barre, one finger for each other note
          const cost = (strs.join() === strs0 ? 0 : 1000) + (fingers > 4 ? 50 : 0) + (openHigh ? 5 : 0) + span * 0.5 + Math.abs(cen - c0) + Math.abs(openPitch(tuning, low.s) + low.f - bass) / 6;
          if (cost < bc) { bc = cost; best = pick.slice(); }
        })(0);
      }
    }
    return best && best.slice().sort((a, b) => openPitch(tuning, a.s) + a.f - openPitch(tuning, b.s) - b.f);
  }
  function candidates(p, tuning) {
    const out = [];
    for (let s = 1; s <= 6; s++) { const f = p - openPitch(tuning, s); if (f >= 0 && f <= MAX_FRET) out.push({ s, f }); }
    return out;
  }
  /** search every hand position; each note picks a string whose fret is inside the frame (open strings always ok),
      notes of one beat never share a string. Cost: string changes + distance from the original position. */
  function bestPosition(notes, nBeats, oct, tuning) {
    const fretted = notes.filter(x => x.nt.f > 0);
    const origMin = fretted.length ? Math.min(...fretted.map(x => x.nt.f)) : 0;
    let best = null, bestCost = Infinity;
    for (let w = 0; w + SPAN <= MAX_FRET; w++) {
      const opts = notes.map(x => candidates(x.p + oct, tuning).filter(c => c.f === 0 || (c.f >= w && c.f <= w + SPAN))
        .map(c => ({ ...c, cost: Math.abs(c.s - x.nt.s) * 3 + (c.f === 0 && x.nt.f !== 0 ? 1 : 0) }))
        .sort((a, b) => a.cost - b.cost));
      if (opts.some(o => !o.length)) continue;
      const pick = new Array(notes.length);
      let total = 0, ok = true;
      for (let bi = 0; bi < nBeats && ok; bi++) {
        const idx = notes.map((x, i) => (x.bi === bi ? i : -1)).filter(i => i >= 0);
        const r = assignBeat(idx, opts);
        if (!r) ok = false; else { idx.forEach((i, k) => { pick[i] = r.pick[k]; }); total += r.cost; }
      }
      if (!ok) continue;
      const fr = pick.filter(c => c.f > 0), mn = fr.length ? Math.min(...fr.map(c => c.f)) : w;
      total += Math.abs(mn - (origMin + oct)) * 0.25 + (oct ? 0 : 0);
      if (total < bestCost) { bestCost = total; best = pick; }
    }
    return best;
  }
  function assignBeat(idx, opts) {
    let best = null;
    const used = new Set(), cur = [];
    (function go(k, cost) {
      if (best && cost >= best.cost) return;
      if (k === idx.length) { best = { cost, pick: cur.slice() }; return; }
      for (const c of opts[idx[k]]) { if (used.has(c.s)) continue; used.add(c.s); cur.push(c); go(k + 1, cost + c.cost); cur.pop(); used.delete(c.s); }
    })(0, 0);
    return best;
  }

  /* ---------------- ASCII import ---------------- */
  const TAB_LINE = /^\s*([a-gA-G][#b]?)?\s*[|:]?[-–—0-9|hHpPbBrR\/\\~xX()<>tT.s*^=: ]*$/;
  /** find 6-line tab systems in pasted text and convert them to one block (every note an 8th — edit lengths later) */
  function parseAscii(text, opts = {}) {
    const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    const systems = [];
    for (let i = 0; i + 5 < lines.length; i++) {
      const six = lines.slice(i, i + 6);
      if (six.every(l => /[-–—]{2,}/.test(l) && TAB_LINE.test(l))) { systems.push(six); i += 5; }
    }
    if (!systems.length) return null;
    const block = mkBlock(); block.bars = [];
    let bar = { ts: null, beats: [] };
    const pushBar = () => { if (bar.beats.length) block.bars.push(bar); bar = { ts: null, beats: [] }; };
    for (const sys of systems) {
      const rows = sys.map(l => { const m = /^\s*[a-gA-G]?[#b]?\s*(?=[|:\-])/.exec(l); return (m ? l.slice(m[0].length) : l).replace(/[–—]/g, '-'); });
      const W = Math.max(...rows.map(r => r.length));
      let c = 0, lastBar = -1;
      while (c < W) {
        if (rows.some(r => r[c] === '|')) { if (c > lastBar + 1) pushBar(); lastBar = c; c++; continue; }
        const starts = [];
        rows.forEach((r, k) => { if (/[0-9xX(<]/.test(r[c] || '') && !/[0-9]/.test(r[c - 1] || '')) starts.push(k); });
        if (!starts.length) { c++; continue; }
        const beat = mkBeat(opts.dur || 8); let adv = 1;
        for (const k of starts) {
          const r = rows[k]; let j = c, nt = { s: k + 1, f: 0 };
          if (r[j] === '(') { nt.ghost = true; j++; }
          if (r[j] === '<') { nt.harm = true; j++; }
          if (/[xX]/.test(r[j])) { nt.dead = true; j++; }
          else { let d = ''; while (/[0-9]/.test(r[j] || '') && d.length < 2) d += r[j++]; nt.f = +d; }
          if (r[j] === '>' || r[j] === ')') j++;
          if (r[j] === ')') j++;
          // technique tail: bends / release / legato / slide / vibrato
          const before = r[c - 1];
          if (!/[0-9)>]/.test(r[c - 2] || '')) { if (before === '/') nt.slIn = 'u'; else if (before === '\\') nt.slIn = 'd'; }
          let m;
          const tail = r.slice(j);
          if ((m = /^(p?)b(\d{1,2})?(?:r(\d{1,2})?)?/i.exec(tail)) && /b/i.test(tail[m[1].length] || '')) {
            const pre = !!m[1], to = m[2] ? +m[2] : nt.f + 2, semis = Math.max(1, Math.min(4, to - nt.f));
            nt.bend = { amt: semis / 2, type: (pre ? 'pb' : 'b') + (/r/i.test(m[0]) ? 'r' : '') };
            j += m[0].length;
          }
          const nx = r[j];
          if (nx === 'h' || nx === 'H' || nx === 'p' || nx === 'P') nt.hp = true;
          else if (nx === '/' || nx === '\\') { if (/[0-9]/.test(r[j + 1] || '')) nt.sl = true; }
          else if (nx === '~') nt.vib = true;
          else if (nx === 't' || nx === 'T') nt.tap = true;
          adv = Math.max(adv, j - c);
          beat.notes.push(nt);
        }
        bar.beats.push(beat);
        c += adv;
      }
      pushBar();
    }
    pushBar();
    if (!block.bars.length) return null;
    return block;
  }

  /* ---------------- AI image reading ---------------- */
  /** compact JSON an AI returns for a tab image → { block, rhythm, tempo } (null when nothing usable).
      { rhythm:bool, time:[n,d], tempo, bars:[{ ts?, rs?, re?, beats:[{ d, dot?, t?, rest?, pm?, n:[{ s, f, x?, tie?, h?, sl?, b?, r?, pb?, v?, g?, nh?, gr? }] }] }] }
      Everything is checked: this is untrusted model output. Without rhythm every beat becomes an 8th. */
  function fromSimple(o) {
    if (!o || !Array.isArray(o.bars)) return null;
    const DURS = [1, 2, 4, 8, 16, 32, 64], AMT = [0.5, 1, 1.5, 2], rhythm = o.rhythm !== false;
    const int = (v, a, b) => { v = Math.round(+v); return v >= a && v <= b ? v : null; };
    const sig = v => (Array.isArray(v) && int(v[0], 1, 32) && [1, 2, 4, 8, 16, 32].includes(+v[1]) ? [+v[0], +v[1]] : null);
    const block = mkBlock(); block.bars = [];
    for (const b of o.bars) {
      if (!b || !Array.isArray(b.beats)) continue;
      const bar = { ts: sig(b.ts), beats: [] };
      if (b.rs) bar.rs = true;
      const re = int(b.re, 2, 99); if (re) bar.re = re;
      for (const x of b.beats) {
        if (!x) continue;
        const bt = mkBeat(rhythm && DURS.includes(+x.d) ? +x.d : 8);
        if (rhythm && (x.dot === 1 || x.dot === 2)) bt.dot = x.dot;
        if (rhythm && TUP[x.t]) bt.tup = +x.t;
        if (x.pm) bt.pm = true;
        if (!x.rest && Array.isArray(x.n)) for (const n of x.n) {
          const s = int(n && n.s, 1, 6), f = n && n.x ? 0 : int(n && n.f, 0, 30);
          if (s == null || f == null || bt.notes.some(q => q.s === s)) continue;
          const nt = { s, f };
          if (n.x) nt.dead = true; if (n.tie) nt.tie = true; if (n.h) nt.hp = true; else if (n.sl) nt.sl = true;
          if (+n.b > 0) nt.bend = { amt: AMT.reduce((a, c) => (Math.abs(c - n.b) < Math.abs(a - n.b) ? c : a)), type: (n.pb ? 'pb' : 'b') + (n.r ? 'r' : '') };
          if (n.v) nt.vib = true; if (n.g) nt.ghost = true; if (n.nh) nt.harm = true;
          const g = int(n.gr, 0, 30); if (g != null) nt.grace = { f: g };
          bt.notes.push(nt);
        }
        bt.notes.sort((a, c) => a.s - c.s);
        bar.beats.push(bt);
      }
      if (bar.beats.length) block.bars.push(bar);
    }
    if (!block.bars.length) return null;
    const t = sig(o.time); if (t && !block.bars[0].ts) block.bars[0].ts = t;
    const tempo = int(o.tempo, 20, 400); if (tempo) block.bars[0].tempo = tempo;
    return { block, rhythm };
  }

  /** small text dump (tests / clipboard): e|--0--h2--| per bar, no rhythm */
  function toAscii(block, tuning) {
    const lab = STRING_LABELS[tuningName(tuning)], rows = lab.map(l => l.padEnd(2) + '|');
    for (const bar of block.bars) {
      for (const bt of bar.beats) {
        const cells = [1, 2, 3, 4, 5, 6].map(s => { const n = bt.notes.find(x => x.s === s); return n ? noteText(n) : ''; });
        const w = Math.max(1, ...cells.map(x => x.length));
        cells.forEach((x, k) => { rows[k] += '-' + x.padEnd(w, '-') + '-'; });
      }
      rows.forEach((_, k) => { rows[k] += '|'; });
    }
    return rows.join('\n');
  }
  const BEND_TXT = { 0.5: '½', 1: 'full', 1.5: '1½', 2: '2' };
  function noteText(n) {
    let t = n.dead ? 'x' : String(n.f);
    if (n.harm) t = '<' + t + '>'; if (n.ghost) t = '(' + t + ')';
    if (n.bend) t += (n.bend.type.startsWith('pb') ? 'pb' : 'b') + n.bend.amt + (n.bend.type.endsWith('r') ? 'r' : '');
    if (n.hp) t += 'h'; if (n.sl) t += '/'; if (n.vib) t += '~';
    return t;
  }

  const api = { liftBars, TUP, MAX_FRET, SPAN, TUNINGS, TUNING_NAMES, STRING_LABELS, BEND_TXT, tuningName, openPitch, id, clone, mkBeat, mkBlock, beatLen, barFill, barOk, restBar, syncHarm, flatBeats, barSigs, parseTime,
    phraseGroups, phraseAt, transposeBlock, parseAscii, fromSimple, toAscii, noteText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FFTab = api;
})(typeof window !== 'undefined' ? window : globalThis);
