// earth-strike sound: music instruments. Each is rendered offline once into a small
// multisample set (pitched instruments: one sample every few semitones, re-pitched at playback),
// so the realtime sequencer only spawns one buffer source + one gain per note.

import { type Rng, mtof, gain, filter, shaper, panner, noise, osc, chain, perc, ahr, sweep } from './dsp';

export type InstName =
  | 'kick' | 'snare' | 'clap' | 'hatC' | 'hatO' | 'crash' | 'taiko' | 'tom' | 'impact' | 'riser'
  | 'bass' | 'sub' | 'pad' | 'choir' | 'brass' | 'pluck' | 'lead' | 'bell' | 'strings';

export interface InstDef {
  /** sample length (s) */
  dur: number;
  stereo: boolean;
  /** MIDI notes that get their own sample; omitted = unpitched (one sample) */
  roots?: number[];
  /** release time used when a sustained note is cut (s); drums play the whole sample */
  release?: number;
  synth(c: BaseAudioContext, out: AudioNode, t: number, midi: number, r: Rng): void;
}

type C = BaseAudioContext;

function metalCluster(c: C, out: AudioNode, t: number, d: number) {
  // six detuned squares at inharmonic ratios: classic analogue cymbal core
  const hp = filter(c, 'highpass', 7000, 0.8);
  const g = gain(c, 0.18);
  [205.3, 369.6, 304.4, 522.7, 800, 540].forEach((f) => chain(osc(c, 'square', f, t, d), hp));
  chain(hp, g, out);
}

function saws(c: C, dest: AudioNode, f: number, t: number, d: number, dets: number[], spread: number, level: number, stereo: boolean) {
  dets.forEach((det, i) => {
    const s = osc(c, 'sawtooth', f, t, d, det);
    const g = gain(c, level / Math.sqrt(dets.length));
    if (stereo && dets.length > 1) chain(s, g, panner(c, spread * ((i / (dets.length - 1)) * 2 - 1)), dest);
    else chain(s, g, dest);
  });
}

function vibrato(c: C, p: AudioParam, t: number, d: number, rate: number, depthCents: number, delay: number) {
  const l = osc(c, 'sine', rate, t, d);
  const g = gain(c, 0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0, t + delay);
  g.gain.linearRampToValueAtTime(depthCents, t + delay + 0.4);
  chain(l, g);
  g.connect(p);
}

