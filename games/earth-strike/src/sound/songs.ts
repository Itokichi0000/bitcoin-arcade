// earth-strike sound: the score. All themes are original, written for this game.
//
// Layers (mixed by intensity at bar lines):
//   0 base   : pads / sub / ostinato — always on while a song plays
//   1 drive  : drums + bass — on as soon as there is any fighting
//   2 hero   : lead melody, arps, fills, risers
//   3 power  : brass stabs, taiko, choir, crashes — the "everything is exploding" layer

import type { InstName } from './instruments';

export interface StepCtx {
  /** bar inside the loop */
  bar: number;
  /** bars since the song started (does not wrap) */
  abs: number;
  /** 16th step inside the bar */
  s: number;
  t: number;
  /** seconds per 16th */
  sd: number;
  on: readonly boolean[];
  /** pitched note; len in 16th steps */
  n(inst: InstName, midi: number, len: number, vel: number, layer: number, pan?: number): void;
  /** one-shot (drums); `dt` seconds offset from this step */
  hit(inst: InstName, vel: number, layer: number, pan?: number, rate?: number, dt?: number): void;
  /** sidechain-style dip on the base layer (call on kicks) */
  pump(depth?: number): void;
}

export interface SongDef {
  bpm: number;
  bars: number;
  loop: boolean;
  intensity: boolean;
  /** 8th-note swing amount 0..0.3 */
  swing?: number;
  /** song level trim (linear) so every state sits at a similar loudness */
  gain?: number;
  step(x: StepCtx): void;
}

/** 'X' accent, 'x' normal, 'o' ghost, '.' rest */
function pat(s: string): number[] {
  return s.replace(/\s/g, '').split('').map((ch) => (ch === 'X' ? 1 : ch === 'x' ? 0.72 : ch === 'o' ? 0.4 : 0));
}

type Mel = [bar: number, step: number, midi: number, len: number][];
function melodyAt(mel: Mel, bar: number, s: number) {
  return mel.filter((m) => m[0] === bar && m[1] === s);
}

function chordNotes(x: StepCtx, inst: InstName, notes: number[], len: number, vel: number, layer: number, spread = 0.5) {
  notes.forEach((m, i) => x.n(inst, m, len, vel / Math.sqrt(notes.length), layer, notes.length > 1 ? spread * ((i / (notes.length - 1)) * 2 - 1) : 0));
}

// ======================================================================= TITLE
// D minor with a Lydian Eb shadow. Slow, wide, a lone bell over a distant pulse.
const T_CH = [[50, 57, 60, 64], [50, 57, 62, 64], [53, 58, 62, 69], [52, 57, 62, 64], [50, 57, 60, 64], [48, 57, 60, 65], [51, 55, 58, 62], [52, 57, 61, 64]];
const T_BASS = [38, 34, 43, 45, 38, 36, 39, 45];
const T_BELL: Mel = [
  [0, 0, 74, 4], [0, 3, 69, 4], [0, 6, 76, 4], [0, 10, 72, 6],
  [1, 0, 74, 4], [1, 3, 69, 4], [1, 6, 77, 4], [1, 10, 76, 6],
  [2, 0, 70, 4], [2, 3, 74, 4], [2, 6, 77, 4], [2, 10, 81, 6],
  [3, 0, 76, 6], [3, 6, 73, 6], [3, 12, 69, 4],
  [4, 0, 74, 4], [4, 3, 69, 4], [4, 6, 76, 4], [4, 10, 79, 6],
  [5, 0, 77, 4], [5, 3, 72, 4], [5, 6, 76, 4], [5, 10, 72, 6],
  [6, 0, 70, 4], [6, 3, 74, 4], [6, 6, 79, 4], [6, 10, 82, 6],
  [7, 0, 81, 8], [7, 8, 76, 4], [7, 12, 73, 4],
];
const title: SongDef = {
  bpm: 92, bars: 8, loop: true, intensity: false, gain: 2.3,
  step(x) {
    const { bar, s } = x;
    if (s === 0) {
      chordNotes(x, 'pad', T_CH[bar], 16, 0.55, 0, 0.7);
      x.n('sub', T_BASS[bar], 16, 0.5, 0);
    }
    melodyAt(T_BELL, bar, s).forEach(([, , m, l]) => x.n('bell', m, l, 0.32, 0, (m - 74) / 14));
    // distant heartbeat + ticks
    if (s === 0 || s === 3) { x.hit('kick', s === 0 ? 0.45 : 0.28, 1); x.pump(0.35); }
    if (s % 4 === 2) x.hit('hatC', 0.12 + (s === 10 ? 0.06 : 0), 1, 0.3);
    if (bar % 4 === 3 && s === 12) x.hit('tom', 0.25, 1, -0.3, 0.8);
    if (s === 8 && bar % 2 === 1) x.n('strings', T_BASS[bar] + 12, 6, 0.18, 1);
  },
};

