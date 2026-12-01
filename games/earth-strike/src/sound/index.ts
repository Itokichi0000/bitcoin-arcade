// earth-strike sound — public entry.
//
//   const sound = createSound(audioCtx, audioCtx.destination);
//   sound.music('stage1'); sound.setIntensity(0.6); sound.play('mg', { pan: -0.2 });
//
// Design (why it is cheap at 60 fps):
// - Every SFX variant and every music instrument sample is synthesised ONCE with
//   OfflineAudioContext (off the main thread) and cached per sample rate for the whole page.
//   A play() call then costs one AudioBufferSourceNode + one GainNode + one StereoPannerNode.
// - Until the cache is ready (a few hundred ms after the first createSound) play() falls back to
//   synthesising the same sound live, so nothing is ever silent.
// - No AudioWorklet is needed: all processing is native nodes. One convolver (shared reverb),
//   two compressors (SFX glue, master limiter).
// - Voice limits: per-sound caps + global cap with oldest-voice stealing, per-sound minimum
//   retrigger gap, and level compensation when the same sound stacks up (rapid fire stays
//   comfortable instead of building into a wall of noise).
// - Ducking: big events dip the music and the small-SFX bus for a moment.

import { dbToGain, makeImpulse, rng } from './dsp';
import { SFX, SFX_NAMES, sfxSeed, type SfxName } from './sfx';
import { INSTRUMENTS, INST_NAMES } from './instruments';
import { Music, instKey, type SampleBank } from './music';
import type { MusicState } from './songs';
import { renderAll, type RenderJob } from './render';

export type { SfxName } from './sfx';
export type { MusicState } from './songs';

export interface PlayOpts {
  /** -1 (left) .. 1 (right) */
  pan?: number;
  /** linear multiplier on the designed level */
  gain?: number;
  /** playback-rate multiplier (1 = designed pitch) */
  pitch?: number;
}

export interface Sound {
  play(name: SfxName, opts?: PlayOpts): void;
  music(state: MusicState): void;
  setIntensity(x: number): void;
  pause(): void;
  resume(): void;
  dispose(): void;
}

// ---------------------------------------------------------------- mix table
// Levels in dB, tuned with the offline meter (see dev/). Frequent sounds sit lower.
const LEVEL: Record<SfxName, number> = {
  mg: 0.1, shotgun: -2.7, rocket: -6.6, laser: -4.1, explosionS: -3.8, explosionL: -6.1, bugDie: 2.0,
  bugScreech: -9.3, acidSpit: 0.8, shieldHit: 3.1, shieldLow: -14.7, pickup: -4.7, bomb: -6.0,
  combo: -6.7, multikill: -7.4, ufoHum: -12.9, walkerStep: -5.9, bossAlarm: -9.7, weakOpen: -10.8,
  bossDie: -5.8, buildingCollapse: -9.0, radio: -12.6, countdown: 1.4, go: -8.0, clear: -8.8,
  gameover: -12.1,
};
/** max simultaneous voices per sound */
const CAP: Partial<Record<SfxName, number>> = {
  mg: 4, shotgun: 3, rocket: 3, laser: 3, explosionS: 5, explosionL: 3, bugDie: 5, bugScreech: 3,
  acidSpit: 4, shieldHit: 2, ufoHum: 3, walkerStep: 3, buildingCollapse: 2, weakOpen: 2, combo: 2, pickup: 2,
};
/** minimum seconds between two starts of the same sound */
const GAP: Partial<Record<SfxName, number>> = {
  mg: 0.05, shotgun: 0.12, laser: 0.06, bugDie: 0.025, explosionS: 0.03, bugScreech: 0.12, acidSpit: 0.05,
  shieldHit: 0.12, shieldLow: 0.5, combo: 0.04, radio: 0.3, countdown: 0.2, bossAlarm: 0.8, bomb: 0.4,
};
/** random pitch spread (fraction) */
const PJIT: Partial<Record<SfxName, number>> = {
  mg: 0.035, shotgun: 0.03, rocket: 0.04, laser: 0.04, explosionS: 0.06, explosionL: 0.04, bugDie: 0.08,
  bugScreech: 0.06, acidSpit: 0.08, shieldHit: 0.03, walkerStep: 0.03, buildingCollapse: 0.04, ufoHum: 0.03,
};
/** ducking: music dip (dB), small-sfx dip (dB), hold (s) */
const DUCK: Partial<Record<SfxName, [number, number, number]>> = {
  explosionL: [-6, -4, 0.35], bomb: [-12, -9, 1.0], bossDie: [-14, -8, 2.5], buildingCollapse: [-5, -3, 0.6],
  bossAlarm: [-6, 0, 1.6], walkerStep: [-3, 0, 0.15], radio: [-5, 0, 0.6], clear: [-6, 0, 1.2],
  gameover: [-6, 0, 1.2], go: [-4, 0, 0.5], multikill: [-3, 0, 0.4], shieldHit: [-3, -2, 0.2], rocket: [-2, 0, 0.2],
};
/** sounds that bypass the small bus (they are the ones doing the ducking) */
const BIG = new Set<SfxName>(['explosionL', 'bomb', 'bossDie', 'buildingCollapse', 'bossAlarm', 'clear', 'gameover', 'go', 'multikill', 'walkerStep', 'shieldHit', 'radio']);
const MAX_VOICES = 28;
const MUSIC_DB = -15;

