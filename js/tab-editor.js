/* FretFlow — tab editor (full-screen modal): cursor on beat × string, number pad, note lengths, techniques,
   phrases, ASCII paste. FFTabEditor.open(block, { tuning, time, title, onDone(block) }) */
(function (root) {
  'use strict';
  const T = root.FFTab, V = root.FFTabView;
  const $ = s => document.querySelector(s);
  let st = null;            // { block, cur:{i, s}, anchor, selMode, undo:[], redo:[], opts, digit:{t, i, s} }
  let clip = null;          // { bars:[bar] } or { beats:[beat] } — kept while the page is open, so it works across blocks

  const DURS = [1, 2, 4, 8, 16, 32], LINE_W = 34;   // room for the + / − pair at the end of each line
  const DUR_NAME = { 1: 'ตัวกลม', 2: 'ตัวขาว', 4: 'ตัวดำ', 8: 'เขบ็ต 1 ชั้น', 16: 'เขบ็ต 2 ชั้น', 32: 'เขบ็ต 3 ชั้น' };
  function noteIcon(d) {
    const head = d <= 2 ? '<ellipse cx="7" cy="17" rx="4.2" ry="3.2" fill="none" stroke="currentColor" stroke-width="1.6" transform="rotate(-20 7 17)"/>' : '<ellipse cx="7" cy="17" rx="4.2" ry="3.2" fill="currentColor" transform="rotate(-20 7 17)"/>';
    const stem = d >= 2 ? '<line x1="10.8" y1="16" x2="10.8" y2="3" stroke="currentColor" stroke-width="1.5"/>' : '';
    let flags = ''; const nf = d >= 32 ? 3 : d >= 16 ? 2 : d >= 8 ? 1 : 0;
    for (let k = 0; k < nf; k++) flags += `<path d="M10.8 ${3 + k * 4} q 4 2 4.5 6" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
    return `<svg width="20" height="22" viewBox="0 0 20 22">${head}${stem}${flags}</svg>`;
  }
  const KEYS_HELP = `<b>คีย์ลัด</b><div class="te-kgrid">
    <span>คลิกขวา</span>เปิดกล่องเครื่องมือ <span>Esc</span>ปิดกล่อง / ยกเลิกคลุม / ปิด
    <span>0–9</span>ใส่เฟรต (พิมพ์ 2 หลักติดกันได้) <span>X</span>โน้ตบอด
    <span>← → ↑ ↓</span>เลื่อนบีท / สาย (ห้องครบแล้วกด → = ห้องใหม่) <span>⌘← ⌘→</span>ไปต้นห้อง / ห้องก่อน / ถัดไป
    <span>Home End</span>ต้นห้อง / ห้องสุดท้าย <span>⌘Home</span>ห้องแรก
    <span>↓ ที่สาย 6 · ↑ ที่สาย 1</span>ข้ามไปไลน์ประสาน / กลับไลน์หลัก
    <span>⌥↑ ⌥↓</span>ย้ายโน้ตไปสายข้างเคียง เสียงเดิม <span>Shift ← →</span>คลุม (หรือลากเมาส์)
    <span>⌘A</span>คลุมทั้งบล็อก <span>⌘D</span>ทำซ้ำส่วนที่คลุม
    <span>⌘C ⌘X ⌘V</span>คัดลอก / ตัด / วางแทรก <span>⌫</span>ลบโน้ต (คลุมไว้ = ลบโน้ตทั้งหมดที่คลุม)
    <span>⌃+ ⌘−</span>เพิ่มบีท / ลบบีท <span>⌘+ ⌃− ⌘⌫</span>เพิ่มห้อง / ลบห้อง
    <span>+ −</span>โน้ตสั้นลง / ยาวขึ้น <span>. / R</span>ประจุด · 3 พยางค์ · ตัวหยุด
    <span>H S B V</span>H/P · slide · bend · vibrato <span>O Y T L</span>ghost · ฮาร์โมนิก · tap · tie
    <span>P I</span>P.M. · let ring <span>[ ]</span>Repeat Open / Close
    <span>⌘Z ⌘⇧Z</span>ย้อน / ทำซ้ำ <span>Enter</span>เสร็จ</div>`;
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
        <button class="mini desk" data-te="keys" data-tip="คีย์ลัดทั้งหมด">คีย์ลัด</button>
        <button class="btn" data-te="cancel">ยกเลิก</button><button class="btn pri" data-te="done">เสร็จ</button>
      </div>
      <div class="te-body" id="te-body"><div class="te-keys hide" id="te-keys">${KEYS_HELP}</div><div class="te-svg" id="te-svg"></div><div class="te-info" id="te-info"></div>
        <div class="te-hint desk">คลิกขวาที่บีทเพื่อเปิดเครื่องมือ</div><div class="te-hint touchonly">แตะบีทเดิมซ้ำเพื่อเปิดเครื่องมือ · กดค้างแล้วลากเพื่อคลุม</div></div>
      <div class="te-text hide" id="te-text">
        <p class="sub">วางแทปตัวอักษร 6 บรรทัด (e|---0---|…) จากเว็บ ทุกโน้ตจะเป็นเขบ็ต 1 ชั้นไว้ก่อน แล้วค่อยแก้ความยาวในตาราง · ตัวเลขหลังตัว b คือช่องเป้าหมาย (7b9 = ดัน 1 เสียง)</p>
        <textarea class="imp-ta" id="te-ta" spellcheck="false" placeholder="e|-----0-----|&#10;B|---1---1---|&#10;G|-2-------2-|&#10;D|-----------|&#10;A|-----------|&#10;E|-----------|"></textarea>
        <div class="dlg-actions"><button class="btn" data-te="ascii-append">ต่อท้ายแทปเดิม</button><button class="btn pri" data-te="ascii-replace">แทนที่ทั้งหมด</button></div>
      </div>
      <div class="te-pad" id="te-pad">
        <div class="te-row te-nums">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(n => `<button class="bb pad" data-num="${n}">${n}</button>`).join('')}<button class="bb" data-te="dead">x</button><button class="bb warn" data-te="del"><span class="ms" data-fb="⌫">backspace</span></button>
          <button class="bb ic" data-te="left"><span class="ms" data-fb="◀">chevron_left</span></button><button class="bb ic" data-te="right"><span class="ms" data-fb="▶">chevron_right</span></button>
          <button class="bb ic" data-te="up"><span class="ms" data-fb="▲">expand_less</span></button><button class="bb ic" data-te="down"><span class="ms" data-fb="▼">expand_more</span></button>
          <button class="bb ic" data-te="pal"><span class="ms" data-fb="⋯">more_horiz</span></button></div>
      </div>
      <div class="te-pal" id="te-pal" hidden>
        <div class="te-g"><div class="te-row" id="te-durs"></div></div>
        <div class="te-g"><div class="te-row" id="te-tech">
          <button class="bb" data-tech="hp" data-tip="แฮมเมอร์ออน / พูลออฟ|H">H/P</button>
          <button class="bb" data-tech="sl" data-tip="สไลด์ไปโน้ตถัดไป|S">sl.</button>
          <button class="bb" data-tech="slIn" data-tip="สไลด์เข้าจากด้านล่าง">/n</button>
          <button class="bb" data-te="bend" data-tip="ดันสาย|B">Bend</button>
          <button class="bb" data-tech="vib" data-tip="สั่นสาย|V">~</button>
          <button class="bb" data-tech="ghost" data-tip="โกสโน้ต|O">( )</button>
          <button class="bb" data-te="dead" data-tip="โน้ตบอด|X">x</button>
          <button class="bb" data-tech="harm" data-tip="ฮาร์โมนิก|Y">&lt;&gt;</button>
          <button class="bb" data-tech="tap" data-tip="แท็ป|T">T</button>
          <button class="bb" data-tech="tie" data-tip="โยงเสียงจากโน้ตก่อนหน้า (Tie)|L">Tie</button>
          <button class="bb" data-btech="pm" data-tip="ปาล์มมิวต์|P">P.M.</button>
          <button class="bb" data-btech="ring" data-tip="Let ring|I">let ring</button>
        </div><div class="te-row hide" id="te-bend"></div></div>
        <div class="te-g"><div class="te-row">
          <button class="bb" data-te="ins" data-tip="เพิ่มบีทหลังเคอร์เซอร์|⌃+">＋บีท</button>
          <button class="bb" data-te="delbeat" data-tip="ลบบีท (หรือบีทที่คลุมไว้)|⌘−">−บีท</button>
          <button class="bb" data-te="addbar" data-tip="เพิ่มห้องว่างหลังห้องนี้|⌘+ หรือ ⌘Enter">＋ห้อง</button>
          <button class="bb" data-te="delbar" data-tip="ลบห้องนี้ (หรือห้องที่คลุมไว้)|⌃− หรือ ⌘⌫">−ห้อง</button>
          <button class="bb" data-te="split" data-tip="ขึ้นห้องใหม่หลังบีทนี้">| ห้องใหม่</button>
          <button class="bb" data-te="merge" data-tip="รวมกับห้องถัดไป">รวมห้อง</button>
          <button class="bb" data-te="ts" data-tip="อัตราจังหวะของห้องนี้">4/4</button>
          <button class="bb" data-te="rs" data-tip="Repeat Open|[">|:</button>
          <button class="bb" data-te="re" data-tip="Repeat Close|]">:|</button>
          <button class="bb" data-te="alt" data-tip="Alternate ending|ตอนจบที่ 1. 2. … ของห้องนี้ (หรือห้องที่คลุมไว้)">ตอนจบ</button>
        </div></div>
        <div class="te-g"><div class="te-row">
          <button class="bb" data-te="copy" data-tip="คัดลอก|⌘C">คัดลอก</button>
          <button class="bb" data-te="cut" data-tip="ตัด|⌘X">ตัด</button>
          <button class="bb" data-te="paste" data-tip="วางแทรกหลังเคอร์เซอร์|⌘V">วาง</button>
          <button class="bb" data-te="clear" data-tip="ลบโน้ตทั้งหมดในบีทที่คลุม|⌫">ลบโน้ต</button>
          <button class="bb" data-te="selmode" data-tip="คลุมช่วง|เริ่มคลุมที่บีทนี้ แล้วเลื่อน/แตะบีทสุดท้าย">คลุมช่วง</button>
          <button class="bb" data-te="selall" data-tip="คลุมทั้งบล็อก|⌘A">คลุมทั้งหมด</button>
          <span class="bsep"></span>
          <button class="bb" data-te="phrase" data-tip="กำหนดช่วงที่คลุมเป็น 1 วลี|ใช้คำนวณย้ายสายตอน Transpose">กำหนดเป็นวลี</button>
          <button class="bb" data-te="unphrase" data-tip="ยกเลิกวลีที่เคอร์เซอร์อยู่">ลบวลี</button>
        </div></div>
        <div class="te-g"><div class="te-row">
          <button class="bb" data-te="harm" data-tip="เพิ่มไลน์ประสาน|บรรทัดที่ 2 เล่นพร้อมกัน ตัวเลขสีแดง">＋ไลน์ประสาน</button>
          <button class="bb" data-te="harmcopy" data-tip="เริ่มจากโน้ตของไลน์หลัก แล้วค่อยแก้">คัดลอกจากไลน์หลัก</button>
          <button class="bb warn" data-te="harmdel" data-tip="ลบไลน์ประสานทั้งหมด">ลบไลน์ประสาน</button>
        </div></div>
      </div>`;
    document.body.appendChild(d);
    d.addEventListener('click', onClick);
    const svg = $('#te-svg');
    svg.addEventListener('pointerdown', onDown);
    svg.addEventListener('touchstart', onTouchStart, { passive: true });
    svg.addEventListener('touchmove', onTouchMove, { passive: false });
    svg.addEventListener('touchend', onTouchEnd);
    svg.addEventListener('contextmenu', e => {
      e.preventDefault(); const h = hitAt(e.clientX, e.clientY);
      if (h && !(h.v === (st.v || 0) && selRange() && h.i >= selRange()[0] && h.i <= selRange()[1])) { st.anchor = null; goHit(h); }
      render(); openPal(e.clientX, e.clientY);
    });
    // close the palette on a press anywhere else (its own buttons keep it open)
    d.addEventListener('pointerdown', e => { if (!$('#te-pal').hidden && !e.target.closest('#te-pal,[data-te="pal"]') && e.button !== 2) closePal(); }, true);
    document.addEventListener('keydown', onKey, true);
  }

  /* ---------- state helpers ---------- */
  // st.v: 0 main line, 1 harmony (st.block.harm). Beat edits go to the active line; bar edits keep both lines in step.
  const vc = () => (st.v && st.block.harm ? st.block.harm : st.block);
  const meta = bi => st.block.bars[bi];   // time signature / repeats / endings live on the main bars
  const flat = () => T.flatBeats(vc());
  const others = () => [st.block, st.block.harm].filter(x => x && x !== vc());
  const fillOf = () => T.barFill(vc(), st.opts.time, st.block);
  /** bar edits on every line: ins(bi, n) inserts n rest bars into the other line, del(set) drops those bars everywhere */
  const insOther = (bi, n) => others().forEach(o => { const sg = T.barSigs(st.block, st.opts.time); o.bars.splice(bi, 0, ...Array.from({ length: n }, (_, j) => T.restBar(sg[Math.min(bi + j, sg.length - 1)]))); });
  const delBars = bis => [st.block, st.block.harm].forEach(o => { if (o) o.bars = o.bars.filter((_, i) => !bis.has(i)); });
  const curBeat = () => flat()[st.cur.i];
  const noteAt = () => { const b = curBeat(); return b && b.beat.notes.find(n => n.s === st.cur.s); };
  function selRange() { if (st.anchor == null) return null; const a = Math.min(st.anchor, st.cur.i), b = Math.max(st.anchor, st.cur.i); return [a, b]; }
  const selBeats = () => { const r = selRange(), f = flat(); return r ? f.slice(r[0], r[1] + 1).map(x => x.beat) : [curBeat().beat]; };
  function change(fn) { st.undo.push(JSON.stringify(st.block)); if (st.undo.length > 200) st.undo.shift(); st.redo = []; fn(); fixup(); render(); }
  function fixup() {
    const B = st.block, H = B.harm;
    if (!H) st.v = 0;
    // a bar empty on every line goes away; one emptied on a single line becomes rests
    const gone = new Set(B.bars.map((b, i) => (!b.beats.length && (!H || !H.bars[i] || !H.bars[i].beats.length) ? i : -1)).filter(i => i >= 0));
    if (gone.size) delBars(gone);
    if (H) while (B.bars.length < H.bars.length) B.bars.push(T.restBar(T.barSigs(B, st.opts.time)[B.bars.length - 1] || [4, 4]));
    B.bars.forEach((b, i) => { if (!b.beats.length) b.beats = T.restBar(T.barSigs(B, st.opts.time)[i]).beats; });
    if (!B.bars.length) B.bars = [{ ts: null, beats: [T.mkBeat(4)] }];
    T.syncHarm(B, st.opts.time);
    for (const o of [B, H]) { if (!o) continue; const ids = new Set(T.flatBeats(o).map(x => x.beat.id)); o.phrases = (o.phrases || []).filter(p => ids.has(p.a) && ids.has(p.b)); }
    st.cur.i = Math.max(0, Math.min(st.cur.i, flat().length - 1));
  }
  /** switch line keeping the cursor on the same bar / nearest onset */
  function setVoice(v, s) {
    if (v === st.v || (v && !st.block.harm)) return;
    const f = flat(), c = f[st.cur.i], on = onsetOf(f, st.cur.i);
    st.v = v; st.anchor = null; st.digit = null;
    const g = flat(); let best = 0, bd = Infinity;
    g.forEach((x, i) => { if (x.bar !== c.bar) return; const d = Math.abs(onsetOf(g, i) - on); if (d < bd - 1e-6) { bd = d; best = i; } });
    if (bd === Infinity) best = Math.min(st.cur.i, g.length - 1);
    st.cur.i = best; if (s) st.cur.s = s;
  }
  function onsetOf(f, i) { let t = 0; for (let j = i - 1; j >= 0 && f[j].bar === f[i].bar; j--) t += T.beatLen(f[j].beat); return t; }

  /* ---------- rendering ---------- */
  function render() {
    const host = $('#te-svg'), w = Math.max(320, $('#te-body').clientWidth - 28);
    const f = flat(), cb = f[st.cur.i], r = selRange();
    const L = V.layout(st.block, { width: w - LINE_W, scale: 1.25, time: st.opts.time, phrases: true, check: true, voice: st.v, cursor: { beat: cb.beat.id, s: st.cur.s }, sel: r ? [f[r[0]].beat.id, f[r[1]].beat.id] : null });
    st.L = L;
    const last = L.systems.length - 1;
    host.innerHTML = `<div class="tabsheet" style="width:${L.width + LINE_W}px">${V.toSVG(L)}` + L.systems.map((sy, li) => `<span class="tabline" style="left:${Math.round(sy.x1 + 6)}px;top:${Math.round((sy.stT + sy.stB) / 2)}px"><button data-teline="${li}:1" data-tip="เพิ่มห้องในบรรทัดนี้"${li === last ? ' disabled' : ''}>+</button><button data-teline="${li}:-1" data-tip="ลดห้องในบรรทัดนี้"${sy.n <= 1 ? ' disabled' : ''}>−</button></span>`).join('') + '</div>';
    // control states
    const b = cb.beat, n = noteAt();
    $('#te-durs').innerHTML = DURS.map(d => `<button class="bb${b.dur === d ? ' on' : ''}" data-dur="${d}" data-tip="${DUR_NAME[d]}|+ สั้นลง · − ยาวขึ้น">${noteIcon(d)}</button>`).join('') +
      `<button class="bb${b.dot ? ' on' : ''}" data-te="dot" data-tip="โน้ตประจุด|.">•</button><button class="bb${b.tup === 3 ? ' on' : ''}" data-te="tup" data-tip="สามพยางค์ (Triplet)|/">3</button>` +
      `<button class="bb${!b.notes.length ? ' on' : ''}" data-te="rest" data-tip="ตัวหยุด (ลบทุกโน้ตในบีทนี้)|R">ตัวหยุด</button>`;
    document.querySelectorAll('#te-tech [data-tech]').forEach(x => x.classList.toggle('on', !!(n && n[x.dataset.tech])));
    document.querySelectorAll('#te-tech [data-btech]').forEach(x => x.classList.toggle('on', !!b[x.dataset.btech]));
    $('[data-te="bend"]').classList.toggle('on', !!(n && n.bend));
    $('[data-te="selmode"]').classList.toggle('on', st.anchor != null);
    $('[data-te="phrase"]').disabled = st.anchor == null;
    $('[data-te="unphrase"]').disabled = !T.phraseAt(vc(), b.id);
    const hasH = !!st.block.harm;
    $('[data-te="harm"]').classList.toggle('hide', hasH); $('[data-te="harmcopy"]').classList.toggle('hide', !hasH); $('[data-te="harmdel"]').classList.toggle('hide', !hasH);
    $('[data-te="harmcopy"]').textContent = st.v ? 'คัดลอกจากไลน์หลัก' : 'คัดลอกไปไลน์ประสาน';
    const sig = T.barSigs(st.block, st.opts.time)[cb.bar]; $('[data-te="ts"]').textContent = sig.join('/');
    const bar = meta(cb.bar);
    $('[data-te="rs"]').classList.toggle('on', !!bar.rs);
    $('[data-te="re"]').classList.toggle('on', !!bar.re); $('[data-te="re"]').textContent = bar.re > 2 ? ':| x' + bar.re : ':|';
    $('[data-te="alt"]').classList.toggle('on', !!(bar.alt && bar.alt.length)); $('[data-te="alt"]').textContent = bar.alt && bar.alt.length ? 'ตอนจบ ' + bar.alt.map(n => n + '.').join(' ') : 'ตอนจบ';
    $('[data-te="paste"]').disabled = !clip;
    $('[data-te="undo"]').disabled = !st.undo.length; $('[data-te="redo"]').disabled = !st.redo.length;
    renderBend(n);
    const lab = T.STRING_LABELS[T.tuningName(st.opts.tuning)][st.cur.s - 1];
    $('#te-info').textContent = (st.block.harm ? (st.v ? 'ไลน์ประสาน · ' : 'ไลน์หลัก · ') : '') + `ห้อง ${cb.bar + 1} · จังหวะ ${cb.k + 1} · สาย ${st.cur.s} (${lab})` + (r ? ` · คลุม ${r[1] - r[0] + 1} จังหวะ` : '') + (T.phraseAt(vc(), b.id) ? ' · อยู่ในวลีที่กำหนดเอง' : '');
    const fl = fillOf()[cb.bar];
    if (!T.barOk(fl)) $('#te-info').textContent += ` · ห้องนี้${fl.have > fl.need ? 'เกิน' : 'ยังไม่ครบ'} (${+fl.have.toFixed(2)}/${fl.need} ตัวดำ)`;
    if (!$('#te-pal').hidden) placePal();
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
      if (st.cur.i + di >= f.length) {      // past the end → new beat (same length): in a new bar once the last bar is full
        const fl = fillOf(), full = fl[fl.length - 1].have >= fl[fl.length - 1].need - 1e-6;
        change(() => { const nb = T.mkBeat(f[f.length - 1].beat.dur), V0 = vc(); if (full) { V0.bars.push({ ts: null, beats: [nb] }); insOther(V0.bars.length - 1, 1); } else V0.bars[V0.bars.length - 1].beats.push(nb); });
      }
      st.cur.i = Math.max(0, Math.min(flat().length - 1, st.cur.i + di));
    }
    if (ds) {
      // ↓ under string 6 of the main line → harmony line, ↑ over its string 1 → back
      if (st.block.harm && !st.v && ds > 0 && st.cur.s === 6) setVoice(1, 1);
      else if (st.v && ds < 0 && st.cur.s === 1) setVoice(0, 6);
      else st.cur.s = Math.max(1, Math.min(6, st.cur.s + ds));
    }
    render();
  }
  function locate(i) { const f = flat()[i]; return { bar: vc().bars[f.bar], k: f.k, bi: f.bar }; }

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
      change(() => { vc().bars.forEach(b => { b.beats = b.beats.filter(x => !ids.has(x.id)); }); st.anchor = null; st.cur.i = r[0]; });
    },
    split: () => change(() => {
      const { bar, k, bi } = locate(st.cur.i), rest = bar.beats.splice(k + 1), m = meta(bi);
      const nb = { ts: null, beats: rest.length ? rest : [T.mkBeat(4)] };
      vc().bars.splice(bi + 1, 0, nb); insOther(bi + 1, 1);
      const nm = meta(bi + 1);
      if (m.re) { nm.re = m.re; delete m.re; }   // the repeat close stays at the end of the passage
      if (m.alt) nm.alt = m.alt.slice();
      st.cur.i++;
    }),
    merge: () => change(() => {
      const { bi } = locate(st.cur.i); if (!st.block.bars[bi + 1]) return;
      const m = meta(bi), nm = meta(bi + 1); if (nm.re) m.re = nm.re;
      [st.block, st.block.harm].forEach(o => { if (!o) return; o.bars[bi].beats.push(...o.bars[bi + 1].beats); o.bars.splice(bi + 1, 1); });
    }),
    rs: () => change(() => { const bar = meta(locate(st.cur.i).bi); if (bar.rs) delete bar.rs; else bar.rs = true; }),
    re: () => {
      const { bi } = locate(st.cur.i), bar = meta(bi);
      const v = prompt('Repeat Close ห้องที่ ' + (bi + 1) + ' — เล่นทั้งหมดกี่รอบ? (2 ขึ้นไป, เว้นว่าง = เอาออก)', bar.re || 2); if (v == null) return;
      const n = parseInt(v, 10); if (v.trim() && !(n >= 2 && n <= 99)) return alert('ใส่ตัวเลข 2–99');
      change(() => { if (v.trim()) bar.re = n; else delete bar.re; });
    },
    alt: () => {
      const bar = meta(locate(st.cur.i).bi), r = selRange(), f = flat();
      const bis = r ? [...new Set(f.slice(r[0], r[1] + 1).map(x => x.bar))] : [f[st.cur.i].bar];
      const v = prompt('ตอนจบที่ (เช่น 1 หรือ 1,2 · เว้นว่าง = เอาออก)' + (bis.length > 1 ? ' — ใช้กับ ' + bis.length + ' ห้องที่คลุมไว้' : ''), (bar.alt || []).join(',')); if (v == null) return;
      const nums = [...new Set((v.match(/\d+/g) || []).map(Number).filter(n => n >= 1 && n <= 99))].sort((a, b) => a - b);
      if (v.trim() && !nums.length) return alert('ใส่ตัวเลข เช่น 1 หรือ 1,2');
      change(() => { bis.forEach(i => { const b = st.block.bars[i]; if (nums.length) b.alt = nums; else delete b.alt; }); st.anchor = null; });
    },
    ts: () => {
      const { bi } = locate(st.cur.i), bar = meta(bi), cur = T.barSigs(st.block, st.opts.time)[bi].join('/');
      const v = prompt('อัตราจังหวะของห้องที่ ' + (bi + 1) + ' (เช่น 4/4, 3/4, 6/8)', cur); if (v == null) return;
      const m = /^\s*(\d{1,2})\s*\/\s*(1|2|4|8|16)\s*$/.exec(v); if (!m) return alert('รูปแบบไม่ถูกต้อง เช่น 4/4');
      change(() => { bar.ts = [+m[1], +m[2]]; const prev = bi ? T.barSigs(st.block, st.opts.time)[bi - 1] : T.parseTime(st.opts.time); if (bi && prev[0] === bar.ts[0] && prev[1] === bar.ts[1]) bar.ts = null; });
    },
    selmode: () => { st.anchor = st.anchor == null ? st.cur.i : null; render(); },
    phrase: () => { const r = selRange(); if (!r) return; const f = flat(); change(() => { const o = vc(), a = f[r[0]].beat.id, b = f[r[1]].beat.id; o.phrases = (o.phrases || []).filter(p => !T.phraseAt({ bars: o.bars, phrases: [p] }, a) && !T.phraseAt({ bars: o.bars, phrases: [p] }, b)); o.phrases.push({ a, b }); st.anchor = null; }); },
    unphrase: () => { const id = curBeat().beat.id, o = vc(), p = T.phraseAt(o, id); if (p) change(() => { o.phrases = o.phrases.filter(x => x !== p); }); },
    harm: () => change(() => { st.block.harm = { bars: [], phrases: [] }; T.syncHarm(st.block, st.opts.time); setVoice(1, 1); }),
    harmdel: () => { if (confirm('ลบไลน์ประสานทั้งหมดของแทปนี้?')) change(() => { delete st.block.harm; st.v = 0; }); },
    harmcopy: () => {   // main line → harmony line, a starting point to edit
      if (!confirm('แทนที่ไลน์ประสานด้วยโน้ตของไลน์หลัก?')) return;
      const H = st.block.harm;
      change(() => { st.block.bars.forEach((b, i) => { H.bars[i] = { ts: null, beats: b.beats.map(fresh) }; }); H.phrases = []; });
    },
    bend: () => { $('#te-bend').classList.toggle('hide'); render(); },
    addbar: () => {
      const { bi } = locate(st.cur.i), [nu, de] = T.barSigs(st.block, st.opts.time)[bi], d = curBeat().beat.dur;
      const cnt = Math.max(1, Math.round(nu * 4 / de / T.beatLen(T.mkBeat(d))));   // rests of the current length fill the bar
      change(() => { vc().bars.splice(bi + 1, 0, { ts: null, beats: Array.from({ length: cnt }, () => T.mkBeat(d)) }); insOther(bi + 1, 1); st.anchor = null; st.cur.i = flat().findIndex(x => x.bar === bi + 1); });
    },
    delbar: () => {
      const sf = selFlat(), bis = new Set(sf.map(x => x.bar)), r0 = (selRange() || [st.cur.i])[0] - sf[0].k;
      change(() => { delBars(bis); st.anchor = null; st.cur.i = r0; });
    },
    clear: () => change(() => { selBeats().forEach(b => { b.notes = []; }); st.anchor = null; }),
    copy: () => { clip = grab(); toast(clip.bars ? 'คัดลอก ' + clip.bars.length + ' ห้อง' : 'คัดลอก ' + clip.beats.length + ' บีท'); render(); },
    cut: () => {
      const c = grab(), ids = new Set(selFlat().map(x => x.beat.id)), r0 = (selRange() || [st.cur.i])[0];
      clip = c;
      change(() => {
        if (c.bars) delBars(new Set(selFlat().map(x => x.bar)));
        else vc().bars.forEach(b => { b.beats = b.beats.filter(x => !ids.has(x.id)); });
        st.anchor = null; st.cur.i = r0;   // the beat that followed the cut (fixup clamps)
      });
    },
    paste: () => { if (clip) insertClip(clip); },
    dup: () => { const c = grab(), r = selRange(); if (r) st.cur.i = r[1]; insertClip(c); },
    selall: () => { st.anchor = 0; st.cur.i = flat().length - 1; render(); },
    keys: () => { $('#te-keys').classList.toggle('hide'); },
    pal: () => { if ($('#te-pal').hidden) openPal(); else closePal(); },
    'ascii-replace': () => ascii(false), 'ascii-append': () => ascii(true)
  };
  /** beats of the selection (or the cursor beat), with bar / k */
  function selFlat() { const r = selRange() || [st.cur.i, st.cur.i]; return flat().slice(r[0], r[1] + 1); }
  /** copy of the selection: whole bars when it starts and ends on bar edges, otherwise beats */
  function grab() {
    const sf = selFlat(), a = sf[0], z = sf[sf.length - 1];
    const whole = st.anchor != null && a.k === 0 && z.k === vc().bars[z.bar].beats.length - 1;
    if (whole) { const bars = []; for (let i = a.bar; i <= z.bar; i++) bars.push(T.clone(vc().bars[i])); return { bars }; }
    return { beats: sf.map(x => T.clone(x.beat)) };
  }
  const fresh = bt => Object.assign(T.clone(bt), { id: T.id() });
  /** insert clipboard after the cursor: bars after the cursor's bar, beats after the cursor beat */
  function insertClip(c) {
    const { bar, k, bi } = locate(st.cur.i);
    change(() => {
      if (c.bars) {
        const nb = c.bars.map(b => Object.assign(T.clone(b), { beats: b.beats.map(fresh) }));
        if (st.v) nb.forEach(b => { b.ts = null; delete b.rs; delete b.re; delete b.alt; });   // harmony bars hold beats only
        vc().bars.splice(bi + 1, 0, ...nb); insOther(bi + 1, nb.length);
        st.cur.i = flat().findIndex(x => x.bar === bi + 1);
      } else {
        const nb = c.beats.map(fresh); bar.beats.splice(k + 1, 0, ...nb);
        st.cur.i = flat().findIndex(x => x.beat.id === nb[0].id);
      }
      st.anchor = null;
    });
  }
  /** option + ↑/↓: same pitch on the neighbouring string */
  function moveString(ds) {
    const n = noteAt(); if (!n) return toast('ไม่มีโน้ตที่สายนี้');
    const ns = n.s + ds; if (ns < 1 || ns > 6) return;
    const f = n.f + T.openPitch(st.opts.tuning, n.s) - T.openPitch(st.opts.tuning, ns);
    if (f < 0 || f > 24) return toast('สาย ' + ns + ' เล่นเสียงนี้ไม่ได้');
    if (curBeat().beat.notes.some(x => x.s === ns)) return toast('สาย ' + ns + ' มีโน้ตอยู่แล้ว');
    change(() => { const m = noteAt(); m.s = ns; m.f = f; curBeat().beat.notes.sort((a, c) => a.s - c.s); st.cur.s = ns; });
  }
  function jumpBar(d) {
    const f = flat(), c = f[st.cur.i], b = (d < 0 && c.k > 0) || d === 0 ? c.bar : c.bar + d;   // ⌘← goes to the start of this bar first
    if (b < 0 || b >= vc().bars.length) return;
    st.cur.i = f.findIndex(x => x.bar === b); st.anchor = null; st.digit = null; render();
  }
  function stepDur(d) {   // d = 1 longer, -1 shorter
    const cur = curBeat().beat.dur, nd = d > 0 ? cur / 2 : cur * 2; if (!DURS.includes(nd)) return;
    change(() => selBeats().forEach(b => { b.dur = nd; }));
  }
  function ascii(append) {
    const b = T.parseAscii($('#te-ta').value);
    if (!b) return alert('ไม่พบแทป 6 บรรทัดในข้อความ');
    change(() => { const o = vc(); if (append) o.bars.push(...b.bars); else { o.bars = b.bars; o.phrases = []; } });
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
    if (t.dataset.teline) { const [li, d] = t.dataset.teline.split(':').map(Number), nl = V.shiftLine(st.block, li, d); if (nl) change(() => { st.block.lines = nl; }); return; }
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
  function hitAt(cx, cy) {
    if (!st.L) return null;
    const r = $('#te-svg').getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
    const h = st.L.hits.find(q => x >= q.x0 && x < q.x1 && y >= q.top && y < q.bottom); if (!h) return null;
    const v = h.v || 0, f = T.flatBeats(v && st.block.harm ? st.block.harm : st.block);
    return { v, i: f.findIndex(q => q.beat.id === h.id), s: Math.max(1, Math.min(6, Math.round((y - h.stT) / h.G) + 1)) };
  }
  let drag = null;   // { start } while selecting by dragging
  /** put the cursor on a hit (switching line when it belongs to the other one) */
  function goHit(h) { if (h.v !== (st.v || 0)) { st.v = h.v; st.anchor = null; } st.cur.i = h.i; st.cur.s = h.s; st.digit = null; }
  function dragTo(cx, cy) { const h = hitAt(cx, cy); if (!h || h.v !== (st.v || 0) || h.i === st.cur.i) return; st.anchor = drag.start; st.cur.i = h.i; render(); }
  // mouse: click = cursor, shift+click = extend, drag = select
  function onDown(e) {
    if (e.pointerType === 'touch') return;
    const h = hitAt(e.clientX, e.clientY); if (!h) return;
    if (e.shiftKey && h.v === (st.v || 0)) { if (st.anchor == null) st.anchor = st.cur.i; } else st.anchor = null;
    goHit(h); render();
    drag = { start: st.anchor != null ? st.anchor : h.i };
    const mv = ev => dragTo(ev.clientX, ev.clientY), up = () => { drag = null; window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }
  // touch: tap = cursor, long-press then drag = select (a quick swipe still scrolls)
  let tt = null;
  function onTouchStart(e) {
    if (e.touches.length !== 1) return;
    const t = e.touches[0], h = hitAt(t.clientX, t.clientY); if (!h) return;
    tt = { x: t.clientX, y: t.clientY, h, timer: setTimeout(() => { st.anchor = null; goHit(h); drag = { start: h.i }; render(); if (navigator.vibrate) navigator.vibrate(15); }, 380) };
  }
  function onTouchMove(e) {
    const t = e.touches[0]; if (!tt) return;
    if (drag) { e.preventDefault(); dragTo(t.clientX, t.clientY); return; }
    if (Math.abs(t.clientX - tt.x) + Math.abs(t.clientY - tt.y) > 10) { clearTimeout(tt.timer); tt = null; }
  }
  function onTouchEnd() {
    if (!tt) return; clearTimeout(tt.timer);
    if (!drag) {
      const same = tt.h.v === (st.v || 0) && tt.h.i === st.cur.i && tt.h.s === st.cur.s, x = tt.x, y = tt.y;
      st.anchor = null; goHit(tt.h); render();
      if (same) openPal(x, y);
    }
    tt = null; drag = null;
  }
  function onKey(e) {
    if (!st || $('#te').hidden || /textarea|input/i.test(e.target.tagName)) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key, kl = k.length === 1 ? k.toLowerCase() : k;
    const tech = name => $(`#te-tech [data-tech="${name}"],#te-tech [data-btech="${name}"]`).click();
    if (mod) {
      const plus = k === '+' || k === '=', minus = k === '-' || k === '_';
      if (kl === 'z') e.shiftKey ? ACT.redo() : ACT.undo();
      else if (kl === 'c') ACT.copy(); else if (kl === 'x') ACT.cut(); else if (kl === 'v') ACT.paste();
      else if (kl === 'a') ACT.selall(); else if (kl === 'd') ACT.dup();
      // Guitar Pro: ⌃+ insert beat, ⌘− delete beats, ⌘+ insert bar, ⌃− delete bar
      else if (plus) e.ctrlKey && !e.metaKey ? ACT.ins() : ACT.addbar();
      else if (minus) e.ctrlKey && !e.metaKey ? ACT.delbar() : ACT.delbeat();
      else if (k === 'Enter') ACT.addbar();
      else if (k === 'Backspace' || k === 'Delete') ACT.delbar();
      else if (k === 'ArrowLeft') jumpBar(-1); else if (k === 'ArrowRight') jumpBar(1);
      else if (k === 'Home') { st.cur.i = 0; st.anchor = null; render(); }
      else return;
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (/^[0-9]$/.test(k)) { typeDigit(+k); }
    else if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown')) moveString(k === 'ArrowUp' ? -1 : 1);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { if (e.shiftKey && st.anchor == null) st.anchor = st.cur.i; else if (!e.shiftKey && st.anchor != null && !$('[data-te="selmode"]').classList.contains('on')) st.anchor = null; move(k === 'ArrowLeft' ? -1 : 1, 0); }
    else if (k === 'ArrowUp') move(0, -1); else if (k === 'ArrowDown') move(0, 1);
    else if (k === 'Backspace' || k === 'Delete') (st.anchor != null ? ACT.clear() : ACT.del());
    else if (kl === 'x') ACT.dead();
    // Guitar Pro keys: + shorter, − longer
    else if (k === '+' || k === '=') stepDur(-1); else if (k === '-' || k === '_') stepDur(1);
    else if (k === '.' || k === '>') ACT.dot(); else if (k === '/') ACT.tup(); else if (kl === 'r') ACT.rest();
    else if (kl === 'h') tech('hp'); else if (kl === 's') tech('sl'); else if (kl === 'v') tech('vib'); else if (kl === 'o') tech('ghost');
    else if (kl === 'y') tech('harm'); else if (kl === 't') tech('tap'); else if (kl === 'l') tech('tie');
    else if (kl === 'p') tech('pm'); else if (kl === 'i') tech('ring'); else if (kl === 'b') { if ($('#te-pal').hidden) openPal(); ACT.bend(); }
    else if (k === '[' || k === '{') ACT.rs(); else if (k === ']') ACT.re();
    else if (k === 'Home') jumpBar(0); else if (k === 'End') { st.cur.i = flat().findIndex(x => x.bar === vc().bars.length - 1); st.anchor = null; render(); }
    else if (k === 'Escape') { if (!$('#te-pal').hidden) closePal(); else if (st.anchor != null) { st.anchor = null; render(); } else close(false); }
    else if (k === 'Enter') close(true);
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  const toast = m => (root.FFToast ? root.FFToast(m) : alert(m));
  /* ---------- tool palette (right click / tap the same beat again / ⋯ on touch) ---------- */
  let palAt = null;
  function openPal(x, y) {
    if (x == null) { const p = st.L && st.L.beatPos.get(curBeat().beat.id), r = $('#te-svg').getBoundingClientRect(); x = p ? r.left + p.cx : innerWidth / 2; y = p ? r.top + p.stB : innerHeight / 2; }
    palAt = { x, y }; $('#te-pal').hidden = false; render();
  }
  function closePal() { $('#te-pal').hidden = true; palAt = null; }
  function placePal() {
    const el = $('#te-pal'), w = el.offsetWidth, h = el.offsetHeight, m = 8;
    let x = palAt.x + 6, y = palAt.y + 10;
    if (x + w > innerWidth - m) x = Math.max(m, palAt.x - w - 6);
    if (y + h > innerHeight - m) y = Math.max(m, innerHeight - h - m);
    el.style.left = x + 'px'; el.style.top = y + 'px';
  }

  function open(block, opts = {}) {
    build();
    st = { block: T.clone(block), v: 0, cur: { i: 0, s: 3 }, anchor: null, undo: [], redo: [], opts, digit: null };
    fixup();
    $('.te-title').textContent = opts.title || 'แก้ไขแทป';
    $('#te-bend').classList.add('hide');
    $('#te').hidden = false; document.body.classList.add('te-open');
    setMode(opts.text ? 'text' : 'grid');
  }
  function close(ok) {
    if (!st) return;
    if (!ok && st.undo.length && !confirm('ยกเลิกการแก้ไขแทปนี้?')) return;
    closePal(); $('#te').hidden = true; document.body.classList.remove('te-open');
    const s = st; st = null;
    if (ok && s.opts.onDone) s.opts.onDone(s.block);
  }
  window.addEventListener('resize', () => { if (st && !$('#te').hidden) render(); });
  root.FFTabEditor = { open, isOpen: () => !!st };
})(window);
