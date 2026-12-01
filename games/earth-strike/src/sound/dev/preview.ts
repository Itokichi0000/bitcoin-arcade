// Dev-only listening page.  npx vite games/earth-strike/src/sound/dev --port 5243 --strictPort
import { createSound, type SoundEngine, type SfxName, type MusicState } from '../index';
import { SFX_NAMES } from '../sfx';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let ctx: AudioContext | null = null;
let snd: SoundEngine | null = null;

function ensure(): SoundEngine {
  if (!ctx) ctx = new AudioContext();
  void ctx.resume();
  if (!snd) snd = createSound(ctx, ctx.destination);
  return snd;
}

const opts = () => ({
  pan: $<HTMLInputElement>('randpan').checked ? Math.random() * 2 - 1 : +$<HTMLInputElement>('pan').value,
  pitch: +$<HTMLInputElement>('pitch').value,
});

for (const n of SFX_NAMES) {
  const b = document.createElement('button');
  b.textContent = n;
  b.onclick = () => ensure().play(n as SfxName, opts());
  $('sfx').appendChild(b);
}

const states: MusicState[] = ['title', 'stage1', 'stage2', 'boss', 'clear', 'gameover', 'off'];
for (const s of states) {
  const b = document.createElement('button');
  b.textContent = s;
  b.onclick = () => {
    ensure().music(s);
    document.querySelectorAll('#music button').forEach((x) => x.classList.toggle('on', x === b));
  };
  $('music').appendChild(b);
}

$<HTMLInputElement>('int').oninput = (e) => {
  const v = +(e.target as HTMLInputElement).value;
  $('intv').textContent = v.toFixed(2);
  ensure().setIntensity(v);
};

let burst: ReturnType<typeof setInterval> | null = null;
const stopBurst = () => { if (burst) clearInterval(burst); burst = null; };
$('burst').onpointerdown = () => {
  const s = ensure();
  stopBurst();
  let k = 0;
  burst = setInterval(() => {
    s.play('mg', { pan: (Math.random() - 0.5) * 0.2 });
    if (k++ % 3 === 0) s.play('bugDie', { pan: Math.random() * 2 - 1 });
  }, 83);
};
$('burst').onpointerup = stopBurst;
$('burst').onpointerleave = stopBurst;

$('chaos').onclick = () => {
  const s = ensure();
  const t0 = performance.now();
  const id = setInterval(() => {
    const t = performance.now() - t0;
    if (t > 5000) return clearInterval(id);
    s.play('mg');
    s.play('bugDie', { pan: Math.random() * 2 - 1 });
    if (Math.random() < 0.3) s.play('explosionS', { pan: Math.random() * 2 - 1 });
    if (Math.random() < 0.1) s.play('bugScreech', { pan: Math.random() * 2 - 1 });
    if (Math.random() < 0.05) s.play('acidSpit', { pan: Math.random() - 0.5 });
    if (Math.random() < 0.02) s.play('explosionL', { pan: Math.random() - 0.5 });
  }, 60);
};

$('pause').onclick = () => snd?.pause();
$('resume').onclick = () => snd?.resume();
$('dispose').onclick = () => { snd?.dispose(); snd = null; };
$('recreate').onclick = () => { snd?.dispose(); snd = null; ensure(); };

setInterval(() => {
  if (!snd || !ctx) { $('stats').textContent = '(まだ作っていません)'; return; }
  const st = snd.stats();
  $('stats').textContent = `ctx ${ctx.state}  t=${ctx.currentTime.toFixed(2)}s  baseLatency=${(ctx.baseLatency * 1000).toFixed(1)}ms
効果音の発音数 ${st.voices} / 28   BGMのソース ${st.musicSources}
効果音の準備 ${st.sfxReady ? 'OK' : '焼き中（ライブ合成で代わりに鳴らす）'}   楽器の準備 ${st.musicReady ? 'OK' : '焼き中'}
最近の切りかえ ${JSON.stringify(st.transitions.slice(-3))}`;
}, 200);
