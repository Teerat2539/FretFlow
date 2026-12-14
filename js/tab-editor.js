/* FretFlow — tab editor (full-screen modal): cursor on beat × string, number pad, note lengths, techniques,
   phrases, ASCII paste. FFTabEditor.open(block, { tuning, time, title, onDone(block) }) */
(function (root) {
  'use strict';
  const T = root.FFTab, V = root.FFTabView;
  const $ = s => document.querySelector(s);
  let st = null;            // { block, cur:{i, s}, anchor, selMode, undo:[], redo:[], opts, digit:{t, i, s} }

  const DURS = [1, 2, 4, 8, 16, 32];
  const DUR_NAME = { 1: 'ตัวกลม', 2: 'ตัวขาว', 4: 'ตัวดำ', 8: 'เขบ็ต 1 ชั้น', 16: 'เขบ็ต 2 ชั้น', 32: 'เขบ็ต 3 ชั้น' };
  function noteIcon(d) {
    const head = d <= 2 ? '<ellipse cx="7" cy="17" rx="4.2" ry="3.2" fill="none" stroke="currentColor" stroke-width="1.6" transform="rotate(-20 7 17)"/>' : '<ellipse cx="7" cy="17" rx="4.2" ry="3.2" fill="currentColor" transform="rotate(-20 7 17)"/>';
    const stem = d >= 2 ? '<line x1="10.8" y1="16" x2="10.8" y2="3" stroke="currentColor" stroke-width="1.5"/>' : '';
    let flags = ''; const nf = d >= 32 ? 3 : d >= 16 ? 2 : d >= 8 ? 1 : 0;
    for (let k = 0; k < nf; k++) flags += `<path d="M10.8 ${3 + k * 4} q 4 2 4.5 6" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
    return `<svg width="20" height="22" viewBox="0 0 20 22">${head}${stem}${flags}</svg>`;
  }
  const BENDS = [['b', 'ดันสาย'], ['br', 'ดันแล้วปล่อย'], ['pb', 'พรีเบนด์'], ['pbr', 'พรีเบนด์แล้วปล่อย']];
  const AMTS = [[0.5, '½'], [1, 'full'], [1.5, '1½'], [2, '2']];

  function build() {
    if ($('#te')) return;
    const d = document.createElement('div'); d.id = 'te'; d.className = 'te'; d.hidden = true;
    d.innerHTML = `
      <div class="te-top">
        <b class="te-title">แก้ไขแทป</b>
        <div class="seg" id="te-mode"><button data-temode="grid" class="on">ตาราง</button><button data-temode="text">วางแทป ASCII</button></div>
        <span class="sp"></span>
        <button class="mini ic" data-te="undo" data-tip="ย้อนกลับ|⌘Z"><span class="ms" data-fb="↶">undo</span></button>
        <button class="mini ic" data-te="redo" data-tip="ทำซ้ำ|⌘⇧Z"><span class="ms" data-fb="↷">redo</span></button>
        <button class="btn" data-te="cancel">ยกเลิก</button><button class="btn pri" data-te="done">เสร็จ</button>
      </div>
      <div class="te-body" id="te-body"><div class="te-svg" id="te-svg"></div><div class="te-info" id="te-info"></div></div>
      <div class="te-text hide" id="te-text">
        <p class="sub">วางแทปตัวอักษร 6 บรรทัด (e|---0---|…) จากเว็บ ทุกโน้ตจะเป็นเขบ็ต 1 ชั้นไว้ก่อน แล้วค่อยแก้ความยาวในตาราง · ตัวเลขหลังตัว b คือช่องเป้าหมาย (7b9 = ดัน 1 เสียง)</p>
        <textarea class="imp-ta" id="te-ta" spellcheck="false" placeholder="e|-----0-----|&#10;B|---1---1---|&#10;G|-2-------2-|&#10;D|-----------|&#10;A|-----------|&#10;E|-----------|"></textarea>
        <div class="dlg-actions"><button class="btn" data-te="ascii-append">ต่อท้ายแทปเดิม</button><button class="btn pri" data-te="ascii-replace">แทนที่ทั้งหมด</button></div>
      </div>
      <div class="te-pad" id="te-pad">
        <div class="te-row" id="te-durs"></div>
        <div class="te-row te-nums">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(n => `<button class="bb pad" data-num="${n}">${n}</button>`).join('')}<button class="bb" data-te="dead" data-tip="โน้ตบอด (x)">x</button><button class="bb warn" data-te="del" data-tip="ลบโน้ตที่สายนี้|Backspace"><span class="ms" data-fb="⌫">backspace</span></button></div>
        <div class="te-row" id="te-tech">
          <button class="bb" data-tech="hp" data-tip="แฮมเมอร์ออน / พูลออฟ|ไปโน้ตถัดไปบนสายเดียวกัน (H/P ดูจากช่องอัตโนมัติ)">H/P</button>
          <button class="bb" data-tech="sl" data-tip="สไลด์ไปโน้ตถัดไปบนสายเดียวกัน">sl.</button>
          <button class="bb" data-tech="slIn" data-tip="สไลด์เข้าจากด้านล่าง">/n</button>
          <button class="bb" data-te="bend" data-tip="ดันสาย">Bend</button>
          <button class="bb" data-tech="vib" data-tip="สั่นสาย">~</button>
          <button class="bb" data-tech="ghost" data-tip="โกสโน้ต">( )</button>
          <button class="bb" data-tech="harm" data-tip="ฮาร์โมนิก">&lt;&gt;</button>
          <button class="bb" data-tech="tap" data-tip="แท็ป">T</button>
          <button class="bb" data-tech="tie" data-tip="โยงเสียงจากโน้ตก่อนหน้า (Tie)">Tie</button>
          <span class="bsep"></span>
          <button class="bb" data-btech="pm" data-tip="ปาล์มมิวต์ (ลากยาวต่อกันได้)">P.M.</button>
          <button class="bb" data-btech="ring" data-tip="Let ring">let ring</button>
        </div>
        <div class="te-row hide" id="te-bend"></div>
        <div class="te-row">
          <button class="bb ic" data-te="left" data-tip="จังหวะก่อนหน้า|←"><span class="ms" data-fb="◀">chevron_left</span></button>
          <button class="bb ic" data-te="right" data-tip="จังหวะถัดไป (สุดท้าย = เพิ่มจังหวะ)|→"><span class="ms" data-fb="▶">chevron_right</span></button>
          <button class="bb ic" data-te="up" data-tip="สายสูงขึ้น|↑"><span class="ms" data-fb="▲">expand_less</span></button>
          <button class="bb ic" data-te="down" data-tip="สายต่ำลง|↓"><span class="ms" data-fb="▼">expand_more</span></button>
          <span class="bsep"></span>
          <button class="bb" data-te="ins" data-tip="แทรกจังหวะหลังเคอร์เซอร์">＋จังหวะ</button>
          <button class="bb" data-te="delbeat" data-tip="ลบจังหวะ (หรือช่วงที่คลุมไว้)">ลบจังหวะ</button>
          <button class="bb" data-te="split" data-tip="ขึ้นห้องใหม่หลังจังหวะนี้">| ห้องใหม่</button>
          <button class="bb" data-te="merge" data-tip="รวมกับห้องถัดไป">รวมห้อง</button>
          <button class="bb" data-te="ts" data-tip="อัตราจังหวะของห้องนี้">4/4</button>
          <button class="bb" data-te="rs" data-tip="Repeat Open|เริ่มท่อนวนซ้ำที่ห้องนี้">|:</button>
          <button class="bb" data-te="re" data-tip="Repeat Close|จบท่อนวนซ้ำที่ห้องนี้ ใส่จำนวนรอบได้">:|</button>
          <button class="bb" data-te="alt" data-tip="Alternate ending|ตอนจบที่ 1. 2. … ของห้องนี้ (หรือห้องที่คลุมไว้)">ตอนจบ</button>
          <span class="bsep"></span>
          <button class="bb" data-te="selmode" data-tip="คลุมช่วง|แตะจังหวะแรก กดปุ่มนี้ แล้วเลื่อน/แตะจังหวะสุดท้าย">คลุมช่วง</button>
          <button class="bb" data-te="phrase" data-tip="กำหนดช่วงที่คลุมเป็น 1 วลี|ใช้คำนวณย้ายสายตอน Transpose">กำหนดเป็นวลี</button>
          <button class="bb" data-te="unphrase" data-tip="ยกเลิกวลีที่เคอร์เซอร์อยู่">ลบวลี</button>
        </div>
      </div>`;
    document.body.appendChild(d);
    d.addEventListener('click', onClick);
    $('#te-svg').addEventListener('pointerdown', onTap);
    document.addEventListener('keydown', onKey, true);
  }

  /* ---------- state helpers ---------- */
  const flat = () => T.flatBeats(st.block);
  const curBeat = () => flat()[st.cur.i];
  const noteAt = () => { const b = curBeat(); return b && b.beat.notes.find(n => n.s === st.cur.s); };
  function selRange() { if (st.anchor == null) return null; const a = Math.min(st.anchor, st.cur.i), b = Math.max(st.anchor, st.cur.i); return [a, b]; }
  const selBeats = () => { const r = selRange(), f = flat(); return r ? f.slice(r[0], r[1] + 1).map(x => x.beat) : [curBeat().beat]; };
  function change(fn) { st.undo.push(JSON.stringify(st.block)); if (st.undo.length > 200) st.undo.shift(); st.redo = []; fn(); fixup(); render(); }
  function fixup() {
    st.block.bars = st.block.bars.filter(b => b.beats.length);
    if (!st.block.bars.length) st.block.bars = [{ ts: null, beats: [T.mkBeat(4)] }];
    const ids = new Set(flat().map(x => x.beat.id));
    st.block.phrases = (st.block.phrases || []).filter(p => ids.has(p.a) && ids.has(p.b));
    st.cur.i = Math.max(0, Math.min(st.cur.i, flat().length - 1));
  }

  /* ---------- rendering ---------- */
  function render() {
    const host = $('#te-svg'), w = Math.max(320, $('#te-body').clientWidth - 28);
    const f = flat(), cb = f[st.cur.i], r = selRange();
    const L = V.layout(st.block, { width: w, scale: 1.25, time: st.opts.time, phrases: true, cursor: { beat: cb.beat.id, s: st.cur.s }, sel: r ? [f[r[0]].beat.id, f[r[1]].beat.id] : null });
    st.L = L; host.innerHTML = V.toSVG(L);
    // control states
    const b = cb.beat, n = noteAt();
    $('#te-durs').innerHTML = DURS.map(d => `<button class="bb${b.dur === d ? ' on' : ''}" data-dur="${d}" data-tip="${DUR_NAME[d]}">${noteIcon(d)}</button>`).join('') +
      `<button class="bb${b.dot ? ' on' : ''}" data-te="dot" data-tip="โน้ตประจุด">•</button><button class="bb${b.tup === 3 ? ' on' : ''}" data-te="tup" data-tip="สามพยางค์ (Triplet)">3</button>` +
      `<button class="bb${!b.notes.length ? ' on' : ''}" data-te="rest" data-tip="ตัวหยุด (ลบทุกโน้ตในจังหวะนี้)">ตัวหยุด</button>`;
    document.querySelectorAll('#te-tech [data-tech]').forEach(x => x.classList.toggle('on', !!(n && n[x.dataset.tech])));
    document.querySelectorAll('#te-tech [data-btech]').forEach(x => x.classList.toggle('on', !!b[x.dataset.btech]));
    $('[data-te="bend"]').classList.toggle('on', !!(n && n.bend));
    $('[data-te="selmode"]').classList.toggle('on', st.anchor != null);
    $('[data-te="phrase"]').disabled = st.anchor == null;
    $('[data-te="unphrase"]').disabled = !T.phraseAt(st.block, b.id);
    const sig = T.barSigs(st.block, st.opts.time)[cb.bar]; $('[data-te="ts"]').textContent = sig.join('/');
    const bar = st.block.bars[cb.bar];
    $('[data-te="rs"]').classList.toggle('on', !!bar.rs);
    $('[data-te="re"]').classList.toggle('on', !!bar.re); $('[data-te="re"]').textContent = bar.re > 2 ? ':| x' + bar.re : ':|';
    $('[data-te="alt"]').classList.toggle('on', !!(bar.alt && bar.alt.length)); $('[data-te="alt"]').textContent = bar.alt && bar.alt.length ? 'ตอนจบ ' + bar.alt.map(n => n + '.').join(' ') : 'ตอนจบ';
    $('[data-te="undo"]').disabled = !st.undo.length; $('[data-te="redo"]').disabled = !st.redo.length;
    renderBend(n);
    const lab = T.STRING_LABELS[T.tuningName(st.opts.tuning)][st.cur.s - 1];
    $('#te-info').textContent = `ห้อง ${cb.bar + 1} · จังหวะ ${cb.k + 1} · สาย ${st.cur.s} (${lab})` + (r ? ` · คลุม ${r[1] - r[0] + 1} จังหวะ` : '') + (T.phraseAt(st.block, b.id) ? ' · อยู่ในวลีที่กำหนดเอง' : '');
    const h = L.beatPos.get(cb.beat.id); if (h) { const body = $('#te-body'), y = h.top; if (y < body.scrollTop || y + 120 > body.scrollTop + body.clientHeight) body.scrollTop = Math.max(0, y - 20); }
  }
  function renderBend(n) {
    const row = $('#te-bend'); if (row.classList.contains('hide')) return;
    const bd = n && n.bend;
    row.innerHTML = (n ? AMTS.map(([a, l]) => `<button class="bb${bd && bd.amt === a ? ' on' : ''}" data-bamt="${a}">${l}</button>`).join('') + '<span class="bsep"></span>' +
      BENDS.map(([t, l]) => `<button class="bb${bd && bd.type === t ? ' on' : ''}" data-btype="${t}">${l}</button>`).join('') + `<button class="bb warn" data-bamt="0">ไม่ดัน</button>` : '<span class="muted">ใส่ตัวเลขก่อน แล้วเลือกการดันสาย</span>');
  }

  /* ---------- editing ---------- */
  function typeDigit(d) {
    const now = Date.now(), dg = st.digit, n0 = noteAt();
    let f = d;
    if (dg && dg.i === st.cur.i && dg.s === st.cur.s && now - dg.t < 1000 && n0 && n0.f < 3 && n0.f * 10 + d <= 24) f = n0.f * 10 + d;
    change(() => {
      const b = curBeat().beat; let n = b.notes.find(x => x.s === st.cur.s);
      if (!n) { n = { s: st.cur.s, f }; b.notes.push(n); b.notes.sort((a, c) => a.s - c.s); }
      n.f = f; delete n.dead;
    });
    st.digit = { t: now, i: st.cur.i, s: st.cur.s };
  }
  function move(di, ds) {
    st.digit = null;
    if (di) {
      const f = flat();
      if (st.cur.i + di >= f.length) {      // past the end → new beat (same length) in the last bar
        change(() => { const last = st.block.bars[st.block.bars.length - 1]; last.beats.push(T.mkBeat(f[f.length - 1].beat.dur)); });
      }
      st.cur.i = Math.max(0, Math.min(flat().length - 1, st.cur.i + di));
    }
    if (ds) st.cur.s = Math.max(1, Math.min(6, st.cur.s + ds));
    render();
  }
  function locate(i) { const f = flat()[i]; return { bar: st.block.bars[f.bar], k: f.k, bi: f.bar }; }

  const ACT = {
    undo: () => { if (!st.undo.length) return; st.redo.push(JSON.stringify(st.block)); st.block = JSON.parse(st.undo.pop()); fixup(); render(); },
    redo: () => { if (!st.redo.length) return; st.undo.push(JSON.stringify(st.block)); st.block = JSON.parse(st.redo.pop()); fixup(); render(); },
    cancel: () => close(false), done: () => close(true),
    left: () => move(-1, 0), right: () => move(1, 0), up: () => move(0, -1), down: () => move(0, 1),
    del: () => change(() => { const b = curBeat().beat; b.notes = b.notes.filter(n => n.s !== st.cur.s); }),
    dead: () => change(() => { const b = curBeat().beat; let n = b.notes.find(x => x.s === st.cur.s); if (!n) { n = { s: st.cur.s, f: 0 }; b.notes.push(n); b.notes.sort((a, c) => a.s - c.s); } n.dead = !n.dead; }),
    rest: () => change(() => selBeats().forEach(b => { b.notes = []; })),
    dot: () => { const on = !curBeat().beat.dot; change(() => selBeats().forEach(b => { b.dot = on ? 1 : 0; if (on) b.tup = 0; })); },
    tup: () => { const on = curBeat().beat.tup !== 3; change(() => selBeats().forEach(b => { b.tup = on ? 3 : 0; if (on) b.dot = 0; })); },
    ins: () => { change(() => { const { bar, k } = locate(st.cur.i); bar.beats.splice(k + 1, 0, T.mkBeat(bar.beats[k].dur)); }); st.cur.i++; render(); },
    delbeat: () => {
      const r = selRange() || [st.cur.i, st.cur.i], ids = new Set(flat().slice(r[0], r[1] + 1).map(x => x.beat.id));
      change(() => { st.block.bars.forEach(b => { b.beats = b.beats.filter(x => !ids.has(x.id)); }); st.anchor = null; st.cur.i = r[0]; });
    },
    split: () => change(() => {
      const { bar, k, bi } = locate(st.cur.i), rest = bar.beats.splice(k + 1);
      const nb = { ts: null, beats: rest.length ? rest : [T.mkBeat(4)] };
      if (bar.re) { nb.re = bar.re; delete bar.re; }   // the repeat close stays at the end of the passage
      if (bar.alt) nb.alt = bar.alt.slice();
      st.block.bars.splice(bi + 1, 0, nb);
      st.cur.i++;
    }),
    merge: () => change(() => { const { bar, bi } = locate(st.cur.i), nx = st.block.bars[bi + 1]; if (!nx) return; bar.beats.push(...nx.beats); if (nx.re) bar.re = nx.re; st.block.bars.splice(bi + 1, 1); }),
    rs: () => change(() => { const { bar } = locate(st.cur.i); if (bar.rs) delete bar.rs; else bar.rs = true; }),
    re: () => {
      const { bar, bi } = locate(st.cur.i);
      const v = prompt('Repeat Close ห้องที่ ' + (bi + 1) + ' — เล่นทั้งหมดกี่รอบ? (2 ขึ้นไป, เว้นว่าง = เอาออก)', bar.re || 2); if (v == null) return;
      const n = parseInt(v, 10); if (v.trim() && !(n >= 2 && n <= 99)) return alert('ใส่ตัวเลข 2–99');
      change(() => { if (v.trim()) bar.re = n; else delete bar.re; });
    },
    alt: () => {
      const { bar } = locate(st.cur.i), r = selRange(), f = flat();
      const bis = r ? [...new Set(f.slice(r[0], r[1] + 1).map(x => x.bar))] : [f[st.cur.i].bar];
      const v = prompt('ตอนจบที่ (เช่น 1 หรือ 1,2 · เว้นว่าง = เอาออก)' + (bis.length > 1 ? ' — ใช้กับ ' + bis.length + ' ห้องที่คลุมไว้' : ''), (bar.alt || []).join(',')); if (v == null) return;
      const nums = [...new Set((v.match(/\d+/g) || []).map(Number).filter(n => n >= 1 && n <= 99))].sort((a, b) => a - b);
      if (v.trim() && !nums.length) return alert('ใส่ตัวเลข เช่น 1 หรือ 1,2');
      change(() => { bis.forEach(i => { const b = st.block.bars[i]; if (nums.length) b.alt = nums; else delete b.alt; }); st.anchor = null; });
    },
    ts: () => {
      const { bar, bi } = locate(st.cur.i), cur = T.barSigs(st.block, st.opts.time)[bi].join('/');
      const v = prompt('อัตราจังหวะของห้องที่ ' + (bi + 1) + ' (เช่น 4/4, 3/4, 6/8)', cur); if (v == null) return;
      const m = /^\s*(\d{1,2})\s*\/\s*(1|2|4|8|16)\s*$/.exec(v); if (!m) return alert('รูปแบบไม่ถูกต้อง เช่น 4/4');
      change(() => { bar.ts = [+m[1], +m[2]]; const prev = bi ? T.barSigs(st.block, st.opts.time)[bi - 1] : T.parseTime(st.opts.time); if (bi && prev[0] === bar.ts[0] && prev[1] === bar.ts[1]) bar.ts = null; });
    },
    selmode: () => { st.anchor = st.anchor == null ? st.cur.i : null; render(); },
    phrase: () => { const r = selRange(); if (!r) return; const f = flat(); change(() => { const a = f[r[0]].beat.id, b = f[r[1]].beat.id; st.block.phrases = (st.block.phrases || []).filter(p => !T.phraseAt({ bars: st.block.bars, phrases: [p] }, a) && !T.phraseAt({ bars: st.block.bars, phrases: [p] }, b)); st.block.phrases.push({ a, b }); st.anchor = null; }); },
    unphrase: () => { const id = curBeat().beat.id, p = T.phraseAt(st.block, id); if (p) change(() => { st.block.phrases = st.block.phrases.filter(x => x !== p); }); },
    bend: () => { $('#te-bend').classList.toggle('hide'); render(); },
    'ascii-replace': () => ascii(false), 'ascii-append': () => ascii(true)
  };
  function ascii(append) {
    const b = T.parseAscii($('#te-ta').value);
    if (!b) return alert('ไม่พบแทป 6 บรรทัดในข้อความ');
    change(() => { if (append) st.block.bars.push(...b.bars); else { st.block.bars = b.bars; st.block.phrases = []; } });
    $('#te-ta').value = ''; setMode('grid');
  }
  function setMode(m) {
    document.querySelectorAll('#te-mode button').forEach(b => b.classList.toggle('on', b.dataset.temode === m));
    $('#te-text').classList.toggle('hide', m !== 'text'); $('#te-pad').classList.toggle('hide', m === 'text'); $('#te-body').classList.toggle('hide', m === 'text');
    if (m === 'grid') render(); else setTimeout(() => $('#te-ta').focus(), 30);
  }

  function onClick(e) {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.temode) return setMode(t.dataset.temode);
    if (t.dataset.te && ACT[t.dataset.te]) return ACT[t.dataset.te]();
    if (t.dataset.num != null) return typeDigit(+t.dataset.num);
    if (t.dataset.dur) { const d = +t.dataset.dur; return change(() => selBeats().forEach(b => { b.dur = d; })); }
    if (t.dataset.tech) {
      const k = t.dataset.tech, n = noteAt(); if (!n) return toast('ใส่ตัวเลขที่สายนี้ก่อน');
      return change(() => { const m = noteAt(); if (k === 'slIn') m.slIn = m.slIn ? undefined : 'u'; else m[k] = !m[k]; if (!m[k]) delete m[k]; if (k === 'hp' && m.hp) delete m.sl; if (k === 'sl' && m.sl) delete m.hp; });
    }
    if (t.dataset.btech) { const k = t.dataset.btech, on = !curBeat().beat[k]; return change(() => selBeats().forEach(b => { if (on) b[k] = true; else delete b[k]; })); }
    if (t.dataset.bamt != null) { const a = +t.dataset.bamt; return change(() => { const n = noteAt(); if (!n) return; if (!a) delete n.bend; else n.bend = { amt: a, type: (n.bend && n.bend.type) || 'b' }; }); }
    if (t.dataset.btype) { const ty = t.dataset.btype; return change(() => { const n = noteAt(); if (!n) return; n.bend = { amt: (n.bend && n.bend.amt) || 1, type: ty }; }); }
  }
  function onTap(e) {
    if (!st.L) return;
    const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const h = st.L.hits.find(q => x >= q.x0 && x < q.x1 && y >= q.top && y < q.bottom); if (!h) return;
    const i = flat().findIndex(f => f.beat.id === h.id);
    st.cur.i = i; st.cur.s = Math.max(1, Math.min(6, Math.round((y - h.stT) / h.G) + 1)); st.digit = null;
    render();
  }
  function onKey(e) {
    if (!st || $('#te').hidden || /textarea|input/i.test(e.target.tagName)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); return e.shiftKey ? ACT.redo() : ACT.undo(); }
    if (mod) return;
    const k = e.key;
    if (/^[0-9]$/.test(k)) { typeDigit(+k); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { if (e.shiftKey && st.anchor == null) st.anchor = st.cur.i; else if (!e.shiftKey && st.anchor != null && !$('[data-te="selmode"]').classList.contains('on')) st.anchor = null; move(k === 'ArrowLeft' ? -1 : 1, 0); }
    else if (k === 'ArrowUp') move(0, -1); else if (k === 'ArrowDown') move(0, 1);
    else if (k === 'Backspace' || k === 'Delete') ACT.del();
    else if (k === 'x') ACT.dead();
    else if (k === 'Escape') { if (st.anchor != null) { st.anchor = null; render(); } else close(false); }
    else if (k === 'Enter') close(true);
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  const toast = m => (root.FFToast ? root.FFToast(m) : alert(m));

  function open(block, opts = {}) {
    build();
    st = { block: T.clone(block), cur: { i: 0, s: 3 }, anchor: null, undo: [], redo: [], opts, digit: null };
    fixup();
    $('.te-title').textContent = opts.title || 'แก้ไขแทป';
    $('#te-bend').classList.add('hide');
    $('#te').hidden = false; document.body.classList.add('te-open');
    setMode(opts.text ? 'text' : 'grid');
  }
  function close(ok) {
    if (!st) return;
    if (!ok && st.undo.length && !confirm('ยกเลิกการแก้ไขแทปนี้?')) return;
    $('#te').hidden = true; document.body.classList.remove('te-open');
    const s = st; st = null;
    if (ok && s.opts.onDone) s.opts.onDone(s.block);
  }
  window.addEventListener('resize', () => { if (st && !$('#te').hidden) render(); });
  root.FFTabEditor = { open, isOpen: () => !!st };
})(window);
