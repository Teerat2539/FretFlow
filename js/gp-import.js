/* FretFlow — Guitar Pro import (computer only). Loads vendor/alphaTab.min.js on first use (MPL-2.0),
   reads .gp / .gpx / .gp3 / .gp4 / .gp5, then: pick a track → pick a bar range → one tab block.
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
  const DUR = { 1: 1, 2: 2, 4: 4, 8: 8, 16: 16, 32: 32, 64: 32, '-2': 1, '-4': 1 };
  // alphaTab BendType: 2 Bend, 3 Release, 4 BendRelease, 6 Prebend, 7 PrebendBend, 8 PrebendRelease
  const BEND = { 1: 'b', 2: 'b', 3: 'br', 4: 'br', 5: 'b', 6: 'pb', 7: 'pb', 8: 'pbr' };

  /** convert bars [from..to] (1-based) of one staff into a FretFlow block */
  function toBlock(score, staff, from, to) {
    const n = staff.tuning.length, block = T.mkBlock(); block.bars = []; block.perLine = 4;
    let prevTs = null;
    for (let i = from - 1; i < to; i++) {
      const bar = staff.bars[i], mb = score.masterBars[i]; if (!bar) break;
      const ts = [mb.timeSignatureNumerator, mb.timeSignatureDenominator];
      const out = { ts: !prevTs || prevTs[0] !== ts[0] || prevTs[1] !== ts[1] ? ts : null, beats: [] }; prevTs = ts;
      if (mb.isRepeatStart) out.rs = true;
      if (mb.repeatCount > 0) out.re = Math.max(2, mb.repeatCount);
      if (mb.alternateEndings) { const alt = []; for (let k = 0; k < 8; k++) if (mb.alternateEndings & (1 << k)) alt.push(k + 1); out.alt = alt; }
      const voice = bar.voices[0];
      for (const b of (voice ? voice.beats : [])) {
        const bt = T.mkBeat(DUR[b.duration] || 8);
        if (b.dots) bt.dot = 1;
        if (b.tupletNumerator === 3) bt.tup = 3;
        if (!b.isRest) for (const nt of b.notes) {
          if (nt.string < 1 || nt.string > n) continue;
          const x = { s: n + 1 - nt.string, f: Math.max(0, nt.fret | 0) };
          if (nt.isHammerPullOrigin) x.hp = true;
          if (nt.slideOutType > 0) x.sl = true;
          if (nt.slideInType === 1) x.slIn = 'u'; else if (nt.slideInType === 2) x.slIn = 'd';
          if (nt.bendType && BEND[nt.bendType]) { const mx = Math.max(0, ...(nt.bendPoints || []).map(p => p.value)); x.bend = { amt: Math.min(2, Math.max(0.5, Math.round(mx / 2) / 2 || 1)), type: BEND[nt.bendType] }; }
          if (nt.vibrato > 0) x.vib = true;
          if (nt.isGhost) x.ghost = true;
          if (nt.isDead) x.dead = true;
          if (nt.isTieDestination) x.tie = true;
          if (nt.harmonicType > 0) x.harm = true;
          if (nt.isPalmMute) bt.pm = true;
          if (nt.isLetRing) bt.ring = true;
          if (x.s >= 1 && x.s <= 6 && !bt.notes.some(o => o.s === x.s)) bt.notes.push(x);
        }
        if (b.tap) bt.notes.forEach(x => { x.tap = true; });
        bt.notes.sort((a, c) => a.s - c.s);
        out.beats.push(bt);
      }
      if (!out.beats.length) out.beats.push(T.mkBeat(1));
      block.bars.push(out);
    }
    return block;
  }

  function dialog(score, onOk, file) {
    const tracks = score.tracks.map((t, i) => ({ i, name: t.name || ('Track ' + (i + 1)), staff: t.staves[0] })).filter(t => t.staff && t.staff.isStringed !== false && t.staff.tuning && t.staff.tuning.length === 6);
    if (!tracks.length) { (root.FFToast || alert)('ไม่พบแทร็กกีตาร์ 6 สายในไฟล์นี้'); return; }
    const total = score.masterBars.length;
    const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = `<div class="dlg sm">
      <h3>นำเข้า Guitar Pro</h3><p class="sub">${file ? '📄 ' + esc(file.name) + ' · ' : ''}${esc(score.title || '')}${score.artist ? ' · ' + esc(score.artist) : ''} · ${total} ห้อง
        ${file && file.stored ? '<button class="mini" data-new>เปลี่ยนไฟล์</button>' : ''}</p>
      <div class="find-grid"><label>แทร็ก (ไลน์หลัก)</label><select class="inp" id="gp-tr">${tracks.map(t => `<option value="${t.i}">${esc(t.name)}</option>`).join('')}</select>
      <label>ไลน์ประสาน</label><select class="inp" id="gp-h"><option value="">ไม่มี</option>${tracks.map(t => `<option value="${t.i}">${esc(t.name)}</option>`).join('')}</select>
      <label>จากห้อง</label><input class="inp" id="gp-a" type="number" min="1" max="${total}" value="1">
      <label>ถึงห้อง</label><input class="inp" id="gp-b" type="number" min="1" max="${total}" value="${Math.min(total, 8)}"></div>
      <p class="sub">แทปที่ได้จะเป็น 1 บล็อกใต้ท่อนที่เลือกไว้ แก้ไขต่อได้ในตาราง · ไฟล์นี้เก็บไว้กับเพลงแล้ว ครั้งหน้าแค่ใส่เลขห้อง</p>
      <div class="dlg-actions"><button class="btn" data-x>ยกเลิก</button><button class="btn pri" data-ok>นำเข้า</button></div></div>`;
    document.body.appendChild(m);
    m.addEventListener('click', e => {
      if (e.target.closest('[data-x]')) return m.remove();
      if (e.target.closest('[data-new]')) { m.remove(); return file.repick(); }
      if (!e.target.closest('[data-ok]')) return;
      const t = score.tracks[+m.querySelector('#gp-tr').value].staves[0];
      let a = Math.max(1, Math.min(total, +m.querySelector('#gp-a').value || 1)), b = Math.max(1, Math.min(total, +m.querySelector('#gp-b').value || a));
      if (a > b) [a, b] = [b, a];
      const hv = m.querySelector('#gp-h').value, blk = toBlock(score, t, a, b);
      if (hv !== '') blk.harm = { bars: toBlock(score, score.tracks[+hv].staves[0], a, b).bars.map(x => ({ ts: null, beats: x.beats })), phrases: [] };
      m.remove(); onOk(blk);
    });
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
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.gp,.gpx,.gp3,.gp4,.gp5';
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
