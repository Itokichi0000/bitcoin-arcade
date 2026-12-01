// earth-strike sound: every sound effect, built in three layers
//   transient (the first ~10 ms that gives the "edge" on noisy show floors)
//   body      (the 100-800 Hz weight that still reads on TV speakers; lows are saturated so the
//              harmonics carry the impression of sub-bass even when the speaker cannot)
//   tail      (room / street echo, debris, hiss)
// Each def renders one variant into `out` starting at `t`. Variants differ by seed, so the
// engine can pre-render a few of each and pick one at random (plus small pitch/level jitter).

import {
  type Rng, rng, rr, jit, mtof, gain, filter, shaper, panner, noise, osc, chain, perc, ahr, sweep,
} from './dsp';

export type SfxName =
  | 'mg' | 'shotgun' | 'rocket' | 'laser' | 'explosionS' | 'explosionL' | 'bugDie' | 'bugScreech'
  | 'acidSpit' | 'shieldHit' | 'shieldLow' | 'pickup' | 'bomb' | 'combo' | 'multikill' | 'ufoHum'
  | 'walkerStep' | 'bossAlarm' | 'weakOpen' | 'bossDie' | 'buildingCollapse' | 'radio'
  | 'countdown' | 'go' | 'clear' | 'gameover';

export interface SfxDef {
  /** seconds (including tail) */
  dur: number;
  stereo: boolean;
  variants: number;
  synth(c: BaseAudioContext, out: AudioNode, t: number, r: Rng): void;
}

type C = BaseAudioContext;

// ---------------------------------------------------------------- layer builders
interface BoomOpt { f0: number; f1: number; sweep: number; dur: number; peak: number; drive?: number; type?: OscillatorType; a?: number }
/** pitch-dropping sine through a saturator: the chest punch. */
function boom(c: C, out: AudioNode, t: number, o: BoomOpt) {
  const s = osc(c, o.type ?? 'sine', o.f0, t, o.dur);
  sweep(s.frequency, t, o.f0, o.f1, o.sweep);
  const g = gain(c, 0);
  perc(g.gain, t, o.peak, o.a ?? 0.002, o.dur);
  if (o.drive) chain(s, shaper(c, o.drive), g, out);
  else chain(s, g, out);
}

interface NoiseOpt {
  kind?: 'white' | 'pink' | 'brown'; type?: BiquadFilterType; f0: number; f1?: number; fdur?: number;
  q?: number; a?: number; d: number; peak: number; rate?: number; pan?: number; hold?: number;
}
/** filtered noise burst with optional filter sweep */
function nz(c: C, out: AudioNode, t: number, r: Rng, o: NoiseOpt) {
  const total = (o.a ?? 0.002) + (o.hold ?? 0) + o.d;
  const s = noise(c, o.kind ?? 'white', t, total, r, o.rate ?? 1);
  const f = filter(c, o.type ?? 'bandpass', o.f0, o.q ?? 0.8);
  if (o.f1 !== undefined) sweep(f.frequency, t, o.f0, o.f1, o.fdur ?? o.d);
  const g = gain(c, 0);
  if (o.hold) ahr(g.gain, t, o.peak, o.a ?? 0.002, o.hold, o.d);
  else perc(g.gain, t, o.peak, o.a ?? 0.002, o.d);
  chain(s, f, g);
  if (o.pan !== undefined) chain(g, panner(c, o.pan), out);
  else g.connect(out);
}

/** short high-passed noise "crack" + tiny pitched click: the transient. */
function crack(c: C, out: AudioNode, t: number, r: Rng, peak: number, hp = 2500, d = 0.012) {
  nz(c, out, t, r, { type: 'highpass', f0: hp, q: 0.6, a: 0.0004, d, peak });
  boom(c, out, t, { f0: 2400, f1: 500, sweep: 0.006, dur: 0.01, peak: peak * 0.5 });
}

interface GrainOpt { count: number; span: number; f0: number; f1: number; q: number; d: number; peak: number; spread?: number; kind?: 'white' | 'pink' }
/** sparse noise grains: debris, crackle, glass, gravel. Density thins out over the span. */
function grains(c: C, out: AudioNode, t: number, r: Rng, o: GrainOpt) {
  for (let i = 0; i < o.count; i++) {
    const u = Math.pow(r(), 1.8); // more grains early
    const tt = t + u * o.span;
    const p = o.peak * (1 - u * 0.75) * rr(r, 0.4, 1);
    nz(c, out, tt, r, {
      kind: o.kind, type: 'bandpass', f0: rr(r, o.f0, o.f1), q: o.q, a: 0.0006, d: o.d * rr(r, 0.5, 1.4), peak: p,
      pan: o.spread ? rr(r, -o.spread, o.spread) : undefined,
    });
  }
}

/** inharmonic metallic ring (struck plate / armour) */
function metal(c: C, out: AudioNode, t: number, r: Rng, f: number, d: number, peak: number, ratios = [1, 1.59, 2.14, 2.83, 3.71]) {
  ratios.forEach((k, i) => {
    const o = osc(c, 'sine', jit(r, f * k, 0.01), t, d);
    const g = gain(c, 0);
    perc(g.gain, t, peak / (1 + i * 0.6), 0.001, d / (1 + i * 0.35));
    chain(o, g, out);
  });
}

/** detuned saw stack through a lowpass with envelope: brass / synth stab */
function stab(c: C, out: AudioNode, t: number, r: Rng, freqs: number[], o: { a: number; h: number; d: number; peak: number; cut0: number; cut1: number; q?: number; spread?: number }) {
  const total = o.a + o.h + o.d;
  const lp = filter(c, 'lowpass', o.cut0, o.q ?? 1.2);
  lp.frequency.setValueAtTime(o.cut0, t);
  lp.frequency.exponentialRampToValueAtTime(o.cut1, t + o.a + 0.02);
  lp.frequency.setTargetAtTime(o.cut0, t + o.a + o.h, o.d / 3);
  const g = gain(c, 0);
  ahr(g.gain, t, o.peak, o.a, o.h, o.d);
  chain(lp, shaper(c, 1.6), g, out);
  const n = freqs.length;
  freqs.forEach((f, i) => {
    [-11, 0, 9].forEach((det, j) => {
      const s = osc(c, 'sawtooth', f, t, total, det + rr(r, -3, 3));
      const pn = panner(c, (o.spread ?? 0.5) * (j - 1) * (i % 2 ? -1 : 1));
      const sg = gain(c, 0.33 / Math.sqrt(n));
      chain(s, sg, pn, lp);
    });
  });
}

