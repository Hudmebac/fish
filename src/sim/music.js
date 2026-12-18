/* Soft sea music, made in this browser.

   No audio file is used, so nothing is copied from a song. The sound is clean:
   pure sine tones, one soft room for echo, and no noise source at all.
   The water moves the music. Each wave top rings one gentle bell, and the pad
   breathes with the wave under the fish. A low note holds the floor and a few
   soft plucks fall like light through the water. */

import { waveHeight } from './world.js';

const ROOT = 98; // low G, soft and round
const CHORDS = [
  [0, 7, 15],
  [0, 5, 12],
  [-3, 4, 12],
  [-2, 3, 10],
];
const WEIGHTS = [0.9, 0.55, 0.4]; // the low note carries the chord
const PAD_GAIN = 0.1;
const CHORD_TIME = 20; // one chord lasts this many seconds
const BELL_BASE = 392; // G4
const BELL_STEPS = [0, 3, 5, 7, 10, 12]; // minor pentatonic
const BELL_GAP = 1.6; // at least this long between two bells
const PLUCK_STEPS = [12, 15, 19, 22, 24, 27, 31]; // the same key, one octave up
const MIX = 0.1; // the mixer moves this often, in seconds

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/* the echo of a room: soft noise that dies away. The noise is rounded off
   before it is used, so the tail is a warm blur and not a hiss. */
function impulse(ctx, secs) {
  const n = Math.floor(ctx.sampleRate * secs);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += 0.18 * (Math.random() * 2 - 1 - lp);
      d[i] = lp * Math.pow(1 - i / n, 2.2);
    }
  }
  return buf;
}

export class SeaMusic {
  constructor() {
    this.ctx = null; // made on the first click
    this.n = null; // the nodes of the sound graph
    this.on = true; // the player's choice
    this.playing = false;
    this.hidden = false;
    this.quiet = false; // ducked, for the death card
    this.soft = false; // the menu mix, a little lower than a swim
    this.level = 0.2; // the top volume of the whole mix

    this.tide = 0.5; // 0 = trough, 1 = crest of the wave
    this.last = 0.5;
    this.depth = 0;
    this.chord = 0;
    this.side = 0; // which pad is playing
    this.chordT = 0;
    this.mixT = 0;
    this.pluckT = 2.5;
    this.pluckGap = 4.5;
    this.lastBell = -99;
  }

  /* --------------------------------------------------------- the sound graph */
  make() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    let ctx;
    try {
      ctx = new AC();

      const master = ctx.createGain();
      master.gain.value = 0;
      // deep water eats the highs, so the whole mix gets one soft tone filter
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 2100;
      tone.Q.value = 0.5;
      master.connect(tone).connect(ctx.destination);

      // one soft room for everything to ring in
      const room = ctx.createConvolver();
      room.buffer = impulse(ctx, 2.2);
      const roomCut = ctx.createBiquadFilter();
      roomCut.type = 'lowpass';
      roomCut.frequency.value = 1300;
      const wet = ctx.createGain();
      wet.gain.value = 0.28;
      room.connect(roomCut).connect(wet).connect(master);

      // the pad and the low note share one breath, which follows the wave
      const breath = ctx.createGain();
      breath.gain.value = 0.9;
      breath.connect(master);
      breath.connect(room);

      // two pads, so a chord can change without a slide through wrong notes
      const pads = [];
      for (let p = 0; p < 2; p++) {
        const gain = ctx.createGain();
        gain.gain.value = 0;
        gain.connect(breath);
        const osc = [];
        for (let v = 0; v < 3; v++) {
          const o = ctx.createOscillator();
          o.type = 'sine';
          o.frequency.value = ROOT;
          const g = ctx.createGain();
          g.gain.value = WEIGHTS[v];
          o.connect(g).connect(gain);
          o.start();
          osc.push(o);
        }
        pads.push({ node: gain, osc });
      }

      // a slow drift on each pad note, so the chord is warm and never flat
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.07;
      const lfoAmt = ctx.createGain();
      lfoAmt.gain.value = 4.5; // cents
      lfo.connect(lfoAmt);
      for (const pad of pads) for (const o of pad.osc) lfoAmt.connect(o.detune);
      lfo.start();

      // a low note under the pad: the floor of the sea
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.value = ROOT / 2;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.075;
      sub.connect(subGain).connect(breath);
      sub.start();

      // the bells of the wave tops share one bus
      const bell = ctx.createGain();
      bell.gain.value = 0.8;
      bell.connect(master);
      bell.connect(room);

      // soft plucks, so the top of the water has some light in it
      const pluckBus = ctx.createGain();
      pluckBus.gain.value = 0.55;
      pluckBus.connect(master);
      pluckBus.connect(room);

      this.n = { master, tone, pads, breath, bell, pluckBus, room, wet, sub };
    } catch (e) {
      // no sound is better than a swim that will not start
      try { if (ctx) ctx.close(); } catch (err) { /* nothing to close */ }
      this.ctx = null;
      this.n = null;
      return false;
    }

