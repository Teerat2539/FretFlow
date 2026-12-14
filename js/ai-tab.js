/* FretFlow — tab from an image, read by AI (Google Gemini or Claude) with the user's own API key.
   The key stays in this browser (localStorage, same slot as the old app, so earlier keys keep working).
   FFAiTab.start(onBlock(block, info)) → dialog → pick image → shrink → ask the AI for compact JSON → FFTab.fromSimple. */
(function (root) {
  'use strict';
  const T = root.FFTab;
  const AI_KEY = 'chordpro-studio:ai';
  const DEF_MODEL = { gemini: 'gemini-flash-latest', claude: 'claude-sonnet-5-5' };
  const INFO = {
    gemini: { name: 'Google Gemini', url: 'https://aistudio.google.com/apikey', note: 'ฟรี (ไม่ต้องใช้บัตรเครดิต) แต่จำกัดจำนวนครั้งต่อนาทีและต่อวัน · Google อาจนำรูปที่ส่งไปใช้ปรับปรุงบริการในแบบฟรี' },
    claude: { name: 'Claude', url: 'https://console.anthropic.com/settings/keys', note: 'ต้องเติมเงินในบัญชีก่อน คิดตามการใช้งานจริง ประมาณ 1 บาทหรือน้อยกว่าต่อรูป · ไม่ติดโควตาฟรีรายวัน' }
  };
  const blank = () => ({ gemini: { key: '', model: '' }, claude: { key: '', model: '' } });
  let cfg = (() => { try { return Object.assign(blank(), JSON.parse(localStorage.getItem(AI_KEY) || '{}')); } catch (e) { return blank(); } })();
  const save = () => { try { localStorage.setItem(AI_KEY, JSON.stringify(cfg)); } catch (e) {} };
  // which provider to use: the last one picked here, else the first with a key
  let prov = cfg.use || (cfg.gemini.key ? 'gemini' : cfg.claude.key ? 'claude' : 'gemini');
  const toast = m => (root.FFToast ? root.FFToast(m) : alert(m));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const PROMPT = `This image is guitar tablature. It is either (a) a 6-line TAB staff with rhythm stems/beams drawn under it, or (b) a standard-notation staff with a TAB staff under it (rhythm is shown on the notation staff; the TAB staff gives strings and frets).
Transcribe EVERY bar, left to right, top system to bottom, into JSON. Output ONLY the JSON object, no explanations, no code fences.

{"rhythm":true,"time":[4,4],"tempo":78,"bars":[{"beats":[{"d":8,"n":[{"s":3,"f":5}]}]}]}

Root: "rhythm" false only if note lengths cannot be read at all (then use "d":8 everywhere). "time" = time signature at the start. "tempo" = BPM if printed (e.g. ♩ = 78), else omit.
Bar: "beats" in order. Optional "ts":[n,d] only where the time signature changes, "rs":true repeat start |:, "re":2 repeat end :| (times played).
Beat (one column of notes played together, or a rest): "d" length 1 whole, 2 half, 4 quarter, 8 eighth, 16 sixteenth, 32, 64. Optional "dot":1 (or 2), "t":3 for triplets (5, 6 … for other tuplets), "rest":true for a rest, "pm":true under P.M.
Note: "s" string 1-6 where 1 = TOP line of the TAB staff (high e) and 6 = bottom line, "f" fret number. Optional: "x":true dead note (x), "tie":true tied from the previous note (tie arc into it, or the number in parentheses after a tie), "g":true ghost note in parentheses without a tie, "h":true hammer-on / pull-off arc (H, P) to the next note on that string, "sl":true slide line to the next note, "b": bend in tones (¼ → 0.25, ½ → 0.5, full → 1, 1½ → 1.5, 2), "r":true bend and release, "pb":true pre-bend, "v":true vibrato (wavy line), "nh":true natural harmonic <12>, "gr": fret of a small grace note just before it.
Rules:
- Read the TAB numbers carefully: two-digit frets (10-24) are one number. A beat's notes share one vertical column.
- The lengths in each bar must add up to its time signature (a first pickup bar may be shorter). Count beams/flags: 1 beam = 8th, 2 = 16th, 3 = 32nd. A stem without beam/flag = quarter, a hollow head or a short stem in tab = half.
- In type (b) match each TAB column with the notation note above it to get its length; rests come from the notation staff.
- Ignore titles, watermarks, website names, chord names, fingering, lyrics and empty bars after the last note.`;

  /* ---------- image: white background, blank margins cut, longest side ≤ 2000px, JPEG ---------- */
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('เปิดรูปนี้ไม่ได้')); im.src = url; });
      const W = img.naturalWidth, H = img.naturalHeight;
      const c0 = document.createElement('canvas'); c0.width = W; c0.height = H;
      const x0 = c0.getContext('2d'); x0.fillStyle = '#fff'; x0.fillRect(0, 0, W, H); x0.drawImage(img, 0, 0);
      // crop to the inked area (A4 pages are mostly empty paper)
      const d = x0.getImageData(0, 0, W, H).data; let t = H, b = -1, l = W, r = -1;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const i = (y * W + x) * 4; if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) { if (y < t) t = y; if (y > b) b = y; if (x < l) l = x; if (x > r) r = x; } }
      if (b < 0) throw new Error('รูปนี้ว่างเปล่า');
      const pad = 16; l = Math.max(0, l - pad); t = Math.max(0, t - pad); r = Math.min(W, r + pad); b = Math.min(H, b + pad);
      const cw = r - l, ch = b - t, sc = Math.min(1, 2000 / Math.max(cw, ch));
      const cv = document.createElement('canvas'); cv.width = Math.round(cw * sc); cv.height = Math.round(ch * sc);
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(c0, l, t, cw, ch, 0, 0, cv.width, cv.height);
      return { mime: 'image/jpeg', data: cv.toDataURL('image/jpeg', 0.9).split(',')[1] };
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  /* ---------- API calls ---------- */
  async function aiFetch(url, opt) {
    const r = await fetch(url, opt);
    if (!r.ok) {
      let msg = 'HTTP ' + r.status; try { const j = await r.json(); msg = (j.error && (j.error.message || j.error.type)) || msg; } catch (e) {}
      const err = new Error(msg); err.status = r.status; err.retryAfter = +r.headers.get('retry-after') || 0; throw err;
    }
    return r.json();
  }
  const claudeHeaders = key => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' });
  async function listModels(p, key) {
    if (p === 'gemini') {
      const j = await aiFetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
      return (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/.test(m.name) && !/image|tts|embedding|audio|live/.test(m.name)).map(m => m.name.replace(/^models\//, ''));
    }
    const j = await aiFetch('https://api.anthropic.com/v1/models?limit=100', { headers: claudeHeaders(key) });
    return (j.data || []).map(m => m.id);
  }
  /* ---------- models ranked for reading tab images (best first); ones unfit for the job are left out ---------- */
  const HINT = {
    gemini: { pro: 'แม่นสูง · ช้ากว่า · โควตาฟรีน้อย', flash: 'เร็ว · แม่นพอใช้ · โควตาฟรีมากกว่า' },
    claude: { opus: 'แม่นสูง · ราคาสูงสุด', sonnet: 'แม่นดี · ราคากลาง', haiku: 'เร็ว ถูก · แม่นน้อยกว่า' }
  };
  /** id → { tier, ver, score } or null when the model can't do this job well */
  function rate(p, id) {
    const x = id.toLowerCase();
    if (p === 'gemini') {
      // no image-generation / speech / embedding / live / small or old models
      if (!/^gemini-/.test(x) || /image|tts|audio|live|embed|aqa|robotics|computer-use|lite|nano|learnlm|gemma/.test(x)) return null;
      const tier = /-pro/.test(x) ? 'pro' : /-flash/.test(x) ? 'flash' : null; if (!tier) return null;
      const latest = /-latest$/.test(x), m = /^gemini-(\d+(?:\.\d+)?)/.exec(x), ver = latest ? 99 : m ? +m[1] : 0;
      if (!latest && ver < 2.5) return null;
      const exp = /preview|exp/.test(x) ? 1 : 0;     // previews come and go: just under the stable one of the same version
      return { tier, ver, latest, score: Math.min(ver, 99) * 10 + (tier === 'pro' ? 3 : 0) - exp };   // a newer generation beats an older tier
    }
    let m = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d))?(?!\d)/.exec(x), tier, ver;
    if (m) { tier = m[1]; ver = +m[2] + (m[3] ? +m[3] / 10 : 0); }
    else if ((m = /^claude-(\d+)(?:-(\d))?-(opus|sonnet|haiku)/.exec(x))) { tier = m[3]; ver = +m[1] + (m[2] ? +m[2] / 10 : 0); }
    else return null;
    if (ver < 4) return null;                         // older generations read small fret numbers poorly
    return { tier, ver, score: ver * 10 + ({ opus: 6, sonnet: 3, haiku: -5 })[tier] - (/\d{8}$/.test(x) ? 0.1 : 0) };   // newer generation first, opus > sonnet > haiku within it
  }
  const rankModels = (p, list) => [...new Set(list)].map(id => ({ id, r: rate(p, id) })).filter(o => o.r).sort((a, b) => b.r.score - a.r.score);
  const pickDefault = (p, list) => { const r = rankModels(p, list); return r.length ? r[0].id : list[0]; };
  const dailyQuota = e => e.status === 429 && /per ?day|PerDay|daily/i.test(e.message);
  /** busy / overloaded / rate limited → wait and try again (not when the free daily quota is used up) */
  async function withRetry(fn, onWait) {
    const waits = [4, 10, 20];
    for (let k = 0; ; k++) {
      try { return await fn(); } catch (e) {
        const busy = [429, 500, 502, 503, 504, 529].includes(e.status) && !dailyQuota(e);
        if (!busy || k >= waits.length) throw e;
        const s = Math.min(60, Math.max(waits[k], e.retryAfter || 0));
        onWait(k + 1, s); await new Promise(r => setTimeout(r, s * 1000));
      }
    }
  }
  async function readImage(file, onStatus) {
    const c = cfg[prov]; if (!c.key) { const e = new Error('ยังไม่ได้ใส่ API key'); e.status = 401; throw e; }
    const model = c.model || DEF_MODEL[prov];
    onStatus('กำลังเตรียมรูป…');
    const img = await shrink(file);
    onStatus('กำลังให้ ' + INFO[prov].name + ' อ่านรูป… (อาจใช้เวลา 10–60 วินาที)');
    const call = async () => {
      if (prov === 'gemini') {
        const j = await aiFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST', headers: { 'x-goog-api-key': c.key, 'content-type': 'application/json' },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: img.mime, data: img.data } }, { text: PROMPT }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } })
        });
        const cand = (j.candidates || [])[0];
        if (!cand && j.promptFeedback && j.promptFeedback.blockReason) throw new Error('Gemini ไม่ยอมอ่านรูปนี้ (' + j.promptFeedback.blockReason + ')');
        return cand && cand.content ? cand.content.parts.map(p => p.text || '').join('') : '';
      }
      const j = await aiFetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', headers: claudeHeaders(c.key),
        body: JSON.stringify({ model, max_tokens: 16000, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } }, { type: 'text', text: PROMPT }] }] })
      });
      return (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    };
    const text = await withRetry(call, (k, s) => onStatus(`${INFO[prov].name} ไม่ว่าง กำลังรอ ${s} วินาทีแล้วลองใหม่ (ครั้งที่ ${k}/3)…`));
    const m = /\{[\s\S]*\}/.exec(text || '');
    let o = null; try { o = m && JSON.parse(m[0]); } catch (e) {}
    const r = T.fromSimple(o);
    if (!r) throw new Error('AI ไม่พบแทปในรูปนี้ หรือตอบกลับมาไม่ครบ ลองครอปรูปให้เหลือเฉพาะแทป แล้วลองใหม่');
    return r;
  }
  function errText(e) {
    if (dailyQuota(e)) return 'โควตาฟรีของ Gemini วันนี้หมดแล้ว ลองใหม่พรุ่งนี้ หรือสลับไปใช้ Claude ในตั้งค่า AI';
    if (e.status === 429) return 'ส่งรูปถี่เกินไป หรือใช้เกินโควตาของบัญชี รอสัก 1–2 นาทีแล้วลองใหม่';
    if (e.status === 401 || e.status === 403 || (e.status === 400 && /key/i.test(e.message))) return 'API key ไม่ถูกต้อง หรือไม่มีสิทธิ์ใช้งาน (ตรวจในตั้งค่า AI)';
    if (e.status === 402 || /credit|billing|balance/i.test(e.message)) return 'บัญชียังไม่มีเครดิต เติมเงินในบัญชีผู้ให้บริการก่อน';
    if (e.status === 404) return 'ไม่พบโมเดลนี้ เปิดตั้งค่า AI แล้วกด “ตรวจ key” เพื่อเลือกโมเดลใหม่';
    if (e.status === 413 || /too large|exceeds/i.test(e.message)) return 'รูปใหญ่เกินไป ลองครอปให้เหลือเฉพาะแทป';
    if ([500, 502, 503, 504, 529].includes(e.status)) return 'ผู้ให้บริการ AI ไม่ว่าง (ลองใหม่ 3 รอบแล้ว) รอสักครู่แล้วลองอีกครั้ง';
    if (e instanceof TypeError || !navigator.onLine) return 'เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ต';
    return e.message || String(e);
  }

  /* ---------- dialogs ---------- */
  function modal(html) {
    const m = document.createElement('div'); m.className = 'modal'; m.innerHTML = html; document.body.appendChild(m);
    return m;
  }
  const HOWTO = `<details class="ai-how"><summary>วิธีใช้</summary><ol>
    <li>ครอปรูปให้เหลือเฉพาะแทป ใช้ได้ 2 แบบ: แทปที่มีหางโน้ตอยู่ใต้แทป หรือโน้ตเพลง 1 บรรทัดคู่กับแทป 1 บรรทัด</li>
    <li>กด <b>เลือกรูป</b> บน iPad เลือกจากรูปภาพหรือถ่ายรูปได้เลย บนคอมเลือกไฟล์ .png .jpg .webp</li>
    <li>รอ AI อ่าน 10–60 วินาที ถ้า AI ไม่ว่าง แอปจะรอแล้วลองใหม่ให้เอง 3 ครั้ง</li>
    <li>แทปที่ได้จะเปิดในตัวแก้ไขแทป <b>ตรวจกับรูปทุกครั้ง</b> ห้องสีแดง = จังหวะไม่ครบ/เกิน แก้แล้วกด <b>เสร็จ</b> จึงจะเพิ่มเข้าเพลง</li>
    <li>ถ้าอ่านความยาวโน้ตไม่ได้ ทุกโน้ตจะเป็นเขบ็ต 1 ชั้น แล้วค่อยแก้ความยาวเอง</li></ol>
    <p class="sub">รูปจะถูกส่งไปที่ผู้ให้บริการ AI ที่เลือก ส่วน API key เก็บไว้ในเครื่องนี้เท่านั้น</p></details>`;

  /** main dialog: provider in use, pick image, settings */
  function start(onBlock) {
    const m = modal(`<div class="dlg sm"><h3>นำเข้าแทปจากรูป (AI)</h3>
      <p class="sub" id="ai-using"></p>${HOWTO}
      <div class="ai-status" id="ai-st" hidden></div>
      <div class="dlg-actions"><button class="btn" data-ai="set">ตั้งค่า AI</button><span class="sp"></span><button class="btn" data-ai="x">ยกเลิก</button><button class="btn pri" data-ai="pick">เลือกรูป</button></div></div>`);
    const using = () => { const c = cfg[prov]; m.querySelector('#ai-using').innerHTML = c.key ? `ใช้ <b>${esc(INFO[prov].name)}</b> · โมเดล ${esc(c.model || DEF_MODEL[prov])}` : '<b>ยังไม่ได้ใส่ API key</b> กด “ตั้งค่า AI” ก่อน'; };
    using();
    let busy = false;
    const st = m.querySelector('#ai-st'), status = t => { st.hidden = !t; st.textContent = t || ''; };
    m.addEventListener('click', e => {
      const b = e.target.closest('[data-ai]'); if (!b || busy) return;
      if (b.dataset.ai === 'x') return m.remove();
      if (b.dataset.ai === 'set') return settings(using);
      if (!cfg[prov].key) return settings(using);
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        busy = true; m.querySelectorAll('[data-ai]').forEach(x => { x.disabled = true; });
        try {
          const r = await readImage(f, status);
          m.remove(); onBlock(r.block, r);
          toast('อ่านได้ ' + r.block.bars.length + ' ห้อง' + (r.rhythm ? '' : ' · อ่านความยาวโน้ตไม่ได้ ใส่เป็นเขบ็ต 1 ชั้นไว้') + ' — ตรวจกับรูปก่อนกดเสร็จ');
        } catch (err) { status('✕ ' + errText(err)); }
        busy = false; m.querySelectorAll('[data-ai]').forEach(x => { x.disabled = false; });
      };
      inp.click();
    });
  }

  /** key + model per provider, with steps to get a key */
  function settings(after) {
    let p = prov, models = null;
    const m = modal(`<div class="dlg sm"><h3>ตั้งค่า AI อ่านรูป</h3>
      <div class="seg" id="ai-prov"><button data-p="gemini">Google Gemini</button><button data-p="claude">Claude</button></div>
      <p class="sub" id="ai-note"></p>
      <div class="find-grid"><label>API key</label><input class="inp" id="ai-key" type="password" autocomplete="off" spellcheck="false" placeholder="วาง API key ที่นี่">
        <label>โมเดล</label><select class="inp" id="ai-model"></select></div>
      <div class="ai-status" id="ai-msg"></div>
      <details class="ai-how"><summary>วิธีขอ API key</summary><div id="ai-steps"></div></details>
      <div class="dlg-actions"><button class="btn warn" data-s="clear">ลบ key</button><span class="sp"></span><button class="btn" data-s="test">ตรวจ key</button><button class="btn" data-s="x">ยกเลิก</button><button class="btn pri" data-s="save">บันทึก</button></div></div>`);
    const $m = s => m.querySelector(s);
    const STEPS = {
      gemini: `<ol><li>เปิด <a href="${INFO.gemini.url}" target="_blank" rel="noopener">aistudio.google.com/apikey ↗</a> แล้วล็อกอินด้วยบัญชี Google</li><li>กด <b>Create API key</b> (ถ้าถามโปรเจกต์ ให้เลือกหรือสร้างโปรเจกต์ใหม่)</li><li>กดคัดลอก key ที่ขึ้นต้นด้วย <code>AIza…</code></li><li>กลับมาที่นี่ วางในช่อง API key → กด <b>ตรวจ key</b> → <b>บันทึก</b></li></ol>`,
      claude: `<ol><li>เปิด <a href="${INFO.claude.url}" target="_blank" rel="noopener">console.anthropic.com ↗</a> แล้วล็อกอิน</li><li>เมนู <b>Billing</b> เติมเครดิตก่อน (ขั้นต่ำตามที่หน้าเว็บกำหนด)</li><li>เมนู <b>API Keys</b> → <b>Create Key</b> ตั้งชื่ออะไรก็ได้ เช่น FretFlow</li><li>คัดลอก key ที่ขึ้นต้นด้วย <code>sk-ant-…</code> (จะเห็นแค่ครั้งเดียว)</li><li>กลับมาที่นี่ วางในช่อง API key → กด <b>ตรวจ key</b> → <b>บันทึก</b></li></ol>`
    };
    function render() {
      const c = cfg[p];
      m.querySelectorAll('#ai-prov button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
      $m('#ai-note').textContent = INFO[p].note;
      $m('#ai-steps').innerHTML = STEPS[p];
      if (!models) { $m('#ai-key').value = c.key || ''; $m('#ai-msg').textContent = c.key ? 'มี key บันทึกไว้แล้ว' : ''; }
      const ranked = models ? rankModels(p, models) : [];
      const cur = (models && !ranked.some(o => o.id === c.model) ? null : c.model) || (ranked[0] && ranked[0].id) || DEF_MODEL[p];
      const rows = ranked.length ? ranked : [{ id: cur, r: rate(p, cur) }], top = Math.max(0, ...rows.filter(o => o.r && !o.r.latest).map(o => o.r.ver));
      $m('#ai-model').innerHTML = rows.map((o, i) => `<option value="${esc(o.id)}"${o.id === cur ? ' selected' : ''}>${ranked.length ? i + 1 + '. ' : ''}${esc(o.id)}${o.r ? ' — ' + HINT[p][o.r.tier] + (o.r.latest ? ' · อัปเดตเป็นรุ่นล่าสุดเอง' : o.r.ver < top ? ' · รุ่นเก่ากว่า' : '') : ''}${ranked.length && !i ? ' (แนะนำ)' : ''}</option>`).join('');
    }
    render();
    m.addEventListener('click', async e => {
      const pb = e.target.closest('[data-p]'); if (pb) { p = pb.dataset.p; models = null; return render(); }
      const b = e.target.closest('[data-s]'); if (!b) return;
      const k = b.dataset.s;
      if (k === 'x') return m.remove();
      if (k === 'clear') { if (!confirm('ลบ API key ของ ' + INFO[p].name + ' ออกจากเครื่องนี้?')) return; cfg[p] = { key: '', model: '' }; save(); models = null; return render(); }
      if (k === 'test') {
        const key = $m('#ai-key').value.trim(); if (!key) { $m('#ai-msg').textContent = 'วาง API key ก่อน'; return; }
        $m('#ai-msg').textContent = 'กำลังตรวจ key…';
        try { models = await listModels(p, key); $m('#ai-msg').textContent = `ใช้ได้ ✓ พบ ${rankModels(p, models).length} โมเดลที่เหมาะกับงานอ่านรูปแทป เรียงจากเหมาะที่สุด`; render(); $m('#ai-key').value = key; }
        catch (err) { $m('#ai-msg').textContent = '✕ ' + errText(err); }
        return;
      }
      if (k === 'save') {
        cfg[p] = { key: $m('#ai-key').value.trim(), model: $m('#ai-model').value };
        if (cfg[p].key) { prov = p; cfg.use = p; }
        save(); m.remove(); toast('บันทึกการตั้งค่า ' + INFO[p].name + ' แล้ว'); if (after) after();
      }
    });
  }
  root.FFAiTab = { start, settings, rankModels };
})(window);