/**
 * Rolling rumble tail. The wobble is a separate gain stage driven by two incommensurate LFOs,
 * so it sounds like distant rolling thunder rather than a tremolo, and it can never outlive the
 * amplitude envelope.
 */
function rumble(c: C, out: AudioNode, t: number, r: Rng, o: { a: number; h: number; rel: number; peak: number; cut: number; total: number }) {
  const env = gain(c, 0);
  ahr(env.gain, t, o.peak, o.a, o.h, o.rel);
  const wob = gain(c, 1);
  ([[rr(r, 1.3, 1.9), 0.12], [rr(r, 3.1, 4.3), 0.07]] as const).forEach(([f, d]) => {
    const l = osc(c, 'sine', f, t, o.total);
    const lg = gain(c, d);
    chain(l, lg);
    lg.connect(wob.gain);
  });
  const lp = filter(c, 'lowpass', o.cut, 0.7);
  lp.frequency.setValueAtTime(o.cut * 1.6, t);
  lp.frequency.exponentialRampToValueAtTime(o.cut * 0.6, t + o.total);
  chain(noise(c, 'brown', t, o.total, r), lp, wob, env, out);
}

/** slap echo: a delayed, darker copy (street canyon) */
function slap(c: C, src: AudioNode, out: AudioNode, delay: number, level: number, lp = 1800, pan = 0) {
  const d = c.createDelay(1);
  d.delayTime.value = delay;
  chain(src, d, filter(c, 'lowpass', lp, 0.5), gain(c, level), panner(c, pan), out);
}

