// 体の読み取り（MediaPipe Pose Landmarker）を別スレッドで動かす。
// メインスレッドで動かすと 1 回 16〜30ms かかり、ゲームの描画がカクつく。ここで動かせばゲームは 60fps のまま。
// 映像は ImageBitmap で受け取り、その場で捨てる（保存も送信もしない）。
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

export type PoseModel = 'heavy' | 'full' | 'lite';

export type ToWorker =
  | { type: 'init'; base: string; model: PoseModel; auto: boolean }
  | { type: 'frame'; bitmap: ImageBitmap; t: number };

export type FromWorker =
  | { type: 'ready'; model: PoseModel; delegate: 'GPU' | 'CPU' }
  | { type: 'result'; t: number; ms: number; poses: Float32Array[] } // 1人 = 33点 × (x, y, visibility)
  | { type: 'error'; message: string };

const LIGHTER: Record<PoseModel, PoseModel | null> = { heavy: 'full', full: 'lite', lite: null };
// この時間（ms）より遅いと、カメラの速さ（30fps）に追いつけないので一段軽いモデルにする
const SLOW_MS = 38;

let fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
let lm: PoseLandmarker | null = null;
let base = '';
let model: PoseModel = 'heavy';
let auto = true;
let avgMs = 0;
let count = 0;
let switching = false;

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

async function create(m: PoseModel): Promise<PoseLandmarker> {
  fileset ??= await FilesetResolver.forVisionTasks(`${base}/wasm`, true); // true = モジュール版（module worker 用）
  const opts = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: `${base}/pose_landmarker_${m}.task`, delegate },
    runningMode: 'VIDEO' as const,
    numPoses: 3, // 後ろの通行人も検出し、遊んでいる人を選ぶ（メイン側）
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    const r = await PoseLandmarker.createFromOptions(fileset, opts('GPU'));
    post({ type: 'ready', model: m, delegate: 'GPU' });
    return r;
  } catch {
    const r = await PoseLandmarker.createFromOptions(fileset, opts('CPU'));
    post({ type: 'ready', model: m, delegate: 'CPU' });
    return r;
  }
}

async function downgrade() {
  const next = LIGHTER[model];
  if (!next || switching) return;
  switching = true;
  try {
    const n = await create(next);
    lm?.close();
    lm = n;
    model = next;
    avgMs = 0;
    count = 0;
  } catch {
    /* 軽いモデルが読めなければ今のまま */
  }
  switching = false;
}

let lastT = 0;
self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    base = msg.base;
    model = msg.model;
    auto = msg.auto;
    // モデルのファイルが無い・読めないときは一段軽いモデルを試す
    let m: PoseModel | null = model;
    let last: unknown = null;
    while (m && !lm) {
      try {
        lm = await create(m);
        model = m;
      } catch (err) {
        last = err;
        m = LIGHTER[m];
      }
    }
    if (!lm) post({ type: 'error', message: String((last as Error)?.message ?? last) });
    return;
  }
  const bm = msg.bitmap;
  if (!lm) {
    bm.close();
    post({ type: 'result', t: msg.t, ms: 0, poses: [] });
    return;
  }
  const t = Math.max(msg.t, lastT + 1); // 時刻は必ず増やす（MediaPipe の決まり）
  lastT = t;
  const a = performance.now();
  let poses: Float32Array[] = [];
  try {
    const res = lm.detectForVideo(bm, t);
    poses = (res.landmarks ?? []).map((pts) => {
      const f = new Float32Array(pts.length * 3);
      pts.forEach((p, i) => {
        f[i * 3] = p.x;
        f[i * 3 + 1] = p.y;
        f[i * 3 + 2] = p.visibility ?? 1;
      });
      return f;
    });
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err) });
  }
  bm.close();
  const ms = performance.now() - a;
  post({ type: 'result', t: msg.t, ms, poses }, poses.map((p) => p.buffer));
  // 速さを見て、追いつかなければ軽いモデルへ（最初の数フレームはモデルの準備で遅いので数えない）
  if (++count > 15) {
    avgMs = avgMs ? avgMs * 0.95 + ms * 0.05 : ms;
    if (auto && count > 75 && avgMs > SLOW_MS) void downgrade();
  }
};