// ======================================================================= STAGE 1 — the avenue
// C minor, 148 BPM, 16th-note bass engine. Heroic minor theme (A), soaring counter-line (B).
const S1_CH: Record<string, number[]> = {
  Cm: [55, 60, 63, 67], Ab: [56, 60, 63, 68], Bb: [58, 62, 65, 70], Fm: [56, 60, 65, 68],
  G: [55, 59, 62, 67], Gm: [55, 58, 62, 67], Db: [56, 61, 65, 68],
};
const S1_ROOT: Record<string, number> = { Cm: 36, Ab: 32, Bb: 34, Fm: 41, G: 31, Gm: 31, Db: 37 };
const S1_PROG = ['Cm', 'Cm', 'Ab', 'Bb', 'Cm', 'Cm', 'Fm', 'G', 'Ab', 'Bb', 'Gm', 'Cm', 'Ab', 'Bb', 'Db', 'G'];
const S1_LEAD: Mel = [
  [0, 0, 67, 6], [0, 6, 72, 2], [0, 8, 74, 4], [0, 12, 75, 4],
  [1, 0, 74, 6], [1, 6, 72, 2], [1, 8, 67, 8],
  [2, 0, 68, 4], [2, 4, 72, 4], [2, 8, 75, 6], [2, 14, 74, 2],
  [3, 0, 74, 8], [3, 8, 77, 4], [3, 12, 74, 4],
  [4, 0, 79, 6], [4, 6, 77, 2], [4, 8, 75, 4], [4, 12, 74, 4],
  [5, 0, 75, 4], [5, 4, 74, 4], [5, 8, 72, 8],
  [6, 0, 80, 6], [6, 6, 79, 2], [6, 8, 77, 4], [6, 12, 75, 4],
  [7, 0, 74, 4], [7, 4, 71, 4], [7, 8, 74, 4], [7, 12, 79, 4],
  [8, 0, 84, 8], [8, 8, 82, 4], [8, 12, 80, 4],
  [9, 0, 82, 8], [9, 8, 77, 8],
  [10, 0, 79, 6], [10, 6, 82, 2], [10, 8, 86, 8],
  [11, 0, 84, 12], [11, 12, 79, 4],
  [12, 0, 87, 8], [12, 8, 86, 4], [12, 12, 84, 4],
  [13, 0, 86, 8], [13, 8, 82, 8],
  [14, 0, 85, 6], [14, 6, 84, 2], [14, 8, 80, 8],
  [15, 0, 83, 8], [15, 8, 86, 4], [15, 12, 79, 4],
];
const S1_BASS = [0, 0, 12, 0, 0, 0, 10, 0, 0, 0, 12, 0, 7, 0, 10, 12];
const S1_KICK = [pat('X...X...X...X...'), pat('X...X...X...X.x.'), pat('X...X...X..xX...'), pat('X...X...X...XoXo')];
const S1_HAT = pat('x.ox x.ox x.ox x.xx');
const S1_STAB = pat('X..x..x...x.x...');
const stage1: SongDef = {
  bpm: 148, bars: 16, loop: true, intensity: true,
  step(x) {
    const { bar, s, on } = x;
    const ch = S1_PROG[bar];
    const root = S1_ROOT[ch];
    // 0 base
    if (s === 0) {
      chordNotes(x, 'pad', S1_CH[ch], 16, 0.42, 0, 0.8);
      x.n('sub', root, 16, 0.45, 0);
    }
    if (s % 2 === 0 && !on[1]) x.n('strings', root + 12 + (s % 8 === 6 ? 7 : 0), 2, 0.22, 0);
    // 1 drive
    if (on[1]) {
      const kv = S1_KICK[bar % 4 === 3 ? 3 : bar % 2][s];
      if (kv) { x.hit('kick', 0.9 * kv, 1); if (kv > 0.9) x.pump(0.45); }
      if (s === 4 || s === 12) x.hit('snare', 0.8, 1);
      if (bar % 8 === 7 && s >= 12) x.hit('snare', 0.35 + (s - 12) * 0.1, 1);
      const hv = S1_HAT[s];
      if (hv) x.hit('hatC', 0.38 * hv, 1, 0.25);
      if (s === 14 && bar % 2 === 1) x.hit('hatO', 0.25, 1, 0.3);
      const iv = S1_BASS[s];
      x.n('bass', root + iv, 1, s % 4 === 0 ? 0.75 : 0.55, 1);
    }
    // 2 hero
    if (on[2]) {
      melodyAt(S1_LEAD, bar, s).forEach(([, , m, l]) => x.n('lead', m, l, 0.42, 2, 0.05));
      if (s === 4 || s === 12) x.hit('clap', 0.35, 2);
      if (s % 2 === 1) {
        const c = S1_CH[ch];
        x.n('pluck', c[(s >> 1) % 4] + 12, 1, 0.16, 2, s % 4 === 1 ? -0.45 : 0.45);
      }
      if (bar % 8 === 7 && s >= 8 && s % 2 === 0) x.hit('tom', 0.5, 2, (s - 11) / 5, 1.3 - (s - 8) * 0.06);
      if (bar % 8 === 7 && s === 0) x.hit('riser', 0.55, 2, 0, 1, 16 * x.sd - 1.52);
    }
    // 3 power
    if (on[3]) {
      const sv = S1_STAB[s];
      if (sv) chordNotes(x, 'brass', S1_CH[ch].map((m) => m - 12), 2, 0.62 * sv, 3, 0.6);
      if (s % 4 === 0) x.hit('taiko', s === 0 ? 0.75 : 0.5, 3, (s / 4 - 1.5) * 0.3);
      if (s === 0 && bar % 4 === 0) x.hit('crash', 0.5, 3);
      melodyAt(S1_LEAD, bar, s).forEach(([, , m, l]) => x.n('lead', m - 12, l, 0.22, 3, -0.2));
    }
  },
};

