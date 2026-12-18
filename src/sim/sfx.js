/* Water sounds, made in this browser.

   Every sound is short and soft: a drop, a bite, a knock when a hunter hits
   you. No audio file is used. The sounds share the audio context of the sea
   music, but they have their own volume, so the music can be quiet while the
   water still speaks. */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class Sfx {
  constructor(music) {
    this.music = music;
    this.on = true;
    this.level = 0.8;
    this.g = null;
    this.noiseBuf = null;
    this.lastBubble = -9;
    this.lastSand = -9;
    this.singOut = null;
    this.singNodes = [];
  }

  get ctx() {
    return this.music ? this.music.ctx : null;
  }

  /* the effect bus sits beside the music, not inside it.
     It holds the volume, so a saved level is heard on the very first sound. */
  bus() {
    const ctx = this.ctx;
    if (!ctx || !this.on || this.level <= 0) return null;
    if (!this.g || this.g.context !== ctx) {
      this.g = ctx.createGain();
      this.g.gain.value = this.level * 0.9;
      this.g.connect(ctx.destination);
    }
    return this.g;
  }

  setLevel(v) {
    this.level = clamp01(v);
    if (this.g) {
      this.g.gain.setTargetAtTime(this.level * 0.9, this.ctx.currentTime, 0.05);
    }
  }

  toggle() {
    this.on = !this.on;
    return this.on;
  }

  /* ------------------------------------------------------------- small tools */
  tone(o) {
    const ctx = this.ctx;
    const bus = this.bus();
    if (!bus) return;
    const now = ctx.currentTime + (o.at || 0);
    const dur = o.dur || 0.2;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, now);
    if (o.f1 && o.f1 !== o.f0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), now + dur * 0.9);
    }
    const g = ctx.createGain();
    const peak = Math.max(0.0002, o.gain == null ? 0.1 : o.gain);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + (o.attack || 0.008));
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    let out = osc;
    if (o.cut) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.cut;
      f.Q.value = 0.6;
      out.connect(f);
      out = f;
    }
    out.connect(g).connect(bus);
    osc.start(now);
    osc.stop(now + dur + 0.05);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
      if (out !== osc) out.disconnect();
    };
  }

  /* short rounded noise: water, never a hiss */
  noise(o) {
    const ctx = this.ctx;
    const bus = this.bus();
    if (!bus) return;
    if (!this.noiseBuf) {
      const n = Math.floor(ctx.sampleRate * 1.2);
      const buf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    }
    const now = ctx.currentTime + (o.at || 0);
    const dur = o.dur || 0.4;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = o.type || 'bandpass';
    bp.frequency.setValueAtTime(o.f0 || 800, now);
    bp.frequency.exponentialRampToValueAtTime(Math.max(40, o.f1 || o.f0 || 400), now + dur);
    bp.Q.value = o.q == null ? 0.9 : o.q;
    const g = ctx.createGain();
    const peak = Math.max(0.0002, o.gain == null ? 0.1 : o.gain);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + (o.attack || 0.02));
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(bp).connect(g).connect(bus);
    src.start(now);
    src.stop(now + dur + 0.05);
    src.onended = () => {
      src.disconnect();
      bp.disconnect();
      g.disconnect();
    };
  }

  /* ------------------------------------------------------------- the sounds */
  ui() {
    this.tone({ f0: 660, f1: 880, dur: 0.07, gain: 0.05, attack: 0.006 });
  }

  /* jumping in at the start of a swim */
  splash() {
    this.noise({ f0: 1400, f1: 260, dur: 0.75, gain: 0.16, q: 0.7, attack: 0.02 });
    this.tone({ f0: 150, f1: 62, dur: 0.6, gain: 0.12, cut: 500 });
    this.tone({ f0: 520, f1: 240, dur: 0.28, gain: 0.05, at: 0.12 });
  }

  /* a small drop in the water, now and then while you swim */
  bubble() {
    const ctx = this.ctx;
    if (!ctx || !this.bus()) return;
    const now = ctx.currentTime;
    if (now - this.lastBubble < 1.5) return;
    this.lastBubble = now;
    const f = 620 + Math.random() * 520;
    this.tone({ f0: f, f1: f * 1.9, dur: 0.11, gain: 0.035, attack: 0.005 });
  }

  /* the mouth closes on food */
  bite(size = 0.4) {
    const big = Math.min(1.6, size);
    this.noise({ f0: 2200, f1: 900, dur: 0.08, gain: 0.05 * big, q: 1.1 });
    this.tone({ f0: 260 * (1.2 - big * 0.3), f1: 110, dur: 0.14, gain: 0.09 * big });
  }

  /* you grow a little */
  grow() {
    const notes = [392, 494, 587];
    notes.forEach((f, i) => this.tone({ f0: f, f1: f, dur: 0.5, gain: 0.055, at: i * 0.075, attack: 0.02 }));
  }

  /* a hunter hits you */
  hurt() {
    this.noise({ f0: 420, f1: 120, dur: 0.34, gain: 0.14, q: 0.6, type: 'lowpass' });
    this.tone({ f0: 96, f1: 46, dur: 0.42, gain: 0.14, cut: 420 });
  }

  /* you are safe in a hiding place */
  safe() {
    this.tone({ f0: 659, f1: 659, dur: 0.5, gain: 0.05, attack: 0.03 });
    this.tone({ f0: 988, f1: 988, dur: 0.62, gain: 0.04, attack: 0.05, at: 0.11 });
  }

  /* a cave has had enough of you */
  warn() {
    this.tone({ f0: 330, f1: 220, dur: 0.3, gain: 0.055, attack: 0.01 });
  }

  /* the swim is over */
  death() {
    const notes = [294, 233, 175, 147];
    notes.forEach((f, i) => {
      this.tone({ f0: f, f1: f * 0.995, dur: 1.1, gain: 0.075, at: i * 0.22, attack: 0.05, cut: 1100 });
    });
  }

  /* the light pulse: a quick riser and a soft wash, so it sounds like sonar */
  pulse() {
    this.tone({ f0: 190, f1: 940, dur: 0.55, gain: 0.06, attack: 0.02, cut: 3000 });
    this.tone({ f0: 660, f1: 1320, dur: 0.42, gain: 0.035, at: 0.05 });
    this.noise({ f0: 2400, f1: 700, dur: 0.45, gain: 0.025, q: 1.4 });
  }

  /* sand lifts under the fish */
  sand() {
    const ctx = this.ctx;
    if (!ctx) return;
    // dust comes in puffs: one hiss at a time, not a stack of them
    if (ctx.currentTime - this.lastSand < 0.5) return;
    this.lastSand = ctx.currentTime;
    this.noise({ f0: 900, f1: 340, dur: 0.32, gain: 0.03, q: 0.7, attack: 0.04 });
  }

  /* a chest comes out of the sand */
  treasure() {
    [523, 659, 784, 1046].forEach((f, i) =>
      this.tone({ f0: f, f1: f, dur: 0.8, gain: 0.06, at: i * 0.07, attack: 0.012 })
    );
  }

  /* a short chime when a mode is complete */
  win() {
    const notes = [392, 494, 587, 784];
    notes.forEach((f, i) => this.tone({ f0: f, f1: f, dur: 0.9, gain: 0.07, at: i * 0.1, attack: 0.02 }));
  }

  /* the singing bass: a short bouncy tune, made here, for the death card.
     A nasal "kazoo" lead sings the tune over a soft oom-pah bass.
     Returns the length of the tune in seconds (0 when sound is off). */
  singBass() {
    const ctx = this.ctx;
    const bus = this.bus();
    if (!ctx || !bus) return 0;
    this.stopSing();
    const t0 = ctx.currentTime + 0.03;
    const beat = 0.42; // one jaw flap
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(bus);
    this.singOut = out;
    this.singNodes = [];
    const track = (n) => { this.singNodes.push(n); };

    // the kazoo lead: a saw wave (the reedy buzz of a kazoo) with a little
    // vibrato. One low-pass with a small peak near 1.25 kHz gives the nasal
    // "mouth" colour and keeps the note itself the strongest part.
    const lead = (f, at, dur, gain = 0.065) => {
      const t = t0 + at * beat;
      const d = dur * beat;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 0.94, t);
      osc.frequency.exponentialRampToValueAtTime(f, t + 0.045);
      const vib = ctx.createOscillator();
      vib.type = 'sine';
      vib.frequency.value = 5.6;
      const vibAmt = ctx.createGain();
      vibAmt.gain.setValueAtTime(0, t);
      vibAmt.gain.linearRampToValueAtTime(f * 0.009, t + Math.min(0.18, d * 0.5));
      vib.connect(vibAmt).connect(osc.frequency);
      const mouth = ctx.createBiquadFilter();
      mouth.type = 'lowpass'; mouth.frequency.value = 1250; mouth.Q.value = 1.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.03);
      g.gain.setTargetAtTime(gain * 0.75, t + 0.05, 0.08);
      g.gain.setTargetAtTime(0.0001, t + d - 0.05, 0.035);
      osc.connect(mouth).connect(g).connect(out);
      osc.start(t); osc.stop(t + d + 0.25);
      vib.start(t); vib.stop(t + d + 0.25);
      track(osc); track(vib);
    };

    // the oom: a low round note on the beat
    const bass = (f, at, dur, gain = 0.18) => {
      const t = t0 + at * beat;
      const d = dur * beat;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 520; lp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      osc.connect(lp).connect(g).connect(out);
      osc.start(t); osc.stop(t + d + 0.05);
      track(osc);
    };

    // the pah: a short soft chord between the low notes
    const pah = (at, freqs, gain = 0.04) => {
      for (const f of freqs) {
        const t = t0 + at * beat;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(gain, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        osc.connect(g).connect(out);
        osc.start(t); osc.stop(t + 0.2);
        track(osc);
      }
    };

    // oom-pah under the tune (G major, bouncy)
    const G2 = 98, D3 = 146.83, G3 = 196, B3 = 246.94, D4 = 293.66;
    bass(G2, 0, 0.7); bass(D3, 2, 0.7); bass(G2, 4, 0.7); bass(D3, 6, 0.7);
    for (const b of [1, 3, 5, 7]) pah(b, [G3, B3, D4]);

    // the tune the bass sings: da da daa, da-da-da-da, da-da-da daa
    const G4 = 392, A4 = 440, B4 = 493.88, C5 = 523.25, D5 = 587.33, E5 = 659.25;
    lead(G4, 0, 0.45); lead(B4, 0.5, 0.45); lead(D5, 1, 0.9);
    lead(D5, 2, 0.45); lead(E5, 2.5, 0.45); lead(D5, 3, 0.45); lead(B4, 3.5, 0.45);
    lead(C5, 4, 0.45); lead(B4, 4.5, 0.45); lead(A4, 5, 0.45); lead(G4, 5.5, 0.45);
    lead(G4, 6, 1.7, 0.07);
    const len = 7.7 * beat + 0.25;
    // let go of the nodes once the tune has rung out
    setTimeout(() => {
      if (this.singOut !== out) return;
      try { out.disconnect(); } catch (e) { /* gone */ }
      this.singOut = null;
      this.singNodes = [];
    }, (len + 0.6) * 1000);
    return len;
  }

  stopSing() {
    const ctx = this.ctx;
    const out = this.singOut;
    if (!out || !ctx) return;
    const nodes = this.singNodes || [];
    this.singOut = null;
    this.singNodes = [];
    try {
      const now = ctx.currentTime;
      out.gain.cancelScheduledValues(now);
      out.gain.setTargetAtTime(0, now, 0.03);
      for (const n of nodes) {
        try { n.stop(now + 0.25); } catch (e) { /* already stopped */ }
      }
      setTimeout(() => { try { out.disconnect(); } catch (e) { /* gone */ } }, 450);
    } catch (e) { /* no sound, no problem */ }
  }
}
