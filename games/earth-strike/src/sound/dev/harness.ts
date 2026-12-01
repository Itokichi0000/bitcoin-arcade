// Dev-only: offline renders + meters for the earth-strike sound set.
// Bundled and driven by dev/render.mjs in headless Chrome. Not imported by the game.

import { createSoundEngine, type SfxName, type MusicState } from '../index';
import { SFX_NAMES } from '../sfx';

const SR = 48000;

// ---------------------------------------------------------------- meters
class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0; x1 = 0; x2 = 0; y1 = 0; y2 = 0;
  static make(type: 'highshelf' | 'highpass' | 'lowpass', fc: number, q: number, gainDb = 0, fs = SR) {
    const f = new Biquad();
    const A = Math.pow(10, gainDb / 40);
    const w = (2 * Math.PI * fc) / fs;
    const cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'highshelf') {
      const sq = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cs + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - sq);
      a0 = (A + 1) - (A - 1) * cs + sq; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - sq;
    } else if (type === 'highpass') {
      b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al;
    } else {
      b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al;
    }
    f.b0 = b0 / a0; f.b1 = b1 / a0; f.b2 = b2 / a0; f.a1 = a1 / a0; f.a2 = a2 / a0;
    return f;
  }
  run(x: Float32Array): Float32Array {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      const v = this.b0 * x[i] + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1; this.x1 = x[i]; this.y2 = this.y1; this.y1 = v; y[i] = v;
    }
    return y;
  }
}

const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -120);

function kweight(ch: Float32Array) {
  return Biquad.make('highpass', 38.135, 0.5003).run(Biquad.make('highshelf', 1681.97, 0.7072, 3.9998).run(ch));
}

/** ITU-R BS.1770-4: integrated (gated) loudness, momentary max (400 ms) and short-term max (3 s) */
function loudness(chs: Float32Array[]) {
  const k = chs.map(kweight);
  const n = k[0].length;
  const blockMs = (len: number, hop: number) => {
    const out: number[] = [];
    for (let s = 0; s + len <= n; s += hop) {
      let sum = 0;
      for (const c of k) for (let i = s; i < s + len; i++) sum += c[i] * c[i];
      out.push(sum / len);
    }
    return out;
  };
  const toL = (ms: number) => -0.691 + 10 * Math.log10(Math.max(1e-12, ms));
  const m = blockMs(Math.floor(0.4 * SR), Math.floor(0.1 * SR));
  const st = n >= 3 * SR ? blockMs(3 * SR, Math.floor(0.5 * SR)) : [];
  const absG = m.filter((v) => toL(v) > -70);
  let integ = -120;
  if (absG.length) {
    const rel = toL(absG.reduce((a, b) => a + b, 0) / absG.length) - 10;
    const g2 = absG.filter((v) => toL(v) > rel);
    if (g2.length) integ = toL(g2.reduce((a, b) => a + b, 0) / g2.length);
  }
  return {
    lufsI: +integ.toFixed(1),
    lufsMmax: +(m.length ? Math.max(...m.map(toL)) : -120).toFixed(1),
    lufsSmax: +(st.length ? Math.max(...st.map(toL)) : -120).toFixed(1),
  };
}

function measure(buf: AudioBuffer) {
  const chs = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i));
  let peak = 0, sum = 0, lastLoud = 0;
  const n = chs[0].length;
  for (const c of chs) for (let i = 0; i < n; i++) {
    const a = Math.abs(c[i]);
    if (a > peak) peak = a;
    sum += c[i] * c[i];
    if (a > 0.001) lastLoud = Math.max(lastLoud, i);
  }
  const rms = Math.sqrt(sum / (n * chs.length));
  // energy share above 150 Hz (what a TV speaker can actually reproduce)
  const mono = new Float32Array(n);
  for (const c of chs) for (let i = 0; i < n; i++) mono[i] += c[i] / chs.length;
  const lo = Biquad.make('lowpass', 150, 0.707).run(mono);
  let eLo = 0, eAll = 0;
  for (let i = 0; i < n; i++) { eLo += lo[i] * lo[i]; eAll += mono[i] * mono[i]; }
  // stereo correlation (1 = mono)
  let corr = 1;
  if (chs.length === 2) {
    let lr = 0, ll = 0, rr = 0;
    for (let i = 0; i < n; i++) { lr += chs[0][i] * chs[1][i]; ll += chs[0][i] ** 2; rr += chs[1][i] ** 2; }
    corr = lr / Math.sqrt(ll * rr || 1);
  }
  // abrupt cut detector: a 2 ms window louder than -45 dBFS followed within 6 ms by a drop of
  // more than 24 dB (a source stopped while its envelope was still open = audible click)
  const W = Math.floor(0.002 * SR);
  const win: number[] = [];
  for (let s = 0; s + W <= n; s += W) {
    let m = 0;
    for (let i = s; i < s + W; i++) m = Math.max(m, Math.abs(mono[i]));
    win.push(db(m));
  }
  const cuts: number[] = [];
  for (let i = 0; i + 3 < win.length; i++) {
    if (win[i] > -45 && Math.max(win[i + 1], win[i + 2], win[i + 3]) < win[i] - 24) {
      cuts.push(+((i * W) / SR).toFixed(3));
      i += 10;
    }
  }
  return {
    cuts,
    peakDb: +db(peak).toFixed(1),
    rmsDb: +db(rms).toFixed(1),
    crestDb: +(db(peak) - db(rms)).toFixed(1),
    ...loudness(chs),
    above150: +(1 - eLo / (eAll || 1)).toFixed(2),
    corr: +corr.toFixed(2),
    lenS: +(lastLoud / SR).toFixed(2),
    clipped: peak >= 0.999,
  };
}

