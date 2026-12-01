// MediaPipe（@mediapipe/tasks-vision）で体と手をブラウザ内で読み取る。docs/03_カメラ.md
// 映像は保存も送信もしない。
//
// 精度と手ざわりのための工夫：
// ・読み取りは別スレッド（pose.worker.ts）。ゲームの描画を邪魔しないので、いちばん正確な heavy モデルを使える
//   （遅いパソコンでは自動で full → lite に下げる）
// ・カメラの新しい映像が来たときだけ読み取る（同じ映像を二度読まない）。カメラは 60fps を頼む
// ・33点それぞれを One Euro Filter でならす（止まっている手の震えが消え、速い動きは遅れない）。filter.ts
// ・遊んでいる人を追い続ける（後ろを通った人に判定が飛ばない）
//
// モデルとwasmはオフラインでも動くよう apps/shell/public/mediapipe/ に置く（npm run fetch:models）。
import type { CameraFrame, CameraHandle, CameraLandmark } from '@bg/types';
import { PoseSmoother, pickPerson, torso, type RawPoint, type Track } from './filter';
import type { FromWorker, PoseModel, ToWorker } from './pose.worker';

export type { CameraFrame, CameraHandle, PoseModel };
export { OneEuro, PoseSmoother, pickPerson, POSE_FILTER } from './filter';

export interface CameraOptions {
  assetBase?: string; // 既定 '/mediapipe'
  model?: PoseModel; // 既定 'heavy'（URL の ?pose=full や localStorage 'bg.poseModel' でも変えられる）
  smooth?: boolean; // ぶれ取り（既定 true）
  jumpRatio?: number; // 肩幅の何倍上がったらジャンプか（既定 0.25）
  jumpCooldownMs?: number; // 既定 300
  windowMs?: number; // 腰の高さの平均をとる期間（既定 500）
}

// MediaPipe Pose のランドマーク番号
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_INDEX = 19;
const R_INDEX = 20;
const L_HIP = 23;
const R_HIP = 24;

export interface CameraController extends CameraHandle {
  readonly running: boolean;
  readonly fps: number; // 1秒あたりの読み取り回数
  // 人が映っているか（放置判定などに使う）
  readonly personVisible: boolean;
  // いま使っているモデルと方式（管理画面の表示用）
  readonly info: { model: PoseModel | null; delegate: 'GPU' | 'CPU' | null; worker: boolean; ms: number };
}

function chosenModel(o?: PoseModel): PoseModel {
  const ok = (v: unknown): v is PoseModel => v === 'heavy' || v === 'full' || v === 'lite';
  try {
    const q = new URLSearchParams(location.search).get('pose');
    if (ok(q)) return q;
    const s = localStorage.getItem('bg.poseModel');
    if (ok(s)) return s;
  } catch {
    /* 使えなくてもよい */
  }
  return o ?? 'heavy';
}