// ---------------------------------------------------------------- shared render cache
interface Bank { sfx: Map<string, AudioBuffer>; inst: SampleBank; sfxReady: boolean; instReady: boolean; promise: Promise<void> }
const banks = new Map<number, Bank>();

function sfxJobs(): RenderJob[] {
  // render the most frequent sounds first so the live fallback is needed as briefly as possible
  const first: SfxName[] = ['mg', 'bugDie', 'explosionS', 'bugScreech', 'shotgun', 'laser', 'rocket'];
  const order = [...first, ...SFX_NAMES.filter((n) => !first.includes(n))];
  const jobs: RenderJob[] = [];
  for (const name of order) {
    const def = SFX[name];
    for (let v = 0; v < def.variants; v++) {
      jobs.push({ key: `${name}#${v}`, dur: def.dur, stereo: def.stereo, synth: (c, out, t) => def.synth(c, out, t, rng(sfxSeed(name, v))) });
    }
  }
  return jobs;
}

function instJobs(): RenderJob[] {
  const jobs: RenderJob[] = [];
  for (const name of INST_NAMES) {
    const def = INSTRUMENTS[name];
    const roots = def.roots ?? [undefined];
    for (const root of roots) {
      jobs.push({ key: instKey(name, root), dur: def.dur, stereo: def.stereo, synth: (c, out, t) => def.synth(c, out, t, root ?? 60, rng(root ?? 1)) });
    }
  }
  return jobs;
}

function getBank(sampleRate: number): Bank {
  let b = banks.get(sampleRate);
  if (b) return b;
  const bank: Bank = { sfx: new Map(), inst: new Map(), sfxReady: false, instReady: false, promise: Promise.resolve() };
  bank.promise = (async () => {
    try {
      // SFX and instruments render in parallel (each OfflineAudioContext gets its own thread)
      await Promise.all([
        // small chunks: the most frequent sounds become usable within a few hundred ms
        renderAll(sampleRate, sfxJobs(), 8, (m) => m.forEach((v, k) => bank.sfx.set(k, v))).then(() => {
          bank.sfxReady = true;
        }),
        renderAll(sampleRate, instJobs(), 30).then((m) => {
          m.forEach((v, k) => bank.inst.set(k, v));
          bank.instReady = true;
        }),
      ]);
    } catch (e) {
      // offline rendering unavailable: SFX keep working through live synthesis, music stays silent
      console.warn('[earth-strike sound] prerender failed', e);
      banks.delete(sampleRate);
    }
  })();
  banks.set(sampleRate, bank);
  return bank;
}

function cacheMB(b: Bank) {
  let bytes = 0;
  for (const m of [b.sfx, b.inst]) m.forEach((buf) => { bytes += buf.length * buf.numberOfChannels * 4; });
  return +(bytes / 1048576).toFixed(1);
}

// ---------------------------------------------------------------- engine
interface Voice { name: SfxName; src: AudioBufferSourceNode | null; g: GainNode; p: StereoPannerNode; start: number; end: number; released: boolean }

export interface SoundEngine extends Sound {
  /** resolves once every SFX variant and music sample is rendered */
  ready: Promise<void>;
  /** schedule a sound at an absolute context time (offline rendering / tests) */
  playAt(name: SfxName, when: number, opts?: PlayOpts): void;
  /** run the music scheduler up to time t (manual-clock mode) */
  pumpTo(t: number): void;
  stats(): { voices: number; musicSources: number; sfxReady: boolean; musicReady: boolean; transitions: Music['log']; cacheMB: number };
}