// ======================================================================= STAGE 2 — the plaza
// F minor with a chromatic E-major "alien" neighbour. 156 BPM, 3-3-2 syncopation everywhere.
const S2_CH: Record<string, number[]> = {
  Fm: [56, 60, 65, 68], E: [56, 59, 64, 68], Db: [56, 61, 65, 68], C: [55, 60, 64, 67],
  Ab: [56, 60, 63, 68], Bbm: [58, 61, 65, 70],
};
const S2_ROOT: Record<string, number> = { Fm: 29, E: 28, Db: 37, C: 36, Ab: 32, Bbm: 34 };
const S2_PROG = ['Fm', 'Fm', 'E', 'E', 'Db', 'Db', 'C', 'C', 'Fm', 'Ab', 'Bbm', 'Db', 'Fm', 'E', 'Db', 'C'];
const S2_RIFF: Mel = [
  [0, 0, 77, 3], [0, 3, 80, 3], [0, 6, 84, 2], [0, 8, 82, 3], [0, 11, 80, 3], [0, 14, 79, 2],
  [1, 0, 77, 8], [1, 8, 72, 4], [1, 12, 75, 4],
  [2, 0, 76, 3], [2, 3, 80, 3], [2, 6, 83, 2], [2, 8, 81, 3], [2, 11, 80, 3], [2, 14, 78, 2],
  [3, 0, 76, 8], [3, 8, 71, 4], [3, 12, 75, 4],
  [4, 0, 77, 3], [4, 3, 80, 3], [4, 6, 85, 2], [4, 8, 84, 3], [4, 11, 80, 3], [4, 14, 77, 2],
  [5, 0, 80, 8], [5, 8, 77, 8],
  [6, 0, 76, 3], [6, 3, 79, 3], [6, 6, 84, 2], [6, 8, 82, 3], [6, 11, 79, 3], [6, 14, 76, 2],
  [7, 0, 79, 4], [7, 4, 80, 4], [7, 8, 83, 4], [7, 12, 84, 4],
  [8, 0, 84, 16], [9, 0, 87, 12], [9, 12, 84, 4], [10, 0, 85, 16], [11, 0, 89, 8], [11, 8, 87, 4], [11, 12, 85, 4],
  [12, 0, 84, 12], [12, 12, 80, 4], [13, 0, 83, 16], [14, 0, 85, 8], [14, 8, 84, 4], [14, 12, 80, 4], [15, 0, 79, 8], [15, 8, 84, 8],
];
const S2_TRES = pat('X..x..x.X..x..x.');
const S2_KICK = pat('X.....x...X..x..');
const S2_SN = pat('....X.......X..o');
const S2_HAT = pat('x.xo x.xo x.xo xoxx');
const stage2: SongDef = {
  bpm: 156, bars: 16, loop: true, intensity: true,
  step(x) {
    const { bar, s, on } = x;
    const ch = S2_PROG[bar];
    const root = S2_ROOT[ch];
    const c = S2_CH[ch];
    if (s === 0) {
      chordNotes(x, 'pad', c, 16, 0.4, 0, 0.8);
      x.n('sub', root, 16, 0.45, 0);
    }
    const tv = S2_TRES[s];
    if (tv && !on[1]) x.n('strings', root + 12, 2, 0.24 * tv, 0);
    if (on[1]) {
      const kv = S2_KICK[s] || (bar % 2 === 1 && s === 14 ? 0.6 : 0);
      if (kv) { x.hit('kick', 0.95 * kv, 1); if (kv > 0.9) x.pump(0.45); }
      const sn = S2_SN[s];
      if (sn) x.hit('snare', 0.8 * sn, 1);
      const hv = S2_HAT[s];
      if (hv) x.hit('hatC', 0.36 * hv, 1, -0.25);
      if (tv) x.n('bass', root + (s === 6 || s === 14 ? 12 : 0), 2, 0.75 * tv + 0.05, 1);
      else if (s % 2 === 1 && s > 8) x.n('bass', root + 7, 1, 0.35, 1);
    }
    if (on[2]) {
      melodyAt(S2_RIFF, bar, s).forEach(([, , m, l]) => x.n(bar < 8 ? 'brass' : 'lead', bar < 8 ? m - 12 : m, l, bar < 8 ? 0.5 : 0.4, 2, 0.1));
      const arp = [c[0], c[1], c[2], c[3], c[2] + 12, c[1] + 12, c[2], c[1]];
      x.n('pluck', arp[s % 8] + 12, 1, s % 2 ? 0.1 : 0.17, 2, Math.sin(s * 0.8) * 0.6);
      if (s === 12) x.hit('clap', 0.35, 2);
      if (bar % 8 === 7 && s === 0) x.hit('riser', 0.55, 2, 0, 1, 16 * x.sd - 1.52);
    }
    if (on[3]) {
      if (tv) chordNotes(x, 'brass', c.map((m) => m - 12), 2, 0.6 * tv, 3, 0.7);
      if (s % 8 === 0) x.hit('taiko', 0.8, 3, -0.2);
      if (s % 8 === 3 || s % 8 === 6) x.hit('taiko', 0.45, 3, 0.25, 1.15);
      if (s === 0 && bar % 4 === 0) { x.hit('crash', 0.5, 3); chordNotes(x, 'choir', c, 64, 0.5, 3, 0.8); }
    }
  },
};

