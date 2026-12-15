/* FretFlow — Guitar Pro import. Loads vendor/alphaTab.min.js on first use (MPL-2.0),
   reads .gp / .gpx / .gp3 / .gp4 / .gp5, then: pick a track → cover the bars on the drawn tab → one tab block.
   alphaTab numbers strings from the lowest (1) up; FretFlow uses 1 = high e. */
(function (root) {
  'use strict';
  const T = root.FFTab;
  let libP = null;
  const loadLib = () => libP || (libP = new Promise((res, rej) => {
    if (root.alphaTab) return res(root.alphaTab);
    const s = document.createElement('script'); s.src = 'vendor/alphaTab.min.js';
    s.onload = () => (root.alphaTab ? res(root.alphaTab) : rej(new Error('alphaTab ไม่พร้อม'))); s.onerror = () => { libP = null; rej(new Error('โหลดตัวอ่านไฟล์ไม่สำเร็จ')); };
    document.head.appendChild(s);
  }));
  const DUR = { 1: 1, 2: 2, 4: 4, 8: 8, 16: 16, 32: 32, 64: 64, 128: 64, 256: 64, '-2': 1, '-4': 1 };
  const DYN = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'];
  const SLIDE_OUT = { 1: ['sl', true], 2: ['sl', 'l'], 3: ['slOut', 'u'], 4: ['slOut', 'd'], 5: ['slOut', 'd'], 6: ['slOut', 'u'] };
  /** note effects alphaTab → FretFlow (shared by normal and grace notes) */
  function noteFx(nt, x) {
    if (nt.isHammerPullOrigin) x.hp = true;
    const so = SLIDE_OUT[nt.slideOutType]; if (so) x[so[0]] = so[1];
    if (nt.slideInType === 1) x.slIn = 'u'; else if (nt.slideInType === 2) x.slIn = 'd';
    if (nt.bendType && BEND[nt.bendType]) { const mx = Math.max(0, ...(nt.bendPoints || []).map(p => p.value)); x.bend = { amt: Math.min(2, Math.max(0.5, Math.round(mx / 2) / 2 || 1)), type: BEND[nt.bendType] }; }
    if (nt.vibrato > 0) x.vib = nt.vibrato === 2 ? 'w' : true;
    if (nt.isGhost) x.ghost = true;
    if (nt.isDead) x.dead = true;
    if (nt.isTieDestination) x.tie = true;
    if (nt.harmonicType > 0) x.harm = nt.harmonicType === 1 ? true : 'a';
    if (nt.accentuated === 1 || nt.accentuated === 2) x.acc = nt.accentuated;
    if (nt.isStaccato) x.stac = true;
    if (nt.isTrill) x.trill = Math.max(0, nt.trillFret | 0);
    return x;
  }
  // alphaTab BendType: 2 Bend, 3 Release, 4 BendRelease, 6 Prebend, 7 PrebendBend, 8 PrebendRelease
  const BEND = { 1: 'b', 2: 'b', 3: 'br', 4: 'br', 5: 'b', 6: 'pb', 7: 'pb', 8: 'pbr' };

  /** convert bars [from..to] (1-based) of one staff into a FretFlow block */
  function toBlock(score, staff, from, to) {
    const n = staff.tuning.length, block = T.mkBlock(); block.bars = []; block.perLine = 4;
    let prevTs = null, tempo = score.tempo, prevDyn = 'f';
    for (let i = 0; i < from - 1; i++) { const a = score.masterBars[i] && score.masterBars[i].tempoAutomations; if (a && a.length) tempo = a[a.length - 1].value; }
    for (let i = from - 1; i < to; i++) {
      const bar = staff.bars[i], mb = score.masterBars[i]; if (!bar) break;
      const ts = [mb.timeSignatureNumerator, mb.timeSignatureDenominator];
      const out = { ts: !prevTs || prevTs[0] !== ts[0] || prevTs[1] !== ts[1] ? ts : null, beats: [] }; prevTs = ts;
      if (mb.isRepeatStart) out.rs = true;
      if (mb.repeatCount > 0) out.re = Math.max(2, mb.repeatCount);
      if (mb.alternateEndings) { const alt = []; for (let k = 0; k < 8; k++) if (mb.alternateEndings & (1 << k)) alt.push(k + 1); out.alt = alt; }
      const ta = mb.tempoAutomations && mb.tempoAutomations[0], bpm = Math.round(ta ? ta.value : tempo);
      if (bpm > 0 && (i === from - 1 || (ta && Math.round(ta.value) !== Math.round(tempo)))) out.tempo = bpm;
      if (ta) tempo = mb.tempoAutomations[mb.tempoAutomations.length - 1].value;
      if (mb.section) { const m = String(mb.section.text || mb.section.marker || '').trim(); if (m) out.mark = m.slice(0, 40); }
      if (mb.isDoubleBar) out.dbl = true;
      if (i === from - 1 && i === 0 && mb.isAnacrusis) out.pickup = true;
      const voice = bar.voices[0];
      let graces = [];   // grace notes wait for the beat they lead into
      for (const b of (voice ? voice.beats : [])) {
        if (b.graceType) { if (!b.isRest) graces.push(...b.notes); continue; }
        const bt = T.mkBeat(DUR[b.duration] || 8);
        if (b.dots) bt.dot = Math.min(2, b.dots);
        if (T.TUP[b.tupletNumerator]) bt.tup = b.tupletNumerator;
        if (!b.isRest) for (const nt of b.notes) {
          if (nt.string < 1 || nt.string > n) continue;
          const x = noteFx(nt, { s: n + 1 - nt.string, f: Math.max(0, nt.fret | 0) });
          if (nt.isPalmMute) bt.pm = true;
          if (nt.isLetRing) bt.ring = true;
          if (x.s >= 1 && x.s <= 6 && !bt.notes.some(o => o.s === x.s)) bt.notes.push(x);
        }
        if (b.tap) bt.notes.forEach(x => { x.tap = true; });
        for (const g of graces) {
          const tgt = bt.notes.find(x => x.s === n + 1 - g.string) || bt.notes[0]; if (!tgt || tgt.grace) continue;
          tgt.grace = { f: Math.max(0, g.fret | 0) };
          if (g.slideOutType > 0) tgt.grace.l = 's'; else if (g.isHammerPullOrigin) tgt.grace.l = 'h';
        }
        graces = [];
        const fm = mb.getFermata && mb.getFermata(b); if (fm) bt.ferm = true;
        if (b.pickStroke === 1) bt.stroke = 'u'; else if (b.pickStroke === 2) bt.stroke = 'd';
        if (b.brushType === 1 || b.brushType === 3) bt.brush = 'u'; else if (b.brushType === 2 || b.brushType === 4) bt.brush = 'd';
        if (b.rasgueado) bt.rasg = true;
        if (b.fade === 1) bt.fade = true;
        if (b.slap) bt.sp = 's'; else if (b.pop) bt.sp = 'p';
        const tr = b.tremoloSpeed; if (tr) bt.trem = tr >= 32 ? 32 : tr >= 16 ? 16 : 8;
        if (b.whammyBarType) {   // points in quarter tones → tones, like bends
          const pts = (b.whammyBarPoints || []).map(p => p.value), ext = pts.reduce((a, v) => (Math.abs(v) > Math.abs(a) ? v : a), 0);
          const amt = Math.round(ext / 2) / 2; if (amt) bt.wb = { amt, ...(b.whammyBarType === 3 ? { dip: true } : {}) };
        }
        const dy = DYN[b.dynamics]; if (dy && dy !== prevDyn && bt.notes.length) { bt.dyn = dy; prevDyn = dy; }
        if (b.crescendo === 1) bt.hair = 'cr'; else if (b.crescendo === 2) bt.hair = 'dim';
        if (b.text) bt.text = String(b.text).slice(0, 60);
        const ch = b.chord;
        if (ch && ch.name) { bt.chord = { name: String(ch.name).slice(0, 16) }; if (ch.showDiagram !== false && ch.strings && ch.strings.length === 6) bt.chord.frets = ch.strings.map(f => (f >= 0 ? f : -1)); }
        bt.notes.sort((a, c) => a.s - c.s);
        out.beats.push(bt);
      }
      if (!out.beats.length) out.beats.push(T.mkBeat(1));
      block.bars.push(out);
    }
    return block;
  }

  /** the whole track is drawn; long-press a bar and drag to cover the bars to import (mouse: press and drag) */
  function dialog(score, onOk, file) {
    const tracks = score.tracks.map((t, i) => ({ i, name: t.name || ('Track ' + (i + 1)), staff: t.staves[0] })).filter(t => t.staff && t.staff.isStringed !== false && t.staff.tuning && t.staff.tuning.length === 6);
    if (!tracks.length) { (root.FFToast || alert)('ไม่พบแทร็กกีตาร์ 6 สายในไฟล์นี้'); return; }
    const total = score.masterBars.length;
    const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="dlg wide gp-dlg">
      <h3>นำเข้า Guitar Pro</h3><p class="sub">${file ? '📄 ' + esc(file.name) + ' · ' : ''}${esc(score.title || '')}${score.artist ? ' · ' + esc(score.artist) : ''} · ${total} ห้อง
        ${file && file.stored ? '<button class="mini" data-new>เปลี่ยนไฟล์</button>' : ''}</p>
      <div class="find-grid"><label>แทร็ก (ไลน์หลัก)</label><select class="inp" id="gp-tr">${tracks.map(t => `<option value="${t.i}">${esc(t.name)}</option>`).join('')}</select>
      <label>ไลน์ประสาน</label><select class="inp" id="gp-h"><option value="">ไม่มี</option>${tracks.map(t => `<option value="${t.i}">${esc(t.name)}</option>`).join('')}</select></div>
      <div class="gp-sum" id="gp-sum"></div>
      <div class="gp-view" id="gp-view"><div class="tabsheet" id="gp-sheet"></div></div>
      <div class="dlg-actions"><button class="btn" data-x>ยกเลิก</button><button class="btn pri" data-ok disabled>นำเข้า</button></div></div>`;
    document.body.appendChild(m);
    const view = m.querySelector('#gp-view'), sheet = m.querySelector('#gp-sheet'), sum = m.querySelector('#gp-sum'), ok = m.querySelector('[data-ok]');
    let L = null, a = -1, b = -1;   // selected bars, 0-based
    function draw() {
      const blk = toBlock(score, score.tracks[+m.querySelector('#gp-tr').value].staves[0], 1, total);
      L = root.FFTabView.layout(blk, { width: Math.max(300, view.clientWidth - 16), scale: 0.85 });
      sheet.style.width = L.width + 'px';
      sheet.innerHTML = root.FFTabView.toSVG(L) + '<div id="gp-hl"></div>';
      mark();
    }
    function mark() {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      sheet.querySelector('#gp-hl').innerHTML = a < 0 ? '' : L.barPos.slice(lo, hi + 1).map(p => { const sy = L.systems[p.li]; return `<div class="gp-sel" style="left:${p.x0}px;top:${sy.top}px;width:${p.x1 - p.x0}px;height:${(L.systems[p.li + 1] ? L.systems[p.li + 1].top - 6 : sy.stB + 40) - sy.top}px"></div>`; }).join('');
      sum.innerHTML = a < 0 ? 'กดค้างที่ห้องแรกแล้วลากไปห้องสุดท้ายที่จะเอาเข้ามา' : `เลือก <b>ห้อง ${lo + 1}–${hi + 1}</b> · ${hi - lo + 1} ห้อง`;
      ok.disabled = a < 0;
    }
    /** bar under a point on the sheet: the system whose rows contain y, then the bar whose x-span is nearest */
    function barAt(cx, cy) {
      const r = sheet.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
      let li = 0; L.systems.forEach((sy, k) => { if (y >= sy.top - 8) li = k; });
      let best = -1, bd = Infinity;
      L.barPos.forEach((p, bi) => { if (!p || p.li !== li) return; const d = x < p.x0 ? p.x0 - x : x > p.x1 ? x - p.x1 : 0; if (d < bd) { bd = d; best = bi; } });
      return best;
    }
    // press: touch waits for a long press (a plain swipe still scrolls), mouse starts at once
    let press = null, auto = 0, last = null;
    const stop = () => { if (press) clearTimeout(press.t); press = null; cancelAnimationFrame(auto); auto = 0; };
    function begin(x, y) { const bi = barAt(x, y); if (bi < 0) return stop(); press.on = true; a = b = bi; mark(); if (navigator.vibrate) navigator.vibrate(10); auto = requestAnimationFrame(scrollLoop); }
    function scrollLoop() {   // near the top / bottom edge while covering → scroll, keep extending
      if (!press || !press.on || !last) return;
      const r = view.getBoundingClientRect(), e = 40, d = last.y < r.top + e ? -(r.top + e - last.y) : last.y > r.bottom - e ? last.y - (r.bottom - e) : 0;
      if (d) { view.scrollTop += Math.max(-24, Math.min(24, d / 2)); const bi = barAt(last.x, last.y); if (bi >= 0 && bi !== b) { b = bi; mark(); } }
      auto = requestAnimationFrame(scrollLoop);
    }
    view.addEventListener('pointerdown', e => {
      if (e.button) return; stop(); last = { x: e.clientX, y: e.clientY };
      press = { x: e.clientX, y: e.clientY, on: false };
      if (e.pointerType === 'mouse') { e.preventDefault(); begin(e.clientX, e.clientY); }
      else press.t = setTimeout(() => begin(last.x, last.y), 350);
    });
    view.addEventListener('pointermove', e => {
      if (!press) return; last = { x: e.clientX, y: e.clientY };
      if (!press.on) { if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) stop(); return; }
      const bi = barAt(e.clientX, e.clientY); if (bi >= 0 && bi !== b) { b = bi; mark(); }
    });
    view.addEventListener('touchmove', e => { if (press && press.on) e.preventDefault(); }, { passive: false });   // covering, not scrolling
    ['pointerup', 'pointercancel'].forEach(t => view.addEventListener(t, stop));
    view.addEventListener('contextmenu', e => e.preventDefault());
    m.querySelector('#gp-tr').addEventListener('change', draw);
    m.addEventListener('click', e => {
      if (e.target.closest('[data-x]')) return m.remove();
      if (e.target.closest('[data-new]')) { m.remove(); return file.repick(); }
      if (!e.target.closest('[data-ok]') || a < 0) return;
      const t = score.tracks[+m.querySelector('#gp-tr').value].staves[0], lo = Math.min(a, b) + 1, hi = Math.max(a, b) + 1;
      const hv = m.querySelector('#gp-h').value, blk = toBlock(score, t, lo, hi);
      if (hv !== '') blk.harm = { bars: toBlock(score, score.tracks[+hv].staves[0], lo, hi).bars.map(x => ({ ts: null, beats: x.beats })), phrases: [] };
      m.remove(); onOk(blk);
    });
    draw();
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /** store = { load() → {name, bytes} | undefined, save({name, bytes}) } : the file kept with the song, so later
      imports only ask for bar numbers. Without a stored file (or on "เปลี่ยนไฟล์") a file picker opens. */
  async function pick(onBlock, store) {
    const toast = root.FFToast || alert;
    const show = async (f, stored) => {
      try {
        const at = await loadLib();
        const score = at.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(f.bytes), new at.Settings());
        dialog(score, b => { onBlock(b); toast('นำเข้าแทป ' + b.bars.length + ' ห้องแล้ว'); }, { name: f.name, stored, repick: browse });
        return true;
      } catch (e) { toast('อ่านไฟล์ไม่ได้: ' + (e && e.message || e)); return false; }
    };
    function browse() {
      const inp = document.createElement('input'); inp.type = 'file'; if (!matchMedia('(pointer: coarse)').matches) inp.accept = '.gp,.gpx,.gp3,.gp4,.gp5';   // iPad greys out .gp files it doesn't know: no filter there
      inp.onchange = async () => {
        const fl = inp.files[0]; if (!fl) return;
        toast('กำลังอ่าน ' + fl.name + '…');
        const f = { name: fl.name, bytes: new Uint8Array(await fl.arrayBuffer()) };
        if (await show(f, false) && store) store.save(f);
      };
      inp.click();
    }
    const kept = store && await store.load();
    if (kept && kept.bytes) show(kept, true); else browse();
  }
  root.FFGp = { pick, toBlock };
})(window);