    this.ctx = ctx;
    this.setChord(0, true);
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      this.fade(this.target(), 0.4);
    });
    return true;
  }

  /* ------------------------------------------------------------- what to hear */
  target() {
    if (!this.on || !this.playing || this.hidden) return 0;
    return this.level * (this.quiet ? 0.26 : this.soft ? 0.55 : 1);
  }

  fade(v, time = 0.6) {
    if (!this.ctx) return;
    const g = this.n.master.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(v, now, Math.max(0.05, time * 0.35));
  }

  start(soft = false) {
    if (!this.ctx && !this.make()) return;
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    clearTimeout(this.sleep);
    this.soft = soft;
    this.quiet = false;
    this.playing = true;
    this.tide = 0.5;
    this.last = 0.5;
    this.chordT = 0;
    this.fade(this.target(), 1.6);
  }

  /* the menu keeps a lighter mix of the same sea, after the first click */
  menuStart() {
    if (!this.playing) {
      this.start(true);
      return;
    }
    if (this.soft) return;
    this.soft = true;
    this.fade(this.target(), 1.2);
  }

  stop() {
    if (!this.ctx) return;
    this.playing = false;
    this.fade(0, 0.7);
    clearTimeout(this.sleep);
    this.sleep = setTimeout(() => {
      if (!this.playing && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    }, 1100);
  }

  /* quiet down for the death card, so the voice is clear */
  setQuiet(on) {
    this.quiet = on;
    this.fade(this.target(), on ? 1.4 : 2.4);
  }

  toggle() {
    this.on = !this.on;
    this.fade(this.target(), 0.4);
    return this.on;
  }

  /* 0 to 1 from the settings slider */
  setLevel(v) {
    this.level = clamp01(v) * 0.34;
    this.fade(this.target(), 0.5);
  }

  /* hand the chord over to the other pad, with no pitch slide */
  setChord(i, instant = false) {
    const now = this.ctx.currentTime;
    const ch = CHORDS[i];
    const next = instant ? this.side : 1 - this.side;
    const bus = this.n.pads[next];
    for (let v = 0; v < 3; v++) {
      bus.osc[v].frequency.setValueAtTime(ROOT * Math.pow(2, ch[v] / 12), now);
    }
    if (instant) {
      bus.node.gain.setValueAtTime(PAD_GAIN, now);
      return;
    }
    bus.node.gain.setTargetAtTime(PAD_GAIN, now, 0.9);
    this.n.pads[this.side].node.gain.setTargetAtTime(0, now, 0.9);
    this.side = next;
  }

  /* one gentle bell: a pure note that fades into the room */
  ring(high) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this.lastBell < BELL_GAP) return;
    this.lastBell = now;

    const step = BELL_STEPS[Math.floor(Math.random() * BELL_STEPS.length)];
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = BELL_BASE * Math.pow(2, (step + (high ? 12 : 0)) / 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(high ? 0.11 : 0.085, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.2);
    o.connect(g).connect(this.n.bell);
    o.start(now);
    o.stop(now + 2.3);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  }

  /* a small bright note, like sun on the surface. It falls into the room. */
  pluck() {
    const ctx = this.ctx;
    if (!ctx || !this.n) return;
    const now = ctx.currentTime;
    const step = PLUCK_STEPS[Math.floor(Math.random() * PLUCK_STEPS.length)];
    const f = ROOT * 2 * Math.pow(2, step / 12);

    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.value = 0.18;
    o2.connect(g2);

    const cut = ctx.createBiquadFilter();
    cut.type = 'lowpass';
    cut.frequency.setValueAtTime(f * 3.2, now);
    cut.frequency.exponentialRampToValueAtTime(f * 1.1, now + 1.1);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.05, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);

    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.4 - 0.7;
      g.connect(pan).connect(this.n.pluckBus);
    } else {
      g.connect(this.n.pluckBus);
    }
    o.connect(cut);
    g2.connect(cut);
    cut.connect(g);
    o.start(now);
    o2.start(now);
    o.stop(now + 1.4);
    o2.stop(now + 1.4);
    o.onended = () => {
      o.disconnect();
      o2.disconnect();
      cut.disconnect();
      g.disconnect();
      g2.disconnect();
    };
  }

  /* ------------------------------------------------------------ follow water */
  update(dt, depth, waveTime, amp = 1) {
    if (!this.ctx || !this.playing) return;

    // the same wave the water surface draws, read just above the fish
    const h =
      amp > 0.04
        ? waveHeight(0, 0, waveTime, amp) / (1.02 * amp)
        : Math.sin(waveTime * 0.9) * 0.85;
    this.tide += (clamp01(0.5 + 0.5 * h) - this.tide) * Math.min(1, dt * 1.7);
    this.depth += (depth - this.depth) * Math.min(1, dt * 0.7);

    // one bell on each wave top, one lower note in each trough
    if (this.tide > 0.68 && this.last <= 0.68) this.ring(true);
    else if (this.tide < 0.32 && this.last >= 0.32) this.ring(false);
    this.last = this.tide;

    // the chord turns over slowly, a little slower than one wave set
    this.chordT += dt;
    if (this.chordT > CHORD_TIME) {
      this.chordT = 0;
      this.chord = (this.chord + 1) % CHORDS.length;
      this.setChord(this.chord);
    }

    // a pluck now and then, with a gap that changes each time
    this.pluckT += dt;
    if (this.pluckT > this.pluckGap) {
      this.pluckT = 0;
      this.pluckGap = 3.2 + Math.random() * 4;
      if (!this.quiet) this.pluck();
    }

    // the smooth parts do not need a new value every frame
    this.mixT += dt;
    if (this.mixT < MIX) return;
    this.mixT = 0;

    // a very light breath in the pad, and a softer pad down deep
    const deep = clamp01(this.depth / 70);
    const now = this.ctx.currentTime;
    this.n.breath.gain.setTargetAtTime((0.86 + 0.14 * this.tide) * (1 - deep * 0.22), now, 0.5);
    this.n.tone.frequency.setTargetAtTime(2100 - deep * 950, now, 0.8);
    this.n.wet.gain.setTargetAtTime(0.28 + (1 - deep) * 0.05 - deep * 0.06, now, 0.8);
  }
}