export const INSTRUMENTS: Record<InstName, InstDef> = {
  kick: {
    dur: 0.5, stereo: false,
    synth(c, out, t, _m, r) {
      const o = osc(c, 'sine', 160, t, 0.48);
      o.frequency.setValueAtTime(170, t);
      o.frequency.exponentialRampToValueAtTime(47, t + 0.07);
      o.frequency.exponentialRampToValueAtTime(42, t + 0.4);
      const g = gain(c, 0);
      perc(g.gain, t, 1, 0.001, 0.45);
      chain(o, shaper(c, 2.4), g, out);
      const n = noise(c, 'white', t, 0.02, r);
      const ng = gain(c, 0);
      perc(ng.gain, t, 0.35, 0.0005, 0.012);
      chain(n, filter(c, 'highpass', 2500, 0.7), ng, out);
      const th = osc(c, 'triangle', 110, t, 0.08);
      sweep(th.frequency, t, 230, 90, 0.04);
      const tg = gain(c, 0);
      perc(tg.gain, t, 0.35, 0.001, 0.07);
      chain(th, tg, out);
    },
  },
  snare: {
    dur: 0.45, stereo: false,
    synth(c, out, t, _m, r) {
      const o = osc(c, 'triangle', 200, t, 0.2);
      sweep(o.frequency, t, 240, 170, 0.06);
      const g = gain(c, 0);
      perc(g.gain, t, 0.7, 0.001, 0.14);
      chain(o, shaper(c, 1.8), g, out);
      const n = noise(c, 'white', t, 0.42, r);
      const ng = gain(c, 0);
      perc(ng.gain, t, 0.8, 0.001, 0.32);
      chain(n, filter(c, 'highpass', 1100, 0.7), filter(c, 'peaking', 3500, 1, 4), shaper(c, 1.6), ng, out);
      const n2 = noise(c, 'white', t, 0.05, r);
      const n2g = gain(c, 0);
      perc(n2g.gain, t, 0.5, 0.0005, 0.03);
      chain(n2, filter(c, 'bandpass', 5000, 1), n2g, out);
    },
  },
  clap: {
    dur: 0.4, stereo: true,
    synth(c, out, t, _m, r) {
      [0, 0.011, 0.023, 0.034].forEach((dt, i) => {
        const n = noise(c, 'white', t + dt, i === 3 ? 0.35 : 0.02, r);
        const g = gain(c, 0);
        perc(g.gain, t + dt, i === 3 ? 0.6 : 0.5, 0.0005, i === 3 ? 0.3 : 0.012);
        chain(n, filter(c, 'bandpass', 1300, 1.4), g, panner(c, (i - 1.5) * 0.25), out);
      });
    },
  },
  hatC: {
    dur: 0.12, stereo: false,
    synth(c, out, t, _m, r) {
      const g = gain(c, 0);
      perc(g.gain, t, 0.6, 0.0005, 0.06);
      metalCluster(c, g, t, 0.1);
      const n = noise(c, 'white', t, 0.1, r);
      chain(n, filter(c, 'highpass', 8000, 0.7), gain(c, 0.5), g);
      g.connect(out);
    },
  },
  hatO: {
    dur: 0.6, stereo: false,
    synth(c, out, t, _m, r) {
      const g = gain(c, 0);
      perc(g.gain, t, 0.5, 0.001, 0.5);
      metalCluster(c, g, t, 0.58);
      chain(noise(c, 'white', t, 0.58, r), filter(c, 'highpass', 7500, 0.7), gain(c, 0.5), g);
      g.connect(out);
    },
  },
  crash: {
    dur: 2.4, stereo: true,
    synth(c, out, t, _m, r) {
      [-0.6, 0.6].forEach((pn, i) => {
        const g = gain(c, 0);
        perc(g.gain, t, 0.45, 0.002, 2.2 - i * 0.2);
        metalCluster(c, g, t, 2.3);
        chain(noise(c, 'white', t, 2.3, r), filter(c, 'highpass', 4500 + i * 800, 0.6), gain(c, 0.6), g);
        chain(g, panner(c, pn), out);
      });
    },
  },
  taiko: {
    dur: 1.0, stereo: false,
    synth(c, out, t, _m, r) {
      const o = osc(c, 'sine', 95, t, 0.95);
      o.frequency.setValueAtTime(110, t);
      o.frequency.exponentialRampToValueAtTime(62, t + 0.12);
      const g = gain(c, 0);
      perc(g.gain, t, 1, 0.002, 0.8);
      chain(o, shaper(c, 2.2), g, out);
      const n = noise(c, 'pink', t, 0.3, r);
      const ng = gain(c, 0);
      perc(ng.gain, t, 0.5, 0.001, 0.2);
      chain(n, filter(c, 'lowpass', 900, 1), ng, out);
      const sk = noise(c, 'white', t, 0.03, r);
      const sg = gain(c, 0);
      perc(sg.gain, t, 0.25, 0.0005, 0.02);
      chain(sk, filter(c, 'bandpass', 2000, 1), sg, out);
    },
  },
  tom: {
    dur: 0.6, stereo: false,
    synth(c, out, t, _m, r) {
      const o = osc(c, 'sine', 150, t, 0.55);
      sweep(o.frequency, t, 190, 110, 0.15);
      const g = gain(c, 0);
      perc(g.gain, t, 0.9, 0.001, 0.45);
      chain(o, shaper(c, 1.8), g, out);
      const n = noise(c, 'pink', t, 0.1, r);
      const ng = gain(c, 0);
      perc(ng.gain, t, 0.35, 0.001, 0.08);
      chain(n, filter(c, 'bandpass', 1500, 1), ng, out);
    },
  },
  impact: {
    dur: 2.2, stereo: true,
    synth(c, out, t, _m, r) {
      const o = osc(c, 'sine', 70, t, 2);
      sweep(o.frequency, t, 75, 26, 0.8);
      const g = gain(c, 0);
      perc(g.gain, t, 1, 0.002, 1.8);
      chain(o, shaper(c, 3.5), g, out);
      [-0.5, 0.5].forEach((pn) => {
        const n = noise(c, 'brown', t, 2, r);
        const f = filter(c, 'lowpass', 3000, 0.6);
        sweep(f.frequency, t, 4000, 180, 1.2);
        const ng = gain(c, 0);
        perc(ng.gain, t, 0.7, 0.003, 1.8);
        chain(n, f, ng, panner(c, pn), out);
      });
    },
  },
  riser: {
    dur: 1.6, stereo: true,
    synth(c, out, t, _m, r) {
      [-0.5, 0.5].forEach((pn) => {
        const n = noise(c, 'white', t, 1.6, r);
        const f = filter(c, 'bandpass', 400, 2);
        sweep(f.frequency, t, 300, 7000, 1.5);
        const g = gain(c, 0);
        g.gain.setValueAtTime(0, t);
        g.gain.exponentialRampToValueAtTime(0.35, t + 1.48);
        g.gain.linearRampToValueAtTime(0, t + 1.52);
        chain(n, f, g, panner(c, pn), out);
      });
      const s = osc(c, 'sawtooth', 110, t, 1.55);
      sweep(s.frequency, t, 110, 880, 1.5);
      const sg = gain(c, 0);
      sg.gain.setValueAtTime(0, t);
      sg.gain.linearRampToValueAtTime(0.06, t + 1.48);
      sg.gain.linearRampToValueAtTime(0, t + 1.52);
      chain(s, filter(c, 'lowpass', 3000, 1), sg, out);
    },
  },

  // ---------------------------------------------------------------- pitched
  bass: {
    dur: 1.1, stereo: false, roots: [28, 33, 38, 43, 48], release: 0.06,
    synth(c, out, t, m) {
      const f = mtof(m);
      const lp = filter(c, 'lowpass', 400, 4);
      lp.frequency.setValueAtTime(260, t);
      lp.frequency.exponentialRampToValueAtTime(2200, t + 0.008);
      lp.frequency.setTargetAtTime(420, t + 0.01, 0.09);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.8, 0.003, 0.7, 0.35);
      saws(c, lp, f, t, 1.08, [-8, 7], 0, 0.8, false);
      chain(lp, shaper(c, 2.6), g, out);
      const s = osc(c, 'sine', f, t, 1.08);
      const sg = gain(c, 0);
      ahr(sg.gain, t, 0.3, 0.003, 0.7, 0.35);
      chain(s, sg, out);
    },
  },
  sub: {
    dur: 3.4, stereo: false, roots: [28, 34, 40, 46], release: 0.25,
    synth(c, out, t, m) {
      const s = osc(c, 'sine', mtof(m), t, 3.4);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.45, 0.02, 2.8, 0.5);
      chain(s, shaper(c, 1.8), g, out);
      const s2 = osc(c, 'triangle', mtof(m + 12), t, 3.4);
      const g2 = gain(c, 0);
      ahr(g2.gain, t, 0.14, 0.02, 2.8, 0.5);
      chain(s2, g2, out);
    },
  },
  pad: {
    dur: 3.6, stereo: true, roots: [48, 55, 62, 69, 76], release: 0.7,
    synth(c, out, t, m) {
      const f = mtof(m);
      const lp = filter(c, 'lowpass', 1600, 0.8);
      lp.frequency.setValueAtTime(700, t);
      lp.frequency.linearRampToValueAtTime(2000, t + 1.2);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.5, 0.35, 2.6, 0.6);
      saws(c, lp, f, t, 3.6, [-14, -6, 0, 5, 13], 0.8, 0.7, true);
      chain(osc(c, 'triangle', f / 2, t, 3.6), gain(c, 0.25), lp);
      chain(lp, g, out);
    },
  },
  choir: {
    dur: 3.6, stereo: true, roots: [48, 55, 62, 69], release: 0.8,
    synth(c, out, t, m) {
      const f = mtof(m);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.7, 0.45, 2.4, 0.7);
      const mix = gain(c, 1);
      // "ah" formants
      ([[750, 6, 1], [1150, 8, 0.55], [2600, 10, 0.3]] as const).forEach(([ff, q, lv]) => {
        chain(mix, filter(c, 'bandpass', ff, q), gain(c, lv * 2.2), g);
      });
      [-1, 0, 1].forEach((k) => {
        const s = osc(c, 'sawtooth', f, t, 3.6, k * 9);
        vibrato(c, s.detune, t, 3.6, 5 + k * 0.4, 12, 0.3);
        chain(s, gain(c, 0.4), panner(c, k * 0.6), mix);
      });
      chain(g, filter(c, 'highpass', 180, 0.7), out);
    },
  },
  brass: {
    dur: 1.6, stereo: true, roots: [41, 47, 53, 59, 65, 71], release: 0.15,
    synth(c, out, t, m) {
      const f = mtof(m);
      const lp = filter(c, 'lowpass', 400, 1.5);
      lp.frequency.setValueAtTime(350, t);
      lp.frequency.exponentialRampToValueAtTime(3400, t + 0.06);
      lp.frequency.setTargetAtTime(1500, t + 0.07, 0.2);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.6, 0.02, 1.2, 0.3);
      saws(c, lp, f, t, 1.6, [-10, 0, 9], 0.5, 0.8, true);
      chain(lp, shaper(c, 1.8), g, out);
    },
  },
  pluck: {
    dur: 0.7, stereo: false, roots: [57, 63, 69, 75, 81, 87], release: 0.08,
    synth(c, out, t, m) {
      const f = mtof(m);
      const lp = filter(c, 'lowpass', 5000, 3);
      lp.frequency.setValueAtTime(6000, t);
      lp.frequency.exponentialRampToValueAtTime(700, t + 0.25);
      const g = gain(c, 0);
      perc(g.gain, t, 0.6, 0.002, 0.6);
      chain(osc(c, 'sawtooth', f, t, 0.7, -5), lp);
      chain(osc(c, 'square', f, t, 0.7, 6), gain(c, 0.5), lp);
      chain(lp, g, out);
    },
  },
  lead: {
    dur: 3.0, stereo: false, roots: [60, 66, 72, 78, 84, 90], release: 0.12,
    synth(c, out, t, m) {
      const f = mtof(m);
      const lp = filter(c, 'lowpass', 3200, 2);
      lp.frequency.setValueAtTime(5000, t);
      lp.frequency.setTargetAtTime(2800, t + 0.02, 0.15);
      const g = gain(c, 0);
      ahr(g.gain, t, 0.5, 0.012, 2.6, 0.3);
      [-7, 7].forEach((det) => {
        const s = osc(c, 'sawtooth', f, t, 3, det);
        vibrato(c, s.detune, t, 3, 5.6, 18, 0.25);
        chain(s, gain(c, 0.45), lp);
      });
      const sq = osc(c, 'square', f / 2, t, 3);
      vibrato(c, sq.detune, t, 3, 5.6, 18, 0.25);
      chain(sq, gain(c, 0.18), lp);
      chain(lp, shaper(c, 1.4), g, out);
    },
  },
  bell: {
    dur: 2.6, stereo: false, roots: [62, 68, 74, 80, 86], release: 0.5,
    synth(c, out, t, m) {
      const f = mtof(m);
      const car = osc(c, 'sine', f, t, 2.6);
      const mod = osc(c, 'sine', f * 3.5, t, 2.6);
      const mg = gain(c, 0);
      perc(mg.gain, t, f * 2.2, 0.001, 1.5);
      chain(mod, mg);
      mg.connect(car.frequency);
      const g = gain(c, 0);
      perc(g.gain, t, 0.5, 0.002, 2.5);
      chain(car, g, out);
      const h = osc(c, 'sine', f * 2.76, t, 0.8);
      const hg = gain(c, 0);
      perc(hg.gain, t, 0.08, 0.001, 0.6);
      chain(h, hg, out);
    },
  },
  strings: {
    dur: 0.6, stereo: false, roots: [36, 42, 48, 54, 60], release: 0.06,
    synth(c, out, t, m) {
      const f = mtof(m);
      const lp = filter(c, 'lowpass', 1800, 1.2);
      lp.frequency.setValueAtTime(2600, t);
      lp.frequency.setTargetAtTime(1100, t + 0.01, 0.08);
      const g = gain(c, 0);
      perc(g.gain, t, 0.6, 0.006, 0.5);
      saws(c, lp, f, t, 0.6, [-9, 0, 8], 0, 0.8, false);
      chain(lp, filter(c, 'highpass', 90, 0.7), g, out);
    },
  },
};

export const INST_NAMES = Object.keys(INSTRUMENTS) as InstName[];