export function createCamera(opts: CameraOptions = {}): CameraController {
  const base = opts.assetBase ?? '/mediapipe';
  const jumpRatio = opts.jumpRatio ?? 0.25;
  const cooldown = opts.jumpCooldownMs ?? 300;
  const windowMs = opts.windowMs ?? 500;
  const smooth = opts.smooth ?? true;
  const wantModel = chosenModel(opts.model);

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.style.transform = 'scaleX(-1)'; // 鏡像

  const listeners = new Set<(f: CameraFrame) => void>();
  let stream: MediaStream | null = null;
  let running = false;
  let fps = 0;
  let personVisible = false;
  const info: CameraController['info'] = { model: null, delegate: null, worker: false, ms: 0 };

  // 読み取りの道具：別スレッド（第一候補）か、だめならメインスレッド
  let worker: Worker | null = null;
  let workerReady: Promise<void> | null = null;
  let mainLm: any = null;
  let busy = false; // 読み取り中（1枚ずつ。遅れたら古い映像は飛ばして最新を読む）

  // ジャンプ検出の状態
  let hipHistory: { t: number; y: number }[] = [];
  let lastJump = 0;
  let shoulderW = 0.15; // キャリブレーションで更新
  // 左右の指先ごとの前の位置（片手が見え隠れしても左右が入れ替わらないように）
  let prevHands: Record<number, { x: number; y: number }> = {};
  let generation = 0; // start の途中で stop されたかを見分ける
  let frameTimes: number[] = [];
  const smoother = new PoseSmoother();
  let track: Track | null = null;
  let lostAt = 0;

  // ---------------------------------------------------------------- 道具の用意
  function startWorker(): Promise<void> {
    if (workerReady) return workerReady;
    workerReady = new Promise<void>((resolve, reject) => {
      let w: Worker;
      try {
        w = new Worker(new URL('./pose.worker.ts', import.meta.url), { type: 'module' });
      } catch (e) {
        reject(e);
        return;
      }
      const timer = setTimeout(() => reject(new Error('worker timeout')), 20000);
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'ready') {
          info.model = m.model;
          info.delegate = m.delegate;
          info.worker = true;
          clearTimeout(timer);
          resolve();
        } else if (m.type === 'result') {
          busy = false;
          if (pending) queueMicrotask(() => grab(performance.now())); // 読んでいる間に次の映像が来ていた
          info.ms = info.ms ? info.ms * 0.9 + m.ms * 0.1 : m.ms;
          if (running) handle_(m.poses.map(unpack), m.t);
        } else if (m.type === 'error') {
          if (!info.worker) {
            clearTimeout(timer);
            reject(new Error(m.message));
          } else console.warn('[camera]', m.message);
          busy = false;
        }
      };
      w.onerror = (e) => {
        clearTimeout(timer);
        reject(new Error(e.message || 'worker error'));
      };
      const abs = new URL(base, location.href).href.replace(/\/$/, '');
      w.postMessage({ type: 'init', base: abs, model: wantModel, auto: true } satisfies ToWorker);
      worker = w;
    });
    return workerReady;
  }

  async function startMain() {
    if (mainLm) return;
    const vision = await import('@mediapipe/tasks-vision');
    const fileset = await vision.FilesetResolver.forVisionTasks(`${base}/wasm`);
    // メインスレッドではゲームの描画と取り合うので、速い full にする
    const model: PoseModel = wantModel === 'lite' ? 'lite' : 'full';
    mainLm = await vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${base}/pose_landmarker_${model}.task`, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 3,
    });
    info.model = model;
    info.delegate = 'GPU';
    info.worker = false;
  }

  async function ensureDetector() {
    if (info.worker || mainLm) return;
    try {
      await startWorker();
    } catch (e) {
      console.warn('[camera] 別スレッドで動かせないので、メインスレッドで読み取ります', e);
      worker?.terminate();
      worker = null;
      workerReady = null;
      await startMain();
    }
  }

  const unpack = (f: Float32Array): RawPoint[] => {
    const out: RawPoint[] = [];
    for (let i = 0; i < f.length; i += 3) out.push({ x: f[i], y: f[i + 1], visibility: f[i + 2] });
    return out;
  };

  // ---------------------------------------------------------------- 1枚読む
  // 同じ映像は二度読まない。新しい映像が来たら pending を立て、読み取りが空いたときに最新の1枚を読む
  let pending = false;
  function grab(now: number) {
    if (!running || busy || !pending || video.readyState < 2) return;
    pending = false;
    if (worker && info.worker) {
      busy = true;
      createImageBitmap(video)
        .then((bitmap) => {
          if (!running || !worker) {
            bitmap.close();
            busy = false;
            return;
          }
          worker.postMessage({ type: 'frame', bitmap, t: now } satisfies ToWorker, [bitmap]);
        })
        .catch(() => {
          busy = false;
        });
    } else if (mainLm) {
      const a = performance.now();
      const res = mainLm.detectForVideo(video, now);
      const ms = performance.now() - a;
      info.ms = info.ms ? info.ms * 0.9 + ms * 0.1 : ms;
      handle_((res.landmarks ?? []).map((pts: any[]) => pts.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility ?? 1 }))), now);
    }
  }

  // ---------------------------------------------------------------- 結果を整えてゲームに渡す
  function handle_(poses: RawPoint[][], now: number) {
    frameTimes.push(now);
    while (frameTimes.length && now - frameTimes[0] > 1000) frameTimes.shift();
    fps = frameTimes.length;

    const idx = pickPerson(poses, track);
    const frame: CameraFrame = { fps };
    if (idx >= 0) {
      const rawPts = poses[idx];
      const tr = torso(rawPts);
      // 別の人に乗りかえた・しばらく見えなかったら、ならしをやり直す（前の人の位置を引きずらない）
      const switched = track && Math.hypot(tr.cx - track.cx, tr.cy - track.cy) > track.size * 0.8;
      if (switched || (lostAt && now - lostAt > 400)) {
        smoother.reset();
        hipHistory = [];
        prevHands = {};
      }
      lostAt = 0;
      track = tr;
      const pts = smooth ? smoother.update(rawPts, now) : rawPts;
      // 鏡にする（画面の右 = 本人の右手側）
      const landmarks: CameraLandmark[] = pts.map((p) => ({ x: 1 - p.x, y: p.y, visibility: p.visibility }));
      const hipY = (landmarks[L_HIP].y + landmarks[R_HIP].y) / 2;
      const sw = Math.abs(landmarks[L_SHOULDER].x - landmarks[R_SHOULDER].x);
      if (sw > 0.02) shoulderW = shoulderW * 0.95 + sw * 0.05;

      hipHistory.push({ t: now, y: hipY });
      while (hipHistory.length && now - hipHistory[0].t > windowMs) hipHistory.shift();
      const avg = hipHistory.reduce((s, h) => s + h.y, 0) / hipHistory.length;
      // 画像の y は下向き。平均より上（小さい）に一定以上あがったらジャンプ開始
      let jump = false;
      if (avg - hipY > shoulderW * jumpRatio && now - lastJump > cooldown) {
        jump = true;
        lastJump = now;
      }
      frame.person = { landmarks, hipY, jump };

      const next: Record<number, { x: number; y: number }> = {};
      frame.hands = [];
      for (const i of [L_INDEX, R_INDEX]) {
        const p = landmarks[i];
        if (p.visibility <= 0.5) continue;
        const prev = prevHands[i];
        const speed = prev ? Math.hypot(p.x - prev.x, p.y - prev.y) : 0;
        frame.hands.push({ x: p.x, y: p.y, speed });
        next[i] = { x: p.x, y: p.y };
      }
      prevHands = next;
    } else {
      if (!lostAt) lostAt = now;
      // 一瞬見えなくなっただけなら追っている人を覚えておく（すぐ戻ってきたら同じ人）
      if (now - lostAt > 1500) track = null;
      hipHistory = [];
      prevHands = {};
    }
    personVisible = !!frame.person;
    listeners.forEach((cb) => {
      try {
        cb(frame);
      } catch (e) {
        console.error(e);
      }
    });
  }

  // ---------------------------------------------------------------- 回す
  // 新しい映像ごとに呼ばれる requestVideoFrameCallback を使う。念のため rAF でも見張る（同じ映像は grab が飛ばす）
  let raf = 0;
  let vfc = 0;
  let lastVfc = 0; // requestVideoFrameCallback が最後に呼ばれた時刻
  let lastFrames = -1;
  let lastCt = -1;
  const hasVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  const onVideoFrame = (_now: number, meta: { presentedFrames?: number }) => {
    if (!running) return;
    vfc = (video as any).requestVideoFrameCallback(onVideoFrame);
    lastVfc = performance.now();
    if (meta?.presentedFrames !== undefined && meta.presentedFrames === lastFrames) return;
    lastFrames = meta?.presentedFrames ?? -1;
    pending = true;
    grab(lastVfc);
  };
  const loop = () => {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    const now = performance.now();
    // requestVideoFrameCallback が来ない環境だけ、映像の時刻が進んだかで新しい映像を見分ける
    if (now - lastVfc > 500 && video.currentTime !== lastCt) {
      lastCt = video.currentTime;
      pending = true;
    }
    grab(now);
  };

  const handle: CameraController = {
    get running() {
      return running;
    },
    get fps() {
      return fps;
    },
    get personVisible() {
      return personVisible;
    },
    get info() {
      return { ...info };
    },
    async start(_mode) {
      // pose / hands とも Pose Landmarker で処理する（docs/03）
      if (running) return;
      const gen = ++generation;
      const s = await navigator.mediaDevices.getUserMedia({
        // 速い動き（ジャンプ・スラッシュ）を取りこぼさないよう 60fps を頼む（無理ならカメラの出せる速さ）
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 }, facingMode: 'user' },
        audio: false,
      });
      // 待っている間に stop() された（ゲームが終わった）ら、開いたカメラを閉じて終わる
      if (gen !== generation) return void s.getTracks().forEach((t) => t.stop());
      stream = s;
      video.srcObject = s;
      await video.play().catch(() => {});
      await ensureDetector();
      if (gen !== generation) return;
      running = true;
      busy = false;
      pending = false;
      lastFrames = -1;
      lastCt = -1;
      lastVfc = performance.now(); // 最初の0.5秒は requestVideoFrameCallback を待つ
      if (hasVFC) vfc = (video as any).requestVideoFrameCallback(onVideoFrame);
      loop();
    },
    stop() {
      generation++;
      running = false;
      cancelAnimationFrame(raf);
      if (hasVFC && vfc) (video as any).cancelVideoFrameCallback(vfc);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      video.srcObject = null;
      hipHistory = [];
      prevHands = {};
      personVisible = false;
      smoother.reset();
      track = null;
      lostAt = 0;
      busy = false;
      // 読み取りの道具（モデル）は残す：次のゲームですぐ使える
    },
    onFrame(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    previewElement() {
      return video;
    },
    calibrate() {
      // 3秒間まっすぐ立ってもらい、肩幅（ジャンプのしきい値の基準）を取り直す
      return new Promise((resolve) => {
        const widths: number[] = [];
        const off = handle.onFrame((f) => {
          if (!f.person) return;
          const lm = f.person.landmarks;
          widths.push(Math.abs(lm[L_SHOULDER].x - lm[R_SHOULDER].x));
        });
        setTimeout(() => {
          off();
          if (widths.length) {
            widths.sort((a, b) => a - b);
            shoulderW = widths[Math.floor(widths.length / 2)];
          }
          lastJump = performance.now();
          resolve();
        }, 3000);
      });
    },
  };
  return handle;
}
