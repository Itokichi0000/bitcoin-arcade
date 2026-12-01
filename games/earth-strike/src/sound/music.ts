// earth-strike sound: lookahead step sequencer playing pre-rendered instrument samples.
// - layers are switched on/off at bar lines from the current intensity
// - state changes cross-fade on the beat (next half-bar for songs, next beat for stingers)
// - every source is tracked so pause()/dispose() can silence everything at once

import { INSTRUMENTS, type InstName } from './instruments';
import { SONGS, type MusicState, type SongDef, type StepCtx } from './songs';

export type SampleBank = Map<string, AudioBuffer>;

export function instKey(inst: InstName, root?: number) {
  return root === undefined ? inst : `${inst}:${root}`;
}

const LOOKAHEAD = 0.14;
const LAYER_THRESH = [0, 0.06, 0.38, 0.7];

interface Running {
  name: Exclude<MusicState, 'off'>;
  def: SongDef;
  out: GainNode;
  pump: GainNode;
  layers: GainNode[];
  pans: Map<string, AudioNode>;
  step: number;
  nextTime: number;
  sd: number;
  on: boolean[];
  /** stop scheduling at this time (fading out) */
  stopAt: number;
  finished: boolean;
}

export class Music {
  private songs: Running[] = [];
  private current: Running | null = null;
  private desired: MusicState = 'off';
  private intensity = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private paused = false;
  private disposed = false;
  private needsApply = false;
  /** last few transitions (dev / tests): when, and where it fell on the old song's beat grid */
  readonly log: { to: MusicState; requested: number; at: number; beatPhase: number }[] = [];

  constructor(
    private ctx: BaseAudioContext,
    private out: AudioNode,
    private bank: () => SampleBank | null,
    private now: () => number = () => ctx.currentTime,
  ) {}

  setIntensity(x: number) {
    this.intensity = Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
  }

  getState() {
    return this.desired;
  }

  setState(state: MusicState) {
    if (this.disposed || state === this.desired) return;
    this.desired = state;
    this.needsApply = true;
    if (!this.bank() || this.paused) return; // started from pump() when ready / on resume
    this.applyState();
  }

  private applyState() {
    this.needsApply = false;
    const now = this.now();
    const state = this.desired;
    const cur = this.current;
    if (cur && cur.name === state && !cur.finished) return;
    let tSwitch = now + 0.06;
    if (cur && !cur.finished) {
      // quantize to the next beat of the current song
      const grid = 4; // next beat: musical, and quick enough that the music reacts to the game
      const elapsedSteps = Math.max(0, (now + 0.05 - (cur.nextTime - cur.step * cur.sd)) / cur.sd);
      const target = Math.ceil(elapsedSteps / grid) * grid;
      tSwitch = Math.max(now + 0.05, cur.nextTime - (cur.step - target) * cur.sd);
      const fade = 4 * cur.sd * (state === 'off' ? 4 : 2); // 2 beats (4 for off)
      const g = cur.out.gain;
      g.cancelScheduledValues(tSwitch);
      g.setValueAtTime(g.value || 1, tSwitch);
      g.linearRampToValueAtTime(0, tSwitch + fade);
      cur.stopAt = tSwitch + fade;
    }
    if (this.log.length > 16) this.log.shift();
    this.log.push({
      to: state, requested: +now.toFixed(3), at: +tSwitch.toFixed(3),
      // 0 = exactly on a beat of the outgoing song
      beatPhase: cur && !cur.finished ? +((((tSwitch - (cur.nextTime - cur.step * cur.sd)) / (cur.sd * 4)) % 1 + 1) % 1).toFixed(4) : 0,
    });
    this.current = null;
    if (state === 'off') return;
    const def = SONGS[state];
    const run = this.makeRunning(state, def, tSwitch);
    // the new song enters on the beat with a short swell so its downbeat still punches
    const g = run.out.gain;
    g.setValueAtTime(cur && !cur.finished ? 0.35 : 1, tSwitch);
    g.linearRampToValueAtTime(1, tSwitch + 2 * 4 * run.sd * 0.5);
    this.songs.push(run);
    this.current = run;
  }

