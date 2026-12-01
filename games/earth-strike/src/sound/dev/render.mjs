// Dev-only: render every earth-strike sound offline in headless Chrome, write WAVs and a
// metrics report. Nothing here ships with the game; WAVs go OUTSIDE the repo.
//
//   OUT=/path/to/n-earth-sound PW=/path/to/playwright-core node games/earth-strike/src/sound/dev/render.mjs [sfx|music|mix|rt|all]
//
// PW: path to a playwright-core package (default: resolve 'playwright-core').
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT;
if (!OUT) throw new Error('set OUT=<dir outside the repo> for the WAV files');
mkdirSync(OUT, { recursive: true });
const what = process.argv[2] ?? 'all';
const pwPath = process.env.PW ? pathToFileURL(join(process.env.PW, 'index.mjs')).href : 'playwright-core';
const { chromium } = await import(pwPath);

const bundle = await build({ entryPoints: [join(here, 'harness.ts')], bundle: true, write: false, format: 'iife', target: 'es2022' });
const js = bundle.outputFiles[0].text;

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});
const page = await browser.newPage();
page.on('console', (m) => console.log('[page]', m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.setContent('<!doctype html><html><body></body></html>');
await page.addScriptTag({ content: js });

const report = {};
const save = (r) => {
  if (r.wav) writeFileSync(join(OUT, `${r.name}.wav`), Buffer.from(r.wav, 'base64'));
  delete r.wav;
  return r;
};
const row = (r) => `${r.name.padEnd(18)} peak ${String(r.peakDb).padStart(6)}  I ${String(r.lufsI).padStart(6)}  Mmax ${String(r.lufsMmax).padStart(6)}  Smax ${String(r.lufsSmax).padStart(6)}  crest ${String(r.crestDb).padStart(5)}  >150Hz ${r.above150}  corr ${r.corr}  len ${r.lenS}${r.realtimeX ? `  x${r.realtimeX} RT` : ''}${r.clipped ? '  CLIP' : ''}${r.cuts && r.cuts.length ? '  CUTS@' + r.cuts.slice(0, 4).join(',') : ''}`;

if (what === 'sfx' || what === 'all') {
  const names = await page.evaluate(() => window.ESH.SFX_NAMES);
  report.sfx = [];
  for (const n of names) {
    const r = save(await page.evaluate((n) => window.ESH.sfx(n), n));
    report.sfx.push(r);
    console.log(row(r));
  }
}
if (what === 'music' || what === 'all') {
  report.music = [];
  const ramp = [[0, 0.0], [8, 0.3], [16, 0.55], [24, 0.9]];
  const jobs = [
    ['title', 22, [[0, 0]]], ['stage1', 32, ramp], ['stage2', 32, ramp], ['boss', 32, ramp], ['clear', 14, [[0, 0]]], ['gameover', 14, [[0, 0]]],
  ];
  for (const [s, sec, sched] of jobs) {
    const r = save(await page.evaluate(([s, sec, sched]) => window.ESH.music(s, sec, sched), [s, sec, sched]));
    report.music.push(r);
    console.log(row(r));
  }
  const tr = save(await page.evaluate(() => window.ESH.transitions()));
  report.music.push(tr);
  console.log(row(tr));
  console.log('transitions (beatPhase 0 = on the beat):', JSON.stringify(tr.log));
}
if (what === 'mix' || what === 'all') {
  report.mix = [];
  for (const [m, s, label] of [[true, true, 'battle_full'], [true, false, 'battle_music'], [false, true, 'battle_sfx']]) {
    const r = save(await page.evaluate(([m, s, l]) => window.ESH.battle(m, s, l), [m, s, label]));
    report.mix.push(r);
    console.log(row(r));
  }
}
if (what === 'rt' || what === 'all') {
  // in 'rt' mode this runs first in a fresh page, so prerenderMs is the real cold-start cost
  report.realtime = await page.evaluate(() => window.ESH.realtimeCheck());
  console.log(JSON.stringify(report.realtime, null, 1));
}
if (what === 'rt' || what === 'all' || what === 'mix') {
  report.baseline = await page.evaluate(() => window.ESH.baseline());
  console.log('baseline (empty engine) offline speed x' + report.baseline.realtimeX + ' realtime');
}
writeFileSync(join(OUT, `report-${what}.json`), JSON.stringify(report, null, 1));
await browser.close();
