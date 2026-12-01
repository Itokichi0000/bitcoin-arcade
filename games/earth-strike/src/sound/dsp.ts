// earth-strike sound: small DSP helpers shared by SFX and music synthesis.
// Everything here works on any BaseAudioContext (realtime or offline).

export type Rng = () => number;

/** Deterministic PRNG (mulberry32). Variants are rendered from fixed seeds so they are reproducible. */
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const dbToGain = (db: number) => Math.pow(10, db / 20);
/** random in [a, b) */
export const rr = (r: Rng, a: number, b: number) => a + (b - a) * r();
/** multiply by a random +-pct spread */
export const jit = (r: Rng, v: number, pct: number) => v * (1 + (r() * 2 - 1) * pct);

// ---------------------------------------------------------------- noise buffers
// AudioBuffers are not bound to a context, so one set per sample rate is shared by all contexts.
type NoiseKind = 'white' | 'pink' | 'brown';
const noiseCache = new Map<string, AudioBuffer>();

export function noiseBuffer(sampleRate: number, kind: NoiseKind): AudioBuffer {
  const key = kind + sampleRate;
  const hit = noiseCache.get(key);
  if (hit) return hit;
  const len = Math.floor(sampleRate * 2.5);
  const buf = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate });
  const r = rng(kind === 'white' ? 11 : kind === 'pink' ? 23 : 37);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = r() * 2 - 1;
      if (kind === 'white') d[i] = w * 0.9;
      else if (kind === 'pink') {
        // Paul Kellet's refined pink filter
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    // crossfade the loop point so looping noise never clicks
    const xf = 512;
    for (let i = 0; i < xf; i++) {
      const a = i / xf;
      d[i] = d[i] * a + d[len - xf + i] * (1 - a);
    }
  }
  noiseCache.set(key, buf);
  return buf;
}

// ---------------------------------------------------------------- shaper curves
const curveCache = new Map<string, Float32Array<ArrayBuffer>>();
/** tanh soft clipper; drive > 1 adds harmonics (makes lows audible on small TV speakers). */
export function softClipCurve(drive: number, asym = 0): Float32Array<ArrayBuffer> {
  const key = drive.toFixed(2) + '/' + asym.toFixed(2);
  const hit = curveCache.get(key);
  if (hit) return hit;
  const n = 2048;
  const c = new Float32Array(new ArrayBuffer(n * 4));
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = (Math.tanh(drive * (x + asym)) - Math.tanh(drive * asym)) / norm;
  }
  curveCache.set(key, c);
  return c;
}

// ---------------------------------------------------------------- node builders
export function gain(c: BaseAudioContext, v = 1): GainNode {
  const g = c.createGain();
  g.gain.value = v;
  return g;
}

export function filter(c: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.707, gainDb = 0): BiquadFilterNode {
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gainDb;
  return f;
}

export function shaper(c: BaseAudioContext, drive: number, asym = 0): WaveShaperNode {
  const s = c.createWaveShaper();
  s.curve = softClipCurve(drive, asym);
  s.oversample = '2x';
  return s;
}

export function panner(c: BaseAudioContext, pan: number): StereoPannerNode {
  const p = c.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  return p;
}

/** Start a looping noise source at a random offset. */
export function noise(c: BaseAudioContext, kind: NoiseKind, t: number, dur: number, r: Rng, rate = 1): AudioBufferSourceNode {
  const s = c.createBufferSource();
  s.buffer = noiseBuffer(c.sampleRate, kind);
  s.loop = true;
  s.playbackRate.value = rate;
  s.start(t, r() * 2);
  s.stop(t + dur + 0.02);
  return s;
}

export function osc(c: BaseAudioContext, type: OscillatorType, freq: number, t: number, dur: number, detune = 0): OscillatorNode {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.detune.value = detune;
  o.start(t);
  o.stop(t + dur + 0.02);
  return o;
}

/** chain(a, b, c) connects a->b->c and returns c */
export function chain<T extends AudioNode>(...nodes: [...AudioNode[], T]): T {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return nodes[nodes.length - 1] as T;
}

/**
 * Percussive amplitude envelope on a gain param: 0 -> peak in `a` sec, then exponential decay
 * with time constant so that it is ~-60 dB after `d` sec.
 */
export function perc(p: AudioParam, t: number, peak: number, a: number, d: number) {
  p.cancelScheduledValues(t);
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + Math.max(0.0005, a));
  p.setTargetAtTime(0, t + a, d / 6.9);
}

/** Attack/hold/release envelope. */
export function ahr(p: AudioParam, t: number, peak: number, a: number, h: number, r: number) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + a);
  p.setValueAtTime(peak, t + a + h);
  p.setTargetAtTime(0, t + a + h, r / 5);
}

/** Exponential sweep helper that tolerates 0 targets. */
export function sweep(p: AudioParam, t: number, from: number, to: number, dur: number) {
  p.setValueAtTime(from, t);
  p.exponentialRampToValueAtTime(Math.max(1e-4, to), t + dur);
}

// ---------------------------------------------------------------- reverb IR
/**
 * Procedural stereo impulse response: a few early reflections (street canyon slaps) and a
 * diffuse tail whose high end darkens over time.
 */
export function makeImpulse(sampleRate: number, seconds: number, seed = 5): AudioBuffer {
  const len = Math.floor(sampleRate * seconds);
  const buf = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate });
  const r = rng(seed);
  const pre = Math.floor(sampleRate * 0.012);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const tt = (i - pre) / sampleRate;
      const env = Math.exp(-tt * (6.9 / seconds)) * Math.min(1, tt / 0.02);
      // one-pole lowpass whose cutoff falls over time
      const k = 0.65 * Math.exp(-tt * 2.2) + 0.06;
      lp += k * ((r() * 2 - 1) - lp);
      d[i] = lp * env * 0.55;
    }
    // early reflections (different per channel for width)
    const refl = ch === 0 ? [0.019, 0.037, 0.061, 0.083] : [0.024, 0.043, 0.055, 0.097];
    refl.forEach((s, j) => {
      const idx = Math.floor(s * sampleRate);
      if (idx < len) d[idx] += (0.5 - j * 0.09) * (r() < 0.5 ? -1 : 1);
    });
  }
  return buf;
}