// ---------------------------------------------------------------- the sounds
export const SFX: Record<SfxName, SfxDef> = {
  // Heavy machine gun: dense crack + punchy chest thump + bolt clack + short street slap.
  // Top end is rolled off at 7 kHz and the 2-4 kHz band kept moderate so long bursts do not fatigue.
  mg: {
    dur: 0.42, stereo: false, variants: 6,
    synth(c, out, t, r) {
      const bus = gain(c, 1);
      chain(bus, filter(c, 'lowpass', jit(r, 7000, 0.08), 0.5), filter(c, 'peaking', 3200, 1.2, -3), out);
      crack(c, bus, t, r, 0.55, jit(r, 2200, 0.15), 0.01);
      boom(c, bus, t, { f0: jit(r, 190, 0.08), f1: 52, sweep: 0.05, dur: 0.11, peak: 0.95, drive: 3.2 });
      nz(c, bus, t, r, { type: 'bandpass', f0: jit(r, 900, 0.12), f1: 350, q: 1.1, d: 0.07, peak: 0.85 });
      nz(c, bus, t + 0.012, r, { type: 'bandpass', f0: jit(r, 3600, 0.1), q: 7, d: 0.03, peak: 0.18 }); // bolt
      const tail = gain(c, 1);
      tail.connect(bus);
      nz(c, tail, t + 0.004, r, { kind: 'pink', type: 'lowpass', f0: 1400, f1: 500, q: 0.5, d: 0.26, peak: 0.28 });
      slap(c, tail, bus, rr(r, 0.06, 0.085), 0.5, 1500);
    },
  },

  shotgun: {
    dur: 1.0, stereo: true, variants: 3,
    synth(c, out, t, r) {
      const bus = gain(c, 1);
      chain(bus, filter(c, 'lowpass', 8000, 0.5), out);
      crack(c, bus, t, r, 0.8, 1800, 0.018);
      boom(c, bus, t, { f0: jit(r, 150, 0.06), f1: 38, sweep: 0.09, dur: 0.22, peak: 1, drive: 4 });
      nz(c, bus, t, r, { type: 'lowpass', f0: 5000, f1: 400, fdur: 0.12, q: 0.7, d: 0.16, peak: 0.9 });
      nz(c, bus, t, r, { type: 'bandpass', f0: 700, q: 0.9, d: 0.12, peak: 0.6 });
      const tail = gain(c, 1);
      tail.connect(bus);
      nz(c, tail, t + 0.005, r, { kind: 'pink', type: 'lowpass', f0: 1800, f1: 300, q: 0.5, d: 0.5, peak: 0.35 });
      slap(c, tail, bus, 0.09, 0.45, 1400, -0.7);
      slap(c, tail, bus, 0.135, 0.35, 1100, 0.7);
      // pump: two mechanical clacks
      [0.42, 0.52].forEach((dt, i) => {
        nz(c, bus, t + dt, r, { type: 'bandpass', f0: i ? 2200 : 1500, q: 4, d: 0.035, peak: 0.22 });
        boom(c, bus, t + dt, { f0: 420, f1: 180, sweep: 0.02, dur: 0.04, peak: 0.15 });
      });
    },
  },

  rocket: {
    dur: 1.5, stereo: true, variants: 3,
    synth(c, out, t, r) {
      const p = panner(c, 0);
      p.pan.setValueAtTime(rr(r, -0.15, 0.15), t);
      p.pan.linearRampToValueAtTime(rr(r, -0.4, 0.4), t + 1.1);
      p.connect(out);
      crack(c, p, t, r, 0.5, 1500, 0.02);
      boom(c, p, t, { f0: 120, f1: 45, sweep: 0.12, dur: 0.3, peak: 0.85, drive: 3 });
      // ignition whoosh: bandpass rising
      nz(c, p, t, r, { type: 'bandpass', f0: 350, f1: 2600, fdur: 0.25, q: 1.6, a: 0.01, d: 0.35, peak: 0.7 });
      // motor roar receding (pitch drop = doppler)
      nz(c, p, t + 0.02, r, { kind: 'pink', type: 'bandpass', f0: 1200, f1: 420, fdur: 1.1, q: 0.9, a: 0.05, hold: 0.25, d: 0.8, peak: 0.55, rate: 1 });
      const buzz = osc(c, 'sawtooth', 95, t, 1.2);
      sweep(buzz.frequency, t, 110, 62, 1.1);
      const bg = gain(c, 0);
      ahr(bg.gain, t, 0.12, 0.04, 0.3, 0.7);
      chain(buzz, filter(c, 'lowpass', 600, 1), bg, p);
    },
  },

  // Plasma beam: not a sci-fi "pew". A charged electrical snap with a falling resonant sweep,
  // FM grit and a sub thump, so it has weight.
  laser: {
    dur: 0.62, stereo: true, variants: 3,
    synth(c, out, t, r) {
      const bus = gain(c, 1);
      chain(bus, filter(c, 'lowpass', 9000, 0.5), out);
      crack(c, bus, t, r, 0.35, 3000, 0.008);
      boom(c, bus, t, { f0: 160, f1: 50, sweep: 0.06, dur: 0.14, peak: 0.6, drive: 2.5 });
      // FM core
      const car = osc(c, 'sawtooth', jit(r, 260, 0.05), t, 0.55);
      const mod = osc(c, 'sine', jit(r, 410, 0.05), t, 0.55);
      const mg = gain(c, 0);
      mg.gain.setValueAtTime(900, t);
      mg.gain.exponentialRampToValueAtTime(30, t + 0.4);
      chain(mod, mg);
      mg.connect(car.frequency);
      sweep(car.frequency, t, 520, 140, 0.35);
      const lp = filter(c, 'lowpass', 4000, 9);
      sweep(lp.frequency, t, 5200, 260, 0.38);
      const g = gain(c, 0);
      perc(g.gain, t, 0.38, 0.003, 0.5);
      chain(car, lp, shaper(c, 2), g, bus);
      // stereo crackle
      nz(c, bus, t, r, { type: 'highpass', f0: 4500, q: 0.5, d: 0.22, peak: 0.12, pan: -0.5 });
      grains(c, bus, t + 0.01, r, { count: 10, span: 0.3, f0: 2500, f1: 6000, q: 3, d: 0.012, peak: 0.25, spread: 0.7 });
    },
  },

  explosionS: {
    dur: 1.3, stereo: false, variants: 4,
    synth(c, out, t, r) {
      crack(c, out, t, r, 0.7, 1800, 0.02);
      boom(c, out, t, { f0: jit(r, 110, 0.1), f1: 34, sweep: 0.18, dur: 0.4, peak: 1, drive: 3.5 });
      nz(c, out, t, r, { kind: 'brown', type: 'lowpass', f0: 3500, f1: 260, fdur: 0.5, q: 0.8, a: 0.003, d: 0.7, peak: 1.0 });
      nz(c, out, t, r, { type: 'bandpass', f0: 600, f1: 220, q: 1, d: 0.25, peak: 0.55 });
      grains(c, out, t + 0.03, r, { count: 16, span: 0.7, f0: 1800, f1: 5000, q: 2.5, d: 0.02, peak: 0.28 });
      nz(c, out, t + 0.05, r, { kind: 'brown', type: 'lowpass', f0: 500, q: 0.5, a: 0.05, d: 1.1, peak: 0.45 });
    },
  },

  explosionL: {
    dur: 3.4, stereo: true, variants: 3,
    synth(c, out, t, r) {
      crack(c, out, t, r, 0.9, 1500, 0.03);
      boom(c, out, t, { f0: 85, f1: 34, sweep: 0.5, dur: 1.1, peak: 1, drive: 4.5 });
      boom(c, out, t + 0.002, { f0: 240, f1: 70, sweep: 0.12, dur: 0.25, peak: 0.6, drive: 2 }); // mid punch for TV speakers
      nz(c, out, t, r, { kind: 'brown', type: 'lowpass', f0: 5000, f1: 220, fdur: 0.9, q: 0.7, a: 0.004, d: 1.5, peak: 1.1 });
      nz(c, out, t, r, { kind: 'pink', type: 'bandpass', f0: 500, f1: 180, fdur: 1.2, q: 0.9, a: 0.02, d: 1.2, peak: 0.6, pan: -0.3 });
      nz(c, out, t + 0.01, r, { kind: 'pink', type: 'bandpass', f0: 650, f1: 200, fdur: 1.2, q: 0.9, a: 0.02, d: 1.2, peak: 0.6, pan: 0.3 });
      // second boom bouncing off buildings
      const dt = rr(r, 0.08, 0.12);
      const ep = panner(c, rr(r, -0.6, 0.6));
      ep.connect(out);
      boom(c, ep, t + dt, { f0: 70, f1: 28, sweep: 0.3, dur: 0.6, peak: 0.45, drive: 3 });
      grains(c, out, t + 0.04, r, { count: 34, span: 1.6, f0: 1200, f1: 5000, q: 2.5, d: 0.025, peak: 0.3, spread: 0.9 });
      rumble(c, out, t + 0.1, r, { a: 0.3, h: 0.3, rel: 1.9, peak: 0.7, cut: 320, total: 2.85 });
    },
  },

  // Alien bug death: chitin crack + wet squelch + falling insect shriek.
  bugDie: {
    dur: 0.6, stereo: false, variants: 6,
    synth(c, out, t, r) {
      const pf = rr(r, 0.82, 1.2);
      crack(c, out, t, r, 0.45, 2000, 0.01);
      nz(c, out, t, r, { type: 'bandpass', f0: 1600 * pf, q: 3, d: 0.05, peak: 0.6 }); // shell crack
      boom(c, out, t, { f0: 160 * pf, f1: 60, sweep: 0.06, dur: 0.12, peak: 0.7, drive: 2.5 });
      nz(c, out, t + 0.01, r, { type: 'bandpass', f0: 900 * pf, f1: 260, fdur: 0.2, q: 6, a: 0.005, d: 0.25, peak: 0.7 }); // squelch formant
      // shriek: two detuned saws, falling, with chirr AM
      const sh = gain(c, 0);
      perc(sh.gain, t + 0.015, 0.22, 0.01, 0.4);
      const am = gain(c, 0.5);
      const amo = osc(c, 'square', rr(r, 38, 60), t, 0.45);
      const amg = gain(c, 0.5);
      chain(amo, amg);
      amg.connect(am.gain);
      const bp = filter(c, 'bandpass', 1400 * pf, 3);
      sweep(bp.frequency, t, 1800 * pf, 500, 0.35);
      [0, 13].forEach((det) => {
        const s = osc(c, 'sawtooth', 1100 * pf, t, 0.45, det * 10);
        sweep(s.frequency, t, 1150 * pf, 260 * pf, 0.38);
        s.connect(bp);
      });
      chain(bp, am, sh, out);
      grains(c, out, t + 0.02, r, { count: 5, span: 0.2, f0: 2000, f1: 4500, q: 3, d: 0.012, peak: 0.25 });
    },
  },

  // Swarm screech: stridulating chirr (pulse AM at 45-70 Hz) + two moving formants.
  bugScreech: {
    dur: 1.0, stereo: true, variants: 4,
    synth(c, out, t, r) {
      const pf = rr(r, 0.85, 1.18);
      const bus = gain(c, 0);
      ahr(bus.gain, t, 0.5, 0.04, 0.35, 0.45);
      chain(bus, filter(c, 'lowpass', 6000, 0.5), out);
      const am = gain(c, 0.45);
      const amo = osc(c, 'square', rr(r, 45, 70), t, 0.95);
      const amg = gain(c, 0.55);
      chain(amo, filter(c, 'lowpass', 400, 0.7), amg);
      amg.connect(am.gain);
      const f1 = filter(c, 'bandpass', 1300 * pf, 5);
      const f2 = filter(c, 'bandpass', 2600 * pf, 6);
      f1.frequency.setValueAtTime(900 * pf, t);
      f1.frequency.linearRampToValueAtTime(1600 * pf, t + 0.25);
      f1.frequency.linearRampToValueAtTime(800 * pf, t + 0.9);
      [-1, 1].forEach((side) => {
        const s = osc(c, 'sawtooth', 620 * pf, t, 0.95, side * 18);
        s.frequency.setValueAtTime(560 * pf, t);
        s.frequency.linearRampToValueAtTime(760 * pf, t + 0.22);
        s.frequency.linearRampToValueAtTime(430 * pf, t + 0.9);
        const vib = osc(c, 'sine', rr(r, 9, 14), t, 0.95);
        const vg = gain(c, 25);
        chain(vib, vg);
        vg.connect(s.frequency);
        const g1 = gain(c, 0.5);
        chain(s, g1);
        g1.connect(f1);
        g1.connect(f2);
      });
      const mix = gain(c, 1);
      f1.connect(mix);
      chain(f2, gain(c, 0.6), mix);
      chain(mix, am, bus);
      // throat rasp
      nz(c, bus, t, r, { type: 'bandpass', f0: 2200 * pf, q: 2, a: 0.03, hold: 0.3, d: 0.4, peak: 0.25 });
    },
  },

  acidSpit: {
    dur: 0.8, stereo: false, variants: 3,
    synth(c, out, t, r) {
      // wet "ptoo": resonant lowpass sweep on noise
      nz(c, out, t, r, { type: 'lowpass', f0: 2600, f1: 380, fdur: 0.16, q: 7, a: 0.004, d: 0.2, peak: 0.75 });
      boom(c, out, t, { f0: 260, f1: 110, sweep: 0.08, dur: 0.12, peak: 0.45, drive: 2 });
      // gurgle: sine bubbles
      for (let i = 0; i < 6; i++) {
        const tt = t + 0.03 + i * rr(r, 0.03, 0.06);
        const o = osc(c, 'sine', rr(r, 350, 900), tt, 0.05);
        sweep(o.frequency, tt, rr(r, 400, 900), rr(r, 900, 1500), 0.04);
        const g = gain(c, 0);
        perc(g.gain, tt, 0.18, 0.003, 0.05);
        chain(o, g, out);
      }
      // sizzle tail
      nz(c, out, t + 0.05, r, { type: 'highpass', f0: 4200, q: 0.6, a: 0.05, d: 0.6, peak: 0.16 });
      grains(c, out, t + 0.08, r, { count: 8, span: 0.5, f0: 3000, f1: 7000, q: 4, d: 0.01, peak: 0.12 });
    },
  },

  // Energy shield hit: thud + resonant plate ring + electrical crackle with 50 Hz buzz.
  shieldHit: {
    dur: 0.8, stereo: true, variants: 3,
    synth(c, out, t, r) {
      crack(c, out, t, r, 0.5, 1800, 0.015);
      boom(c, out, t, { f0: 140, f1: 45, sweep: 0.1, dur: 0.25, peak: 0.9, drive: 3 });
      metal(c, out, t, r, rr(r, 310, 360), 0.55, 0.22);
      const buzz = osc(c, 'sawtooth', 100, t, 0.4);
      sweep(buzz.frequency, t, 120, 60, 0.4);
      const bg = gain(c, 0);
      perc(bg.gain, t, 0.22, 0.004, 0.35);
      chain(buzz, filter(c, 'bandpass', 1200, 1.5), shaper(c, 3), bg, out);
      grains(c, out, t, r, { count: 12, span: 0.3, f0: 2500, f1: 6000, q: 2, d: 0.01, peak: 0.3, spread: 0.8 });
      nz(c, out, t, r, { type: 'bandpass', f0: 3000, f1: 700, q: 2, d: 0.3, peak: 0.25 });
    },
  },

  // Cockpit-style warning: falling two-tone, rounded square through a lowpass.
  shieldLow: {
    dur: 0.62, stereo: false, variants: 1,
    synth(c, out, t, r) {
      void r;
      [[0, 1046], [0.16, 784]].forEach(([dt, f]) => {
        const g = gain(c, 0);
        ahr(g.gain, t + dt, 0.3, 0.006, 0.11, 0.06);
        const lp = filter(c, 'lowpass', 3200, 1);
        [0, 7].forEach((det) => chain(osc(c, 'square', f, t + dt, 0.2, det), lp));
        chain(lp, g, out);
        const s = osc(c, 'sine', f / 2, t + dt, 0.2);
        const sg = gain(c, 0);
        ahr(sg.gain, t + dt, 0.25, 0.006, 0.11, 0.06);
        chain(s, sg, out);
      });
    },
  },

  // Weapon pickup: mechanical lock-in clunk + bright rising FM shimmer + chord swell.
  pickup: {
    dur: 1.0, stereo: true, variants: 2,
    synth(c, out, t, r) {
      nz(c, out, t, r, { type: 'bandpass', f0: 1800, q: 4, d: 0.04, peak: 0.4 });
      boom(c, out, t, { f0: 300, f1: 120, sweep: 0.03, dur: 0.08, peak: 0.5, drive: 2 });
      nz(c, out, t + 0.07, r, { type: 'bandpass', f0: 2600, q: 5, d: 0.03, peak: 0.3 });
      const notes = [74, 78, 81, 86]; // D F# A D (bright, major)
      notes.forEach((m, i) => {
        const tt = t + 0.06 + i * 0.055;
        const car = osc(c, 'sine', mtof(m), tt, 0.6);
        const mod = osc(c, 'sine', mtof(m) * 3.01, tt, 0.6);
        const mg = gain(c, 0);
        perc(mg.gain, tt, mtof(m) * 1.4, 0.002, 0.4);
        chain(mod, mg);
        mg.connect(car.frequency);
        const g = gain(c, 0);
        perc(g.gain, tt, 0.2, 0.003, 0.55);
        chain(car, g, panner(c, -0.5 + i * 0.33), out);
      });
      stab(c, out, t + 0.05, r, [mtof(62), mtof(69), mtof(74)], { a: 0.08, h: 0.12, d: 0.4, peak: 0.28, cut0: 500, cut1: 4200, spread: 0.6 });
    },
  },

  // Bomb: reversed suck-in, then a white flash shockwave and a long earth-shaking roll.
  bomb: {
    dur: 4.3, stereo: true, variants: 1,
    synth(c, out, t, r) {
      const t0 = t + 0.28;
      // suck-in swell
      const sw = gain(c, 0);
      sw.gain.setValueAtTime(0, t);
      sw.gain.exponentialRampToValueAtTime(0.6, t0 - 0.01);
      sw.gain.linearRampToValueAtTime(0, t0);
      const swf = filter(c, 'bandpass', 300, 1.2);
      sweep(swf.frequency, t, 300, 4000, 0.28);
      chain(noise(c, 'pink', t, 0.3, r), swf, sw, out);
      const rise = osc(c, 'sawtooth', 60, t, 0.29);
      sweep(rise.frequency, t, 60, 400, 0.28);
      const rg = gain(c, 0);
      rg.gain.setValueAtTime(0, t);
      rg.gain.linearRampToValueAtTime(0.18, t0 - 0.01);
      rg.gain.linearRampToValueAtTime(0, t0);
      chain(rise, filter(c, 'lowpass', 1500, 2), rg, out);
      // blast
      crack(c, out, t0, r, 1, 1200, 0.05);
      boom(c, out, t0, { f0: 72, f1: 31, sweep: 0.8, dur: 1.8, peak: 1, drive: 5 });
      boom(c, out, t0, { f0: 220, f1: 60, sweep: 0.2, dur: 0.4, peak: 0.6, drive: 2.5 });
      nz(c, out, t0, r, { kind: 'white', type: 'lowpass', f0: 9000, f1: 250, fdur: 1.4, q: 0.6, a: 0.003, d: 2.2, peak: 0.9, pan: -0.35 });
      nz(c, out, t0, r, { kind: 'white', type: 'lowpass', f0: 8000, f1: 220, fdur: 1.5, q: 0.6, a: 0.003, d: 2.3, peak: 0.9, pan: 0.35 });
      nz(c, out, t0, r, { kind: 'brown', type: 'lowpass', f0: 600, q: 0.5, a: 0.1, hold: 0.4, d: 2.6, peak: 0.7 });
      // electric shimmer ring
      metal(c, out, t0, r, 820, 1.4, 0.07, [1, 1.33, 1.71, 2.4]);
      grains(c, out, t0 + 0.05, r, { count: 40, span: 2.2, f0: 900, f1: 5000, q: 2, d: 0.03, peak: 0.28, spread: 1 });
    },
  },

  // Combo tick: short pitched pluck + snap. The engine pitches it up with opts.pitch.
  combo: {
    dur: 0.5, stereo: false, variants: 1,
    synth(c, out, t, r) {
      nz(c, out, t, r, { type: 'highpass', f0: 3000, q: 0.7, d: 0.02, peak: 0.3 });
      [[0, 81], [0.06, 88]].forEach(([dt, m]) => {
        const tt = t + dt;
        const lp = filter(c, 'lowpass', 5000, 2);
        sweep(lp.frequency, tt, 6000, 900, 0.25);
        const g = gain(c, 0);
        perc(g.gain, tt, 0.3, 0.002, 0.35);
        [0, 6].forEach((det) => chain(osc(c, 'sawtooth', mtof(m), tt, 0.4, det), lp));
        chain(lp, g, out);
        const s = osc(c, 'sine', mtof(m - 12), tt, 0.3);
        const sg = gain(c, 0);
        perc(sg.gain, tt, 0.25, 0.002, 0.25);
        chain(s, sg, out);
      });
    },
  },

  multikill: {
    dur: 1.4, stereo: true, variants: 1,
    synth(c, out, t, r) {
      crack(c, out, t, r, 0.6, 2000, 0.02);
      boom(c, out, t, { f0: 130, f1: 45, sweep: 0.12, dur: 0.35, peak: 0.85, drive: 3 });
      // brass chord stab: D5 power + 9th, bright and short
      stab(c, out, t, r, [mtof(50), mtof(57), mtof(62), mtof(64), mtof(69)], { a: 0.01, h: 0.16, d: 0.7, peak: 0.55, cut0: 700, cut1: 5000, spread: 0.7 });
      // sparkle
      [86, 90, 93, 98].forEach((m, i) => {
        const tt = t + 0.08 + i * 0.045;
        const o = osc(c, 'triangle', mtof(m), tt, 0.4);
        const g = gain(c, 0);
        perc(g.gain, tt, 0.1, 0.002, 0.35);
        chain(o, g, panner(c, i % 2 ? 0.6 : -0.6), out);
      });
    },
  },

  // Saucer fly-by: throbbing detuned hum + eerie gliding whistle, doppler pitch and pan sweep.
  ufoHum: {
    dur: 2.6, stereo: true, variants: 2,
    synth(c, out, t, r) {
      const dir = r() < 0.5 ? -1 : 1;
      const p = panner(c, 0);
      p.pan.setValueAtTime(-0.85 * dir, t);
      p.pan.linearRampToValueAtTime(0.85 * dir, t + 2.4);
      const env = gain(c, 0);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.5, t + 1.1);
      env.gain.linearRampToValueAtTime(0.35, t + 1.5);
      env.gain.linearRampToValueAtTime(0, t + 2.55);
      chain(env, p, out);
      const am = gain(c, 0.6);
      const lfo = osc(c, 'sine', rr(r, 6, 8.5), t, 2.6);
      const lg = gain(c, 0.4);
      chain(lfo, lg);
      lg.connect(am.gain);
      const lp = filter(c, 'lowpass', 900, 3);
      lp.frequency.setValueAtTime(500, t);
      lp.frequency.linearRampToValueAtTime(1400, t + 1.2);
      lp.frequency.linearRampToValueAtTime(400, t + 2.5);
      [0, 9, -7].forEach((det) => {
        const s = osc(c, 'sawtooth', 58, t, 2.6, det);
        s.frequency.setValueAtTime(61, t);
        s.frequency.linearRampToValueAtTime(58, t + 1.2);
        s.frequency.linearRampToValueAtTime(52, t + 2.5); // doppler drop as it passes
        chain(s, lp);
      });
      chain(lp, shaper(c, 2), am, env);
      const wh = osc(c, 'sine', 640, t, 2.6);
      wh.frequency.setValueAtTime(700, t);
      wh.frequency.linearRampToValueAtTime(760, t + 1.1);
      wh.frequency.linearRampToValueAtTime(560, t + 2.5);
      const vib = osc(c, 'sine', 5.5, t, 2.6);
      const vg = gain(c, 14);
      chain(vib, vg);
      vg.connect(wh.frequency);
      chain(wh, gain(c, 0.09), env);
    },
  },

  // Mech footfall: ground-shaking thud + armour clank + hydraulic hiss.
  walkerStep: {
    dur: 1.3, stereo: false, variants: 3,
    synth(c, out, t, r) {
      nz(c, out, t, r, { type: 'lowpass', f0: 2500, f1: 300, fdur: 0.08, q: 0.7, d: 0.15, peak: 0.6 });
      boom(c, out, t, { f0: 78, f1: 36, sweep: 0.25, dur: 0.7, peak: 1, drive: 4 });
      boom(c, out, t, { f0: 200, f1: 80, sweep: 0.08, dur: 0.15, peak: 0.5, drive: 2 });
      metal(c, out, t + 0.01, r, rr(r, 180, 230), 0.5, 0.18, [1, 1.47, 2.09, 2.76, 3.9]);
      grains(c, out, t + 0.02, r, { count: 10, span: 0.4, f0: 600, f1: 2500, q: 2, d: 0.02, peak: 0.25 });
      // hydraulic hiss after the stomp
      nz(c, out, t + 0.18, r, { type: 'highpass', f0: 3500, q: 0.5, a: 0.08, hold: 0.12, d: 0.3, peak: 0.16 });
      const sv = osc(c, 'sawtooth', 300, t + 0.15, 0.5);
      sweep(sv.frequency, t + 0.15, 280, 520, 0.4);
      const sg = gain(c, 0);
      ahr(sg.gain, t + 0.15, 0.05, 0.08, 0.2, 0.2);
      chain(sv, filter(c, 'bandpass', 900, 3), sg, out);
    },
  },

  // Mothership alarm: deep beating horn with a "waah-ooh" formant sweep, twice.
  bossAlarm: {
    dur: 2.6, stereo: true, variants: 1,
    synth(c, out, t, r) {
      void r;
      [0, 1.0].forEach((dt) => {
        const tt = t + dt;
        const g = gain(c, 0);
        ahr(g.gain, tt, 0.5, 0.08, 0.55, 0.35);
        const f = filter(c, 'bandpass', 500, 4);
        f.frequency.setValueAtTime(380, tt);
        f.frequency.linearRampToValueAtTime(1300, tt + 0.3);
        f.frequency.linearRampToValueAtTime(420, tt + 0.85);
        const lp = filter(c, 'lowpass', 2500, 0.7);
        ([[110, -0.5], [116.5, 0.5], [55, 0], [164.8, 0]] as const).forEach(([fr, pn]) => {
          const s = osc(c, 'sawtooth', fr, tt, 1.0);
          s.frequency.setValueAtTime(fr * 0.94, tt);
          s.frequency.linearRampToValueAtTime(fr, tt + 0.15);
          s.frequency.linearRampToValueAtTime(fr * 0.97, tt + 0.95);
          chain(s, panner(c, pn), f);
        });
        const body = gain(c, 1);
        f.connect(body);
        chain(f, lp);
        chain(lp, gain(c, 0.4), body);
        chain(body, shaper(c, 2.2), g, out);
        // sub reinforcement
        const sub = osc(c, 'sine', 55, tt, 1.0);
        const sg = gain(c, 0);
        ahr(sg.gain, tt, 0.22, 0.08, 0.55, 0.3);
        chain(sub, shaper(c, 2), sg, out);
      });
    },
  },

  // Weak point opening: servo whine up, hydraulic hiss, heavy latch clunk, energy hum stab.
  weakOpen: {
    dur: 1.2, stereo: true, variants: 2,
    synth(c, out, t, r) {
      const sv = osc(c, 'sawtooth', 200, t, 0.5);
      sweep(sv.frequency, t, 180, 900, 0.45);
      const sg = gain(c, 0);
      ahr(sg.gain, t, 0.12, 0.05, 0.3, 0.1);
      chain(sv, filter(c, 'bandpass', 1200, 2.5), sg, out);
      nz(c, out, t, r, { type: 'highpass', f0: 3000, q: 0.5, a: 0.05, hold: 0.25, d: 0.25, peak: 0.2 });
      const tl = t + 0.45;
      crack(c, out, tl, r, 0.4, 1500, 0.02);
      boom(c, out, tl, { f0: 160, f1: 50, sweep: 0.1, dur: 0.3, peak: 0.8, drive: 3 });
      metal(c, out, tl, r, 260, 0.5, 0.15);
      const hum = osc(c, 'sawtooth', 220, tl, 0.7);
      const hg = gain(c, 0);
      ahr(hg.gain, tl, 0.14, 0.02, 0.2, 0.45);
      const hf = filter(c, 'lowpass', 2000, 6);
      sweep(hf.frequency, tl, 3500, 500, 0.6);
      chain(hum, hf, hg, out);
      chain(osc(c, 'sawtooth', 330, tl, 0.7, 5), hf);
    },
  },

  // Mothership destruction: a chain of blasts walking across the sky, metal groan, endless roll.
  bossDie: {
    dur: 7.0, stereo: true, variants: 1,
    synth(c, out, t, r) {
      const hits = [0, 0.35, 0.62, 1.05, 1.3, 1.75, 2.3];
      hits.forEach((dt, i) => {
        const p = panner(c, Math.sin(i * 2.1) * 0.7);
        p.connect(out);
        const k = i === hits.length - 1 ? 1 : 0.6 + 0.05 * i;
        crack(c, p, t + dt, r, 0.6 * k, 1500, 0.03);
        boom(c, p, t + dt, { f0: rr(r, 70, 100), f1: 33, sweep: 0.35, dur: 0.9, peak: k, drive: 4 });
        nz(c, p, t + dt, r, { kind: 'brown', type: 'lowpass', f0: 4500, f1: 250, fdur: 0.7, q: 0.7, d: 1.2, peak: 0.8 * k });
        grains(c, p, t + dt + 0.03, r, { count: 10, span: 0.9, f0: 1200, f1: 5000, q: 2.5, d: 0.025, peak: 0.25 * k, spread: 0.5 });
      });
      // the final mega blast
      const tf = t + 2.3;
      boom(c, out, tf, { f0: 64, f1: 30, sweep: 1.2, dur: 2.5, peak: 1, drive: 5 });
      nz(c, out, tf, r, { kind: 'white', type: 'lowpass', f0: 9000, f1: 200, fdur: 2, q: 0.6, a: 0.004, d: 3, peak: 0.7, pan: -0.4 });
      nz(c, out, tf, r, { kind: 'white', type: 'lowpass', f0: 8500, f1: 200, fdur: 2.1, q: 0.6, a: 0.004, d: 3, peak: 0.7, pan: 0.4 });
      // metal groan
      const gr = osc(c, 'sawtooth', 140, t + 0.2, 2.2);
      sweep(gr.frequency, t + 0.2, 150, 55, 2.1);
      const gf = filter(c, 'bandpass', 700, 8);
      sweep(gf.frequency, t + 0.2, 900, 250, 2.1);
      const gg = gain(c, 0);
      ahr(gg.gain, t + 0.2, 0.25, 0.3, 1.2, 0.7);
      chain(gr, gf, shaper(c, 2), gg, out);
      rumble(c, out, t + 0.3, r, { a: 0.5, h: 2.6, rel: 2.6, peak: 0.75, cut: 340, total: 6.1 });
    },
  },

  // Building collapse: structural crack, steel groan, crumbling concrete, glass, heavy rumble.
  buildingCollapse: {
    dur: 4.2, stereo: true, variants: 2,
    synth(c, out, t, r) {
      crack(c, out, t, r, 0.7, 1200, 0.04);
      boom(c, out, t, { f0: 90, f1: 30, sweep: 0.4, dur: 0.8, peak: 0.8, drive: 3.5 });
      const gr = osc(c, 'sawtooth', 95, t + 0.1, 1.8);
      sweep(gr.frequency, t + 0.1, 110, 48, 1.6);
      const gf = filter(c, 'bandpass', 500, 10);
      sweep(gf.frequency, t + 0.1, 650, 200, 1.6);
      const gg = gain(c, 0);
      ahr(gg.gain, t + 0.1, 0.22, 0.15, 0.7, 0.8);
      chain(gr, gf, gg, out);
      // crumble: many low-mid grains over a long span
      grains(c, out, t + 0.15, r, { count: 50, span: 2.8, f0: 250, f1: 1400, q: 1.5, d: 0.06, peak: 0.45, spread: 0.9, kind: 'pink' });
      // glass
      grains(c, out, t + 0.05, r, { count: 22, span: 1.4, f0: 4000, f1: 9000, q: 6, d: 0.04, peak: 0.16, spread: 1 });
      // rumble
      nz(c, out, t + 0.1, r, { kind: 'brown', type: 'lowpass', f0: 450, q: 0.6, a: 0.4, hold: 1.4, d: 1.8, peak: 0.85 });
      boom(c, out, t + 1.2, { f0: 70, f1: 25, sweep: 0.5, dur: 1.2, peak: 0.7, drive: 3.5 }); // the floor hits
      nz(c, out, t + 1.2, r, { kind: 'pink', type: 'lowpass', f0: 2500, f1: 300, fdur: 0.6, q: 0.6, d: 1.2, peak: 0.5 });
    },
  },

  // Radio: squelch open, static, and a two-tone talk-permit chirp.
  radio: {
    dur: 0.55, stereo: false, variants: 2,
    synth(c, out, t, r) {
      const bus = gain(c, 1);
      chain(bus, filter(c, 'highpass', 400, 0.7), filter(c, 'lowpass', 3800, 0.7), out);
      nz(c, bus, t, r, { type: 'bandpass', f0: 1800, q: 0.8, a: 0.002, hold: 0.09, d: 0.03, peak: 0.45 });
      grains(c, bus, t, r, { count: 8, span: 0.12, f0: 1500, f1: 3500, q: 2, d: 0.008, peak: 0.4 });
      [[0.14, 1320], [0.21, 1760]].forEach(([dt, f]) => {
        const g = gain(c, 0);
        ahr(g.gain, t + dt, 0.28, 0.004, 0.055, 0.02);
        chain(osc(c, 'square', f, t + dt, 0.1), filter(c, 'lowpass', 3000, 1), g, bus);
      });
      nz(c, bus, t + 0.29, r, { type: 'bandpass', f0: 2200, q: 1, a: 0.002, hold: 0.04, d: 0.05, peak: 0.25 });
    },
  },

  // Countdown: deep woody thock + clean tone (pitched), weighty rather than beepy.
  countdown: {
    dur: 0.7, stereo: false, variants: 1,
    synth(c, out, t, r) {
      nz(c, out, t, r, { type: 'bandpass', f0: 1200, q: 2, d: 0.03, peak: 0.45 });
      boom(c, out, t, { f0: 220, f1: 90, sweep: 0.05, dur: 0.18, peak: 0.8, drive: 2 });
      const f = mtof(69);
      const o = osc(c, 'triangle', f, t, 0.6);
      const g = gain(c, 0);
      perc(g.gain, t, 0.35, 0.003, 0.5);
      chain(o, g, out);
      const o2 = osc(c, 'sine', f * 2, t, 0.4);
      const g2 = gain(c, 0);
      perc(g2.gain, t, 0.12, 0.003, 0.3);
      chain(o2, g2, out);
    },
  },

  go: {
    dur: 1.6, stereo: true, variants: 1,
    synth(c, out, t, r) {
      crack(c, out, t, r, 0.7, 1800, 0.03);
      boom(c, out, t, { f0: 120, f1: 35, sweep: 0.25, dur: 0.6, peak: 1, drive: 3.5 });
      stab(c, out, t, r, [mtof(50), mtof(57), mtof(62), mtof(66), mtof(69)], { a: 0.01, h: 0.35, d: 0.9, peak: 0.55, cut0: 600, cut1: 5500, spread: 0.8 });
      nz(c, out, t, r, { type: 'highpass', f0: 6000, q: 0.5, a: 0.003, d: 1.2, peak: 0.2, pan: -0.4 }); // crash
      nz(c, out, t, r, { type: 'highpass', f0: 5000, q: 0.5, a: 0.003, d: 1.3, peak: 0.2, pan: 0.4 });
    },
  },

  // Victory sting: rising brass triad hits.
  clear: {
    dur: 3.0, stereo: true, variants: 1,
    synth(c, out, t, r) {
      const seq: [number, number[], number][] = [
        [0, [55, 62, 67, 71], 0.18],
        [0.2, [57, 64, 69, 73], 0.18],
        [0.4, [62, 69, 74, 78, 81], 1.4],
      ];
      seq.forEach(([dt, ns, h], i) => {
        stab(c, out, t + dt, r, ns.map(mtof), { a: 0.012, h, d: i === 2 ? 1.2 : 0.15, peak: 0.5, cut0: 700, cut1: 5000, spread: 0.8 });
        boom(c, out, t + dt, { f0: 140, f1: 50, sweep: 0.1, dur: 0.3, peak: i === 2 ? 0.8 : 0.4, drive: 2.5 });
      });
      nz(c, out, t + 0.4, r, { type: 'highpass', f0: 5500, q: 0.5, a: 0.003, d: 2.2, peak: 0.22, pan: -0.5 });
      nz(c, out, t + 0.4, r, { type: 'highpass', f0: 6500, q: 0.5, a: 0.003, d: 2.2, peak: 0.22, pan: 0.5 });
    },
  },

  // Game over: low impact, then a sagging detuned chord sinking into darkness.
  gameover: {
    dur: 3.2, stereo: true, variants: 1,
    synth(c, out, t, r) {
      boom(c, out, t, { f0: 90, f1: 28, sweep: 0.5, dur: 1.2, peak: 0.9, drive: 3.5 });
      nz(c, out, t, r, { kind: 'brown', type: 'lowpass', f0: 1500, f1: 200, fdur: 1, q: 0.6, d: 1.6, peak: 0.6 });
      const lp = filter(c, 'lowpass', 2400, 1.5);
      sweep(lp.frequency, t, 2400, 300, 2.8);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.4, 0.05, 1.0, 1.8);
      chain(lp, shaper(c, 1.5), g, out);
      [50, 53, 57, 62].forEach((m, i) => {
        [-12, 10].forEach((det) => {
          const s = osc(c, 'sawtooth', mtof(m), t, 3.1, det);
          s.frequency.setValueAtTime(mtof(m), t + 0.3);
          s.frequency.exponentialRampToValueAtTime(mtof(m - 2), t + 2.8);
          chain(s, panner(c, (i - 1.5) * 0.4), gain(c, 0.18), lp);
        });
      });
    },
  },
};

export const SFX_NAMES = Object.keys(SFX) as SfxName[];

/** seed for variant v of sound name */
export function sfxSeed(name: SfxName, v: number): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return (h ^ (v * 7919)) >>> 0;
}

export { rng };