// ======================================================================= BOSS — the mothership
// D Phrygian (the Eb is the ship). 170 BPM. A menacing low ostinato is always present;
// the drums, a soaring lead and a full choir pile on as the fight heats up.
const B_CH: Record<string, number[]> = {
  Dm: [57, 62, 65, 69], Eb: [58, 63, 67, 70], Bb: [58, 62, 65, 70], A: [57, 61, 64, 69], Gm: [58, 62, 67, 70],
};
const B_ROOT: Record<string, number> = { Dm: 38, Eb: 39, Bb: 34, A: 33, Gm: 31 };
const B_PROG = ['Dm', 'Dm', 'Eb', 'Eb', 'Dm', 'Dm', 'Bb', 'A', 'Gm', 'Eb', 'Dm', 'Dm', 'Gm', 'Eb', 'Bb', 'A'];
const B_MOTIF_STEPS = [0, 3, 6, 8, 10, 12, 14];
const B_MOTIF_IV = [0, 0, 0, 3, 2, 0, -5];
const B_LEAD: Mel = [
  [0, 0, 81, 12], [0, 12, 79, 2], [0, 14, 81, 2], [1, 0, 82, 8], [1, 8, 81, 4], [1, 12, 77, 4],
  [2, 0, 79, 12], [2, 12, 77, 2], [2, 14, 79, 2], [3, 0, 82, 8], [3, 8, 84, 8],
  [4, 0, 86, 12], [4, 12, 84, 4], [5, 0, 81, 8], [5, 8, 77, 8],
  [6, 0, 86, 6], [6, 6, 84, 2], [6, 8, 82, 8], [7, 0, 81, 4], [7, 4, 85, 4], [7, 8, 88, 8],
  [8, 0, 86, 6], [8, 6, 87, 2], [8, 8, 86, 4], [8, 12, 82, 4], [9, 0, 79, 8], [9, 8, 82, 4], [9, 12, 87, 4],
  [10, 0, 89, 12], [10, 12, 88, 4], [11, 0, 86, 16],
  [12, 0, 82, 6], [12, 6, 86, 2], [12, 8, 91, 8], [13, 0, 89, 6], [13, 6, 87, 2], [13, 8, 86, 4], [13, 12, 82, 4],
  [14, 0, 86, 8], [14, 8, 89, 8], [15, 0, 88, 8], [15, 8, 85, 4], [15, 12, 81, 4],
];
const B_KICK = pat('X..x..X.X..x..X.');
const B_HAT = pat('xoxo xoxo xoxo xoXo');
const boss: SongDef = {
  bpm: 170, bars: 16, loop: true, intensity: true,
  step(x) {
    const { bar, s, on } = x;
    const ch = B_PROG[bar];
    const root = B_ROOT[ch];
    const c = B_CH[ch];
    if (s === 0) {
      chordNotes(x, 'choir', c.slice(0, 3), 16, 0.5, 0, 0.7);
      x.n('sub', root, 16, 0.5, 0);
      if (bar % 2 === 0) x.hit('taiko', 0.7, 0, 0);
    }
    const mi = B_MOTIF_STEPS.indexOf(s);
    if (mi >= 0) {
      const m = root + 12 + B_MOTIF_IV[mi];
      x.n('strings', m, 2, mi === 0 ? 0.55 : 0.42, 0, -0.15);
      x.n('strings', m + 12, 2, 0.22, 0, 0.25);
    }
    if (on[1]) {
      const kv = B_KICK[s];
      if (kv) { x.hit('kick', 0.95 * kv, 1); if (kv > 0.9) x.pump(0.4); }
      if (s === 4 || s === 12) x.hit('snare', 0.85, 1);
      if (bar % 4 === 3 && s >= 12) x.hit('snare', 0.4 + (s - 12) * 0.12, 1);
      const hv = B_HAT[s];
      if (hv) x.hit('hatC', 0.34 * hv, 1, 0.3);
      if (mi >= 0) x.n('bass', root + (mi === 3 || mi === 4 ? B_MOTIF_IV[mi] : 0) + (s === 8 ? 12 : 0), 2, 0.7, 1);
    }
    if (on[2]) {
      melodyAt(B_LEAD, bar, s).forEach(([, , m, l]) => x.n('lead', m, l, 0.4, 2, 0.05));
      if (s % 2 === 0) x.n('pluck', c[(s >> 1) % 4] + 12, 1, 0.12, 2, s % 4 ? 0.5 : -0.5);
      if (bar % 4 === 3 && s === 0) x.hit('riser', 0.5, 2, 0, 1, 16 * x.sd - 1.52);
      if (s === 4 || s === 12) x.hit('clap', 0.3, 2);
    }
    if (on[3]) {
      if (mi >= 0) chordNotes(x, 'brass', [root + 12 + B_MOTIF_IV[mi], root + 19 + B_MOTIF_IV[mi]], 2, 0.6, 3, 0.4);
      if (s % 2 === 0) x.hit('taiko', s % 4 === 0 ? 0.6 : 0.3, 3, ((s % 8) - 3.5) * 0.15);
      if (s === 0 && bar % 4 === 0) { x.hit('crash', 0.55, 3); x.hit('impact', 0.5, 3); }
      if (s === 0) chordNotes(x, 'choir', c.map((m) => m + 12), 16, 0.32, 3, 0.9);
    }
  },
};

