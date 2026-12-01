// MediaPipe の wasm とモデルを apps/shell/public/mediapipe/ に置く（会場の回線が無くても動くように）
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/shell/public/mediapipe');
mkdirSync(join(out, 'wasm'), { recursive: true });

const pkgDir = join(root, 'node_modules/@mediapipe/tasks-vision');
cpSync(join(pkgDir, 'wasm'), join(out, 'wasm'), { recursive: true });
console.log('wasm をコピーしました');

// heavy（いちばん正確・既定）、full（速いパソコン向けの予備）、lite（遅いパソコン向けの予備）
for (const name of ['heavy', 'full', 'lite']) {
  const url = `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${name}/float16/latest/pose_landmarker_${name}.task`;
  const dest = join(out, `pose_landmarker_${name}.task`);
  if (existsSync(dest) && !process.argv.includes('--force')) {
    console.log(`${name} モデルはもうあります（--force で取り直し）`);
    continue;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: ${name} ${res.status}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`${name} モデルをダウンロードしました`);
}

// フォトスポットの顔（478点の顔ランドマーク。顔の位置・目・傾きを正確に）
{
  const dest = join(out, 'face_landmarker.task');
  if (existsSync(dest) && !process.argv.includes('--force')) console.log('顔モデルはもうあります（--force で取り直し）');
  else {
    const res = await fetch('https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task');
    if (!res.ok) throw new Error(`download failed: face ${res.status}`);
    writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    console.log('顔モデルをダウンロードしました');
  }
}
