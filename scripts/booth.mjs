#!/usr/bin/env node
// キオスク起動（npm run booth）。チェック → 本番ビルド → 決済サーバー起動 → Chrome のキオスクで開く。
//   npm run booth            … いつもの起動
//   npm run booth -- --no-build   … ビルド済みならビルドを省く（再起動を速く）
//   npm run booth -- --no-chrome  … Chrome を開かない（別の画面で開くとき）
// Ctrl+C でサーバーごと止まる。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platform, tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const ok = (m) => console.log(`  ✅ ${m}`);
const warn = (m) => console.log(`  ⚠️  ${m}`);
const fail = (m) => {
  console.log(`  ❌ ${m}`);
  process.exit(1);
};

console.log('\n=== ビットコインゲームセンター 起動 ===\n');

// ---- 1. チェック ----
const envPath = join(root, 'server', '.env');
const env = {};
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2];
  }
  ok('server/.env がある');
} else warn('server/.env がありません（server/.env.example をコピーして作る）。いまは mock で動きます');

const adapter = env.PAY_ADAPTER || 'mock';
if (adapter === 'mock') warn('決済が mock です。本物の支払いは受け取れません（本番は PAY_ADAPTER=barkd）');
else if (adapter === 'barkd' && !env.BARKD_TOKEN) warn('BARKD_TOKEN が空です（barkd を --no-auth で動かしていなければ失敗します）');
else if (adapter === 'nwc' && !env.NWC_URL) fail('PAY_ADAPTER=nwc なのに NWC_URL が空です');
else ok(`決済: ${adapter}`);

const models = join(root, 'apps', 'shell', 'public', 'mediapipe');
if (existsSync(join(models, 'pose_landmarker_heavy.task'))) ok('カメラ用モデルがある（heavy）');
else if (existsSync(models) && readdirSync(models).some((f) => f.endsWith('.task'))) warn('高精度のカメラ用モデル（heavy）がありません。npm run fetch:models で入れてください（いまは軽いモデルで動きます）');
else warn('カメラ用モデルがありません（npm run fetch:models）。カメラのゲームはキーボード操作になります');

// ---- barkd（PAY_ADAPTER=barkd で BARKD_DATADIR があれば、動いていなければここで起動する） ----
let barkd = null;
if (adapter === 'barkd' && env.BARKD_DATADIR) {
  const bu = new URL(env.BARKD_URL || 'http://127.0.0.1:3000');
  const alive = () =>
    fetch(new URL('/api/v1/wallet', bu), { headers: { authorization: `Bearer ${env.BARKD_TOKEN ?? ''}` }, signal: AbortSignal.timeout(1500) })
      .then((r) => r.ok)
      .catch(() => false);
  if (await alive()) ok(`barkd はもう動いている（${bu.origin}）`);
  else {
    const bin = env.BARKD_BIN || 'barkd';
    const datadir = env.BARKD_DATADIR.replace(/^~(?=\/|$)/, process.env.HOME ?? '');
    const logDir = join(process.env.HOME ?? root, 'Library', 'Logs', 'bitcoin-arcade');
    mkdirSync(logDir, { recursive: true });
    const log = openSync(join(logDir, 'barkd.log'), 'a');
    barkd = spawn(bin.replace(/^~(?=\/|$)/, process.env.HOME ?? ''), ['--datadir', datadir, '--host', bu.hostname, '--port', bu.port || '3000', '--no-ui'], {
      stdio: ['ignore', log, log],
    });
    barkd.on('error', (e) => warn(`barkd を起動できません: ${e.message}（BARKD_BIN を確認）`));
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      await new Promise((r) => setTimeout(r, 500));
      up = await alive();
    }
    if (up) ok(`barkd を起動した（ログ: ${join(logDir, 'barkd.log')}）`);
    else warn('barkd が起動しません。ログを確認してください（~/Library/Logs/bitcoin-arcade/barkd.log）');
  }
}

const port = Number(env.PORT || 8787);
const url = `http://127.0.0.1:${port}/`;
try {
  await fetch(url, { signal: AbortSignal.timeout(800) });
  fail(`ポート ${port} はもう使われています（前のサーバーが動いていませんか？）`);
} catch {
  /* 空いている */
}

