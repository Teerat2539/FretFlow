/* FretFlow — tab playback for the tab editor: guitar samples (vendor/sounds, FluidR3_GM, CC BY 3.0) + metronome.
   FFTabPlay.play(block, { tuning, time, tempo, capo, sound, metro, voice, from: beatId, onBeat(beatId), onEnd() }), stop()
   shortcut: plays straight through (repeats / endings are not expanded) — expand them if people play whole songs here. */
(function (root) {
  'use strict';
  const T = root.FFTab;
  const SOUNDS = { clean: 'electric_guitar_clean', steel: 'acoustic_guitar_steel', nylon: 'acoustic_guitar_nylon', drive: 'overdriven_guitar' };
  const DYN = { ppp: .3, pp: .4, p: .55, mp: .7, mf: .8, f: .9, ff: 1, fff: 1.1 };
  let ctx = null, bank = {}, live = [], timer = 0, run = 0;

  function audio() {
    if (!ctx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* older Safari */ }   // play with the iPhone silent switch on
      ctx = new (root.AudioContext || root.webkitAudioContext)();
    }
    if (ctx.state !== 'running') ctx.resume();
    return ctx;
  }
  /** samples of one sound: { midi: AudioBuffer } every second semitone */
  function load(sound) {
    const name = SOUNDS[sound] || SOUNDS.clean;
    return bank[name] || (bank[name] = fetch('vendor/sounds/' + name + '.json').then(r => { if (!r.ok) throw new Error('โหลดเสียงไม่ได้'); return r.json(); })
      .then(j => Promise.all(Object.keys(j).map(m => {
        const bin = atob(j[m]), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return ctx.decodeAudioData(u.buffer).then(b => [+m, b]);
      }))).then(list => new Map(list)).catch(e => { delete bank[name]; throw e; }));
  }
  /** pitch of a note in MIDI (harmonics sound above the open string) */
  function pitchOf(n, tuning, capo) {
    const open = T.openPitch(tuning, n.s) + capo;
    if (n.harm === 'a') return open + n.f + 12;
    if (n.harm) return open + ({ 12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28, 3: 31 }[n.f] || n.f + 12);
    return open + n.f;
  }

  /** every note to play: { t, d, m, g, s, bend?, wb?, vib?, sl?, pm? } plus beat times for the cursor */
  function events(block, o) {
    const sigs = T.barSigs(block, o.time), q0 = 60 / (+o.tempo > 0 ? +o.tempo : 120), capo = +o.capo || 0;
    // bar start times from the main line (tempo changes at a bar hold until the next change)
    const starts = []; let t = 0, q = q0;
    block.bars.forEach((bar, i) => { if (bar.tempo) q = 60 / bar.tempo; starts.push({ t, q }); t += bar.beats.reduce((a, b) => a + T.beatLen(b), 0) * q; });
    const end = t, notes = [], beats = [];
    [block, block.harm].forEach((vb, v) => {
      if (!vb) return;
      const flat = T.flatBeats(vb), ring = {};   // ring[s] = sounding note on string s (for ties / slides / cutting)
      let off = 0, lastBar = -1, vel = .8;
      flat.forEach(({ beat: b, bar: bi }, i) => {
        if (bi !== lastBar) { off = 0; lastBar = bi; }
        const st = starts[bi] || { t: end, q: q0 }, bt = st.t + off * st.q, dur = T.beatLen(b) * st.q; off += T.beatLen(b);
        if (v === (o.voice || 0)) beats.push({ t: bt, id: b.id });
        if (b.dyn) vel = DYN[b.dyn] || vel;
        b.notes.forEach((n, k) => {
          const prev = ring[n.s];
          if (n.tie && prev && !n.dead) { prev.d = bt + dur - prev.t; if (b.ring || prev.ring) prev.d += 1.5; return; }
          if (prev && prev.t + prev.d > bt) prev.d = Math.max(.02, bt - prev.t);   // a new note on the string stops the old one
          const strum = b.brush ? (b.brush === 'd' ? 6 - n.s : n.s - 1) * .018 : 0, m = pitchOf(n, o.tuning, capo);
          let g = vel * (n.ghost ? .45 : 1) * (n.acc === 2 ? 1.5 : n.acc ? 1.25 : 1) * (prev && prev.hp ? .7 : 1);
          let d = dur;
          if (n.dead) { d = .06; g *= .5; } else if (b.pm) d = Math.min(dur, .18); else if (n.stac) d = dur / 2; else if (b.ring) d = dur + 1.5;
          if (n.grace && !n.dead) notes.push({ t: Math.max(0, bt - .07), d: .07, m: m - n.f + n.grace.f, g: g * .8 });
          const ev = { t: bt + strum, d, m, g, s: n.s, bend: n.bend, wb: b.wb, vib: n.vib, pm: b.pm, fade: b.fade, hp: n.hp, ring: b.ring };
          if ((b.trem || n.trill != null) && !n.dead) {   // tremolo picking / trill: fast repeats inside the beat
            const step = (n.trill != null ? .25 : 4 / b.trem) * st.q;
            for (let x = 0, j = 0; x < dur - 1e-3; x += step, j++) notes.push(Object.assign({}, ev, { t: bt + x, d: step, m: n.trill != null && j % 2 ? m - n.f + n.trill : m }));
            ring[n.s] = null; return;
          }
          if (n.sl && !n.dead) { const nx = flat.slice(i + 1, i + 9).find(x => x.beat.notes.some(y => y.s === n.s)); const nn = nx && nx.beat.notes.find(y => y.s === n.s); if (nn) ev.sl = (nn.f - n.f) * 100; }
          notes.push(ev); ring[n.s] = ev;
        });
      });
    });
    return { notes, beats, starts, sigs, end };
  }

  function voiceAt(buf, ev, t0, from) {
    const c = ctx, m = Math.round(ev.m), base = [...buf.keys()].reduce((a, k) => (Math.abs(k - m) < Math.abs(a - m) ? k : a));
    const src = c.createBufferSource(), gn = c.createGain(), at = t0 + ev.t - from, end = at + ev.d;
    src.buffer = buf.get(base);
    const cents = (ev.m - base) * 100, det = src.detune;
    det.setValueAtTime(cents, at);
    const bend = (amt, type, dip) => {   // amt in tones (200 cents each)
      const up = cents + amt * 200, mid = at + ev.d * .5;
      if (dip) { det.linearRampToValueAtTime(up, mid); det.linearRampToValueAtTime(cents, end); }
      else if (type === 'pb' || type === 'pbr') { det.setValueAtTime(up, at); if (type === 'pbr') { det.setValueAtTime(up, at + ev.d * .3); det.linearRampToValueAtTime(cents, mid); } }
      else { det.linearRampToValueAtTime(up, at + ev.d * (type === 'br' ? .3 : .45)); if (type === 'br') { det.setValueAtTime(up, mid); det.linearRampToValueAtTime(cents, at + ev.d * .8); } }
    };
    if (ev.bend) bend(ev.bend.amt, ev.bend.type);
    else if (ev.wb) bend(ev.wb.amt, 'b', ev.wb.dip);
    else if (ev.sl) { det.setValueAtTime(cents, at + ev.d * .6); det.linearRampToValueAtTime(cents + ev.sl, end); }
    let out = gn;
    if (ev.pm) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; gn.connect(f); out = f; }
    if (ev.vib) { const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 5.5; lg.gain.value = ev.vib === 'w' ? 60 : 25; lfo.connect(lg).connect(det); lfo.start(at + ev.d * .2); lfo.stop(end + .2); live.push(lfo); }
    const g = Math.min(1.4, ev.g) * .6;
    if (ev.fade) { gn.gain.setValueAtTime(0, at); gn.gain.linearRampToValueAtTime(g, end); } else gn.gain.setValueAtTime(g, at);
    gn.gain.setTargetAtTime(0, end, .04);
    src.connect(gn); out.connect(c.destination);
    src.start(at); src.stop(end + .3); live.push(src);
  }
  function click(t, accent) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1800 : 1200; g.gain.setValueAtTime(accent ? .35 : .22, t); g.gain.exponentialRampToValueAtTime(.001, t + .05);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + .06); live.push(o);
  }

  function stop() {
    run++; clearTimeout(timer); cancelAnimationFrame(timer);
    live.forEach(n => { try { n.stop(); } catch (e) { /* not started */ } }); live = [];
  }
  async function play(block, o) {
    stop(); const my = ++run; audio();
    const buf = await load(o.sound); if (my !== run) return;
    const E = events(block, o), b0 = E.beats.find(x => x.id === o.from), from = b0 ? b0.t : 0, t0 = ctx.currentTime + .12;
    // shortcut: schedules the whole rest of the tab at once — fine for a section's tab, stream it if tabs get very long
    E.notes.forEach(ev => { if (ev.t >= from - 1e-6) voiceAt(buf, ev, t0, from); });
    if (o.metro) E.starts.forEach((s, bi) => {
      const [nu, de] = E.sigs[bi], step = 4 / de * s.q, len = (E.starts[bi + 1] ? E.starts[bi + 1].t : E.end) - s.t;
      for (let k = 0; k * step < len - 1e-6; k++) { const tt = s.t + k * step; if (tt >= from - 1e-6) click(t0 + tt - from, k % nu === 0); }
    });
    let shown = -1;
    const tick = () => {
      if (my !== run) return;
      const now = ctx.currentTime - t0 + from;
      let k = shown; while (E.beats[k + 1] && E.beats[k + 1].t <= now + .01) k++;
      if (k !== shown && k >= 0) { shown = k; o.onBeat && o.onBeat(E.beats[k].id); }
      if (now > E.end + .3) { stop(); o.onEnd && o.onEnd(); return; }
      timer = requestAnimationFrame(tick);
    };
    tick();
  }
  root.FFTabPlay = { play, stop, SOUNDS, get playing() { return live.length > 0; }, _events: events };
})(typeof window !== 'undefined' ? window : globalThis);