export function createSoundEngine(ctx: BaseAudioContext, out: AudioNode, opt: { manualClock?: boolean } = {}): SoundEngine {
  const bank = getBank(ctx.sampleRate);
  const nodes: AudioNode[] = [];
  const mk = <T extends AudioNode>(n: T): T => (nodes.push(n), n);
  const G = (v: number) => { const g = mk(ctx.createGain()); g.gain.value = v; return g; };

  // master: highpass (no inaudible sub eating headroom) -> limiter -> pause gate -> out
  const pauseGate = G(1);
  pauseGate.connect(out);
  const limiter = mk(ctx.createDynamicsCompressor());
  limiter.threshold.value = -4; limiter.knee.value = 2; limiter.ratio.value = 20;
  limiter.attack.value = 0.002; limiter.release.value = 0.12;
  limiter.connect(pauseGate);
  const hp = mk(ctx.createBiquadFilter());
  hp.type = 'highpass'; hp.frequency.value = 30; hp.Q.value = 0.6;
  hp.connect(limiter);
  const master = G(0.9);
  master.connect(hp);

  // reverb (street / plaza) shared by everything
  const verb = mk(ctx.createConvolver());
  verb.buffer = makeImpulse(ctx.sampleRate, 1.7);
  const verbRet = G(0.5);
  verb.connect(verbRet);
  verbRet.connect(master);

  // SFX buses
  const sfxComp = mk(ctx.createDynamicsCompressor());
  sfxComp.threshold.value = -16; sfxComp.knee.value = 6; sfxComp.ratio.value = 3.5;
  sfxComp.attack.value = 0.004; sfxComp.release.value = 0.18;
  sfxComp.connect(master);
  const smallDuck = G(1);
  smallDuck.connect(sfxComp);
  const smallBus = G(1);
  smallBus.connect(smallDuck);
  const bigBus = G(1);
  bigBus.connect(sfxComp);
  const sendS = G(0.16); smallBus.connect(sendS); sendS.connect(verb);
  const sendB = G(0.22); bigBus.connect(sendB); sendB.connect(verb);

  // music
  const musicVol = G(dbToGain(MUSIC_DB));
  const musicDuck = G(1);
  const musicBus = G(1);
  // keep the music out of the explosions' low end and out of the 2-4 kHz "edge" band the SFX use
  const musicShelf = mk(ctx.createBiquadFilter());
  musicShelf.type = 'lowshelf'; musicShelf.frequency.value = 150; musicShelf.gain.value = -6;
  const musicNotch = mk(ctx.createBiquadFilter());
  musicNotch.type = 'peaking'; musicNotch.frequency.value = 3000; musicNotch.Q.value = 0.8; musicNotch.gain.value = -3;
  musicBus.connect(musicShelf); musicShelf.connect(musicNotch); musicNotch.connect(musicDuck); musicDuck.connect(musicVol); musicVol.connect(master);
  const sendM = G(0.2); musicVol.connect(sendM); sendM.connect(verb);
  let vnow = 0;
  const clock = () => (opt.manualClock ? vnow : ctx.currentTime);
  const music = new Music(ctx, musicBus, () => (bank.instReady ? bank.inst : null), clock);

  const voices: Voice[] = [];
  const lastStart = new Map<SfxName, number>();
  const lastVariant = new Map<SfxName, number>();
  const duckState = new Map<AudioParam, { gain: number; until: number }>();
  let paused = false;
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  function releaseVoice(v: Voice, when: number) {
    v.released = true;
    hold(v.g.gain, when);
    v.g.gain.setTargetAtTime(0, when, 0.008);
    if (v.src) { try { v.src.stop(when + 0.05); } catch { /* */ } }
    v.end = Math.min(v.end, when + 0.06);
  }

  function sweepVoices(now: number) {
    for (let i = voices.length - 1; i >= 0; i--) {
      const v = voices[i];
      if (v.end + 0.05 < now) {
        v.p.disconnect();
        v.g.disconnect();
        if (v.src) v.src.disconnect();
        voices.splice(i, 1);
      }
    }
  }

  function hold(param: AudioParam, now: number) {
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
    else { param.cancelScheduledValues(now); param.setValueAtTime(param.value, now); }
  }

  function duck(param: AudioParam, db: number, holdSec: number, now: number) {
    if (db >= 0) return;
    const target = dbToGain(db);
    const until = now + holdSec;
    const cur = duckState.get(param);
    const active = cur !== undefined && cur.until > now;
    // a deeper / longer duck wins; a shallower, shorter one inside an active duck is ignored
    if (active && cur.gain <= target && cur.until >= until) return;
    const g = active ? Math.min(cur.gain, target) : target;
    const u = active ? Math.max(cur.until, until) : until;
    hold(param, now);
    param.setTargetAtTime(g, now, 0.012);
    param.setTargetAtTime(1, u, 0.25);
    duckState.set(param, { gain: g, until: u });
  }

  function playAt(name: SfxName, when: number, o: PlayOpts = {}) {
    if (disposed || paused) return;
    const def = SFX[name];
    if (!def) return;
    const now = when;
    const gap = GAP[name] ?? 0.015;
    const last = lastStart.get(name) ?? -1;
    if (now - last < gap) return;
    lastStart.set(name, now);
    sweepVoices(ctx.currentTime);

    // voice limiting: per-sound cap, then global cap (steal the oldest)
    const same = voices.filter((v) => v.name === name && v.end > now && !v.released);
    const cap = CAP[name] ?? 2;
    if (same.length >= cap) releaseVoice(same[0], now);
    const live = voices.filter((v) => v.end > now && !v.released);
    if (live.length >= MAX_VOICES) releaseVoice(live[0], now);
    const stacked = Math.min(same.length, cap - 1);

    const pitch = Math.max(0.25, Math.min(4, o.pitch ?? 1)) * (1 + (Math.random() * 2 - 1) * (PJIT[name] ?? 0));
    const level = dbToGain(LEVEL[name]) * Math.max(0, o.gain ?? 1)
      * (1 / Math.sqrt(1 + 0.45 * stacked)) // stacking compensation
      * dbToGain((Math.random() * 2 - 1) * 1.0); // +-1 dB humanisation

    const g = ctx.createGain();
    g.gain.value = level;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, o.pan ?? 0));
    g.connect(p);
    p.connect(BIG.has(name) ? bigBus : smallBus);

    let src: AudioBufferSourceNode | null = null;
    let dur = def.dur;
    {
      let v = Math.floor(Math.random() * def.variants);
      if (def.variants > 1 && v === lastVariant.get(name)) v = (v + 1) % def.variants;
      lastVariant.set(name, v);
      const buf = bank.sfx.get(`${name}#${v}`) ?? bank.sfx.get(`${name}#0`);
      if (buf) {
        src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = pitch;
        src.connect(g);
        src.start(now);
        dur = buf.duration / pitch;
      }
    }
    if (!src) {
      // live fallback (cache still rendering): same synth, random seed, pitch via rate is not
      // available here so the designed pitch is used
      def.synth(ctx, g, now, rng((Math.random() * 1e9) | 0));
    }
    voices.push({ name, src, g, p, start: now, end: now + dur, released: false });

    const dk = DUCK[name];
    if (dk) {
      duck(musicDuck.gain, dk[0], dk[2], now);
      duck(smallDuck.gain, dk[1], dk[2], now);
    }
  }

  function tick() {
    if (disposed || paused) return;
    music.pump();
    sweepVoices(ctx.currentTime);
  }

  function startTimer() {
    if (opt.manualClock || timer || disposed) return;
    timer = setInterval(tick, 25);
  }
  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }
  startTimer();

  const engine: SoundEngine = {
    ready: bank.promise,
    play(name, o) {
      playAt(name, ctx.currentTime, o);
    },
    playAt,
    music(state) {
      if (disposed) return;
      music.setState(state);
      if (!paused) music.pump();
    },
    setIntensity(x) {
      music.setIntensity(x);
    },
    pause() {
      if (paused || disposed) return;
      paused = true;
      stopTimer();
      const now = ctx.currentTime;
      // fade the whole output in 30 ms (no click), then stop every source
      pauseGate.gain.cancelScheduledValues(now);
      pauseGate.gain.setValueAtTime(pauseGate.gain.value, now);
      pauseGate.gain.linearRampToValueAtTime(0, now + 0.03);
      for (const v of voices) {
        if (v.src) { try { v.src.stop(now + 0.04); } catch { /* */ } }
        v.end = Math.min(v.end, now + 0.04);
        v.g.gain.setValueAtTime(v.g.gain.value, now);
        v.g.gain.linearRampToValueAtTime(0, now + 0.035);
      }
      music.pause(now + 0.04);
    },
    resume() {
      if (!paused || disposed) return;
      paused = false;
      const now = ctx.currentTime;
      sweepVoices(now + 1);
      pauseGate.gain.cancelScheduledValues(now);
      pauseGate.gain.setValueAtTime(0, now);
      pauseGate.gain.linearRampToValueAtTime(1, now + 0.08);
      music.resume();
      startTimer();
    },
    dispose() {
      if (disposed) return;
      stopTimer();
      for (const v of voices) {
        if (v.src) { try { v.src.stop(); } catch { /* */ } v.src.disconnect(); }
        v.g.disconnect();
        v.p.disconnect();
      }
      voices.length = 0;
      music.dispose();
      for (const n of nodes) n.disconnect();
      disposed = true;
    },
    pumpTo(t) {
      vnow = t;
      music.pump(t + 0.14);
    },
    stats() {
      return { voices: voices.filter((v) => v.end > ctx.currentTime && !v.released).length, musicSources: music.activeSources, sfxReady: bank.sfxReady, musicReady: bank.instReady, transitions: music.log, cacheMB: cacheMB(bank) };
    },
  };
  return engine;
}

/** The interface the game core uses (see NEWGAME3_BRIEF). */
export function createSound(ctx: AudioContext, out: AudioNode): SoundEngine {
  return createSoundEngine(ctx, out);
}

export default createSound;