  private makeRunning(name: Exclude<MusicState, 'off'>, def: SongDef, t0: number): Running {
    const c = this.ctx;
    const out = c.createGain();
    const trim = c.createGain();
    trim.gain.value = def.gain ?? 1;
    out.connect(trim);
    trim.connect(this.out);
    const pump = c.createGain();
    pump.connect(out);
    const layers = [0, 1, 2, 3].map((i) => {
      const g = c.createGain();
      g.gain.value = 0;
      g.connect(i === 0 ? pump : out);
      return g;
    });
    return { name, def, out, pump, layers, pans: new Map(), step: 0, nextTime: t0, sd: 60 / def.bpm / 4, on: [false, false, false, false], stopAt: Infinity, finished: false };
  }

  /** schedule everything up to `until` (called from the engine timer, or manually for offline renders) */
  pump(until = this.now() + LOOKAHEAD) {
    if (this.disposed || this.paused) return;
    const bank = this.bank();
    if (!bank) return;
    if (this.needsApply) this.applyState();
    for (const r of this.songs) {
      while (!r.finished && r.nextTime < until && r.nextTime < r.stopAt) {
        this.scheduleStep(r, bank);
        r.step++;
        const swing = r.def.swing ?? 0;
        r.nextTime += r.sd * (r.step % 2 === 1 ? 1 + swing : 1 - swing);
        if (!r.def.loop && r.step >= r.def.bars * 16) r.finished = true;
      }
    }
    // retire songs whose fade is over / one-shots that have rung out
    const now = this.now();
    this.songs = this.songs.filter((r) => {
      const done = (r.stopAt !== Infinity && now > r.stopAt + 0.3) || (r.finished && now > r.nextTime + 4);
      if (done) {
        r.out.disconnect();
        if (this.current === r) this.current = null;
      }
      return !done;
    });
  }

  private scheduleStep(r: Running, bank: SampleBank) {
    const s = r.step % 16;
    const abs = Math.floor(r.step / 16);
    const bar = abs % r.def.bars;
    const t = r.nextTime;
    if (s === 0) {
      // layer decisions are made on bar lines so the arrangement breathes musically
      const x = r.def.intensity ? this.intensity : 1;
      LAYER_THRESH.forEach((th, i) => {
        const on = i === 0 || x >= th;
        if (on !== r.on[i] || abs === 0) {
          const p = r.layers[i].gain;
          p.cancelScheduledValues(t);
          p.setTargetAtTime(on ? 1 : 0, t, on ? 0.02 : 0.5);
          r.on[i] = on;
        }
      });
      // a crash + impact marks the very first downbeat of a stage song
      if (abs === 0 && r.def.intensity) {
        this.playHit(r, bank, 'crash', 0.5, 0, 0, 1, t);
        this.playHit(r, bank, 'impact', 0.4, 0, 0, 1, t);
      }
    }
    const ctx: StepCtx = {
      bar, abs, s, t, sd: r.sd, on: r.on,
      n: (inst, midi, len, vel, layer, pan = 0) => {
        if (!r.on[layer]) return;
        this.playNote(r, bank, inst, midi, len * r.sd, vel, layer, pan, t);
      },
      hit: (inst, vel, layer, pan = 0, rate = 1, dt = 0) => {
        if (!r.on[layer]) return;
        this.playHit(r, bank, inst, vel, layer, pan, rate, t + dt);
      },
      pump: (depth = 0.4) => {
        const p = r.pump.gain;
        p.cancelScheduledValues(t);
        p.setValueAtTime(1, t);
        p.linearRampToValueAtTime(1 - depth, t + 0.012);
        p.setTargetAtTime(1, t + 0.03, r.sd * 1.2);
      },
    };
    r.def.step(ctx);
  }

