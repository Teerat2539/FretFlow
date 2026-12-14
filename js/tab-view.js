/* FretFlow — tab renderer (Songsterr-style): 6 lines, frets on the lines, rhythm stems/beams under the staff,
   technique marks above. layout() builds a list of drawing primitives once; toSVG() and draw() (canvas, for PNG)
   paint the same list. Colors are roles: fg, num, muted, acc, bg. */
(function (root) {
  'use strict';
  const T = root.FFTab;
  const NUM_FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif", SERIF = "Georgia,'Times New Roman',serif";
  const QW = 44;   // px per quarter note: spacing follows time, a half note sits twice as far from the next as a quarter

  function noteLabel(n) { let t = n.dead ? 'x' : String(n.f); if (n.harm) t = '<' + t + '>'; if (n.ghost) t = '(' + t + ')'; return t; }
  /** narrowest slot a beat needs so its numbers don't touch the next ones */
  function minW(bt, s) {
    let w = 20;
    for (const n of bt.notes) { w = Math.max(w, noteLabel(n).length * 7 + 13); if (n.bend) w = Math.max(w, 30); if (n.sl || n.hp) w = Math.max(w, 30); }
    return w * s;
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
    const G = 12.5 * s, R = 36 * s, GAP = 14 * s, PH = opts.phrases ? 12 * s : 0;
    const voices = [{ bars: block.bars, phrases: block.phrases || [], num: 'num' }];
    if (block.harm && block.harm.bars && block.harm.bars.length) voices.push({ bars: block.harm.bars, phrases: block.harm.phrases || [], num: 'num2' });
    const two = voices.length > 1;
    const tallBars = (vb, ln) => ln.some(b => (vb.bars[b.bi] || { beats: [] }).beats.some(bt => bt.pm || bt.ring || bt.notes.some(n => n.bend || n.vib || n.tap)));
    const sigs = T.barSigs(block, opts.time);
    const fills = opts.check ? voices.map(v => T.barFill({ bars: v.bars }, opts.time, block)) : null;
    // one time grid per bar, shared by both lines
    const bars = block.bars.map((bar, bi) => {
      const showTs = bi === 0 || !!bar.ts;
      const pre = (showTs ? 26 * s : 0) + 12 * s + (bar.rs ? 10 * s : 0);
      const per = voices.map(v => onsets(v.bars[bi] || { beats: [] }));
      const need = sigs[bi][0] * 4 / sigs[bi][1];
      const end = Math.max(need, ...voices.map(v => (v.bars[bi] || { beats: [] }).beats.reduce((a, b) => a + T.beatLen(b), 0)));
      const times = [...new Set(per.flat().map(o => Math.round(o.t * 1e4) / 1e4))].sort((a, b) => a - b);
      const cols = times.map((t, c) => {
        const next = c + 1 < times.length ? times[c + 1] : end;
        const mw = Math.max(...per.flat().filter(o => Math.abs(o.t - t) < 1e-4).map(o => minW(o.bt, s)));
        return { t, w: Math.max(mw, (next - t) * QW * s) };
      });
      return { bar, bi, showTs, pre, per, cols, nat: pre + cols.reduce((a, c) => a + c.w, 0) + 6 * s + (bar.re ? 12 * s : 0) };
    });
    const lines = splitLines(block, bars);
    const natOf = ln => ln.reduce((a, b) => a + b.nat, 0);
    const hasAlt = ln => ln.some(b => b.bar.alt && b.bar.alt.length);
    // vertical layout of each system: [phrases] [marks] main staff [rhythm] ([marks] harmony staff [rhythm])
    let yAcc = 0;
    const sys = lines.map(ln => {
      const top = yAcc, A0 = ((tallBars(voices[0], ln) ? 52 : 24) + (hasAlt(ln) ? 16 : 0)) * s;
      const st = [{ stT: top + PH + A0 }];
      st[0].stB = st[0].stT + 5 * G; st[0].rhY = st[0].stB + R - 8 * s;
      if (two) { const t1 = st[0].stB + R + (tallBars(voices[1], ln) ? 40 : 12) * s; st.push({ stT: t1, stB: t1 + 5 * G, rhY: t1 + 5 * G + R - 8 * s }); }
      const bottom = st[st.length - 1].stB + R + GAP; yAcc = bottom;
      return { top, A0, st, bottom };
    });
    const P = [], hits = [], beatPos = new Map(); let maxX = 0;

    let prevK = 1; const barPos = [], systems = [];
    lines.forEach((ln, li) => {
      const { top, A0, st, bottom } = sys[li];
      const nat = natOf(ln);
      // every system fills the width; a last system shorter than the one above keeps that one's spacing
      let k = W / nat;
      if (li && li === lines.length - 1 && ln.length < lines[li - 1].length) k = Math.min(k, prevK);
      prevK = k;
      const xEnd = nat * k;
      // hit bands: main line above the middle of the gap, harmony below
      const band = v => two ? (v === 0 ? [top, st[0].stB + R * 0.6] : [st[0].stB + R * 0.6, bottom]) : [top, bottom];
      st.forEach(S => { for (let g = 1; g <= 6; g++) P.push({ t: 'L', x1: 0, y1: S.stT + (g - 1) * G, x2: xEnd, y2: S.stT + (g - 1) * G, c: 'muted', w: 1 }); });
      let x = 0;
      ln.forEach(b => {
        const xe = x + b.nat * k;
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
          const f = fills && fills[v][b.bi];
          if (f && !T.barOk(f)) {
            P.unshift({ t: 'R', x, y: S.stT, w: xe - x, h: 5 * G, c: 'err', o: 0.13 });
            P.push({ t: 'L', x1: x, y1: S.stT, x2: xe, y2: S.stT, c: 'err', w: 2 }, { t: 'L', x1: x, y1: S.stB, x2: xe, y2: S.stB, c: 'err', w: 2 });
            P.push({ t: 'T', x: x + 24 * s, y: S.stT - (v ? 3 : 14) * s, s: f.have > f.need ? 'เกิน' : 'ไม่ครบ', size: 9 * s, c: 'err', a: 's', f: 'ui', w: 700 });
          }
        });
        if (b.bar.re > 2) P.push({ t: 'T', x: xe - 2 * s, y: st[0].stT - 14 * s, s: 'x' + b.bar.re, size: 10 * s, c: 'fg', a: 'e', f: 'num', w: 700 });
        // column x positions, then each beat sits on the column of its onset
        let cx0 = x + b.pre * k; const colX = new Map();
        b.cols.forEach(c => { colX.set(c.t, cx0); cx0 += c.w * k; });
        const contentEnd = cx0;
        b.per.forEach((list, v) => list.forEach((o, j) => {
          const S = st[v]; if (!S) return;
          const key = Math.round(o.t * 1e4) / 1e4, x0 = colX.get(key);
          const nx = list[j + 1], x1 = nx ? colX.get(Math.round(nx.t * 1e4) / 1e4) : contentEnd;
          const cx = x0 + Math.min((x1 - x0) / 2, 12 * s), [y0, y1] = band(v);
          beatPos.set(o.bt.id, { cx, x0, x1, li, stT: S.stT, stB: S.stB, rhY: S.rhY, top, bar: b.bi, k: j, v });
          hits.push({ id: o.bt.id, v, bar: b.bi, k: j, x0, x1, cx, top: y0, bottom: y1, stT: S.stT, G });
        }));
        barPos[b.bi] = { x0: x, x1: xe, li, y: st[0].stT - A0 + 8 * s };
        x = xe;
      });
      st.forEach(S => P.push({ t: 'L', x1: x, y1: S.stT, x2: x, y2: S.stB, c: 'fg', w: 1.3 }));
      systems.push({ top, stT: st[0].stT, stB: st[st.length - 1].stB, x1: x, n: ln.length, first: ln[0].bi });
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
      if (a != null && b != null) { if (a > b) [a, b] = [b, a]; for (let i = a; i <= b; i++) { const p = beatPos.get(aflat[i].beat.id); P.unshift({ t: 'R', x: p.x0, y: p.stT - 4 * s, w: p.x1 - p.x0, h: 5 * G + 8 * s, c: 'acc', o: 0.16 }); } }
    }
    if (opts.cursor && beatPos.has(opts.cursor.beat)) {
      const p = beatPos.get(opts.cursor.beat), y = p.stT + (opts.cursor.s - 1) * G;
      P.unshift({ t: 'R', x: p.cx - 11 * s, y: p.stT - 6 * s, w: 22 * s, h: 5 * G + 12 * s, c: 'acc', o: 0.12, r: 4 * s });
      P.push({ t: 'R', x: p.cx - 11 * s, y: y - G / 2 - 1, w: 22 * s, h: G + 2, c: 'acc', o: 0, sw: 2, r: 3 * s });
    }

    voices.forEach((vb, v) => drawVoice(P, vb, v, beatPos, sigs, s, G, opts.phrases && v === act));
    // transpose warnings (octave moved / stretched phrase)
    (opts.warn || []).forEach(wn => { const p = beatPos.get(wn.beat); if (!p) return; P.push({ t: 'T', x: p.x0 + 2 * s, y: p.stT - 14 * s, s: wn.kind === 'octave' ? (wn.oct > 0 ? '8va' : '8vb') : '⚠', size: 9 * s, c: 'acc', a: 's', f: 'serif', it: true, w: 700 }); });

    return { prims: P, width: Math.ceil(maxX) + 2, height: Math.ceil(yAcc), hits, G, PH, beatPos, systems, voices: voices.length, scale: s };
  }

  /** notes, technique marks, rhythm and spans of one line */
  function drawVoice(P, vb, v, beatPos, sigs, s, G, phrases) {
    const flat = T.flatBeats(vb), flatIdx = new Map(flat.map((x, i) => [x.beat.id, i])), NUM = vb.num;
    const nextOnString = (i, st) => { for (let j = i + 1; j < flat.length && j < i + 9; j++) { const n = flat[j].beat.notes.find(x => x.s === st); if (n) return { n, beat: flat[j].beat }; } return null; };
    const prevOnString = (i, st) => { for (let j = i - 1; j >= 0 && j > i - 9; j--) { const n = flat[j].beat.notes.find(x => x.s === st); if (n) return { n, beat: flat[j].beat }; } return null; };
    const numW = t => (t.length * 0.6 + 0.25) * 11.5 * s;
    flat.forEach((x, i) => {
      const bt = x.beat, p = beatPos.get(bt.id); if (!p) return;
      const fs = 11.5 * s;
      if (!bt.notes.length) { drawRest(P, bt, p, G, s); }
      bt.notes.forEach(n => {
        const y = p.stT + (n.s - 1) * G, lab = noteLabel(n), w = numW(lab);
        P.push({ t: 'R', x: p.cx - w / 2, y: y - fs * 0.55, w, h: fs * 1.1, c: 'bg' });
        P.push({ t: 'T', x: p.cx, y: y + fs * 0.36, s: lab, size: fs, c: n.tie ? 'muted' : NUM, a: 'm', f: 'num', w: 600 });
        if ((bt.dur === 2 || bt.dur === 1) && !n.dead) P.push({ t: 'C', cx: p.cx, cy: y, r: Math.max(w / 2, fs * 0.62) + 1.5 * s, c: NUM, w: 1.1 });
        const nx = nextOnString(i, n.s), np = nx && beatPos.get(nx.beat.id), sameLine = np && np.li === p.li;
        if (n.tie) { const pv = prevOnString(i, n.s), pp = pv && beatPos.get(pv.beat.id); if (pp && pp.li === p.li) arc(P, pp.cx + 5 * s, p.cx - 5 * s, y + G * 0.55, 6 * s, 'muted', s, true); }
        if (n.hp && sameLine) {
          const lab2 = nx.n.f > n.f ? 'H' : nx.n.f < n.f ? 'P' : 'H';
          arc(P, p.cx + 3 * s, np.cx - 3 * s, y - G * 0.5, 7 * s, 'fg', s, false);
          P.push({ t: 'T', x: (p.cx + np.cx) / 2, y: y - G * 0.5 - 9 * s, s: lab2, size: 8.5 * s, c: 'fg', a: 'm', f: 'num', w: 700 });
        }
        if (n.sl) {
          const x1 = p.cx + w / 2 + 1, up = nx ? nx.n.f > n.f : false;
          if (sameLine) { const x2 = np.cx - numW(noteLabel(nx.n)) / 2 - 1; P.push({ t: 'L', x1, y1: y + (up ? 3 : -3) * s, x2, y2: y + (up ? -3 : 3) * s, c: 'fg', w: 1.2 }); P.push({ t: 'T', x: (x1 + x2) / 2, y: p.stT - 4 * s, s: 'sl.', size: 9 * s, c: 'fg', a: 'm', f: 'serif', it: true }); }
          else P.push({ t: 'L', x1, y1: y - 2 * s, x2: x1 + 12 * s, y2: y + 4 * s, c: 'fg', w: 1.2 });
        }
        if (n.slIn) { const x2 = p.cx - w / 2 - 1, d = n.slIn === 'u' ? 1 : -1; P.push({ t: 'L', x1: x2 - 11 * s, y1: y + 4 * s * d, x2, y2: y - 2 * s * d, c: 'fg', w: 1.2 }); }
        if (n.bend) drawBend(P, n, p, y, w, s, G);
        if (n.vib) wave(P, p.cx - 6 * s, p.cx + Math.max(18 * s, (p.x1 - p.x0) - 6 * s), p.stT - 13 * s, s);
        if (n.tap) P.push({ t: 'T', x: p.cx, y: p.stT - 22 * s, s: 'T', size: 9 * s, c: 'fg', a: 'm', f: 'num', w: 700 });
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
      // triplet brackets: runs of tup beats, 3 per bracket
      let run = [];
      const doneRun = () => { for (let i = 0; i + 2 < run.length; i += 3) { const a = beatPos.get(run[i].id), b = beatPos.get(run[i + 2].id); if (!a || !b || a.li !== b.li) continue; const y = a.rhY + 7 * s; P.push({ t: 'L', x1: a.cx, y1: y - 3 * s, x2: a.cx, y2: y, c: 'fg', w: 1 }, { t: 'L', x1: a.cx, y1: y, x2: b.cx, y2: y, c: 'fg', w: 1 }, { t: 'L', x1: b.cx, y1: y, x2: b.cx, y2: y - 3 * s, c: 'fg', w: 1 }); P.push({ t: 'R', x: (a.cx + b.cx) / 2 - 5 * s, y: y - 5 * s, w: 10 * s, h: 10 * s, c: 'bg' }); P.push({ t: 'T', x: (a.cx + b.cx) / 2, y: y + 3.5 * s, s: '3', size: 9 * s, c: 'fg', a: 'm', f: 'serif', it: true }); } run = []; };
      bar.beats.forEach(bt => { if (bt.tup === 3) run.push(bt); else doneRun(); }); doneRun();
    });

    // palm mute / let ring spans
    for (const key of ['pm', 'ring']) {
      let run = [];
      const done = () => {
        if (!run.length) return;
        const segs = []; run.forEach(bt => { const p = beatPos.get(bt.id); const sg = segs[segs.length - 1]; if (sg && sg.li === p.li) sg.b = p; else segs.push({ li: p.li, a: p, b: p }); });
        segs.forEach((sg, k) => {
          const y = sg.a.stT - 34 * s, lab = key === 'pm' ? 'P.M.' : 'let ring', x0 = sg.a.cx - 6 * s, x1 = sg.b.x1 - 3 * s;
          let tx = x0;
          if (k === 0) { P.push({ t: 'T', x: x0, y: y + 3 * s, s: lab, size: 9 * s, c: 'fg', a: 's', f: 'serif', it: true }); tx = x0 + (lab.length * 4.6 + 3) * s; }
          if (x1 > tx) { P.push({ t: 'L', x1: tx, y1: y, x2: x1, y2: y, c: 'fg', w: 1, dash: [3 * s, 2 * s] }); P.push({ t: 'L', x1, y1: y - 3 * s, x2: x1, y2: y + 3 * s, c: 'fg', w: 1 }); }
        });
        run = [];
      };
      flat.forEach(x => { if (x.beat[key]) run.push(x.beat); else done(); }); done();
    }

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
      if (bt.dur === 1) return;
      const yEnd = bt.dur === 2 ? y0 + (y1 - y0) * 0.45 : y1;
      P.push({ t: 'L', x1: p.cx, y1: y0, x2: p.cx, y2: yEnd, c: 'fg', w: 1.1 });
      if (bt.dot) P.push({ t: 'C', cx: p.cx + 4.5 * s, cy: yEnd - 2 * s, r: 1.6 * s, c: 'fg', fill: true });
    });
    const nb = d => (d >= 32 ? 3 : d >= 16 ? 2 : d >= 8 ? 1 : 0);
    if (group.length === 1) {               // flags
      const bt = group[0], p = ps[0];
      for (let k = 0; k < nb(bt.dur); k++) { const y = y1 - k * 5 * s; P.push({ t: 'P', d: `M${p.cx} ${y} q ${5 * s} ${-3 * s} ${6 * s} ${-9 * s}`, c: 'fg', w: 1.3 }); }
      return;
    }
    const th = 2.6 * s;
    P.push({ t: 'R', x: ps[0].cx, y: y1 - th, w: ps[ps.length - 1].cx - ps[0].cx + 1, h: th, c: 'fg' });
    for (let lvl = 2; lvl <= 3; lvl++) {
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
      const n = bt.dur >= 32 ? 3 : bt.dur >= 16 ? 2 : 1;
      P.push({ t: 'L', x1: cx + 3 * s, y1: mid - 7 * s, x2: cx - 2 * s, y2: mid + 9 * s, c: 'fg', w: 1.3 });
      for (let k = 0; k < n; k++) { const y = mid - 7 * s + k * 5 * s, x = cx + 3 * s - k * 1.6 * s; P.push({ t: 'C', cx: x - 5 * s, cy: y + 1 * s, r: 1.9 * s, c: 'fg', fill: true }); P.push({ t: 'P', d: `M${x - 5 * s} ${y + 2 * s} Q ${x - 1 * s} ${y + 3 * s} ${x} ${y}`, c: 'fg', w: 1.2 }); }
    }
    if (bt.dot) P.push({ t: 'C', cx: cx + 8 * s, cy: mid - 4 * s, r: 1.6 * s, c: 'fg', fill: true });
  }
  function arc(P, x1, x2, y, h, c, s, below) {
    if (x2 <= x1) return;
    const d = below ? h : -h;
    P.push({ t: 'P', d: `M${x1} ${y} Q ${(x1 + x2) / 2} ${y + d} ${x2} ${y}`, c, w: 1.1 });
  }
  function wave(P, x1, x2, y, s) {
    let d = `M${x1} ${y}`; const step = 4 * s; let up = true;
    for (let x = x1; x < x2; x += step) { d += ` q ${step / 2} ${up ? -3 * s : 3 * s} ${step} 0`; up = !up; }
    P.push({ t: 'P', d, c: 'fg', w: 1.2 });
  }
  function drawBend(P, n, p, y, w, s, G) {
    const lab = T.BEND_TXT[n.bend.amt] || String(n.bend.amt), top = p.stT - 22 * s, x0 = p.cx + w / 2;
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
  const cssColor = { fg: 'var(--tab-fg)', num: 'var(--tab-num)', muted: 'var(--tab-line)', acc: 'var(--accent)', bg: 'var(--tab-bg)', err: 'var(--danger)', num2: 'var(--tab-num2)' };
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
      const c = colors[p.c] || p.c;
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

  root.FFTabView = { layout, toSVG, draw, noteLabel, splitLines, shiftLine };
})(window);