function wavB64(buf: AudioBuffer): string {
  const ch = buf.numberOfChannels, n = buf.length;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o: number, s: string) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); data.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
  data.setUint32(24, SR, true); data.setUint32(28, SR * ch * 2, true); data.setUint16(32, ch * 2, true);
  data.setUint16(34, 16, true); w(36, 'data'); data.setUint32(40, n * ch * 2, true);
  const chs = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    data.setInt16(o, Math.max(-1, Math.min(1, chs[c][i])) * 32767, true); o += 2;
  }
  const bytes = new Uint8Array(data.buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** tiny peak envelope for an ASCII / SVG waveform view */
function envelope(buf: AudioBuffer, points = 120) {
  const c = buf.getChannelData(0);
  const step = Math.floor(c.length / points);
  const out: number[] = [];
  for (let p = 0; p < points; p++) {
    let m = 0;
    for (let i = p * step; i < (p + 1) * step; i++) m = Math.max(m, Math.abs(c[i]));
    out.push(+m.toFixed(3));
  }
  return out;
}

// ---------------------------------------------------------------- scenes
type Engine = ReturnType<typeof createSoundEngine>;
const TICK = 0.05;

/**
 * Offline render that behaves like the realtime game: the context is suspended every 50 ms and
 * `tick` runs (scheduler pump + game events), so only ~150 ms of notes are ever queued, as in
 * the browser. That makes the speed figure a fair proxy for realtime audio-thread load.
 */
async function renderScene(seconds: number, setup: (e: Engine) => void, tick?: (e: Engine, t: number) => void) {
  const oc = new OfflineAudioContext(2, Math.ceil(seconds * SR), SR);
  const e = createSoundEngine(oc, oc.destination, { manualClock: true });
  await e.ready;
  setup(e);
  if (tick) {
    tick(e, 0);
    e.pumpTo(0);
    for (let t = TICK; t < seconds - TICK; t += TICK) {
      const tt = Math.round(t / TICK) * TICK;
      oc.suspend(tt).then(() => {
        tick(e, tt);
        e.pumpTo(tt);
        oc.resume();
      });
    }
  }
  const t0 = performance.now();
  const buf = await oc.startRendering();
  const ms = performance.now() - t0;
  return { buf, renderMs: Math.round(ms), realtimeX: +((seconds * 1000) / ms).toFixed(1) };
}

async function sfx(name: SfxName, wav = true) {
  const { buf } = await renderScene(sfxLen(name), (e) => e.playAt(name, 0.02));
  return { name, ...measure(buf), env: envelope(buf), wav: wav ? wavB64(buf) : '' };
}
function sfxLen(name: SfxName) {
  return ({ bomb: 5, bossDie: 8, explosionL: 4.2, buildingCollapse: 5, ufoHum: 3.4, clear: 3.8, gameover: 4, bossAlarm: 3.2 } as Record<string, number>)[name] ?? 2.2;
}

/** music state with intensity schedule [[time, intensity], ...] */
async function music(state: MusicState, seconds: number, sched: [number, number][], label = state as string) {
  const { buf, realtimeX } = await renderScene(seconds, (e) => e.music(state), (e, t) => {
    let x = sched[0][1];
    for (const [ts, v] of sched) if (t >= ts) x = v;
    e.setIntensity(x);
  });
  return { name: label, ...measure(buf), realtimeX, env: envelope(buf, 200), wav: wavB64(buf) };
}

/** song transitions: title -> stage1 -> stage2 -> boss -> clear */
async function transitions() {
  const T = 40;
  const switches: [number, MusicState][] = [[0, 'title'], [5.1, 'stage1'], [13.3, 'stage2'], [21.7, 'boss'], [29.2, 'clear']];
  let si = 0;
  let log: unknown = null;
  const { buf, realtimeX } = await renderScene(T, (e) => e.setIntensity(0.8), (e, t) => {
    while (si < switches.length && switches[si][0] <= t + 1e-6) e.music(switches[si++][1]);
    log = e.stats().transitions;
  });
  return { name: 'transitions', ...measure(buf), realtimeX, log, env: envelope(buf, 400), wav: wavB64(buf) };
}

/** a heavy battle: stage music + machine-gun bursts, bug deaths, explosions, a bomb */
async function battle(withMusic: boolean, withSfx: boolean, label: string) {
  const T = 24;
  const r = mul(7);
  const events: [number, SfxName, number][] = [];
  if (withSfx) {
    for (let b = 0; b < 8; b++) {
      const t0 = 1 + b * 2.7;
      for (let t = t0; t < t0 + 1.6; t += 0.085) events.push([t, 'mg', (r() - 0.5) * 0.3]);
      for (let k = 0; k < 5; k++) events.push([t0 + 0.2 + r() * 1.5, 'bugDie', r() * 2 - 1]);
      events.push([t0 + 0.8, 'explosionS', r() - 0.5]);
      events.push([t0 + r() * 2, 'bugScreech', r() * 2 - 1]);
      if (b % 3 === 1) events.push([t0 + 1.2, 'acidSpit', r() - 0.5]);
    }
    events.push([9.5, 'explosionL', 0.3], [12.2, 'shieldHit', 0], [15.0, 'bomb', 0], [19.0, 'buildingCollapse', -0.4], [6.0, 'multikill', 0]);
  }
  events.sort((a, b) => a[0] - b[0]);
  let ei = 0;
  const { buf, realtimeX } = await renderScene(T, (e) => { if (withMusic) e.music('stage1'); }, (e, t) => {
    e.setIntensity(Math.min(1, t / 14));
    while (ei < events.length && events[ei][0] < t + TICK) {
      const [et, n, pan] = events[ei++];
      e.playAt(n, Math.max(et, t), { pan });
    }
  });
  return { name: label, ...measure(buf), realtimeX, env: envelope(buf, 240), wav: wavB64(buf) };
}

function mul(seed: number) {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** realtime context: cost of play() on the main thread, voice cap, pause/resume/dispose cleanliness */
async function realtimeCheck() {
  const ctx = new AudioContext({ sampleRate: SR });
  await ctx.resume();
  const t0 = performance.now();
  const e = createSoundEngine(ctx, ctx.destination);
  const createMs = performance.now() - t0;
  const tr = performance.now();
  let sfxReadyMs = -1, musicReadyMs = -1;
  // main-thread jank while prerendering: longest gap between 4 ms timers
  let lastT = performance.now(), maxGap = 0;
  while (sfxReadyMs < 0 || musicReadyMs < 0) {
    await new Promise((res) => setTimeout(res, 4));
    const nowT = performance.now();
    maxGap = Math.max(maxGap, nowT - lastT);
    lastT = nowT;
    const st = e.stats();
    if (st.sfxReady && sfxReadyMs < 0) sfxReadyMs = Math.round(nowT - tr);
    if (st.musicReady && musicReadyMs < 0) musicReadyMs = Math.round(nowT - tr);
    if (nowT - tr > 20000) break;
  }
  await e.ready;
  const prerenderMs = performance.now() - tr;
  console.log(`sfxReady ${sfxReadyMs} ms, musicReady ${musicReadyMs} ms, max main-thread gap ${maxGap.toFixed(1)} ms`);
  e.music('stage1');
  e.setIntensity(1);
  await new Promise((res) => setTimeout(res, 600));
  // hammer: 400 play() calls in 2 s worth of frames
  const costs: number[] = [];
  let maxVoices = 0;
  for (let f = 0; f < 120; f++) {
    const a = performance.now();
    e.play('mg'); e.play('bugDie', { pan: Math.random() * 2 - 1 }); e.play('explosionS'); e.play('bugScreech');
    costs.push(performance.now() - a);
    maxVoices = Math.max(maxVoices, e.stats().voices);
    await new Promise((res) => setTimeout(res, 16));
  }
  const s1 = e.stats();
  e.pause(); e.pause();
  await new Promise((res) => setTimeout(res, 300));
  const sPaused = e.stats();
  e.resume(); e.resume();
  await new Promise((res) => setTimeout(res, 800));
  const sResumed = e.stats();
  e.dispose(); e.dispose();
  await new Promise((res) => setTimeout(res, 200));
  const sDisposed = e.stats();
  e.play('mg'); // must be a no-op
  const renderCapacity = (ctx as unknown as { renderCapacity?: unknown }).renderCapacity ? 'available' : 'n/a';
  await ctx.close();
  costs.sort((a, b) => a - b);
  return {
    createMs: +createMs.toFixed(1), prerenderMs: Math.round(prerenderMs),
    play4CallsMs: { median: +costs[60].toFixed(3), p95: +costs[114].toFixed(3), max: +costs[119].toFixed(3) },
    maxVoices, during: s1, paused: sPaused, resumed: sResumed, disposed: sDisposed, renderCapacity,
  };
}

/** engine with nothing playing: cost of the fixed graph (reverb, compressors) */
async function baseline() {
  const { realtimeX } = await renderScene(20, () => {}, () => {});
  return { name: 'baseline', realtimeX };
}

declare global { interface Window { ESH: unknown } }
window.ESH = { SFX_NAMES, sfx, music, transitions, battle, realtimeCheck, baseline };
