/* FretFlow — tab editor (full-screen modal): cursor on beat × string, number pad, note lengths, techniques,
   phrases, ASCII paste. FFTabEditor.open(block, { tuning, time, title, onDone(block) }) */
(function (root) {
  'use strict';
  const T = root.FFTab, V = root.FFTabView;
  const $ = s => document.querySelector(s);
  let st = null;            // { block, cur:{i, s}, anchor, selMode, undo:[], redo:[], opts, digit:{t, i, s} }
  let clip = null;          // { bars:[bar] } or { beats:[beat] } — kept while the page is open, so it works across blocks

  const HUE_NAME = { '': 'สีปกติ', r: 'สีแดง', b: 'สีน้ำเงิน', g: 'สีเขียว', o: 'สีส้ม', p: 'สีม่วง' };
  const DURS = [1, 2, 4, 8, 16, 32, 64], LINE_W = 34;   // room for the + / − pair at the end of each line
  const DUR_NAME = { 1: 'ตัวกลม', 2: 'ตัวขาว', 4: 'ตัวดำ', 8: 'เขบ็ต 1 ชั้น', 16: 'เขบ็ต 2 ชั้น', 32: 'เขบ็ต 3 ชั้น', 64: 'เขบ็ต 4 ชั้น' };
  function noteIcon(d) {
    const head = d <= 2 ? '<ellipse cx="7" cy="17" rx="4.2" ry="3.2" fill="none" stroke="currentColor" stroke-width="1.6" transform="rotate(-20 7 17)"/>' : '<ellipse cx="7" cy="17" rx="4.2" ry="3.2" fill="currentColor" transform="rotate(-20 7 17)"/>';
    const stem = d >= 2 ? '<line x1="10.8" y1="16" x2="10.8" y2="3" stroke="currentColor" stroke-width="1.5"/>' : '';
    let flags = ''; const nf = d >= 64 ? 4 : d >= 32 ? 3 : d >= 16 ? 2 : d >= 8 ? 1 : 0, gap = nf > 3 ? 3.2 : 4;
    for (let k = 0; k < nf; k++) flags += `<path d="M10.8 ${3 + k * gap} q 4 2 4.5 6" fill="none" stroke="currentColor" stroke-width="1.5"/>`;
    return `<svg width="20" height="22" viewBox="0 0 20 22">${head}${stem}${flags}</svg>`;
  }
  const KEYS_HELP = `<b>คีย์ลัด</b><div class="te-kgrid">
    <span>⌘G ⌘⇧G</span>รวมเป็นวลี / ยกเลิกวลี <span>Esc</span>ปิดเครื่องมือ / ยกเลิกคลุม / ปิด
    <span>0–9</span>ใส่เฟรต (พิมพ์ 2 หลักติดกันได้) <span>X</span>โน้ตบอด
    <span>← → ↑ ↓</span>เลื่อนบีท / สาย (ห้องครบแล้วกด → = ห้องใหม่) <span>⌘← ⌘→</span>ไปต้นห้อง / ห้องก่อน / ถัดไป
    <span>⌘↑ ⌘↓</span>สายบนสุด / ล่างสุด (กดซ้ำ = บีทแรก / บีทสุดท้าย) <span>⇧↑ ⇧↓</span>คลุมทุกโน้ตในบีทนี้
    <span>⌘⇧→ ⌘⇧←</span>คลุมทั้งห้อง (กดซ้ำ = เพิ่มห้องถัดไป / ก่อนหน้า) <span>⌘⇧↑ ⌘⇧↓</span>คลุมห้องแรกถึงห้องนี้ / ห้องนี้ถึงห้องสุดท้าย
    <span>Home End</span>ต้นห้อง / ห้องสุดท้าย <span>⌘Home</span>ห้องแรก
    <span>↓ ที่สาย 6 · ↑ ที่สาย 1</span>ข้ามไปไลน์ประสาน / กลับไลน์หลัก
    <span>⌥↑ ⌥↓</span>ย้ายโน้ตไปสายข้างเคียง เสียงเดิม <span>Shift ← →</span>คลุม (หรือลากเมาส์)
    <span>⌘A</span>คลุมทั้งบล็อก <span>⌘D</span>ทำซ้ำส่วนที่คลุม
    <span>⌘C ⌘X ⌘V</span>คัดลอก / ตัด / วางแทรก <span>⌫</span>ลบโน้ต · บีทที่เป็นตัวหยุด = ลบบีท (คลุมไว้: ครั้งแรกล้างโน้ต ครั้งที่ 2 ลบบีท)
    <span>⌃+ ⌘−</span>เพิ่มบีท / ลบบีท <span>⌘+ ⌃− ⌘⌫</span>เพิ่มห้อง / ลบห้อง
    <span>+ −</span>โน้ตสั้นลง / ยาวขึ้น <span>. / R</span>ประจุด · 3 พยางค์ · ตัวหยุด
    <span>H S B V</span>H/P · slide · bend · vibrato <span>O Y T L</span>ghost · ฮาร์โมนิก · tap · tie
    <span>P I</span>P.M. · let ring <span>[ ]</span>Repeat Open / Close <span>\\</span>ขึ้นห้องใหม่หลังบีทนี้ <span>⌘R</span>Multirest (รวมห้องหยุดที่ติดกัน)
    <span>G E Q W</span>grace note · trill · ดีดรัว · whammy <span>A ⇧A K F</span>accent · heavy accent · staccato · fermata
    <span>D U</span>ดีดลง / ดีดขึ้น <span>⇧S ⇧V ⇧Y</span>legato slide · vibrato กว้าง · A.H.
    <span>⌘Z ⌘⇧Z</span>ย้อน / ทำซ้ำ <span>Enter</span>เล่น / หยุด <span>Space</span>บีทถัดไป (ห้องยังไม่ครบ = เติมตัวหยุด)
    <div class="sub">เสียงกีตาร์: FluidR3_GM soundfont (Frank Wen, gleitz/midi-js-soundfonts) · CC BY 3.0</div></div>`;
  const BENDS = [['b', 'ดันสาย'], ['br', 'ดันแล้วปล่อย'], ['pb', 'พรีเบนด์'], ['pbr', 'พรีเบนด์แล้วปล่อย']];
  const AMTS = [[0.5, '½'], [1, 'full'], [1.5, '1½'], [2, '2']];

  /* ---------- palette icons (own drawings, 24×24) ---------- */
  const FL = 'fill="currentColor" stroke="none"';
  const sv = inner => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const t8 = (x, y, t = '12', fs = 8) => `<text x="${x}" y="${y}" font-size="${fs}" font-weight="700" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" ${FL}>${t}</text>`;
  const tx = (t, cls = '') => `<span class="tx ${cls}">${t}</span>`;
  const head = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="3.4" ry="2.5" ${FL} transform="rotate(-20 ${x} ${y})"/>`;
  const trash = lab => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${t8(12, 6.5, lab, 6.2)}<path d="M5 10h14M10 10V8.5h4V10M7 10l.8 11h8.4l.8-11"/></svg>`;
  const STAFF = '<path d="M2 5h12M2 9h12M2 15h12M2 19h12" stroke-width="1.3"/>';
  const IC = {
    dot: sv(head(8, 18) + '<path d="M11 17V4"/><circle cx="15.5" cy="17" r="1.7" ' + FL + '/>'),
    ddot: sv(head(7, 18) + '<path d="M10 17V4"/><circle cx="14" cy="17" r="1.7" ' + FL + '/><circle cx="19" cy="17" r="1.7" ' + FL + '/>'),
    rest: sv('<path d="M10 3l4.5 5-3.5 4 4.5 5c-5-1.8-6 1-3 4"/>'),
    tup: sv('<path d="M3 10V7h5M16 7h5v3"/>' + t8(12, 11, '3', 9)),
    tie: sv('<path d="M3 9c4 8 14 8 18 0"/>'),
    ferm: sv('<path d="M3 17c2-12 16-12 18 0"/><circle cx="12" cy="15" r="1.8" ' + FL + '/>'),
    cr: sv('<path d="M21 7L3 12l18 5"/>'), dim: sv('<path d="M3 7l18 5-18 5"/>'),
    ghost: tx('(12)'),
    acc: sv('<path d="M6 7l12 5-12 5"/>'), heavy: sv('<path d="M6 19l6-14 6 14"/>'),
    stac: sv('<circle cx="12" cy="6" r="2.2" ' + FL + '/>' + t8(12, 20)),
    ring: tx('let<br>ring', 'it two'), pm: tx('P.M.'), dead: tx('-X-'),
    harmN: sv('<path d="M12 4l8 8-8 8-8-8z"/>'), harmA: sv('<path d="M12 4l8 8-8 8-8-8z" fill="currentColor"/>'),
    hp: sv('<path d="M6 10c3-6 9-6 12 0"/>' + t8(6, 20) + t8(18, 20)),
    slL: sv('<path d="M5 9c3-5 11-5 14 0"/><path d="M9.5 19l5-4"/>' + t8(5, 20) + t8(19, 17)),
    slS: sv('<path d="M9.5 19l5-4"/>' + t8(5, 20) + t8(19, 17)),
    slInU: sv('<path d="M3 19l6-6"/>' + t8(16, 16)), slInD: sv('<path d="M3 11l6 6"/>' + t8(16, 16)),
    slOutD: sv(t8(8, 16) + '<path d="M15 11l6 6"/>'), slOutU: sv(t8(8, 16) + '<path d="M15 17l6-6"/>'),
    bend: sv('<path d="M5 20c7 0 9-3 9-14"/><path d="M10.5 9.5L14 5.5l3.5 4"/>'),
    wb: sv('<path d="M2 8h6l4 9 4-9h6"/>'),
    brushD: sv('<path d="M12 21V4M8 8l4-4 4 4"/>'), brushU: sv('<path d="M12 3v17M8 16l4 4 4-4"/>'),
    rasg: tx('rasg.', 'it'),
    strokeD: sv('<path d="M6 19V7h12v12" stroke-width="2.8"/>'), strokeU: sv('<path d="M6 5l6 15 6-15" stroke-width="2.4"/>'),
    trill: tx('tr', 'it serif big'), tap: tx('TAP'), slap: tx('S'), pop: tx('P'),
    grace: sv(head(9, 18) + '<path d="M11.5 17.5V5c2 1 4 2 4 5"/><path d="M7 13l9-5"/>'),
    trem: sv('<path d="M12 3v18"/><path d="M7 10l10-3M7 14l10-3M7 18l10-3" stroke-width="2.2"/>'),
    vib: sv('<path d="M2 12q2.5-4 5 0t5 0t5 0t5 0"/>'), vibW: sv('<path d="M2 12q3.3-7 6.7 0t6.6 0t6.7 0" stroke-width="2.6"/>'),
    fade: sv('<path d="M3 19c8 0 12-4 18-14"/><path d="M3 19h18"/>'),
    rs: sv('<path d="M5 4v16" stroke-width="3.2"/><path d="M10 4v16"/><circle cx="15" cy="9" r="1.7" ' + FL + '/><circle cx="15" cy="15" r="1.7" ' + FL + '/>'),
    re: sv('<path d="M19 4v16" stroke-width="3.2"/><path d="M14 4v16"/><circle cx="9" cy="9" r="1.7" ' + FL + '/><circle cx="9" cy="15" r="1.7" ' + FL + '/>'),
    alt: sv('<path d="M4 21V5h16"/>' + t8(11, 17, '1', 10)),
    tempo: sv(head(6, 17) + '<path d="M8.6 16.5V5"/>' + t8(17, 16, '80', 9)),
    pickup: tx('pickup<br>bar', 'two sm'), dbl: sv('<path d="M9 4v16M15 4v16"/>'), mark: tx('sect.'), text: tx('TXT'),
    chord: sv('<path d="M5 4h14M5 4v16M9.7 4v16M14.3 4v16M19 4v16M5 9.3h14M5 14.6h14M5 20h14" stroke-width="1.2"/><circle cx="9.7" cy="11.9" r="1.9" ' + FL + '/><circle cx="14.3" cy="17.3" r="1.9" ' + FL + '/>'),
    ins: sv('<path d="M2 12h6M5 9v6"/>' + head(14, 18) + '<path d="M16.6 17.5V5"/>'),
    addbar: sv('<path d="M2 12h6M5 9v6"/><path d="M11 6h10M11 10h10M11 14h10M11 18h10M11 6v12M21 6v12" stroke-width="1.2"/>'),
    mrest: sv('<path d="M4 8v8M20 8v8" stroke-width="1.3"/><rect x="4" y="10.5" width="16" height="3" fill="currentColor" stroke="none"/>'),
    addbarB: sv('<path d="M16 12h6M19 9v6"/><path d="M3 6h10M3 10h10M3 14h10M3 18h10M3 6v12M13 6v12" stroke-width="1.2"/>'),
    split: sv('<path d="M12 4v16"/><path d="M9 12H3m2.5-2.5L3 12l2.5 2.5M15 12h6m-2.5-2.5L21 12l-2.5 2.5"/>'),
    merge: sv('<path d="M12 4v16" stroke-dasharray="2 2.5"/><path d="M3 12h6m-2.5-2.5L9 12l-2.5 2.5M21 12h-6m2.5-2.5L15 12l2.5 2.5"/>'),
    strUp: sv('<path d="M3 4h18M3 20h18" stroke-width="1.3"/><path d="M12 17V8m-3.5 3.5L12 8l3.5 3.5"/>'),
    strDn: sv('<path d="M3 4h18M3 20h18" stroke-width="1.3"/><path d="M12 7v9m-3.5-3.5L12 16l3.5-3.5"/>'),
    semUp: sv(t8(8, 16) + '<path d="M19 19V7m-3.2 3.2L19 7l3.2 3.2"/>'), semDn: sv(t8(8, 16) + '<path d="M19 5v12m-3.2-3.2L19 17l3.2-3.2"/>'),
    octUp: sv(t8(8, 19) + t8(8, 9, '8va', 6.5) + '<path d="M19 19V7m-3.2 3.2L19 7l3.2 3.2"/>'), octDn: sv(t8(8, 13) + t8(8, 22, '8vb', 6.5) + '<path d="M19 5v12m-3.2-3.2L19 17l3.2-3.2"/>'),
    harm: sv(STAFF + '<path d="M19 9v8M15 13h8"/>'),
    harmTo: sv(STAFF + '<path d="M19 5v12m-3.2-3.2L19 17l3.2-3.2"/>'), harmFrom: sv(STAFF + '<path d="M19 19V7m-3.2 3.2L19 7l3.2 3.2"/>'),
    harmdel: sv(STAFF + '<path d="M16 9l6 6M22 9l-6 6"/>'),
    cut: sv('<circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8 16L19 4M16 16L5 4"/>'),
    copy: sv('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
    paste: sv('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M9 10h6M9 14h6"/>'),
    selmode: sv('<rect x="3" y="5" width="18" height="14" rx="1.5" stroke-dasharray="3 2.5"/><path d="M9 9v6M15 9v6M9 12h6"/>'),
    phrase: sv('<path d="M4 10V5h16v5"/><path d="M6 15h12M6 19h12" stroke-width="1.3"/>'),
    unphrase: sv('<path d="M4 10V5h16v5"/><path d="M9 13l6 6M15 13l-6 6"/>'),
    delnote: trash('NOTE'), delbeat: trash('BEAT'), delbar: trash('BAR')
  };
  /** b(attrs, icon, name, key?, desc?) → one palette button; tips read "name|desc|key" (app.js shows the key as a badge) */
  const b = (a, icon, name, key = '', desc = '') => `<button class="bb" ${a} data-tip="${name}|${desc}|${key}">${icon}</button>`;
  const more = (sub, name) => `<button class="bb more" data-sub="${sub}" data-tip="${name}|ตัวเลือกเพิ่ม|">⋮</button>`;
  const split = (main, sub, name) => `<span class="split">${main}${more(sub, name)}</span>`;
  /* left tool rail (Photoshop-like): one button per group, its tools in a fly-out; คลุมช่วง sits on the rail so it shows when a range is selected */
  const grp = (id, icon, name, rows) => `<div class="te-grp"><button class="te-rb" data-grp="${id}" data-tip="${name}|">${icon}</button><div class="te-pal te-fly" data-fly="${id}" hidden>${rows.map(r => `<div class="te-row">${r}</div>`).join('')}</div></div>`;
  const PAL_HTML = [
    grp('len', noteIcon(4), 'ความยาวโน้ต', [`<span class="te-row" id="te-durs"></span>`,
      b('data-te="rest"', IC.rest, 'ตัวหยุด', 'R', 'ลบทุกโน้ตในบีท') +
      split(b('data-te="tup"', IC.tup, 'กลุ่มโน้ตพิเศษ (Tuplet)', '/', '3 · 5 · 6 · 7 · 9 … พยางค์'), 'tup', 'เลือกจำนวนพยางค์') +
      b('data-nt="tie"', IC.tie, 'โยงเสียง (Tie)', 'L', 'ต่อเสียงจากโน้ตก่อนหน้า')]),
    grp('dyn', '<span class="tx it serif big">mf</span>', 'ความดัง', [
      split(b('data-te="dyn"', '<span class="tx it serif big" id="te-dynlab">mf</span>', 'ความดัง (Dynamics)', '', 'ppp … fff'), 'dyn', 'เลือกระดับความดัง') +
      b('data-bt="hair=cr"', IC.cr, 'ค่อยๆ ดังขึ้น (cresc.)') + b('data-bt="hair=dim"', IC.dim, 'ค่อยๆ เบาลง (dim.)') + b('data-bt="ferm"', IC.ferm, 'Fermata (ค้างเสียง)', 'F')]),
    grp('acc', IC.acc, 'เน้นเสียง', [
      b('data-nt="ghost"', IC.ghost, 'โกสโน้ต', 'O') + b('data-nt="acc=1"', IC.acc, 'Accent (เน้นเสียง)', 'A') + b('data-nt="acc=2"', IC.heavy, 'Heavy accent (เน้นหนัก)', '⇧A') +
      b('data-nt="stac"', IC.stac, 'Staccato (สั้น ขาด)', 'K') + b('data-bt="ring"', IC.ring, 'Let ring', 'I') + b('data-bt="pm"', IC.pm, 'ปาล์มมิวต์', 'P') + b('data-te="dead"', IC.dead, 'โน้ตบอด', 'X')]),
    grp('leg', IC.hp, 'เลกาโต้ / สไลด์', [
      b('data-nt="hp"', IC.hp, 'แฮมเมอร์ออน / พูลออฟ', 'H', 'ไปโน้ตถัดไปบนสายเดียวกัน') + b('data-nt="sl=l"', IC.slL, 'Legato slide', '⇧S', 'สไลด์ไปโน้ตถัดไป ไม่ดีดซ้ำ') +
      b('data-nt="sl"', IC.slS, 'Shift slide', 'S', 'สไลด์ไปโน้ตถัดไป แล้วดีดโน้ตนั้น') + b('data-nt="slIn=u"', IC.slInU, 'สไลด์เข้าจากด้านล่าง') + b('data-nt="slIn=d"', IC.slInD, 'สไลด์เข้าจากด้านบน') +
      b('data-nt="slOut=d"', IC.slOutD, 'สไลด์ออกลง') + b('data-nt="slOut=u"', IC.slOutU, 'สไลด์ออกขึ้น')]),
    grp('bend', IC.bend, 'ดันสาย / สั่นสาย', [
      b('data-te="bend"', IC.bend, 'ดันสาย (Bend)', 'B') + split(b('data-te="wb"', IC.wb, 'Whammy bar', 'W'), 'wb', 'เลือกระยะ / แบบ whammy') +
      b('data-nt="vib"', IC.vib, 'สั่นสาย (Vibrato)', 'V') + b('data-nt="vib=w"', IC.vibW, 'สั่นสายกว้าง (Wide vibrato)', '⇧V') + b('data-te="trill"', IC.trill, 'Trill (รัวสลับ 2 เฟรต)', 'E') +
      b('data-te="grace"', IC.grace, 'Grace note (โน้ตประดับ)', 'G', 'เล่นก่อนจังหวะ')]),
    grp('harmo', IC.harmN, 'ฮาร์โมนิก', [b('data-nt="harm"', IC.harmN, 'ฮาร์โมนิกธรรมชาติ', 'Y') + b('data-nt="harm=a"', IC.harmA, 'ฮาร์โมนิก Artificial (A.H.)', '⇧Y')]),
    grp('pick', IC.strokeD, 'การดีด', [
      b('data-bt="brush=d"', IC.brushD, 'กวาดคอร์ดลง', '', 'ลูกศรชี้ไปทางสายที่ดีดทีหลัง') + b('data-bt="brush=u"', IC.brushU, 'กวาดคอร์ดขึ้น') + b('data-bt="rasg"', IC.rasg, 'Rasgueado') +
      b('data-bt="stroke=d"', IC.strokeD, 'ดีดลง', 'D') + b('data-bt="stroke=u"', IC.strokeU, 'ดีดขึ้น', 'U'),
      split(b('data-te="trem"', IC.trem, 'Tremolo picking (ดีดรัว)', 'Q'), 'trem', 'เลือกความเร็วการรัว') + b('data-nt="tap"', IC.tap, 'แท็ป', 'T') +
      b('data-bt="sp=s"', IC.slap, 'Slap') + b('data-bt="sp=p"', IC.pop, 'Pop') + b('data-bt="fade"', IC.fade, 'Fade in (ค่อยๆ เปิดเสียง)')]),
    grp('bar', IC.rs, 'เครื่องหมายห้อง', [
      b('data-te="rs"', IC.rs, 'Repeat Open', '[') + b('data-te="re"', IC.re, 'Repeat Close', ']', 'ใส่จำนวนรอบที่เล่น') +
      b('data-te="alt"', IC.alt, 'ตอนจบ (Alternate ending)', '', 'ตอนจบที่ 1. 2. … ของห้องนี้ (หรือห้องที่คลุมไว้)') + b('data-te="tempo"', IC.tempo, 'Tempo (BPM)', '', 'ตั้งที่ห้องนี้') +
      b('data-te="ts"', '<span class="tx two" id="te-tslab">4<br>4</span>', 'อัตราจังหวะของห้องนี้'),
      b('data-te="pickup"', IC.pickup, 'ห้องเกริ่น (Pickup bar)', '', 'ห้องแรกสั้นกว่าปกติได้ ไม่ขึ้นแดง') + b('data-te="dbl"', IC.dbl, 'เส้นกั้นห้องคู่', '', 'ท้ายห้องนี้') + b('data-te="mrest"', IC.mrest, 'Multirest', '⌘R', 'ห้องหยุดที่ติดกันรวมเป็นก้อนเดียว · เคอร์เซอร์เข้าไปในก้อน = แยกเป็นห้องให้แก้ชั่วคราว') +
      b('data-te="mark"', IC.mark, 'ป้ายท่อน (Section)', '', 'ที่ต้นห้องนี้') + b('data-te="text"', IC.text, 'ข้อความบนแทป') + b('data-te="chord"', IC.chord, 'คอร์ด / ไดอะแกรมคอร์ด', '', 'ชื่อคอร์ด และตำแหน่งนิ้ว (ไม่บังคับ)')]),
    grp('beat', IC.ins, 'บีท / ห้อง', [
      b('data-te="ins"', IC.ins, 'เพิ่มบีทหลังเคอร์เซอร์', '⌃+') + b('data-te="addbarB"', IC.addbarB, 'เพิ่มห้องว่างก่อนห้องนี้') + b('data-te="addbar"', IC.addbar, 'เพิ่มห้องว่างหลังห้องนี้', '⌘+') +
      b('data-te="split"', IC.split, 'ขึ้นห้องใหม่หลังบีทนี้', '\\') + b('data-te="merge"', IC.merge, 'รวมกับห้องถัดไป'),
      b('data-te="delnote"', IC.delnote, 'ลบโน้ต', '⌫', 'คลุมไว้ = ลบโน้ตทั้งหมดในบีทที่คลุม') + b('data-te="delbeat"', IC.delbeat, 'ลบบีท (หรือบีทที่คลุมไว้)', '⌘−') +
      b('data-te="delbar"', IC.delbar, 'ลบห้องนี้ (หรือห้องที่คลุมไว้)', '⌃−')]),
    grp('pitch', IC.semUp, 'ย้ายเสียง', [
      b('data-te="strup"', IC.strUp, 'ย้ายโน้ตไปสายบน เสียงเดิม', '⌥↑') + b('data-te="strdn"', IC.strDn, 'ย้ายโน้ตไปสายล่าง เสียงเดิม', '⌥↓') +
      b('data-te="semup"', IC.semUp, 'ขึ้นครึ่งเสียง', '', 'โน้ตทั้งหมดในบีทที่คลุม') + b('data-te="semdn"', IC.semDn, 'ลงครึ่งเสียง', '', 'โน้ตทั้งหมดในบีทที่คลุม') +
      b('data-te="octup"', IC.octUp, 'ขึ้น 1 อ็อกเทฟ', '', 'โน้ตทั้งหมดในบีทที่คลุม') + b('data-te="octdn"', IC.octDn, 'ลง 1 อ็อกเทฟ', '', 'โน้ตทั้งหมดในบีทที่คลุม')]),
    grp('harm', IC.harm, 'ไลน์ประสาน', [
      b('data-te="harm"', IC.harm, 'เพิ่มไลน์ประสาน', '', 'บรรทัดที่ 2 เล่นพร้อมกัน ตัวเลขสีแดง') + b('data-te="harmcopy"', IC.harmTo, 'คัดลอกไปไลน์ประสาน', '', 'เริ่มจากโน้ตของอีกไลน์ แล้วค่อยแก้') +
      b('data-te="harmdel"', IC.harmdel, 'ลบไลน์ประสานทั้งหมด')]),
    grp('clip', IC.copy, 'ตัด / คัดลอก / วลี', [
      b('data-te="cut"', IC.cut, 'ตัด', '⌘X') + b('data-te="copy"', IC.copy, 'คัดลอก', '⌘C') + b('data-te="paste"', IC.paste, 'วางแทรกหลังเคอร์เซอร์', '⌘V') +
      b('data-te="phrase"', IC.phrase, 'กำหนดช่วงที่คลุมเป็น 1 วลี', '⌘G', 'คลุมเพิ่มแล้วกดอีกครั้ง = รวมเข้าวลีเดิม · ใช้คำนวณย้ายสายตอน Transpose') +
      b('data-te="unphrase"', IC.unphrase, 'ยกเลิกวลี', '⌘⇧G', 'วลีที่เคอร์เซอร์อยู่ หรือทุกวลีในช่วงที่คลุม')]),
    grp('hue', '<span class="hue-dot"></span>', 'สีตัวเลข', [['', 'r', 'b', 'g', 'o', 'p'].map(k => `<button class="bb hue-sw${k ? ' h-' + k : ''}" data-tehue="${k}" data-tip="${HUE_NAME[k]}|โน้ตที่คลุม หรือโน้ตที่เคอร์เซอร์"><span></span></button>`).join('')]),
    `<span class="te-rsep"></span><button class="te-rb" data-te="selmode" data-tip="คลุมช่วง|ติดอยู่ = มีช่วงที่คลุมไว้ · แตะเพื่อยกเลิกการคลุม|⇧← →">${IC.selmode}</button>`
  ].join('') + '<div class="te-row te-sub hide" id="te-sub"></div>';

  function build() {
    if ($('#te')) return;
    const d = document.createElement('div'); d.id = 'te'; d.className = 'te'; d.hidden = true;
    d.innerHTML = `
      <div class="te-top">
        <b class="te-title">แก้ไขแทป</b>
        <div class="seg" id="te-mode"><button data-temode="grid" class="on">ตาราง</button><button data-temode="text">วางแทป ASCII</button></div>
        <span class="sp"></span>
        <button class="mini ic" data-te="play" id="te-play" data-tip="เล่น / หยุด จากเคอร์เซอร์|Enter"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M7 5v14l12-7z"/></svg></button>
        <button class="mini ic" data-te="metro" id="te-metro" data-tip="เมโทรนอม เปิด/ปิด"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M9 3h6l4 18H5z"/><path d="M12 15l5-8"/><path d="M7 15h10"/></svg></button>
        <select class="mini te-sound" id="te-sound" data-tip="เสียงกีตาร์ (FluidR3_GM · CC BY 3.0)"><option value="clean">ไฟฟ้าใส</option><option value="drive">ไฟฟ้าแตก</option><option value="steel">โปร่ง</option><option value="nylon">ไนล่อน</option></select>
        <button class="mini ic" data-te="undo" data-tip="ย้อนกลับ|⌘Z"><span class="ms" data-fb="↶">undo</span></button>
        <button class="mini ic" data-te="redo" data-tip="ทำซ้ำ|⌘⇧Z"><span class="ms" data-fb="↷">redo</span></button>
        <button class="mini desk" data-te="keys" data-tip="คีย์ลัดทั้งหมด">คีย์ลัด</button>
        <button class="btn" data-te="cancel">ยกเลิก</button><button class="btn pri" data-te="done">เสร็จ</button>
      </div>
      <div class="te-main"><div class="te-rail" id="te-pal">${PAL_HTML}</div>
      <div class="te-body" id="te-body"><div class="te-keys hide" id="te-keys">${KEYS_HELP}</div><div class="te-svg" id="te-svg"></div><div class="te-info" id="te-info"></div>
        <div class="te-hint touchonly">กดค้างแล้วลากเพื่อคลุม</div></div></div>
      <div class="te-text hide" id="te-text">
        <p class="sub">วางแทปตัวอักษร 6 บรรทัด (e|---0---|…) จากเว็บ ทุกโน้ตจะเป็นเขบ็ต 1 ชั้นไว้ก่อน แล้วค่อยแก้ความยาวในตาราง · ตัวเลขหลังตัว b คือช่องเป้าหมาย (7b9 = ดัน 1 เสียง)</p>
        <textarea class="imp-ta" id="te-ta" spellcheck="false" placeholder="e|-----0-----|&#10;B|---1---1---|&#10;G|-2-------2-|&#10;D|-----------|&#10;A|-----------|&#10;E|-----------|"></textarea>
        <div class="dlg-actions"><button class="btn" data-te="ascii-append">ต่อท้ายแทปเดิม</button><button class="btn pri" data-te="ascii-replace">แทนที่ทั้งหมด</button></div>
      </div>
      <div class="te-pad" id="te-pad">
        <div class="te-kbhead"><span class="sp"></span><button class="bb ic" data-te="kbhide" aria-label="ซ่อนคีย์บอร์ด"><span class="ms" data-fb="⌄">keyboard_hide</span></button></div>
        <div class="te-kb">
          <div class="te-kp">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="bb pad" data-num="${n}">${n}</button>`).join('')}<button class="bb" data-te="durS" aria-label="สั้นลง">−</button><button class="bb pad" data-num="0">0</button><button class="bb" data-te="durL" aria-label="ยาวขึ้น">+</button></div>
          <div class="te-ktw"><div class="te-row te-kt">
            <button class="bb" data-te="dot" aria-label="ประจุด">${IC.dot}</button><button class="bb" data-te="rest" aria-label="ตัวหยุด">${IC.rest}</button><button class="bb" data-bt="ring" aria-label="Let ring">${IC.ring}</button><button class="bb" data-bt="pm" aria-label="ปาล์มมิวต์">${IC.pm}</button>
            <button class="bb" data-nt="hp" aria-label="H/P">${IC.hp}</button><button class="bb" data-nt="sl" aria-label="สไลด์">${IC.slS}</button><button class="bb" data-te="bend" aria-label="ดันสาย">${IC.bend}</button><button class="bb" data-sub="hue" aria-label="สี"><span class="hue-dot"></span></button>
            <button class="bb" data-te="ins" aria-label="เพิ่มบีท">${IC.ins}</button><button class="bb" data-te="delbeat" aria-label="ลบบีท">${IC.delbeat}</button><button class="bb txt" data-te="addbarB">+ห้องก่อน</button><button class="bb txt" data-te="addbar">+ห้องหลัง</button>
            <button class="bb" data-te="cut" aria-label="ตัด">${IC.cut}</button><button class="bb" data-te="copy" aria-label="คัดลอก">${IC.copy}</button><button class="bb" data-te="paste" aria-label="วาง">${IC.paste}</button><button class="bb warn" data-te="del" aria-label="ลบโน้ต"><span class="ms" data-fb="⌫">backspace</span></button>
          </div></div>
        </div>
      </div>
      <button class="te-kbshow" data-te="kbshow" hidden aria-label="แสดงคีย์บอร์ด"><span class="ms" data-fb="⌨">keyboard</span></button>
`;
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
      render();
    });
    // close the palette on a press anywhere else (its own buttons keep it open)
    d.addEventListener('pointerdown', e => { if (fly && !e.target.closest('.te-fly,.te-rb')) closePal(); }, true);
    // a tool picked in a fly-out closes it, unless it opened options to choose from (bend, tuplet, dynamics …)
    $('#te-pal').addEventListener('click', e => {
      const g = e.target.closest('[data-grp]'); if (g) return fly && fly.dataset.fly === g.dataset.grp ? closePal() : openFly(g.dataset.grp);
      if (e.target.closest('.te-fly button')) setTimeout(() => { if (!st.sub) closePal(); });
    });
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
  function playPrefs(v) {
    try { if (v) localStorage.setItem('fretflow:tabplay', JSON.stringify(v)); return v || JSON.parse(localStorage.getItem('fretflow:tabplay')) || { sound: 'clean', metro: false }; } catch (e) { return { sound: 'clean', metro: false }; }
  }
  function playStop() { if (!st || !st.playing) return; st.playing = false; root.FFTabPlay.stop(); $('#te-play').classList.remove('on'); }
  /** top of the tab svg inside the scrolling body */
  const svgTop = () => $('#te-svg').getBoundingClientRect().top - $('#te-body').getBoundingClientRect().top + $('#te-body').scrollTop;
  function scrollCur() {   // keep the playing beat in view
    const p = st.L && st.L.beatPos.get(curBeat().beat.id), body = $('#te-body'); if (!p) return;
    const y = svgTop() + p.stT, x = $('#te-svg').offsetLeft + p.cx;
    if (y < body.scrollTop + 20 || y + 120 > body.scrollTop + body.clientHeight) body.scrollTop = y - body.clientHeight / 3;
    if (x < body.scrollLeft || x > body.scrollLeft + body.clientWidth - 40) body.scrollLeft = x - 40;
  }
  function change(fn) { playStop(); st.undo.push(JSON.stringify(st.block)); if (st.undo.length > 200) st.undo.shift(); st.redo = []; fn(); fixup(); render(); }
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
    // a tied note always sounds the fret of the note it continues (change the first one, the tied ones follow)
    for (const o of [B, H]) { if (!o) continue; const last = {}; T.flatBeats(o).forEach(({ beat }) => beat.notes.forEach(n => { if (n.tie && last[n.s] && !n.dead) n.f = last[n.s].f; last[n.s] = n; })); }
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
    const L = V.layout(st.block, { mrOpen: cb.bar, width: w - LINE_W, scale: 1.25, time: st.opts.time, phrases: true, check: true, voice: st.v, cursor: { beat: cb.beat.id, s: st.cur.s }, sel: r ? [f[r[0]].beat.id, f[r[1]].beat.id] : null });
    st.L = L;
    const last = L.systems.length - 1;
    host.innerHTML = `<div class="tabsheet" style="width:${L.width + LINE_W}px">${V.toSVG(L)}` + L.systems.map((sy, li) => `<span class="tabline" style="left:${Math.round(sy.x1 + 6)}px;top:${Math.round((sy.stT + sy.stB) / 2)}px"><button data-teline="${li}:1" data-tip="เพิ่มห้องในบรรทัดนี้"${li === last ? ' disabled' : ''}>+</button><button data-teline="${li}:-1" data-tip="ลดห้องในบรรทัดนี้"${sy.n <= 1 ? ' disabled' : ''}>−</button></span>`).join('') + '</div>';
    // control states
    const b = cb.beat, n = noteAt();
    $('#te-durs').innerHTML = DURS.slice().reverse().map(d => `<button class="bb${b.dur === d ? ' on' : ''}" data-dur="${d}" data-tip="${DUR_NAME[d]}|+ สั้นลง · − ยาวขึ้น|">${noteIcon(d)}</button>`).join('') +
      `<button class="bb${b.dot === 1 ? ' on' : ''}" data-te="dot" data-tip="โน้ตประจุด||.">${IC.dot}</button><button class="bb${b.dot === 2 ? ' on' : ''}" data-te="ddot" data-tip="โน้ตประจุดคู่||">${IC.ddot}</button>`;
    const on = (sel, v) => document.querySelectorAll('#te ' + sel).forEach(x => x.classList.toggle('on', !!v));
    document.querySelectorAll('#te [data-nt]').forEach(x => { const [k, v] = tv(x.dataset.nt); x.classList.toggle('on', !!n && n[k] === v); });
    document.querySelectorAll('#te [data-bt]').forEach(x => { const [k, v] = tv(x.dataset.bt); x.classList.toggle('on', b[k] === v); });
    on('[data-te="rest"]', !b.notes.length); on('.te-kt [data-te="dot"]', b.dot === 1); on('[data-te="tup"]', b.tup); on('[data-te="dyn"]', b.dyn); $('#te-dynlab').textContent = b.dyn || st.lastDyn || 'mf';
    on('[data-te="bend"]', n && n.bend); on('[data-te="wb"]', b.wb); on('[data-te="trem"]', b.trem); on('[data-te="grace"]', n && n.grace); on('[data-te="trill"]', n && n.trill != null);
    on('[data-te="text"]', b.text); on('[data-te="chord"]', b.chord); on('[data-te="pickup"]', st.block.bars[0].pickup);
    $('[data-te="selmode"]').classList.toggle('on', st.anchor != null);
    $('[data-te="phrase"]').disabled = st.anchor == null;
    $('[data-te="unphrase"]').disabled = !T.phraseAt(vc(), b.id) && st.anchor == null;
    document.querySelectorAll('[data-tehue]').forEach(x => x.classList.toggle('hide', x.dataset.tehue === (st.v ? 'b' : 'r')));   // a line's own default colour isn't offered twice
    const hasH = !!st.block.harm;
    $('[data-te="harm"]').classList.toggle('hide', hasH); $('[data-te="harmcopy"]').classList.toggle('hide', !hasH); $('[data-te="harmdel"]').classList.toggle('hide', !hasH);
    const hc = $('[data-te="harmcopy"]'); hc.innerHTML = st.v ? IC.harmFrom : IC.harmTo; hc.dataset.tip = (st.v ? 'คัดลอกจากไลน์หลัก' : 'คัดลอกไปไลน์ประสาน') + '|เริ่มจากโน้ตของอีกไลน์ แล้วค่อยแก้|';
    const sig = T.barSigs(st.block, st.opts.time)[cb.bar]; $('#te-tslab').innerHTML = sig.join('<br>');
    const bar = meta(cb.bar);
    on('[data-te="rs"]', bar.rs); on('[data-te="re"]', bar.re); on('[data-te="alt"]', bar.alt && bar.alt.length);
    on('[data-te="tempo"]', bar.tempo); on('[data-te="dbl"]', bar.dbl); on('[data-te="mark"]', bar.mark); on('[data-te="mrest"]', st.block.mrest);
    // rail: a group lights up when the cursor's beat uses one of its tools (any note of the beat, not only the cursor's)
    const anyN = f => b.notes.some(f), extra = { bend: n => n.bend || n.grace || n.trill != null, acc: n => n.dead, hue: n => n.hue };
    document.querySelectorAll('#te-pal .te-grp').forEach(g => {
      const id = g.querySelector('.te-rb').dataset.grp, fl = g.querySelector('.te-fly');
      const lit = !!fl.querySelector('.bb.on:not([data-dur]):not([data-te="pickup"]):not([data-te="mrest"])') || (extra[id] && anyN(extra[id])) ||
        [...fl.querySelectorAll('[data-nt]')].some(x => { const [k, v] = tv(x.dataset.nt); return anyN(m => m[k] === v); });
      g.querySelector('.te-rb').classList.toggle('on', !!lit);
    });
    $('[data-te="paste"]').disabled = !clip;
    $('[data-te="undo"]').disabled = !st.undo.length; $('[data-te="redo"]').disabled = !st.redo.length;
    renderSub(n, b);
    const lab = T.STRING_LABELS[T.tuningName(st.opts.tuning)][st.cur.s - 1];
    $('#te-info').textContent = (st.block.harm ? (st.v ? 'ไลน์ประสาน · ' : 'ไลน์หลัก · ') : '') + `ห้อง ${cb.bar + 1} · จังหวะ ${cb.k + 1} · สาย ${st.cur.s} (${lab})` + (r ? ` · คลุม ${r[1] - r[0] + 1} จังหวะ` : '') + (T.phraseAt(vc(), b.id) ? ' · อยู่ในวลีที่กำหนดเอง' : '');
    const fl = fillOf()[cb.bar];
    if (!T.barOk(fl)) $('#te-info').textContent += ` · ห้องนี้${fl.have > fl.need ? 'เกิน' : 'ยังไม่ครบ'} (${+fl.have.toFixed(2)}/${fl.need} ตัวดำ)`;
    const h = L.beatPos.get(cb.beat.id); if (h) {   // keep the cursor's line in view, moving as little as possible
      const body = $('#te-body'), o = svgTop(), y0 = o + h.top - 8, y1 = o + Math.max(h.stB, h.rhY || 0) + 28;
      if (y0 < body.scrollTop) body.scrollTop = y0; else if (y1 > body.scrollTop + body.clientHeight) body.scrollTop = Math.min(y0, y1 - body.clientHeight);
    }
  }
  /** "key" → [key, true], "key=v" → [key, v] (v a number when it looks like one) */
  function tv(x) { const [k, v] = x.split('='); return [k, v == null ? true : /^-?[\d.]+$/.test(v) ? +v : v]; }
  /** options row under the row of the button that opened it (bend, tuplets, dynamics, tremolo, whammy, grace) */
  function renderSub(n, b) {
    const row = $('#te-sub'); row.classList.toggle('hide', !st.sub); if (!st.sub) return;
    const opt = (attr, lab, isOn, cls = '') => `<button class="bb txt${isOn ? ' on' : ''}${cls}" ${attr}>${lab}</button>`;
    const off = (attr, lab = 'ไม่มี') => opt(attr, lab, false, ' warn');
    let h = '';
    if (st.sub === 'bend') {
      const bd = n && n.bend;
      h = n ? AMTS.map(([a, l]) => opt(`data-bamt="${a}"`, l, bd && bd.amt === a)).join('') + '<span class="bsep"></span>' +
        BENDS.map(([t, l]) => opt(`data-btype="${t}"`, l, bd && bd.type === t)).join('') + off('data-bamt="0"', 'ไม่ดัน') : '<span class="muted">ใส่ตัวเลขก่อน แล้วเลือกการดันสาย</span>';
    } else if (st.sub === 'tup') h = Object.keys(T.TUP).map(k => opt(`data-tupv="${k}"`, k, b.tup === +k)).join('') + off('data-tupv="0"');
    else if (st.sub === 'dyn') h = V.DYN_SET.map(d => opt(`data-dynv="${d}"`, `<i class="serif">${d}</i>`, b.dyn === d)).join('') + off('data-dynv=""');
    else if (st.sub === 'hue') h = ['', 'r', 'b', 'g', 'o', 'p'].filter(k => k !== (st.v ? 'b' : 'r')).map(k => `<button class="bb hue-sw${k ? ' h-' + k : ''}" data-tehue="${k}"><span></span></button>`).join('');
    else if (st.sub === 'trem') h = [8, 16, 32].map(d => opt(`data-tremv="${d}"`, noteIcon(d), b.trem === d)).join('') + off('data-tremv="0"');
    else if (st.sub === 'wb') h = [-3, -2, -1, -0.5, 0.5, 1].map(a => opt(`data-wbv="${a}"`, (a > 0 ? '+' : '−') + (Math.abs(a) === 0.5 ? '½' : Math.abs(a)), b.wb && b.wb.amt === a)).join('') +
      '<span class="bsep"></span>' + opt('data-wbdip', 'กดแล้วปล่อย (dip)', b.wb && b.wb.dip) + off('data-wbv="0"');
    else if (st.sub === 'grace') h = n && n.grace ? [['', 'ไม่มีเส้นโยง'], ['h', 'H/P'], ['s', 'สไลด์']].map(([l, t]) => opt(`data-gl="${l}"`, t, (n.grace.l || '') === l)).join('') +
      opt('data-te="graceF"', 'เฟรต ' + n.grace.f, false) + off('data-gl="x"', 'เอาออก') : '<span class="muted">กดปุ่มโน้ตประดับที่โน้ตก่อน</span>';
    row.innerHTML = h;
    const box = document.documentElement.classList.contains('touch') ? '#te-pad' : '#te-pal';
    const host = $(`${box} [data-sub="${st.sub}"],${box} [data-te="${st.sub}"]`), r = host && host.closest('.te-row');
    if (r && r.nextElementSibling !== row) r.after(row);
  }

  /* ---------- editing ---------- */
  function typeDigit(d) {
    const now = Date.now(), dg = st.digit, n0 = noteAt();
    let f = d;
    if (dg && dg.i === st.cur.i && dg.s === st.cur.s && now - dg.t < 1000 && n0 && n0.f < 3 && n0.f * 10 + d <= 24) f = n0.f * 10 + d;
    change(() => {
      const b = curBeat().beat; let n = b.notes.find(x => x.s === st.cur.s);
      if (!n) { n = { s: st.cur.s, f }; b.notes.push(n); b.notes.sort((a, c) => a.s - c.s); }
      n.f = f; delete n.dead; delete n.tie;   // a typed fret is a new note, not a tied one
    });
    st.digit = { t: now, i: st.cur.i, s: st.cur.s };
  }
  function move(di, ds) {
    st.digit = null;
    if (di) {
      const f = flat(), cb = f[st.cur.i], fl0 = di > 0 && fillOf()[cb.bar];
      // → on the last beat of a short bar: add a rest (same length, or the longest that still fits) before leaving the bar
      if (fl0 && !fl0.pickup && (!f[st.cur.i + 1] || f[st.cur.i + 1].bar !== cb.bar) && fl0.need - fl0.have > 1e-6) {
        const left = fl0.need - fl0.have, b0 = cb.beat;
        let nb = Object.assign(T.mkBeat(b0.dur), { dot: b0.dot, tup: b0.tup });
        if (T.beatLen(nb) > left + 1e-6) { const d = [1, 2, 4, 8, 16, 32, 64].find(x => 4 / x <= left + 1e-6); nb = d && T.mkBeat(d); }
        if (nb) { change(() => { vc().bars[cb.bar].beats.push(nb); }); st.cur.i++; render(); return; }
      }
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
    dead: () => st.anchor != null ? change(() => { const ms = selBeats().flatMap(b => b.notes), off = ms.every(m => m.dead); ms.forEach(m => { m.dead = !off; }); }) : change(() => { const b = curBeat().beat; let n = b.notes.find(x => x.s === st.cur.s); if (!n) { n = { s: st.cur.s, f: 0 }; b.notes.push(n); b.notes.sort((a, c) => a.s - c.s); } n.dead = !n.dead; }),
    rest: () => change(() => selBeats().forEach(b => { b.notes = []; })),
    dot: () => { const on = curBeat().beat.dot !== 1; change(() => selBeats().forEach(b => { b.dot = on ? 1 : 0; if (on) b.tup = 0; })); },
    ddot: () => { const on = curBeat().beat.dot !== 2; change(() => selBeats().forEach(b => { b.dot = on ? 2 : 0; if (on) b.tup = 0; })); },
    tup: () => setTup(curBeat().beat.tup ? 0 : st.lastTup || 3),
    dyn: () => { const b0 = curBeat().beat, d = b0.dyn ? '' : st.lastDyn || 'mf'; change(() => { const b = curBeat().beat; if (d) b.dyn = d; else delete b.dyn; }); },
    trem: () => setBeat('trem', curBeat().beat.trem ? 0 : st.lastTrem || 16),
    wb: () => setBeat('wb', curBeat().beat.wb ? 0 : { amt: st.lastWb || -1 }),
    grace: () => {
      const n = noteAt(); if (!n || n.dead) return toast('ใส่ตัวเลขที่สายนี้ก่อน');
      if (n.grace) return change(() => { delete noteAt().grace; });
      const f = askFret('เฟรตของโน้ตประดับ (เล่นก่อนจังหวะ)', Math.max(0, n.f - 2)); if (f == null) return;
      st.sub = 'grace'; change(() => { noteAt().grace = { f }; });
    },
    graceF: () => { const n = noteAt(); if (!n || !n.grace) return; const f = askFret('เฟรตของโน้ตประดับ', n.grace.f); if (f != null) change(() => { noteAt().grace.f = f; }); },
    trill: () => {
      const n = noteAt(); if (!n || n.dead) return toast('ใส่ตัวเลขที่สายนี้ก่อน');
      if (n.trill != null) return change(() => { delete noteAt().trill; });
      const f = askFret('Trill สลับกับเฟรตที่', n.f + 2); if (f != null) change(() => { noteAt().trill = f; });
    },
    tempo: () => {
      const { bi } = locate(st.cur.i), bar = meta(bi), v = prompt('Tempo ที่ห้อง ' + (bi + 1) + ' (BPM · เว้นว่าง = เอาออก)', bar.tempo || ''); if (v == null) return;
      const n = parseInt(v, 10); if (v.trim() && !(n >= 20 && n <= 400)) return alert('ใส่ตัวเลข 20–400');
      change(() => { if (v.trim()) bar.tempo = n; else delete bar.tempo; });
    },
    pickup: () => change(() => { const b0 = st.block.bars[0]; if (b0.pickup) delete b0.pickup; else b0.pickup = true; }),
    mrest: () => change(() => { if (st.block.mrest) delete st.block.mrest; else st.block.mrest = true; }),
    dbl: () => change(() => { const bar = meta(locate(st.cur.i).bi); if (bar.dbl) delete bar.dbl; else bar.dbl = true; }),
    mark: () => {
      const { bi } = locate(st.cur.i), bar = meta(bi), v = prompt('ป้ายท่อนที่ห้อง ' + (bi + 1) + ' (เช่น Intro, Solo · เว้นว่าง = เอาออก)', bar.mark || ''); if (v == null) return;
      change(() => { if (v.trim()) bar.mark = v.trim().slice(0, 40); else delete bar.mark; });
    },
    text: () => {
      const v = prompt('ข้อความบนแทปที่บีทนี้ (เว้นว่าง = เอาออก)', curBeat().beat.text || ''); if (v == null) return;
      change(() => { const b = curBeat().beat; if (v.trim()) b.text = v.trim().slice(0, 60); else delete b.text; });
    },
    chord: () => {
      const c = curBeat().beat.chord, name = prompt('ชื่อคอร์ด (เช่น Am7 · เว้นว่าง = เอาออก)', c ? c.name : ''); if (name == null) return;
      if (!name.trim()) return change(() => { delete curBeat().beat.chord; });
      const cur = c && c.frets ? c.frets.slice().reverse().map(f => (f < 0 ? 'x' : f)).join(' ') : '';
      const fv = prompt('ตำแหน่งนิ้ว สาย 6 → 1 (เช่น x 0 2 2 1 0 · เว้นว่าง = ไม่แสดงไดอะแกรม)', cur); if (fv == null) return;
      const parts = fv.trim() ? (/\s|,/.test(fv.trim()) ? fv.trim().split(/[\s,]+/) : fv.trim().split('')) : [];
      if (parts.length && (parts.length !== 6 || parts.some(x => !/^(x|X|-|\d{1,2})$/.test(x)))) return alert('ใส่ 6 ค่า สาย 6 → 1 เช่น x02210 หรือ x 0 2 2 1 0');
      change(() => { const b = curBeat().beat; b.chord = { name: name.trim().slice(0, 16) }; if (parts.length) b.chord.frets = parts.map(x => (/\d/.test(x) ? +x : -1)).reverse(); });
    },
    strup: () => moveString(-1), strdn: () => moveString(1),
    semup: () => shiftPitch(1), semdn: () => shiftPitch(-1), octup: () => shiftPitch(12), octdn: () => shiftPitch(-12),
    delnote: () => (st.anchor != null ? ACT.clear() : ACT.del()),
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
    play: () => {
      if (st.playing) return playStop();
      const P = root.FFTabPlay, pr = playPrefs(); st.playing = true; $('#te-play').classList.add('on');
      P.play(st.block, { tuning: st.opts.tuning, time: st.opts.time, tempo: st.opts.tempo, capo: st.opts.capo, sound: pr.sound, metro: pr.metro, voice: st.v, from: curBeat().beat.id,
        onBeat: id => { if (!st) return; const i = flat().findIndex(x => x.beat.id === id); if (i >= 0) { st.cur.i = i; st.anchor = null; render(); scrollCur(); } },
        onEnd: playStop }).catch(e => { playStop(); toast(e.message || 'เล่นเสียงไม่ได้'); });
    },
    metro: () => { const pr = playPrefs(); pr.metro = !pr.metro; playPrefs(pr); $('#te-metro').classList.toggle('on', pr.metro); if (st.playing) { playStop(); ACT.play(); } },
    selmode: () => { st.anchor = st.anchor == null ? st.cur.i : null; st.sticky = st.anchor != null; render(); },
    phrase: () => {   // ⌘G like "group": the selection plus every phrase it touches becomes one phrase; same range again = nothing
      const r = selRange(); if (!r) return toast('คลุมช่วงก่อน แล้วค่อยรวมเป็นวลี');
      const f = flat(), o = vc(), ix = new Map(f.map((x, i) => [x.beat.id, i])); let a = r[0], b = r[1];
      const hit = (o.phrases || []).filter(p => ix.get(p.a) <= b && ix.get(p.b) >= a);
      hit.forEach(p => { a = Math.min(a, ix.get(p.a)); b = Math.max(b, ix.get(p.b)); });
      if (hit.length === 1 && ix.get(hit[0].a) === a && ix.get(hit[0].b) === b) return;
      change(() => { o.phrases = o.phrases.filter(p => !hit.includes(p)).concat({ a: f[a].beat.id, b: f[b].beat.id }); });
    },
    unphrase: () => {
      const f = flat(), o = vc(), ix = new Map(f.map((x, i) => [x.beat.id, i])), r = selRange() || [st.cur.i, st.cur.i];
      const hit = (o.phrases || []).filter(p => ix.get(p.a) <= r[1] && ix.get(p.b) >= r[0]);
      if (hit.length) change(() => { o.phrases = o.phrases.filter(p => !hit.includes(p)); });
    },
    harm: () => change(() => { st.block.harm = { bars: [], phrases: [] }; T.syncHarm(st.block, st.opts.time); setVoice(1, 1); }),
    harmdel: () => { if (confirm('ลบไลน์ประสานทั้งหมดของแทปนี้?')) change(() => { delete st.block.harm; st.v = 0; }); },
    harmcopy: () => {   // main line → harmony line, a starting point to edit
      if (!confirm('แทนที่ไลน์ประสานด้วยโน้ตของไลน์หลัก?')) return;
      const H = st.block.harm;
      change(() => { st.block.bars.forEach((b, i) => { H.bars[i] = { ts: null, beats: b.beats.map(fresh) }; }); H.phrases = []; });
    },
    bend: () => { st.sub = st.sub === 'bend' ? null : 'bend'; render(); },
    addbarB: () => {   // empty bar before this one
      const { bi } = locate(st.cur.i), [nu, de] = T.barSigs(st.block, st.opts.time)[bi], d = curBeat().beat.dur;
      const cnt = Math.max(1, Math.round(nu * 4 / de / T.beatLen(T.mkBeat(d))));
      change(() => { vc().bars.splice(bi, 0, { ts: null, beats: Array.from({ length: cnt }, () => T.mkBeat(d)) }); insOther(bi, 1); st.anchor = null; st.cur.i = flat().findIndex(x => x.bar === bi); });
    },
    durL: () => stepDur(1), durS: () => stepDur(-1),
    kbhide: () => setKb(true), kbshow: () => setKb(false),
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
        else vc().bars.forEach(b => b.beats.forEach(x => { if (ids.has(x.id)) toRest(x); }));   // beats → rests of the same length, the bar keeps its time
        st.anchor = null; st.cur.i = r0;
      });
    },
    paste: () => { if (!clip) return; const r = selRange(); if (r || !curBeat().beat.notes.length) replaceClip(clip, r || [st.cur.i, st.cur.i]); else insertClip(clip); },
    dup: () => { const c = grab(), r = selRange(); if (r) st.cur.i = r[1]; insertClip(c); },
    selall: () => { st.anchor = 0; st.cur.i = flat().length - 1; render(); },
    keys: () => { $('#te-keys').classList.toggle('hide'); },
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
  const toRest = b => { Object.keys(b).forEach(k => { if (!['id', 'dur', 'dot', 'tup'].includes(k)) delete b[k]; }); b.notes = []; };
  /** paste over the covered beats (or the rest under the cursor): they go, the clipboard takes their place */
  function replaceClip(c, [i0, i1]) {
    const sf = flat().slice(i0, i1 + 1), a = sf[0], z = sf[sf.length - 1];
    const whole = a.k === 0 && z.k === vc().bars[z.bar].beats.length - 1;
    change(() => {
      if (c.bars && whole) {   // whole bars over whole bars: this line's bars swap, the other line keeps its own
        const n = z.bar - a.bar + 1, nb = c.bars.map(b => Object.assign(T.clone(b), { beats: b.beats.map(fresh) }));
        if (st.v) nb.forEach(b => { b.ts = null; delete b.rs; delete b.re; delete b.alt; });
        vc().bars.splice(a.bar, n, ...nb);
        if (nb.length > n) insOther(a.bar + n, nb.length - n);
        else if (nb.length < n) others().forEach(o => o.bars.splice(a.bar + nb.length, n - nb.length));
        st.cur.i = flat().findIndex(x => x.bar === a.bar);
      } else {
        const ids = new Set(sf.map(x => x.beat.id)), nb = (c.bars ? c.bars.flatMap(b => b.beats) : c.beats).map(fresh);
        vc().bars.forEach(b => { b.beats = b.beats.filter(x => !ids.has(x.id)); });
        vc().bars[a.bar].beats.splice(a.k, 0, ...nb);
        st.cur.i = flat().findIndex(x => x.beat.id === nb[0].id);
      }
      st.anchor = null;
    });
  }
  /** option + ↑/↓: same pitch on the neighbouring string */
  /** ⌥↑ ⌥↓: notes to the next string, same pitch. Selected beats move as one shape each (a chord keeps its strings together;
      a beat that can't — edge string, fret out of 0–24 — stays). Notes linked to them by H/P, slide or tie come along
      along the whole chain, each one on its own where it can (a link that can't follow just breaks). */
  function moveString(ds) {
    const sel = st.anchor != null, tu = st.opts.tuning, base = noteAt();
    if (!sel) {
      if (!base) return toast('ไม่มีโน้ตที่สายนี้');
      const ns = base.s + ds; if (ns < 1 || ns > 6) return;
      const f = base.f + T.openPitch(tu, base.s) - T.openPitch(tu, ns);
      if (!base.dead && (f < 0 || f > 24)) return toast('สาย ' + ns + ' เล่นเสียงนี้ไม่ได้');
      if (curBeat().beat.notes.some(x => x.s === ns)) return toast('สาย ' + ns + ' มีโน้ตอยู่แล้ว');
    }
    let kept = 0, broke = 0;
    change(() => {
      const f = flat(), at = new Map(); f.forEach((x, i) => x.beat.notes.forEach(n => at.set(n, i)));
      const nextOn = (i, s) => { for (let j = i + 1; j < f.length && j < i + 9; j++) { const n = f[j].beat.notes.find(x => x.s === s); if (n) return n; } return null; };
      const prevOn = (i, s) => { for (let j = i - 1; j >= 0 && j > i - 9; j--) { const n = f[j].beat.notes.find(x => x.s === s); if (n) return n; } return null; };
      const beatOf = n => f[at.get(n)].beat;
      const mine = sel ? selBeats().flatMap(b => b.notes) : [noteAt()];
      // linked chain: n → next note on its string (n has H/P or slide), next tied → back to n
      const group = new Set(mine), todo = mine.slice();
      while (todo.length) {
        const n = todo.pop(), i = at.get(n), nx = nextOn(i, n.s), pv = prevOn(i, n.s);
        [(n.hp || n.sl) && nx, nx && nx.tie && nx, n.tie && pv, pv && (pv.hp || pv.sl) && pv].forEach(m => { if (m && !group.has(m)) { group.add(m); todo.push(m); } });
      }
      const to = n => ({ s: n.s + ds, f: n.dead ? n.f : n.f + T.openPitch(tu, n.s) - T.openPitch(tu, n.s + ds) });
      const okTo = t => t.s >= 1 && t.s <= 6 && t.f >= 0 && t.f <= 24;
      const moving = new Set();
      if (sel) selBeats().forEach(b => { if (!b.notes.length) return; if (b.notes.every(n => okTo(to(n)))) b.notes.forEach(n => moving.add(n)); else kept++; });
      else moving.add(mine[0]);
      const extra = [...group].filter(n => !mine.includes(n));
      extra.forEach(n => { if (okTo(to(n))) moving.add(n); });
      // a note can't land on a string that keeps a note which isn't moving; drop such moves until nothing changes
      for (let again = true; again;) {
        again = false;
        moving.forEach(n => { const b = beatOf(n), t = to(n); if (b.notes.some(x => x !== n && x.s === t.s && !moving.has(x))) { moving.delete(n); again = true; if (mine.includes(n) && sel) { b.notes.forEach(x => moving.delete(x)); kept++; } } });
      }
      broke = extra.filter(n => !moving.has(n)).length;
      const ts = new Map([...moving].map(n => [n, to(n)]));
      ts.forEach((t, n) => { n.s = t.s; n.f = t.f; });
      new Set([...moving].map(beatOf)).forEach(b => b.notes.sort((a, c) => a.s - c.s));
      if (moving.size) st.cur.s = Math.max(1, Math.min(6, st.cur.s + ds));
    });
    const msg = [kept && kept + ' บีทย้ายสายไม่ได้ คงไว้ที่เดิม', broke && broke + ' โน้ตที่เชื่อมอยู่ย้ายตามไม่ได้'].filter(Boolean).join(' · ');
    if (msg) toast(msg);
  }
  /** notes a note tool works on: every note in the selection (not muted ones), else the note under the cursor */
  /** tie on an empty spot: back over rests to the last note on this string, and every rest between becomes that note tied */
  function tieBack() {
    const f = flat(), s = st.cur.s; let j = st.cur.i - 1;
    while (j >= 0 && !f[j].beat.notes.length) j--;
    const src = j >= 0 && f[j].beat.notes.find(n => n.s === s && !n.dead);
    if (!src) return toast('ไม่มีโน้ตก่อนหน้าให้ Tie');
    change(() => { for (let i = j + 1; i <= st.cur.i; i++) { const bt = f[i].beat; bt.notes.push({ s, f: src.f, tie: true, ...(src.hue ? { hue: src.hue } : {}) }); bt.notes.sort((a, c) => a.s - c.s); } });
  }
  function tgtNotes() { return st.anchor != null ? selBeats().flatMap(b => b.notes.filter(n => !n.dead)) : [noteAt()].filter(Boolean); }
  /** selected beats' notes up / down by n semitones on the same strings (out of 0–24 is kept and shown orange, to fix by hand) */
  function shiftPitch(n) {
    const notes = selBeats().flatMap(b => b.notes.filter(x => !x.dead));
    if (!notes.length) return toast('ไม่มีโน้ตให้ย้าย');
    if (notes.some(x => x.f + n < 0 || x.f + n > 24)) toast('โน้ตสีส้มเกินคอกีตาร์ (เฟรต 0–24) ย้ายตำแหน่งใหม่ด้วย');
    change(() => selBeats().forEach(b => b.notes.forEach(x => { if (x.dead) return; x.f += n; if (x.grace) x.grace.f = Math.max(0, x.grace.f + n); if (x.trill != null) x.trill = Math.max(0, x.trill + n); })));
  }
  function askFret(q, def) {
    const v = prompt(q, def); if (v == null || !v.trim()) return null;
    const f = parseInt(v, 10); if (!(f >= 0 && f <= 24)) { alert('ใส่เฟรต 0–24'); return null; }
    return f;
  }
  function setTup(n) { if (n) st.lastTup = n; change(() => selBeats().forEach(b => { b.tup = n; if (n) b.dot = 0; })); }
  /** beat value on every selected beat (0 / '' = remove) */
  function setBeat(k, v) { change(() => selBeats().forEach(b => { if (v) b[k] = T.clone(v); else delete b[k]; })); }
  function jumpBar(d) {
    const f = flat(), c = f[st.cur.i], b = (d < 0 && c.k > 0) || d === 0 ? c.bar : c.bar + d;   // ⌘← goes to the start of this bar first
    if (b < 0 || b >= vc().bars.length) return;
    st.cur.i = f.findIndex(x => x.bar === b); st.anchor = null; st.digit = null; render();
  }
  /** first (end 0) or last (end 1) flat index of bar b */
  function barEdge(b, end) { const f = flat(); let i = -1; f.forEach((x, j) => { if (x.bar === b && (end || i < 0)) i = j; }); return i; }
  function selDone() { st.sticky = false; st.digit = null; render(); }
  /** ⌘⇧→ / ⌘⇧←: select this whole bar; pressed again, add the next / previous bar */
  function selBars(d) {
    const f = flat(), r = selRange() || [st.cur.i, st.cur.i];
    let a = f[r[0]].bar, z = f[r[1]].bar;
    if (st.anchor != null && r[0] === barEdge(a, 0) && r[1] === barEdge(z, 1)) { if (d > 0 && z + 1 < vc().bars.length) z++; else if (d < 0 && a > 0) a--; }
    if (d > 0) { st.anchor = barEdge(a, 0); st.cur.i = barEdge(z, 1); } else { st.anchor = barEdge(z, 1); st.cur.i = barEdge(a, 0); }
    selDone();
  }
  /** ⌫: note → removed; empty beat (rest) → beat removed. Selected: notes cleared first, then the beats */
  function backspace() {
    if (st.anchor != null) {
      const sb = selBeats();
      if (sb.every(b => !b.notes.length)) ACT.delbeat(); else change(() => sb.forEach(b => { b.notes = []; }));
      return;
    }
    const b = curBeat().beat;
    if (!b.notes.length) ACT.delbeat(); else if (noteAt()) ACT.del();
  }
  /** iPad keyboard: hidden by its button or by any key from a hardware keyboard */
  let kbOff = false;
  function setKb(off) { kbOff = off; $('#te-pad').classList.toggle('kb-off', off); $('.te-kbshow').hidden = !off; }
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
    $('#te-text').classList.toggle('hide', m !== 'text'); $('#te-pad').classList.toggle('hide', m === 'text'); $('#te-body').classList.toggle('hide', m === 'text'); $('#te-pal').classList.toggle('hide', m === 'text'); closePal();
    if (m === 'grid') render(); else setTimeout(() => $('#te-ta').focus(), 30);
  }

  function onClick(e) {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.temode) return setMode(t.dataset.temode);
    if (t.dataset.teline) { const [li, d] = t.dataset.teline.split(':').map(Number), nl = V.shiftLine(st.block, li, d); if (nl) change(() => { st.block.lines = nl; }); return; }
    if (t.dataset.te && ACT[t.dataset.te]) return ACT[t.dataset.te]();
    if (t.dataset.num != null) return typeDigit(+t.dataset.num);
    if (t.dataset.dur) { const d = +t.dataset.dur; return change(() => selBeats().forEach(b => { b.dur = d; })); }
    if (t.dataset.sub) { st.sub = st.sub === t.dataset.sub ? null : t.dataset.sub; return render(); }
    if (t.dataset.tehue != null) {
      const k = t.dataset.tehue; if (!tgtNotes().length) return toast(st.anchor != null ? 'ช่วงที่คลุมไม่มีโน้ต' : 'ไม่มีโน้ตที่เคอร์เซอร์');
      return change(() => tgtNotes().forEach(n => { if (k) n.hue = k; else delete n.hue; }));
    }
    if (t.dataset.nt === 'tie' && st.anchor == null && !noteAt()) return tieBack();
    if (t.dataset.nt) {
      const [k, v] = tv(t.dataset.nt); if (!tgtNotes().length) return toast(st.anchor != null ? 'ช่วงที่คลุมไม่มีโน้ต' : 'ใส่ตัวเลขที่สายนี้ก่อน');
      return change(() => { const ms = tgtNotes(), off = ms.every(m => m[k] === v); ms.forEach(m => { if (off) delete m[k]; else m[k] = v; if (k === 'hp' && m.hp) delete m.sl; if (k === 'sl' && m.sl) delete m.hp; }); });
    }
    if (t.dataset.bt) { const [k, v] = tv(t.dataset.bt), off = curBeat().beat[k] === v; return change(() => selBeats().forEach(b => { if (off) delete b[k]; else b[k] = v; })); }
    if (t.dataset.tupv != null) return setTup(+t.dataset.tupv);
    if (t.dataset.dynv != null) { const d = t.dataset.dynv; if (d) st.lastDyn = d; return change(() => { const b = curBeat().beat; if (d) b.dyn = d; else delete b.dyn; }); }
    if (t.dataset.tremv != null) { const d = +t.dataset.tremv; if (d) st.lastTrem = d; return setBeat('trem', d); }
    if (t.dataset.wbv != null) { const a = +t.dataset.wbv, w = curBeat().beat.wb; if (a) st.lastWb = a; return setBeat('wb', a ? { amt: a, ...(w && w.dip ? { dip: true } : {}) } : 0); }
    if (t.dataset.wbdip != null) { const w = curBeat().beat.wb || { amt: st.lastWb || -1 }; return setBeat('wb', w.dip ? { amt: w.amt } : { amt: w.amt, dip: true }); }
    if (t.dataset.gl != null) { const l = t.dataset.gl; return change(() => { const n = noteAt(); if (!n || !n.grace) return; if (l === 'x') delete n.grace; else if (l) n.grace.l = l; else delete n.grace.l; }); }
    if (t.dataset.bamt != null) { const a = +t.dataset.bamt; return change(() => tgtNotes().forEach(n => { if (!a) delete n.bend; else n.bend = { amt: a, type: (n.bend && n.bend.type) || 'b' }; })); }
    if (t.dataset.btype) { const ty = t.dataset.btype; return change(() => tgtNotes().forEach(n => { n.bend = { amt: (n.bend && n.bend.amt) || 1, type: ty }; })); }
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
    }
    tt = null; drag = null;
  }
  function onKey(e) {   // a plain ←/→ ends a ⇧ selection; one started with the คลุมช่วง button stays (st.sticky)
    if (!st || $('#te').hidden || /textarea|input/i.test(e.target.tagName)) return;
    if (!kbOff && document.documentElement.classList.contains('touch')) setKb(true);
    const mod = e.metaKey || e.ctrlKey, k = e.key, kl = k.length === 1 ? k.toLowerCase() : k;
    const tech = name => $(`#te-pal [data-nt="${name}"],#te-pal [data-bt="${name}"]`).click();
    if (mod) {
      const plus = k === '+' || k === '=', minus = k === '-' || k === '_';
      if (kl === 'z') e.shiftKey ? ACT.redo() : ACT.undo();
      else if (kl === 'c') ACT.copy(); else if (kl === 'x') ACT.cut(); else if (kl === 'v') ACT.paste();
      else if (kl === 'a') ACT.selall(); else if (kl === 'd') ACT.dup();
      else if (kl === 'g') e.shiftKey ? ACT.unphrase() : ACT.phrase();
      else if (kl === 'r' && !e.shiftKey) ACT.mrest();   // instead of reloading the page
      // Guitar Pro: ⌃+ insert beat, ⌘− delete beats, ⌘+ insert bar, ⌃− delete bar
      else if (plus) e.ctrlKey && !e.metaKey ? ACT.ins() : ACT.addbar();
      else if (minus) e.ctrlKey && !e.metaKey ? ACT.delbar() : ACT.delbeat();
      else if (k === 'Enter') ACT.addbar();
      else if (k === 'Backspace' || k === 'Delete') ACT.delbar();
      else if (e.shiftKey && (k === 'ArrowLeft' || k === 'ArrowRight')) selBars(k === 'ArrowLeft' ? -1 : 1);
      else if (e.shiftKey && k === 'ArrowUp') { st.anchor = 0; st.cur.i = barEdge(curBeat().bar, 1); selDone(); }
      else if (e.shiftKey && k === 'ArrowDown') { st.anchor = flat().length - 1; st.cur.i = barEdge(curBeat().bar, 0); selDone(); }
      else if (k === 'ArrowLeft') jumpBar(-1); else if (k === 'ArrowRight') jumpBar(1);
      else if (k === 'ArrowUp' || k === 'ArrowDown') {   // ⌘↑ top string, again = first beat · ⌘↓ bottom string, again = last beat
        const up = k === 'ArrowUp', edge = up ? 1 : 6;
        if (st.cur.s !== edge) st.cur.s = edge; else st.cur.i = up ? 0 : flat().length - 1;
        st.anchor = null; st.digit = null; render();
      }
      else if (k === 'Home') { st.cur.i = 0; st.anchor = null; render(); }
      else return;
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (/^[0-9]$/.test(k)) { typeDigit(+k); }
    else if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown')) moveString(k === 'ArrowUp' ? -1 : 1);
    else if (k === ' ') { if (st.anchor != null && !st.sticky) st.anchor = null; move(1, 0); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { if (e.shiftKey && st.anchor == null) { st.anchor = st.cur.i; st.sticky = false; } else if (!e.shiftKey && st.anchor != null && !st.sticky) st.anchor = null; move(k === 'ArrowLeft' ? -1 : 1, 0); }
    else if (e.shiftKey && (k === 'ArrowUp' || k === 'ArrowDown')) { st.anchor = st.cur.i; selDone(); }   // ⇧↑ ⇧↓ = the whole beat
    else if (k === 'ArrowUp') move(0, -1); else if (k === 'ArrowDown') move(0, 1);
    else if (k === 'Backspace' || k === 'Delete') backspace();
    else if (kl === 'x') ACT.dead();
    // Guitar Pro keys: + shorter, − longer
    else if (k === '+' || k === '=') stepDur(-1); else if (k === '-' || k === '_') stepDur(1);
    else if (k === '.' || k === '>') ACT.dot(); else if (k === '/') ACT.tup(); else if (kl === 'r') ACT.rest();
    else if (e.shiftKey && /^[ASVY]$/.test(k)) tech({ A: 'acc=2', S: 'sl=l', V: 'vib=w', Y: 'harm=a' }[k]);
    else if (kl === 'a') tech('acc=1'); else if (kl === 'k') tech('stac'); else if (kl === 'f') tech('ferm');
    else if (kl === 'd') tech('stroke=d'); else if (kl === 'u') tech('stroke=u');
    else if (kl === 'g') ACT.grace(); else if (kl === 'e') ACT.trill(); else if (kl === 'q') ACT.trem(); else if (kl === 'w') ACT.wb();
    else if (kl === 'h') tech('hp'); else if (kl === 's') tech('sl'); else if (kl === 'v') tech('vib'); else if (kl === 'o') tech('ghost');
    else if (kl === 'y') tech('harm'); else if (kl === 't') tech('tap'); else if (kl === 'l') tech('tie');
    else if (kl === 'p') tech('pm'); else if (kl === 'i') tech('ring'); else if (kl === 'b') { openFly('bend'); ACT.bend(); }
    else if (k === '[' || k === '{') ACT.rs(); else if (k === ']') ACT.re(); else if (k === '\\') ACT.split();
    else if (k === 'Home') jumpBar(0); else if (k === 'End') { st.cur.i = flat().findIndex(x => x.bar === vc().bars.length - 1); st.anchor = null; render(); }
    else if (k === 'Escape') { if (fly) closePal(); else if (st.anchor != null) { st.anchor = null; render(); } else close(false); }
    else if (k === 'Enter') ACT.play();
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  const toast = m => (root.FFToast ? root.FFToast(m) : alert(m));
  /* ---------- tool rail fly-outs ---------- */
  let fly = null;
  function openFly(id) {
    closePal();
    const btn = $(`#te-pal [data-grp="${id}"]`), r = btn.getBoundingClientRect(); fly = $(`#te-pal [data-fly="${id}"]`);
    fly.hidden = false; btn.classList.add('open'); render();
    fly.style.left = r.right + 8 + 'px'; fly.style.top = Math.max(8, Math.min(r.top, innerHeight - fly.offsetHeight - 8)) + 'px';
  }
  function closePal() { if (!fly) return; fly.hidden = true; $('#te-pal .te-rb.open') && $('#te-pal .te-rb.open').classList.remove('open'); fly = null; if (st && st.sub) { st.sub = null; render(); } }

  function open(block, opts = {}) {
    build();
    st = { block: T.clone(block), v: 0, cur: { i: 0, s: 3 }, anchor: null, undo: [], redo: [], opts, digit: null };
    fixup();
    const at = opts.at;   // { id, v, s }: the beat tapped on the song page
    if (at) { if (at.v && st.block.harm) st.v = 1; const i = flat().findIndex(x => x.beat.id === at.id); if (i >= 0) st.cur.i = i; st.cur.s = at.s; }
    $('.te-title').textContent = opts.title || 'แก้ไขแทป';
    const pr = playPrefs(); $('#te-sound').value = pr.sound; $('#te-metro').classList.toggle('on', !!pr.metro);
    $('#te-sound').onchange = e => { playPrefs(Object.assign(playPrefs(), { sound: e.target.value })); if (st.playing) { playStop(); ACT.play(); } };

    $('#te').hidden = false; document.body.classList.add('te-open');
    setMode(opts.text ? 'text' : 'grid');
  }
  function close(ok) {
    if (!st) return;
    if (!ok && st.undo.length && !confirm('ยกเลิกการแก้ไขแทปนี้?')) return;
    playStop(); closePal(); $('#te').hidden = true; document.body.classList.remove('te-open');
    const s = st; st = null;
    if (ok && s.opts.onDone) s.opts.onDone(s.block);
  }
  window.addEventListener('resize', () => { if (st && !$('#te').hidden) render(); });
  root.FFTabEditor = { open, isOpen: () => !!st };
})(window);
