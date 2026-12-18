/* FretFlow — tab renderer (Songsterr-style): 6 lines, frets on the lines, rhythm stems/beams under the staff,
   technique marks above. layout() builds a list of drawing primitives once; toSVG() and draw() (canvas, for PNG)
   paint the same list. Colors are roles: fg, num, muted, acc, bg. */
(function (root) {
  'use strict';
  const T = root.FFTab;
  const NUM_FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif", SERIF = "Georgia,'Times New Roman',serif";
  const QW = 44;   // px per quarter note: spacing follows time, a half note sits twice as far from the next as a quarter

  function noteLabel(n) { let t = n.dead ? 'x' : String(n.f); if (n.harm) t = '<' + t + '>'; if (n.ghost) t = '(' + t + ')'; return t; }
  /** room left of the numbers for grace notes / the strum arrow (unscaled px) */
  const preW = bt => (bt.notes.some(n => n.grace) ? 14 : 0) + (bt.brush ? 8 : 0);
  /** narrowest slot a beat needs so its numbers don't touch the next ones */
  function minW(bt, s) {
    let w = 20;
    for (const n of bt.notes) { w = Math.max(w, noteLabel(n).length * 7 + 13 + (n.trill != null ? 16 : 0)); if (n.bend) w = Math.max(w, 30); if (n.sl || n.hp || n.slOut) w = Math.max(w, 30); }
    if (bt.chord) w = Math.max(w, bt.chord.name.length * 6.5 + 8, bt.chord.frets ? 30 : 0);
    if (bt.text) w = Math.max(w, Math.min(80, bt.text.length * 5.5));
    return (w + preW(bt)) * s;
  }
  /* rows of marks above a staff, top → bottom: [key, height]. A row exists on a system only when something there uses it. */
  const LANES = [['mark', 20], ['tempo', 16], ['alt', 16], ['chord', 16], ['text', 14], ['dyn', 16], ['bfx', 16], ['pm', 13], ['ring', 13],
    ['trill', 14], ['bend', 24], ['vib', 11], ['art', 12]];
  const NOTE_LANE = { trill: n => n.trill != null, bend: n => n.bend, vib: n => n.vib, art: n => n.acc || n.stac || n.tap || n.harm === 'a' };
  const BEAT_LANE = { chord: b => b.chord, text: b => b.text, dyn: b => b.dyn || b.hair, bfx: b => b.ferm || b.stroke || b.rasg || b.fade || b.wb, pm: b => b.pm, ring: b => b.ring, art: b => b.sp };
  const BAR_LANE = { mark: b => b.mark, tempo: b => b.tempo, alt: b => b.alt && b.alt.length };
  /** y offsets (unscaled, negative = above the top line) of the rows one voice needs on one system, plus their total height */
  function lanesOf(vb, ln, main) {
    const beats = ln.flatMap(b => (vb.bars[b.bi] || { beats: [] }).beats), on = {};
    for (const [k] of LANES) {
      if (BAR_LANE[k]) on[k] = main && ln.some(b => BAR_LANE[k](b.bar));
      else on[k] = beats.some(bt => (BEAT_LANE[k] && BEAT_LANE[k](bt)) || (NOTE_LANE[k] && bt.notes.some(NOTE_LANE[k])));
    }
    const off = {}; let acc = 6;
    for (let i = LANES.length - 1; i >= 0; i--) {
      const [k, h0] = LANES[i]; if (!on[k]) continue;
      const h = k === 'chord' && beats.some(bt => bt.chord && bt.chord.frets) ? 46 : h0;
      off[k] = -(acc + h / 2); acc += h;
    }
    return { off, h: acc };
  }
  /** onsets of every beat in a bar, in quarter notes */
  function onsets(bar) { let t = 0; return bar.beats.map((bt, j) => { const o = { t, bt, j }; t += T.beatLen(bt); return o; }); }

  /** opts: { width, scale, time (song time sig), phrases:bool, cursor:{beat, s}, sel:[beatIdA, beatIdB], warn:[], check:bool (red bars that are short / too long),
             voice: 0 main | 1 harmony (which line the cursor / selection / phrases belong to) }
      block.lines = bars in each system ([4,3,4] …), bars after those go block.perLine (default 4) per system.
      block.harm = second staff under the main one; both share one time grid so notes played together line up.
      Systems are squeezed or stretched sideways to exactly `width` (numbers keep their size), so nothing scrolls. */
  function layout(block, opts = {}) {
    const s = opts.scale || 1, W = Math.max(200, opts.width || 700), act = opts.voice || 0;
    const G = 10.6 * s, R = 30 * s, GAP = 14 * s, PH = opts.phrases ? 12 * s : 0;
    const voices = [{ bars: block.bars, phrases: block.phrases || [], num: 'num' }];
    if (block.harm && block.harm.bars && block.harm.bars.length) voices.push({ bars: block.harm.bars, phrases: block.harm.phrases || [], num: 'num2' });
    const two = voices.length > 1;
    const sigs = T.barSigs(block, opts.time);
    const fills = opts.check ? voices.map(v => T.barFill({ bars: v.bars }, opts.time, block)) : null;
    // one time grid per bar, shared by both lines
    const bars = block.bars.map((bar, bi) => {
      const showTs = bi === 0 || !!bar.ts;
      const pre = (showTs ? 26 * s : 0) + 12 * s + (bar.rs ? 10 * s : 0);
      const per = voices.map(v => onsets(v.bars[bi] || { beats: [] }));
      const have = Math.max(...voices.map(v => (v.bars[bi] || { beats: [] }).beats.reduce((a, b) => a + T.beatLen(b), 0)));
      const need = bi === 0 && bar.pickup && have > 0 && have < sigs[bi][0] * 4 / sigs[bi][1] ? have : sigs[bi][0] * 4 / sigs[bi][1];
      const end = Math.max(need, ...voices.map(v => (v.bars[bi] || { beats: [] }).beats.reduce((a, b) => a + T.beatLen(b), 0)));
      const times = [...new Set(per.flat().map(o => Math.round(o.t * 1e4) / 1e4))].sort((a, b) => a - b);
      const cols = times.map((t, c) => {
        const next = c + 1 < times.length ? times[c + 1] : end;
        const mw = Math.max(...per.flat().filter(o => Math.abs(o.t - t) < 1e-4).map(o => minW(o.bt, s)));
        return { t, mw, w: Math.max(mw, (next - t) * QW * s) };
      });
      // kmin: the most this bar can be squeezed (as a share of its natural width) before numbers touch
      return { bar, bi, showTs, pre, per, cols, kmin: Math.max(showTs ? 0.7 : 0.5, ...cols.map(c => c.mw / c.w)), nat: pre + cols.reduce((a, c) => a + c.w, 0) + 6 * s + (bar.re ? 12 * s : 0) };
    });
    let lines = splitLines(block, bars);
    if (block.mrest && !opts.noMrest) lines = lines.map(ln => mergeRests(ln, voices, s, opts.mrOpen));
    const want = b => b.nat * Math.max(b.bar.w || 1, b.kmin), minOf = b => b.nat * b.kmin;
    /** bar widths on one system: each bar's share (natural width × its own w) scaled to fill W, none below its minOf */
    const fit = (ln, W) => {
      const e = ln.map(want), M = ln.map(minOf), fix = ln.map(() => false);
      for (;;) {
        let rest = W, free = 0; ln.forEach((_, i) => { if (fix[i]) rest -= M[i]; else free += e[i]; });
        const k = rest / free; let more = false;
        if (!(k > 0) || !free) { const k2 = W / e.reduce((a, c) => a + c, 0); return e.map(v => v * k2); }   // too crowded: plain scaling
        ln.forEach((_, i) => { if (!fix[i] && e[i] * k < M[i]) { fix[i] = true; more = true; } });
        if (!more) return e.map((v, i) => fix[i] ? M[i] : v * k);
      }
    };
    // vertical layout of each system: [phrases] [marks] main staff [rhythm] ([marks] harmony staff [rhythm])
    let yAcc = 0;
    const sys = lines.map(ln => {
      const top = yAcc, la = voices.map((vb, v) => lanesOf(vb, ln, v === 0));
      const ly = (S, v) => { const o = {}; for (const k in la[v].off) o[k] = S.stT + la[v].off[k] * s; return o; };
      const st = [{ stT: top + PH + Math.max(24, la[0].h + 8) * s }];
      st[0].stB = st[0].stT + 5 * G; st[0].rhY = st[0].stB + R - 8 * s; st[0].ly = ly(st[0], 0);
      if (two) { const t1 = st[0].stB + R + Math.max(12, la[1].h + 4) * s; st.push({ stT: t1, stB: t1 + 5 * G, rhY: t1 + 5 * G + R - 8 * s }); st[1].ly = ly(st[1], 1); }
      const bottom = st[st.length - 1].stB + R + GAP; yAcc = bottom;
      return { top, st, bottom };
    });
    const P = [], hits = [], beatPos = new Map(); let maxX = 0;

    let prevK = 1; const barPos = [], systems = [];
    lines.forEach((ln, li) => {
      const { top, st, bottom } = sys[li];
      const E = ln.reduce((a, b) => a + want(b), 0);
      // every system fills the width; a last system shorter than the one above keeps that one's spacing
      const Wl = li && li === lines.length - 1 && ln.length < lines[li - 1].length ? Math.min(W, E * prevK) : W;
      const ws = fit(ln, Wl), xEnd = ws.reduce((a, c) => a + c, 0);
      prevK = xEnd / E;
      // hit bands: main line above the middle of the gap, harmony below
      const band = v => two ? (v === 0 ? [top, st[0].stB + R * 0.6] : [st[0].stB + R * 0.6, bottom]) : [top, bottom];
      st.forEach(S => { for (let g = 1; g <= 6; g++) P.push({ t: 'L', x1: 0, y1: S.stT + (g - 1) * G, x2: xEnd, y2: S.stT + (g - 1) * G, c: 'muted', w: 1 }); });
      let x = 0;
      ln.forEach((b, bj) => {
        const k = ws[bj] / b.nat, xe = x + ws[bj];
        P.push({ t: 'T', x: x + 2 * s, y: st[0].stT - 14 * s, s: String(b.bi + 1), size: 9 * s, c: 'muted', a: 's', f: 'num' });
        st.forEach((S, v) => {
          P.push({ t: 'L', x1: x, y1: S.stT, x2: x, y2: S.stB, c: 'fg', w: 1.3 });
          if (b.bar.rs) repeatSign(P, x, S.stT, G, s, 1);
          if (b.showTs) {
            const [nu, de] = sigs[b.bi], tx = x + (12 + (b.bar.rs ? 10 : 0) + 9) * s * k;
            P.push({ t: 'T', x: tx, y: S.stT + 2.3 * G, s: String(nu), size: 2.3 * G, c: 'fg', a: 'm', f: 'serif', w: 700 });
            P.push({ t: 'T', x: tx, y: S.stT + 4.6 * G, s: String(de), size: 2.3 * G, c: 'fg', a: 'm', f: 'serif', w: 700 });
          }
          if (b.bar.re) repeatSign(P, xe, S.stT, G, s, -1);
          else if (b.bar.dbl) P.push({ t: 'L', x1: xe - 3.5 * s, y1: S.stT, x2: xe - 3.5 * s, y2: S.stB, c: 'fg', w: 1.1 });
          const f = fills && fills[v][b.bi];
          if (f && !T.barOk(f)) {
            P.unshift({ t: 'R', x, y: S.stT, w: xe - x, h: 5 * G, c: 'err', o: 0.13 });
            P.push({ t: 'L', x1: x, y1: S.stT, x2: xe, y2: S.stT, c: 'err', w: 2 }, { t: 'L', x1: x, y1: S.stB, x2: xe, y2: S.stB, c: 'err', w: 2 });
            P.push({ t: 'T', x: x + 24 * s, y: S.stT - (v ? 3 : 14) * s, s: f.have > f.need ? 'เกิน' : 'ไม่ครบ', size: 9 * s, c: 'err', a: 's', f: 'ui', w: 700 });
          }
        });
        const L0 = st[0].ly;
        if (b.bar.mark) { const tw = (b.bar.mark.length * 6.2 + 10) * s; P.push({ t: 'R', x: x + 2 * s, y: L0.mark - 8 * s, w: tw, h: 16 * s, c: 'fg', o: 0, sw: 1.1, r: 2 * s }); P.push({ t: 'T', x: x + 7 * s, y: L0.mark + 4 * s, s: b.bar.mark, size: 10.5 * s, c: 'fg', a: 's', f: 'num', w: 700 }); }
        if (b.bar.tempo) P.push({ t: 'T', x: x + 4 * s, y: L0.tempo + 4 * s, s: '♩ = ' + b.bar.tempo, size: 10.5 * s, c: 'fg', a: 's', f: 'num', w: 700 });
        if (b.bar.re > 2) P.push({ t: 'T', x: xe - 2 * s, y: st[0].stT - 14 * s, s: 'x' + b.bar.re, size: 10 * s, c: 'fg', a: 'e', f: 'num', w: 700 });
        // column x positions, then each beat sits on the column of its onset
        let cx0 = x + b.pre * k; const colX = new Map();
        b.cols.forEach(c => { colX.set(c.t, cx0); cx0 += c.w * k; });
        const contentEnd = cx0;
        b.per.forEach((list, v) => list.forEach((o, j) => {
          const S = st[v]; if (!S) return;
          const key = Math.round(o.t * 1e4) / 1e4, x0 = colX.get(key);
          const nx = list[j + 1], x1 = nx ? colX.get(Math.round(nx.t * 1e4) / 1e4) : contentEnd;
          const gw = preW(o.bt) * s, cx = x0 + gw + Math.min((x1 - x0 - gw) / 2, 12 * s), [y0, y1] = band(v);
          beatPos.set(o.bt.id, { cx, x0, x1, li, stT: S.stT, stB: S.stB, rhY: S.rhY, ly: S.ly, top, bar: b.bi, k: j, v });
          hits.push({ id: o.bt.id, v, bar: b.bi, k: j, x0, x1, cx, top: y0, bottom: y1, stT: S.stT, G });
        }));
        barPos[b.bi] = { x0: x, x1: xe, li, y: (st[0].ly.alt || 0) - 5 * s, nat: b.nat, e: want(b), min: minOf(b) };
        for (let j = 1; j < (b.mr || 0); j++) barPos[b.bi + j] = barPos[b.bi];   // the merged bars share one place
        if (b.mr) {   // multirest: thick bar across the middle of each staff, the bar count above
          const a = x + b.pre * k + 6 * s, z = xe - (b.bar.re ? 16 : 8) * s;
          st.forEach(S => { const m = S.stT + 2.5 * G; P.push({ t: 'R', x: a, y: m - G * 0.42, w: z - a, h: G * 0.84, c: 'fg' }, { t: 'L', x1: a, y1: m - 1.3 * G, x2: a, y2: m + 1.3 * G, c: 'fg', w: 1.3 }, { t: 'L', x1: z, y1: m - 1.3 * G, x2: z, y2: m + 1.3 * G, c: 'fg', w: 1.3 }); });
          P.push({ t: 'T', x: (a + z) / 2, y: st[0].stT - 4 * s, s: String(b.mr), size: 2 * G, c: 'fg', a: 'm', f: 'serif', w: 700 });
        }
        x = xe;
      });
      st.forEach(S => P.push({ t: 'L', x1: x, y1: S.stT, x2: x, y2: S.stB, c: 'fg', w: 1.3 }));
      systems.push({ top, stT: st[0].stT, stB: st[st.length - 1].stB, x1: x, n: ln.reduce((a, b) => a + (b.mr || 1), 0), first: ln[0].bi });
      maxX = Math.max(maxX, x);
    });

    // alternate endings: consecutive bars with the same numbers share one bracket
    block.bars.forEach((bar, bi) => {
      if (!bar.alt || !bar.alt.length) return;
      const key = bar.alt.join(','), prev = block.bars[bi - 1], p = barPos[bi];
      const first = !(prev && prev.alt && prev.alt.join(',') === key);
      const cont = !first && barPos[bi - 1].li === p.li;
      const x0 = cont ? barPos[bi - 1].x1 : p.x0 + 2 * s;
      P.push({ t: 'L', x1: x0, y1: p.y, x2: p.x1 - 4 * s, y2: p.y, c: 'fg', w: 1.1 });
      if (first) {
        P.push({ t: 'L', x1: x0, y1: p.y, x2: x0, y2: p.y + 11 * s, c: 'fg', w: 1.1 });
        P.push({ t: 'T', x: x0 + 4 * s, y: p.y + 10 * s, s: bar.alt.map(n => n + '.').join(' '), size: 9.5 * s, c: 'fg', a: 's', f: 'num', w: 700 });
      }
    });

    // selection / cursor (active line) under everything else
    const aflat = T.flatBeats(voices[act] || voices[0]), aIdx = new Map(aflat.map((x, i) => [x.beat.id, i]));
    if (opts.sel) {
      let a = aIdx.get(opts.sel[0]), b = aIdx.get(opts.sel[1]);
      if (a != null && b != null) { if (a > b) [a, b] = [b, a]; for (let i = a; i <= b; i++) { const p = beatPos.get(aflat[i].beat.id); if (p) P.unshift({ t: 'R', x: p.x0, y: p.stT - 4 * s, w: p.x1 - p.x0, h: 5 * G + 8 * s, c: 'acc', o: 0.16 }); } }
    }
    if (opts.cursor && beatPos.has(opts.cursor.beat)) {
      const p = beatPos.get(opts.cursor.beat), y = p.stT + (opts.cursor.s - 1) * G;
      P.unshift({ t: 'R', x: p.cx - 11 * s, y: p.stT - 6 * s, w: 22 * s, h: 5 * G + 12 * s, c: 'acc', o: 0.12, r: 4 * s });
      P.push({ t: 'R', x: p.cx - 11 * s, y: y - G / 2 - 1, w: 22 * s, h: G + 2, c: 'acc', o: 0, sw: 2, r: 3 * s });
    }

    voices.forEach((vb, v) => drawVoice(P, vb, v, beatPos, sigs, s, G, opts.phrases && v === act, opts.check));
    // transpose warnings (octave moved / stretched phrase)
    (opts.warn || []).forEach(wn => { const p = beatPos.get(wn.beat); if (!p) return; P.push({ t: 'T', x: p.x0 + 2 * s, y: p.stT - 14 * s, s: wn.kind === 'octave' ? (wn.oct > 0 ? '8va' : '8vb') : '⚠', size: 9 * s, c: 'acc', a: 's', f: 'serif', it: true, w: 700 }); });

    return { prims: P, width: Math.ceil(maxX) + 2, height: Math.ceil(yAcc), hits, G, PH, beatPos, barPos, systems, voices: voices.length, scale: s };
  }

  /** notes, technique marks, rhythm and spans of one line */
  function drawVoice(P, vb, v, beatPos, sigs, s, G, phrases, check) {
    const flat = T.flatBeats(vb), flatIdx = new Map(flat.map((x, i) => [x.beat.id, i])), NUM = vb.num;
    const nextOnString = (i, st) => { for (let j = i + 1; j < flat.length && j < i + 9; j++) { const n = flat[j].beat.notes.find(x => x.s === st); if (n) return { n, beat: flat[j].beat }; } return null; };
    const prevOnString = (i, st) => { for (let j = i - 1; j >= 0 && j > i - 9; j--) { const n = flat[j].beat.notes.find(x => x.s === st); if (n) return { n, beat: flat[j].beat, bar: flat[j].bar }; } return null; };
    // tied note: no number when its first note is in the same bar (arc + stem show it), "(5)" across a bar line
    const tieOf = (i, n) => { if (!n.tie || n.dead) return 0; const pv = prevOnString(i, n.s); return pv && pv.bar === flat[i].bar ? 'hide' : 'paren'; };
    const numW = t => (t.length * 0.6 + 0.25) * 11.5 * s;
    flat.forEach((x, i) => {
      const bt = x.beat, p = beatPos.get(bt.id); if (!p) return;
      const fs = 11.5 * s, ly = p.ly;
      if (!bt.notes.length) { drawRest(P, bt, p, G, s); }
      beatMarks(P, bt, p, s, G, numW);
      bt.notes.forEach(n => {
        const NC = HUE_CSS['h_' + n.hue] ? 'h_' + n.hue : NUM;
        const tie = tieOf(i, n), y = p.stT + (n.s - 1) * G, lab = tie === 'paren' ? '(' + noteLabel(n) + ')' : noteLabel(n), w = tie === 'hide' ? 0 : numW(lab);
        if (tie !== 'hide') {
          P.push({ t: 'R', x: p.cx - w / 2, y: y - fs * 0.55, w, h: fs * 1.1, c: 'bg' });
          P.push({ t: 'T', x: p.cx, y: y + fs * 0.36, s: lab, size: fs, c: check && !n.dead && (n.f < 0 || n.f > 24) ? 'warn' : n.tie ? 'muted' : NC, a: 'm', f: 'num', w: 600 });
        }
        if (n.grace) {
          const gl = String(n.grace.f), gs = fs * 0.72, gx = p.cx - w / 2 - 7 * s, gwid = (gl.length * 0.6 + 0.2) * gs;
          P.push({ t: 'R', x: gx - gwid / 2, y: y - gs * 0.55, w: gwid, h: gs * 1.1, c: 'bg' });
          P.push({ t: 'T', x: gx, y: y + gs * 0.36, s: gl, size: gs, c: NC, a: 'm', f: 'num', w: 600 });
          if (n.grace.l === 's') P.push({ t: 'L', x1: gx + gwid / 2, y1: y + (n.grace.f < n.f ? 2 : -2) * s, x2: p.cx - w / 2, y2: y + (n.grace.f < n.f ? -2 : 2) * s, c: 'fg', w: 1 });
          else if (n.grace.l === 'h') arc(P, gx, p.cx - 2 * s, y - G * 0.45, 4 * s, 'fg', s, false);
        }
        if (n.trill != null) {
          P.push({ t: 'T', x: p.cx + w / 2 + 2 * s, y: y + fs * 0.26, s: '(' + n.trill + ')', size: fs * 0.72, c: NC, a: 's', f: 'num', w: 600 });
          P.push({ t: 'T', x: p.cx - 6 * s, y: ly.trill + 4 * s, s: 'tr', size: 10.5 * s, c: 'fg', a: 's', f: 'serif', it: true, w: 700 });
          wave(P, p.cx + 6 * s, Math.max(p.cx + 14 * s, p.x1 - 4 * s), ly.trill, s);
        }
        if ((bt.dur === 2 || bt.dur === 1) && !n.dead && tie !== 'hide') P.push({ t: 'C', cx: p.cx, cy: y, r: Math.max(w / 2, fs * 0.62) + 1.5 * s, c: NC, w: 1.1 });
        const nx = nextOnString(i, n.s), np = nx && beatPos.get(nx.beat.id), sameLine = np && np.li === p.li;
        if (n.tie) { const pv = prevOnString(i, n.s), pp = pv && beatPos.get(pv.beat.id); if (pp && pp.li === p.li) arc(P, pp.cx + (tieOf(flatIdx.get(pv.beat.id), pv.n) === 'hide' ? 0 : 5 * s), p.cx - (tie === 'hide' ? 0 : 5 * s), y + G * 0.55, 6 * s, 'muted', s, true); }
        if (n.hp && sameLine) {
          const lab2 = nx.n.f > n.f ? 'H' : nx.n.f < n.f ? 'P' : 'H';
          arc(P, p.cx + 3 * s, np.cx - 3 * s, y - G * 0.5, 7 * s, 'fg', s, false);
          P.push({ t: 'T', x: (p.cx + np.cx) / 2, y: y - G * 0.5 - 9 * s, s: lab2, size: 8.5 * s, c: 'fg', a: 'm', f: 'num', w: 700 });
        }
        if (n.sl) {
          const x1 = p.cx + w / 2 + 1, up = nx ? nx.n.f > n.f : false;
          if (sameLine) {
            const x2 = np.cx - numW(noteLabel(nx.n)) / 2 - 1; P.push({ t: 'L', x1, y1: y + (up ? 3 : -3) * s, x2, y2: y + (up ? -3 : 3) * s, c: 'fg', w: 1.2 });
            if (n.sl === 'l') arc(P, p.cx + 3 * s, np.cx - 3 * s, y - G * 0.5, 7 * s, 'fg', s, false);
            else P.push({ t: 'T', x: (x1 + x2) / 2, y: p.stT - 4 * s, s: 'sl.', size: 9 * s, c: 'fg', a: 'm', f: 'serif', it: true });
          } else P.push({ t: 'L', x1, y1: y - 2 * s, x2: x1 + 12 * s, y2: y + 4 * s, c: 'fg', w: 1.2 });
        }
        if (n.slOut) { const x1 = p.cx + w / 2 + 1, d = n.slOut === 'd' ? 1 : -1; P.push({ t: 'L', x1, y1: y - 2 * s * d, x2: x1 + 11 * s, y2: y + 4 * s * d, c: 'fg', w: 1.2 }); }
        if (n.slIn) { const x2 = p.cx - w / 2 - 1 - (n.grace ? 14 * s : 0), d = n.slIn === 'u' ? 1 : -1; P.push({ t: 'L', x1: x2 - 11 * s, y1: y + 4 * s * d, x2, y2: y - 2 * s * d, c: 'fg', w: 1.2 }); }
        if (n.bend) drawBend(P, n, p, y, w, s, G);
        if (n.vib) wave(P, p.cx - 6 * s, p.cx + Math.max(18 * s, (p.x1 - p.x0) - 6 * s), ly.vib, s, n.vib === 'w');
      });
    });

    // rhythm: stems, beams, flags, dots, tuplets
    vb.bars.forEach((bar, bi) => {
      const [num, de] = sigs[bi] || [4, 4];
      const grpLen = de === 8 && num % 3 === 0 ? 1.5 : (de === 8 ? 0.5 : 1);
      let acc = 0, group = [], gIdx = -1;
      const flush = () => { drawGroup(P, group, beatPos, s); group = []; };
      bar.beats.forEach(bt => {
        const start = acc; acc += T.beatLen(bt);
        const gi = Math.floor(start / grpLen + 1e-6), beamable = bt.notes.length && bt.dur >= 8;
        if (!beamable || gi !== gIdx) flush();
        if (beamable) { if (!group.length) gIdx = gi; group.push(bt); } else if (bt.notes.length) drawGroup(P, [bt], beatPos, s);
      });
      flush();
      // tuplet brackets: runs of beats with the same tuplet, n beats per bracket
      let run = [];
      const doneRun = () => {
        if (!run.length) return; const n = run[0].tup;
        for (let i = 0; i + n - 1 < run.length; i += n) {
          const a = beatPos.get(run[i].id), b = beatPos.get(run[i + n - 1].id); if (!a || !b || a.li !== b.li) continue; const y = a.rhY + 7 * s;
          P.push({ t: 'L', x1: a.cx, y1: y - 3 * s, x2: a.cx, y2: y, c: 'fg', w: 1 }, { t: 'L', x1: a.cx, y1: y, x2: b.cx, y2: y, c: 'fg', w: 1 }, { t: 'L', x1: b.cx, y1: y, x2: b.cx, y2: y - 3 * s, c: 'fg', w: 1 });
          P.push({ t: 'R', x: (a.cx + b.cx) / 2 - 6 * s, y: y - 5 * s, w: 12 * s, h: 10 * s, c: 'bg' }); P.push({ t: 'T', x: (a.cx + b.cx) / 2, y: y + 3.5 * s, s: String(n), size: 9 * s, c: 'fg', a: 'm', f: 'serif', it: true });
        }
        run = [];
      };
      bar.beats.forEach(bt => { if (bt.tup && (!run.length || run[0].tup === bt.tup)) run.push(bt); else { doneRun(); if (bt.tup) run.push(bt); } }); doneRun();
    });

    // palm mute / let ring spans
    for (const key of ['pm', 'ring']) {
      let run = [];
      const done = () => {
        if (!run.length) return;
        const segs = []; run.forEach(bt => { const p = beatPos.get(bt.id); const sg = segs[segs.length - 1]; if (sg && sg.li === p.li) sg.b = p; else segs.push({ li: p.li, a: p, b: p }); });
        segs.forEach((sg, k) => {
          const y = sg.a.ly[key], lab = key === 'pm' ? 'P.M.' : 'let ring', x0 = sg.a.cx - 6 * s, x1 = sg.b.x1 - 3 * s;
          let tx = x0;
          if (k === 0) { P.push({ t: 'T', x: x0, y: y + 3 * s, s: lab, size: 9 * s, c: 'fg', a: 's', f: 'serif', it: true }); tx = x0 + (lab.length * 4.6 + 3) * s; }
          if (x1 > tx) { P.push({ t: 'L', x1: tx, y1: y, x2: x1, y2: y, c: 'fg', w: 1, dash: [3 * s, 2 * s] }); P.push({ t: 'L', x1, y1: y - 3 * s, x2: x1, y2: y + 3 * s, c: 'fg', w: 1 }); }
        });
        run = [];
      };
      flat.forEach(x => { if (x.beat[key]) run.push(x.beat); else done(); }); done();
    }
    // crescendo / diminuendo wedges: runs of beats with the same value, one wedge per system
    let hr = [];
    const doneH = () => {
      if (!hr.length) return;
      const segs = []; hr.forEach(bt => { const p = beatPos.get(bt.id); const sg = segs[segs.length - 1]; if (sg && sg.li === p.li) sg.b = p; else segs.push({ li: p.li, a: p, b: p, bt }); });
      const cr = hr[0].hair === 'cr';
      segs.forEach(sg => { const y = sg.a.ly.dyn, x0 = sg.a.cx + (sg.bt.dyn ? 12 : -4) * s, x1 = sg.b.x1 - 3 * s, o = 4 * s; if (x1 <= x0) return;
        P.push({ t: 'P', d: cr ? `M${x1} ${y - o} L ${x0} ${y} L ${x1} ${y + o}` : `M${x0} ${y - o} L ${x1} ${y} L ${x0} ${y + o}`, c: 'fg', w: 1.1 }); });
      hr = [];
    };
    flat.forEach(x => { const h = x.beat.hair; if (h && (!hr.length || hr[0].hair === h)) hr.push(x.beat); else { doneH(); if (h) hr.push(x.beat); } }); doneH();

    // phrase brackets (editor only, active line)
    if (phrases) vb.phrases.forEach(ph => {
      let a = flatIdx.get(ph.a), b = flatIdx.get(ph.b); if (a == null || b == null) return; if (a > b) [a, b] = [b, a];
      const segs = []; for (let i = a; i <= b; i++) { const p = beatPos.get(flat[i].beat.id); const sg = segs[segs.length - 1]; if (sg && sg.li === p.li) sg.b = p; else segs.push({ li: p.li, a: p, b: p }); }
      segs.forEach((sg, k) => {
        const y = (v ? sg.a.stT - 10 * s : sg.a.top + 6 * s), x0 = sg.a.x0 + 2, x1 = sg.b.x1 - 2;
        P.push({ t: 'L', x1: x0, y1: y, x2: x1, y2: y, c: 'acc', w: 2 });
        if (k === 0) P.push({ t: 'L', x1: x0, y1: y, x2: x0, y2: y + 6 * s, c: 'acc', w: 2 });
        if (k === segs.length - 1) P.push({ t: 'L', x1: x1, y1: y, x2: x1, y2: y + 6 * s, c: 'acc', w: 2 });
      });
    });
  }

  /** bar counts per system: block.lines first, then block.perLine (default 4) per system; works on any array */
  /** Multirest: 2+ bars in a row with no notes in any line become one entry { mr: count }. Repeat / ending / double bar line
      break a run; a section label, tempo, time signature or repeat open may start one, a repeat close may end one. */
  function mergeRests(ln, voices, s, open) {   // open: a bar whose run stays as single bars (the tab editor's cursor)
    const empty = b => voices.every(v => { const vb = v.bars[b.bi]; return !vb || vb.beats.every(bt => !bt.notes.length && !bt.text && !bt.chord); });
    const head = bar => !bar.alt && !bar.re && !bar.dbl, tail = bar => !bar.alt && !bar.rs && !bar.mark && !bar.tempo && !bar.ts && !bar.pickup;
    const out = [];
    for (let i = 0; i < ln.length;) {
      let j = i;
      if (empty(ln[i]) && head(ln[i].bar)) while (j + 1 < ln.length && empty(ln[j + 1]) && tail(ln[j + 1].bar)) { j++; if (!head(ln[j].bar)) break; }
      if (j === i || (open >= ln[i].bi && open <= ln[j].bi)) { out.push(...ln.slice(i, j + 1)); i = j + 1; continue; }
      const b = ln[i], last = ln[j].bar;
      out.push({ ...b, mr: j - i + 1, bar: { ...b.bar, re: last.re, dbl: last.dbl }, per: voices.map(() => []), cols: [], kmin: 0.6, nat: b.pre + 90 * s + (last.re ? 12 * s : 0) });
      i = j + 1;
    }
    return out;
  }
  function splitLines(block, bars) {
    const per = Math.max(1, Math.min(16, block.perLine || 4)), out = []; let i = 0;
    for (const c of (Array.isArray(block.lines) ? block.lines : [])) { if (i >= bars.length) break; const n = Math.max(1, c | 0); out.push(bars.slice(i, i + n)); i += n; }
    for (; i < bars.length; i += per) out.push(bars.slice(i, i + per));
    return out;
  }
  /** + / − on system li: that system takes / gives one bar, later systems keep their counts. Returns new block.lines */
  function shiftLine(block, li, d) {
    const counts = splitLines(block, block.bars).map(l => l.length);
    if (li < 0 || li >= counts.length - (d > 0 ? 1 : 0) || counts[li] + d < 1) return null;
    counts[li] += d;
    return counts.slice(0, d > 0 ? counts.length - 1 : counts.length);   // the last system just takes what is left
  }
  /** repeat sign at bar line x: dir 1 = open |: , dir -1 = close :| */
  function repeatSign(P, x, stT, G, s, dir) {
    P.push({ t: 'L', x1: x + dir * 1.5 * s, y1: stT, x2: x + dir * 1.5 * s, y2: stT + 5 * G, c: 'fg', w: 3 * s });
    P.push({ t: 'L', x1: x + dir * 5 * s, y1: stT, x2: x + dir * 5 * s, y2: stT + 5 * G, c: 'fg', w: 1 });
    for (const yy of [1.5, 3.5]) P.push({ t: 'C', cx: x + dir * 8.5 * s, cy: stT + yy * G, r: 1.9 * s, c: 'fg', fill: true });
  }
  function drawGroup(P, group, pos, s) {
    if (!group.length) return;
    const ps = group.map(b => pos.get(b.id));
    // split if the group runs across systems
    if (ps.some(p => p.li !== ps[0].li)) { const a = group.filter((_, i) => ps[i].li === ps[0].li); drawGroup(P, a, pos, s); drawGroup(P, group.slice(a.length), pos, s); return; }
    const y0 = ps[0].stB + 5 * s, y1 = ps[0].rhY;
    group.forEach((bt, i) => {
      const p = ps[i];
      const yEnd = bt.dur === 2 ? y0 + (y1 - y0) * 0.45 : y1;
      if (bt.trem) { const ym = bt.dur === 1 ? y0 + 6 * s : (y0 + yEnd) / 2 - 2 * s, k = bt.trem >= 32 ? 3 : bt.trem >= 16 ? 2 : 1; for (let j = 0; j < k; j++) P.push({ t: 'L', x1: p.cx - 4 * s, y1: ym + (j * 3.5 + 2) * s, x2: p.cx + 4 * s, y2: ym + (j * 3.5 - 1) * s, c: 'fg', w: 1.8 * s }); }
      if (bt.dur === 1) return;
      P.push({ t: 'L', x1: p.cx, y1: y0, x2: p.cx, y2: yEnd, c: 'fg', w: 1.1 });
      for (let d = 0; d < (bt.dot || 0); d++) P.push({ t: 'C', cx: p.cx + (4.5 + d * 4) * s, cy: yEnd - 2 * s, r: 1.6 * s, c: 'fg', fill: true });
    });
    const nb = d => (d >= 64 ? 4 : d >= 32 ? 3 : d >= 16 ? 2 : d >= 8 ? 1 : 0);
    if (group.length === 1) {               // flags
      const bt = group[0], p = ps[0];
      for (let k = 0; k < nb(bt.dur); k++) { const y = y1 - k * 5 * s; P.push({ t: 'P', d: `M${p.cx} ${y} q ${5 * s} ${-3 * s} ${6 * s} ${-9 * s}`, c: 'fg', w: 1.3 }); }
      return;
    }
    const th = 2.6 * s;
    P.push({ t: 'R', x: ps[0].cx, y: y1 - th, w: ps[ps.length - 1].cx - ps[0].cx + 1, h: th, c: 'fg' });
    for (let lvl = 2; lvl <= 4; lvl++) {
      group.forEach((bt, i) => {
        if (nb(bt.dur) < lvl) return;
        const yb = y1 - th - (lvl - 1) * 4.2 * s + th;
        const nxt = group[i + 1] && nb(group[i + 1].dur) >= lvl, prv = group[i - 1] && nb(group[i - 1].dur) >= lvl;
        if (nxt) P.push({ t: 'R', x: ps[i].cx, y: yb - th, w: ps[i + 1].cx - ps[i].cx + 1, h: th, c: 'fg' });
        else if (!prv) { const dir = i === 0 ? 1 : -1; P.push({ t: 'R', x: dir > 0 ? ps[i].cx : ps[i].cx - 7 * s, y: yb - th, w: 7 * s, h: th, c: 'fg' }); }
      });
    }
  }
  function drawRest(P, bt, p, G, s) {
    const cx = p.cx, mid = p.stT + 2.5 * G;
    if (bt.dur === 1) P.push({ t: 'R', x: cx - 6 * s, y: p.stT + G, w: 12 * s, h: G * 0.5, c: 'fg' });
    else if (bt.dur === 2) P.push({ t: 'R', x: cx - 6 * s, y: p.stT + 2 * G - G * 0.5, w: 12 * s, h: G * 0.5, c: 'fg' });
    else if (bt.dur === 4) P.push({ t: 'P', d: `M${cx - 2 * s} ${mid - 12 * s} l ${5 * s} ${6 * s} l ${-4 * s} ${5 * s} l ${5 * s} ${6 * s} q ${-6 * s} ${-2 * s} ${-3 * s} ${6 * s}`, c: 'fg', w: 1.8 });
    else {
      const n = bt.dur >= 64 ? 4 : bt.dur >= 32 ? 3 : bt.dur >= 16 ? 2 : 1;
      P.push({ t: 'L', x1: cx + 3 * s, y1: mid - 7 * s, x2: cx - 2 * s, y2: mid + 9 * s, c: 'fg', w: 1.3 });
      for (let k = 0; k < n; k++) { const y = mid - 7 * s + k * 5 * s, x = cx + 3 * s - k * 1.6 * s; P.push({ t: 'C', cx: x - 5 * s, cy: y + 1 * s, r: 1.9 * s, c: 'fg', fill: true }); P.push({ t: 'P', d: `M${x - 5 * s} ${y + 2 * s} Q ${x - 1 * s} ${y + 3 * s} ${x} ${y}`, c: 'fg', w: 1.2 }); }
    }
    for (let d = 0; d < (bt.dot || 0); d++) P.push({ t: 'C', cx: cx + (8 + d * 4) * s, cy: mid - 4 * s, r: 1.6 * s, c: 'fg', fill: true });
  }
  function arc(P, x1, x2, y, h, c, s, below) {
    if (x2 <= x1) return;
    const d = below ? h : -h;
    P.push({ t: 'P', d: `M${x1} ${y} Q ${(x1 + x2) / 2} ${y + d} ${x2} ${y}`, c, w: 1.1 });
  }
  function wave(P, x1, x2, y, s, wide) {
    let d = `M${x1} ${y}`; const step = (wide ? 6 : 4) * s, a = (wide ? 4.5 : 3) * s; let up = true;
    for (let x = x1; x < x2; x += step) { d += ` q ${step / 2} ${up ? -a : a} ${step} 0`; up = !up; }
    P.push({ t: 'P', d, c: 'fg', w: wide ? 1.7 : 1.2 });
  }
  const DYN_SET = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
  const half = a => { const v = Math.abs(a), t = (v % 1 ? (v >= 1 ? Math.floor(v) : '') + '½' : String(v)); return (a < 0 ? '−' : '+') + t; };
  /** beat-level marks: chord, text, dynamics, stroke / fermata / rasg. / fade / whammy, accents & co, strum arrow */
  function beatMarks(P, bt, p, s, G, numW) {
    const ly = p.ly, cx = p.cx;
    if (bt.chord) {
      const fr = bt.chord.frets, yb = ly.chord + (fr ? 15 : 4) * s;
      P.push({ t: 'T', x: cx, y: yb, s: bt.chord.name, size: 10.5 * s, c: 'fg', a: 'm', f: 'num', w: 700 });
      if (fr) chordBox(P, fr, cx, ly.chord - 16 * s, s);
    }
    if (bt.text) P.push({ t: 'T', x: cx - 6 * s, y: ly.text + 4 * s, s: bt.text, size: 10 * s, c: 'fg', a: 's', f: 'serif', it: true });
    if (bt.dyn) P.push({ t: 'T', x: cx, y: ly.dyn + 4 * s, s: bt.dyn, size: 11.5 * s, c: 'fg', a: 'm', f: 'serif', it: true, w: 700 });
    // bfx row: items side by side around cx
    const fx = [];
    if (bt.ferm) fx.push({ w: 12, d: (x, y) => { P.push({ t: 'P', d: `M${x - 6 * s} ${y + 3 * s} Q ${x} ${y - 7 * s} ${x + 6 * s} ${y + 3 * s}`, c: 'fg', w: 1.3 }); P.push({ t: 'C', cx: x, cy: y + 1.5 * s, r: 1.4 * s, c: 'fg', fill: true }); } });
    if (bt.stroke === 'd') fx.push({ w: 10, d: (x, y) => P.push({ t: 'P', d: `M${x - 4 * s} ${y + 4 * s} L ${x - 4 * s} ${y - 4 * s} L ${x + 4 * s} ${y - 4 * s} L ${x + 4 * s} ${y + 4 * s}`, c: 'fg', w: 1.6 }) });
    if (bt.stroke === 'u') fx.push({ w: 10, d: (x, y) => P.push({ t: 'P', d: `M${x - 4 * s} ${y - 4 * s} L ${x} ${y + 4 * s} L ${x + 4 * s} ${y - 4 * s}`, c: 'fg', w: 1.4 }) });
    if (bt.rasg) fx.push({ w: 26, d: (x, y) => P.push({ t: 'T', x, y: y + 3.5 * s, s: 'rasg.', size: 9.5 * s, c: 'fg', a: 'm', f: 'serif', it: true, w: 700 }) });
    if (bt.fade) fx.push({ w: 14, d: (x, y) => P.push({ t: 'P', d: `M${x + 6 * s} ${y - 3.5 * s} L ${x - 6 * s} ${y} L ${x + 6 * s} ${y + 3.5 * s}`, c: 'fg', w: 1.1 }) });
    if (bt.wb) fx.push({ w: 52, d: (x, y) => P.push({ t: 'T', x, y: y + 3.5 * s, s: 'w/bar ' + (bt.wb.dip ? 'dip ' : '') + half(bt.wb.amt), size: 9 * s, c: 'fg', a: 'm', f: 'serif', it: true, w: 700 }) });
    rowItems(fx, cx, ly.bfx, s);
    // articulation row
    const ar = [], heavy = bt.notes.some(n => n.acc === 2), acc = bt.notes.some(n => n.acc === 1);
    if (heavy) ar.push({ w: 10, d: (x, y) => P.push({ t: 'P', d: `M${x - 4 * s} ${y + 4 * s} L ${x} ${y - 4 * s} L ${x + 4 * s} ${y + 4 * s}`, c: 'fg', w: 1.6 }) });
    else if (acc) ar.push({ w: 10, d: (x, y) => P.push({ t: 'P', d: `M${x - 4.5 * s} ${y - 3.5 * s} L ${x + 4.5 * s} ${y} L ${x - 4.5 * s} ${y + 3.5 * s}`, c: 'fg', w: 1.4 }) });
    if (bt.notes.some(n => n.stac)) ar.push({ w: 6, d: (x, y) => P.push({ t: 'C', cx: x, cy: y, r: 1.7 * s, c: 'fg', fill: true }) });
    const txt = [bt.notes.some(n => n.tap) && 'T', bt.sp === 's' && 'S', bt.sp === 'p' && 'P', bt.notes.some(n => n.harm === 'a') && 'A.H.'].filter(Boolean);
    txt.forEach(t => ar.push({ w: t.length * 5.5 + 3, d: (x, y) => P.push({ t: 'T', x, y: y + 3.5 * s, s: t, size: 9 * s, c: 'fg', a: 'm', f: 'num', w: 700 }) }));
    rowItems(ar, cx, ly.art, s);
    // strum arrow left of the notes, pointing towards the strings played last
    if (bt.brush && bt.notes.length) {
      const ss = bt.notes.map(n => n.s), w = Math.max(...bt.notes.map(n => numW(noteLabel(n)))), x = cx - w / 2 - 5 * s;
      const yt = p.stT + (Math.min(...ss) - 1) * G - 5 * s, yb = p.stT + (Math.max(...ss) - 1) * G + 5 * s, d = bt.brush === 'd';
      P.push({ t: 'L', x1: x, y1: yt, x2: x, y2: yb, c: 'fg', w: 1.1 });
      const hy = d ? yt : yb, k = d ? 1 : -1;
      P.push({ t: 'P', d: `M${x - 3 * s} ${hy + 5 * s * k} L ${x} ${hy} L ${x + 3 * s} ${hy + 5 * s * k} Z`, c: 'fg', w: 1, fill: true });
    }
  }
  function rowItems(items, cx, y, s) {
    if (!items.length) return;
    const tot = items.reduce((a, it) => a + it.w, 0) + (items.length - 1) * 3;
    let x = cx - tot * s / 2;
    items.forEach(it => { it.d(x + it.w * s / 2, y); x += (it.w + 3) * s; });
  }
  /** chord box: 6 strings (low E left), 4 frets, top at y */
  function chordBox(P, fr, cx, y, s) {
    const sw = 4.2 * s, fh = 5.2 * s, x0 = cx - 2.5 * sw, used = fr.filter(f => f > 0), base = used.length && Math.max(...used) > 4 ? Math.min(...used) : 1;
    for (let i = 0; i < 6; i++) P.push({ t: 'L', x1: x0 + i * sw, y1: y, x2: x0 + i * sw, y2: y + 4 * fh, c: 'fg', w: 0.8 });
    for (let j = 0; j <= 4; j++) P.push({ t: 'L', x1: x0, y1: y + j * fh, x2: x0 + 5 * sw, y2: y + j * fh, c: 'fg', w: j === 0 && base === 1 ? 2.2 : 0.8 });
    if (base > 1) P.push({ t: 'T', x: x0 - 3 * s, y: y + fh * 0.9, s: String(base), size: 7 * s, c: 'fg', a: 'e', f: 'num', w: 600 });
    for (let i = 0; i < 6; i++) {
      const f = fr[5 - i], x = x0 + i * sw;   // fr[0] = string 1 (high e) → rightmost
      if (f == null) continue;
      if (f < 0) P.push({ t: 'T', x, y: y - 1.5 * s, s: '×', size: 6.5 * s, c: 'fg', a: 'm', f: 'num' });
      else if (f === 0) P.push({ t: 'C', cx: x, cy: y - 3 * s, r: 1.5 * s, c: 'fg', w: 0.8 });
      else P.push({ t: 'C', cx: x, cy: y + (f - base + 0.5) * fh, r: 1.9 * s, c: 'fg', fill: true });
    }
  }
  function drawBend(P, n, p, y, w, s, G) {
    const lab = T.BEND_TXT[n.bend.amt] || String(n.bend.amt), top = p.ly.bend + 4 * s, x0 = p.cx + w / 2;
    const head = (x, yy, dn) => P.push({ t: 'P', d: `M${x - 3 * s} ${yy + (dn ? -5 : 5) * s} L ${x} ${yy} L ${x + 3 * s} ${yy + (dn ? -5 : 5) * s} Z`, c: 'fg', w: 1, fill: true });
    const pre = n.bend.type.startsWith('pb'), rel = n.bend.type.endsWith('r');
    let px;
    if (pre) { px = p.cx; P.push({ t: 'L', x1: px, y1: y - 7 * s, x2: px, y2: top + 2 * s, c: 'fg', w: 1.2 }); head(px, top, false); }
    else { px = x0 + 12 * s; P.push({ t: 'P', d: `M${x0} ${y} Q ${px} ${y} ${px} ${top + 2 * s}`, c: 'fg', w: 1.2 }); head(px, top, false); }
    P.push({ t: 'T', x: px, y: top - 4 * s, s: lab, size: 9 * s, c: 'fg', a: 'm', f: 'num', w: 700 });
    if (rel) { const rx = px + 12 * s; P.push({ t: 'P', d: `M${px} ${top + 3 * s} Q ${rx} ${top + 3 * s} ${rx} ${y - 8 * s}`, c: 'fg', w: 1.2, dash: [3 * s, 2 * s] }); head(rx, y - 8 * s, true); }
  }

  /* ---------- painters ---------- */
  const FONT = { num: NUM_FONT, serif: SERIF, ui: 'sans-serif' };
  // note colours (n.hue) — only these keys are ever drawn, whatever a file holds
  const HUE_CSS = { h_r: 'var(--hue-r)', h_b: 'var(--hue-b)', h_g: 'var(--hue-g)', h_o: 'var(--hue-o)', h_p: 'var(--hue-p)' };
  const HUE_PNG = { h_r: '#C62828', h_b: '#1565C0', h_g: '#2E7D32', h_o: '#E65100', h_p: '#6A1B9A' };
  const cssColor = { ...HUE_CSS, fg: 'var(--tab-fg)', num: 'var(--tab-num)', muted: 'var(--tab-line)', acc: 'var(--accent)', bg: 'var(--tab-bg)', err: 'var(--danger)', warn: '#F08C00', num2: 'var(--tab-num2)' };
  const r2 = v => Math.round(v * 100) / 100;
  function toSVG(L, cls = '') {
    let h = `<svg class="tabsvg ${cls}" xmlns="http://www.w3.org/2000/svg" width="${L.width}" height="${L.height}" viewBox="0 0 ${L.width} ${L.height}">`;
    for (const p of L.prims) {
      const c = cssColor[p.c] || p.c;
      if (p.t === 'L') h += `<line x1="${r2(p.x1)}" y1="${r2(p.y1)}" x2="${r2(p.x2)}" y2="${r2(p.y2)}" stroke="${c}" stroke-width="${p.w}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}"` : ''}/>`;
      else if (p.t === 'T') h += `<text x="${r2(p.x)}" y="${r2(p.y)}" fill="${c}" font-size="${r2(p.size)}" font-family="${FONT[p.f].replace(/"/g, "'")}" font-weight="${p.w || 400}"${p.it ? ' font-style="italic"' : ''} text-anchor="${p.a === 'm' ? 'middle' : p.a === 'e' ? 'end' : 'start'}">${esc(p.s)}</text>`;
      else if (p.t === 'R') h += p.sw ? `<rect x="${r2(p.x)}" y="${r2(p.y)}" width="${r2(p.w)}" height="${r2(p.h)}" rx="${r2(p.r || 0)}" fill="none" stroke="${c}" stroke-width="${p.sw}"/>` : `<rect x="${r2(p.x)}" y="${r2(p.y)}" width="${r2(p.w)}" height="${r2(p.h)}" rx="${r2(p.r || 0)}" fill="${c}"${p.o != null ? ` fill-opacity="${p.o}"` : ''}/>`;
      else if (p.t === 'C') h += `<circle cx="${r2(p.cx)}" cy="${r2(p.cy)}" r="${r2(p.r)}" ${p.fill ? `fill="${c}"` : `fill="none" stroke="${c}" stroke-width="${p.w || 1}"`}/>`;
      else if (p.t === 'P') h += `<path d="${p.d}" ${p.fill ? `fill="${c}"` : 'fill="none"'} stroke="${c}" stroke-width="${p.w || 1}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}"` : ''}/>`;
    }
    return h + '</svg>';
  }
  /** canvas painter (PNG export) — colors: { fg, num, muted, acc, bg } */
  function draw(ctx, L, ox, oy, colors) {
    ctx.save(); ctx.translate(ox, oy);
    for (const p of L.prims) {
      const c = colors[p.c] || HUE_PNG[p.c] || p.c;
      ctx.setLineDash(p.dash || []);
      if (p.t === 'L') { ctx.strokeStyle = c; ctx.lineWidth = p.w; ctx.beginPath(); ctx.moveTo(p.x1, p.y1); ctx.lineTo(p.x2, p.y2); ctx.stroke(); }
      else if (p.t === 'T') { ctx.fillStyle = c; ctx.font = `${p.it ? 'italic ' : ''}${p.w || 400} ${p.size}px ${FONT[p.f]}`; ctx.textAlign = p.a === 'm' ? 'center' : p.a === 'e' ? 'right' : 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(p.s, p.x, p.y); }
      else if (p.t === 'R') { if (p.c === 'acc') continue; ctx.globalAlpha = p.o != null ? p.o : 1; ctx.fillStyle = c; ctx.fillRect(p.x, p.y, p.w, p.h); ctx.globalAlpha = 1; }
      else if (p.t === 'C') { ctx.beginPath(); ctx.arc(p.cx, p.cy, p.r, 0, Math.PI * 2); if (p.fill) { ctx.fillStyle = c; ctx.fill(); } else { ctx.strokeStyle = c; ctx.lineWidth = p.w || 1; ctx.stroke(); } }
      else if (p.t === 'P') { const path = new Path2D(p.d); if (p.fill) { ctx.fillStyle = c; ctx.fill(path); } ctx.strokeStyle = c; ctx.lineWidth = p.w || 1; ctx.stroke(path); }
    }
    ctx.restore();
  }
  const esc = t => String(t).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  root.FFTabView = { layout, toSVG, draw, noteLabel, splitLines, shiftLine, DYN_SET };
})(window);