  private dest(r: Running, layer: number, pan: number): AudioNode {
    const p = Math.round(pan * 10) / 10;
    if (p === 0) return r.layers[layer];
    const key = layer + ':' + p;
    let node = r.pans.get(key);
    if (!node) {
      const sp = this.ctx.createStereoPanner();
      sp.pan.value = p;
      sp.connect(r.layers[layer]);
      r.pans.set(key, sp);
      node = sp;
    }
    return node;
  }

  private start(buf: AudioBuffer, rate: number, g: GainNode, t: number, stopAt: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(g);
    const when = Math.max(t, this.ctx.currentTime);
    src.start(when, when - t > 0 && when - t < buf.duration ? when - t : 0);
    src.stop(Math.max(when + 0.01, stopAt));
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      src.disconnect();
      g.disconnect();
    };
  }

  private playHit(r: Running, bank: SampleBank, inst: InstName, vel: number, layer: number, pan: number, rate: number, t: number) {
    const buf = bank.get(instKey(inst));
    if (!buf) return;
    const g = this.ctx.createGain();
    g.gain.value = vel;
    g.connect(this.dest(r, layer, pan));
    this.start(buf, rate, g, t, t + buf.duration / rate);
  }

  private playNote(r: Running, bank: SampleBank, inst: InstName, midi: number, dur: number, vel: number, layer: number, pan: number, t: number) {
    const def = INSTRUMENTS[inst];
    const roots = def.roots;
    if (!roots) return this.playHit(r, bank, inst, vel, layer, pan, 1, t);
    let root = roots[0];
    for (const rt of roots) if (Math.abs(rt - midi) < Math.abs(root - midi)) root = rt;
    const buf = bank.get(instKey(inst, root));
    if (!buf) return;
    const rate = Math.pow(2, (midi - root) / 12);
    const rel = def.release ?? 0.1;
    const maxDur = buf.duration / rate - rel - 0.02;
    const d = Math.max(0.03, Math.min(dur, maxDur));
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vel, t);
    g.gain.setValueAtTime(vel, t + d);
    g.gain.setTargetAtTime(0, t + d, rel / 4);
    g.connect(this.dest(r, layer, pan));
    this.start(buf, rate, g, t, t + d + rel + 0.02);
  }

  /** stop every source immediately (pause / dispose) */
  private silence(when?: number) {
    const list = [...this.sources];
    list.forEach((s) => {
      s.onended = null;
      try { s.stop(when); } catch { /* not started */ }
    });
    this.sources.clear();
    const drop = () => list.forEach((s) => s.disconnect());
    if (when === undefined || typeof setTimeout === 'undefined') drop();
    else setTimeout(drop, Math.max(0, (when - this.ctx.currentTime) * 1000) + 60);
  }

  pause(when = this.ctx.currentTime) {
    if (this.paused || this.disposed) return;
    this.paused = true;
    this.silence(when);
    // drop fading-out songs; keep the current one and restart it from its next bar on resume
    for (const r of this.songs) if (r !== this.current) r.out.disconnect();
    this.songs = this.current ? [this.current] : [];
  }

  resume() {
    if (!this.paused || this.disposed) return;
    this.paused = false;
    const now = this.now();
    const r = this.current;
    if (r && r.name === this.desired && !r.finished) {
      r.step = Math.ceil(r.step / 16) * 16;
      r.nextTime = now + 0.08;
      r.stopAt = Infinity;
      r.on = [false, false, false, false];
      const g = r.out.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0, now);
      g.linearRampToValueAtTime(1, now + 0.4);
    } else {
      if (r) r.out.disconnect();
      this.songs = [];
      this.current = null;
      // a looping song that was requested while paused starts now; finished stingers stay finished
      if (this.desired !== 'off' && (!r || r.name !== this.desired)) this.needsApply = true;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.silence();
    for (const r of this.songs) r.out.disconnect();
    this.songs = [];
    this.current = null;
    this.disposed = true;
  }

  get activeSources() {
    return this.sources.size;
  }
}