// ======================================================================= CLEAR — fanfare (one shot)
const CL_BRASS: [number, number, number[], number][] = [
  [0, 0, [62, 66, 69, 74], 3], [0, 3, [62, 66, 69, 74], 3], [0, 6, [62, 66, 69, 74], 10],
  [1, 0, [62, 67, 71, 74], 8], [1, 8, [61, 64, 69, 73], 8],
  [2, 0, [59, 62, 66, 71], 8], [2, 8, [59, 62, 67, 71], 8],
  [3, 0, [62, 64, 69, 74], 8], [3, 8, [61, 64, 69, 73], 8],
  [4, 0, [62, 66, 69, 74, 78], 28],
];
const CL_LEAD: Mel = [
  [0, 0, 69, 3], [0, 3, 74, 3], [0, 6, 78, 10], [1, 0, 79, 8], [1, 8, 81, 8],
  [2, 0, 83, 4], [2, 4, 81, 4], [2, 8, 78, 4], [2, 12, 76, 4], [3, 0, 78, 6], [3, 6, 76, 2], [3, 8, 76, 8],
  [4, 0, 86, 26],
];
const clear: SongDef = {
  bpm: 120, bars: 6, loop: false, intensity: false, gain: 1.3,
  step(x) {
    const { bar, s } = x;
    CL_BRASS.filter((b) => b[0] === bar && b[1] === s).forEach(([, , ns, l]) => {
      chordNotes(x, 'brass', ns.map((m) => m - 12), l, 0.7, 0, 0.7);
      x.hit('taiko', 0.7, 0);
    });
    melodyAt(CL_LEAD, bar, s).forEach(([, , m, l]) => x.n('lead', m, l, 0.45, 0, 0.05));
    if (bar === 3 && s >= 8) x.hit('snare', 0.25 + (s - 8) * 0.07, 0);
    if (bar === 4 && s === 0) {
      x.hit('crash', 0.7, 0); x.hit('impact', 0.6, 0); x.hit('kick', 1, 0);
      chordNotes(x, 'choir', [62, 66, 69, 74], 28, 0.55, 0, 0.8);
      chordNotes(x, 'pad', [50, 57, 62, 66], 28, 0.4, 0, 0.8);
      x.n('sub', 38, 28, 0.5, 0);
    }
    if (bar < 4 && s === 0) x.n('sub', [38, 31, 35, 33][bar], 16, 0.45, 0);
  },
};