// ---- 2. 本番ビルド（サーバー経由の決済） ----
if (!args.has('--no-build')) {
  console.log('\n  ビルド中…');
  const r = spawnSync('npm', ['run', 'build'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, VITE_PAY_MODE: 'server' },
    shell: platform() === 'win32',
  });
  if (r.status !== 0) fail('ビルドに失敗しました');
  ok('ビルド完了');
} else if (!existsSync(join(root, 'apps', 'shell', 'dist', 'index.html'))) fail('ビルドがありません（--no-build を外す）');

// ---- 3. 決済サーバー ----
// Mac：起動している間はスリープ・画面オフにしない（このスクリプトが終わると自動で解除）
if (platform() === 'darwin') {
  const caf = spawn('caffeinate', ['-dimsu', '-w', String(process.pid)], { stdio: 'ignore', detached: true });
  caf.on('error', () => warn('caffeinate を起動できませんでした（Mac がスリープしないよう設定を確認）'));
  caf.unref();
  ok('起動している間は Mac をスリープさせません');
}
// 落ちたら自動で起動し直す（画面は自動でつなぎ直す）。1分に5回落ちるような異常のときだけ止める
let server;
let stopping = false;
const crashes = [];
const startServer = () => {
  server = spawn('npm', ['run', 'start:server'], { cwd: root, stdio: 'inherit', shell: platform() === 'win32' });
  server.on('exit', (code) => {
    if (stopping) return process.exit(0);
    const now = Date.now();
    crashes.push(now);
    while (crashes.length && now - crashes[0] > 60_000) crashes.shift();
    if (crashes.length >= 5) {
      console.log(`\n  ❌ 決済サーバーが何度も止まります（code ${code}）。上のエラーを確認してください`);
      process.exit(1);
    }
    console.log(`\n  ⚠️  決済サーバーが止まりました（code ${code}）。2秒後に起動し直します`);
    setTimeout(startServer, 2000);
  });
};
startServer();
const stop = () => {
  stopping = true;
  server.kill('SIGINT');
  barkd?.kill('SIGINT'); // ここで起動した barkd も止める
  setTimeout(() => process.exit(0), 1500);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

let up = false;
for (let i = 0; i < 60 && !up; i++) {
  await new Promise((r) => setTimeout(r, 500));
  up = await fetch(url, { signal: AbortSignal.timeout(800) }).then((r) => r.ok).catch(() => false);
}
if (!up) {
  server.kill();
  fail('決済サーバーが起動しません');
}
const h = await fetch(`${url}api/admin/adapter`).then((r) => r.json()).catch(() => null);
if (h?.ok) ok(`決済の接続: ${h.detail ?? h.adapter}`);
else warn(`決済の接続に問題: ${h?.detail ?? '不明'}（管理画面 ${url}admin.html で確認。急ぎなら無料モード）`);

// ---- 4. Chrome（キオスク） ----
if (!args.has('--no-chrome')) {
  const candidates = {
    darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
    win32: [
      `${process.env['PROGRAMFILES'] ?? 'C:\\Program Files'}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)'}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env['LOCALAPPDATA'] ?? ''}\\Google\\Chrome\\Application\\chrome.exe`,
    ],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
  }[platform()] ?? [];
  const chrome = candidates.find((p) => p && existsSync(p));
  if (!chrome) warn(`Chrome が見つかりません。手で ${url} を全画面で開いてください`);
  else {
    spawn(
      chrome,
      [
        '--kiosk',
        `--app=${url}`,
        `--user-data-dir=${join(tmpdir(), 'bitcoin-arcade-chrome')}`, // いつものChromeと分ける（カメラ許可などを覚えさせる）
        '--no-first-run',
        '--no-default-browser-check',
        '--autoplay-policy=no-user-gesture-required', // 効果音・BGM を最初から鳴らす
        '--disable-features=Translate,TranslateUI',
        '--disable-session-crashed-bubble',
        '--disable-infobars',
        '--overscroll-history-navigation=0',
        '--disable-pinch',
        '--use-fake-ui-for-media-stream', // カメラ許可のダイアログを出さない（このゲーム機用のChromeだけ）
        // ほかのウィンドウの裏に回っても止めない（タイマー・通信・動画が間引かれて、管理画面とつながらなくなるのを防ぐ）
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
      { stdio: 'ignore', detached: true },
    ).unref();
    ok('Chrome をキオスクで開きました（閉じるとき：Mac は ⌘Q、Windows は Alt+F4）');
  }
}
console.log(`\n  ゲーム画面: ${url}\n  管理画面:   ${url}admin.html\n  止める: このウィンドウで Ctrl+C\n`);
