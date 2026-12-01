#!/usr/bin/env node
// スマホ向けの公開版をビルドする（npm run build:web）。出力は apps/shell/dist-web。
// 決済なし（いつも無料）・ランキングなし・景品なし・管理画面なし・カメラのゲームなし。
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps', 'shell', 'dist-web');
const r = spawnSync('npm', ['run', 'build', '-w', '@bg/shell'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_WEB: '1', VITE_PAY_MODE: 'mock' },
});
if (r.status !== 0) process.exit(r.status ?? 1);
// カメラ用モデル（約 70MB）は公開版では使わない
rmSync(join(out, 'mediapipe'), { recursive: true, force: true });
if (existsSync(join(out, 'admin.html'))) {
  console.error('admin.html が出力に入っています。公開しないでください');
  process.exit(1);
}
let n = 0;
let bytes = 0;
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else (n++, (bytes += s.size));
  }
};
walk(out);
console.log(`\n公開版: ${out}（${n} ファイル、${(bytes / 1e6).toFixed(1)} MB）`);