// ======================================================================= GAME OVER (one shot)
const GO_CH = [[50, 57, 60, 64], [50, 57, 62, 65], [50, 55, 58, 64], [52, 57, 61, 64]];
const GO_BELL: Mel = [
  [0, 0, 69, 4], [0, 4, 65, 4], [0, 8, 64, 4], [0, 12, 62, 12],
  [1, 0, 72, 4], [1, 4, 69, 4], [1, 8, 67, 8], [2, 0, 65, 8], [2, 8, 64, 8], [3, 0, 62, 16],
];
const gameover: SongDef = {
  bpm: 76, bars: 4, loop: false, intensity: false, gain: 2.4,
  step(x) {
    const { bar, s } = x;
    if (s === 0) {
      chordNotes(x, 'pad', GO_CH[bar], 16, 0.5, 0, 0.7);
      x.n('sub', [38, 34, 31, 33][bar], 16, 0.45, 0);
      if (bar === 0) x.hit('impact', 0.5, 0);
    }
    melodyAt(GO_BELL, bar, s).forEach(([, , m, l]) => x.n('bell', m, l, 0.35, 0, -0.1));
  },
};

export type MusicState = 'title' | 'stage1' | 'stage2' | 'boss' | 'clear' | 'gameover' | 'off';
export const SONGS: Record<Exclude<MusicState, 'off'>, SongDef> = { title, stage1, stage2, boss, clear, gameover };
