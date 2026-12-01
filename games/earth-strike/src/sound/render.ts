// earth-strike sound: offline pre-rendering. Many short jobs are packed into one
// OfflineAudioContext (one after another in time) and sliced out, which avoids the per-context
// overhead of rendering ~150 tiny buffers separately. Rendering happens off the main thread.

export interface RenderJob {
  key: string;
  dur: number;
  stereo: boolean;
  synth(c: BaseAudioContext, out: AudioNode, t: number): void;
  /** linear gain applied to the result */
  level?: number;
}

const GAP = 0.08;

export async function renderPack(sampleRate: number, jobs: RenderJob[], stereo: boolean): Promise<Map<string, AudioBuffer>> {
  const result = new Map<string, AudioBuffer>();
  if (!jobs.length) return result;
  const offsets: number[] = [];
  let t = 0.01;
  for (const j of jobs) {
    offsets.push(t);
    t += j.dur + GAP;
  }
  const len = Math.ceil(t * sampleRate);
  const ch = stereo ? 2 : 1;
  const oc = new OfflineAudioContext(ch, len, sampleRate);
  jobs.forEach((j, i) => {
    const t0 = offsets[i];
    // tail fade over the last ~20% of the slot (exponential, so long tails die naturally
    // instead of being chopped), then a hard zero so nothing bleeds into the next job
    const lv = j.level ?? 1;
    const fade = Math.min(0.8, Math.max(0.03, j.dur * 0.2));
    const gate = oc.createGain();
    gate.gain.setValueAtTime(lv, t0);
    gate.gain.setValueAtTime(lv, t0 + j.dur - fade);
    gate.gain.setTargetAtTime(0, t0 + j.dur - fade, fade / 4);
    gate.gain.setValueAtTime(0, t0 + j.dur);
    gate.connect(oc.destination);
    j.synth(oc, gate, t0);
  });
  const buf = await oc.startRendering();
  jobs.forEach((j, i) => {
    const s0 = Math.floor(offsets[i] * sampleRate);
    const n = Math.floor(j.dur * sampleRate);
    const out = new AudioBuffer({ length: n, numberOfChannels: j.stereo ? 2 : 1, sampleRate });
    for (let c = 0; c < out.numberOfChannels; c++) {
      const src = buf.getChannelData(Math.min(c, ch - 1));
      out.copyToChannel(src.subarray(s0, s0 + n), c);
    }
    result.set(j.key, out);
  });
  return result;
}

/** Split jobs into mono/stereo packs and chunks of at most `maxSec` seconds; `onChunk` fires as each chunk lands. */
export async function renderAll(
  sampleRate: number,
  jobs: RenderJob[],
  maxSec = 40,
  onChunk?: (m: Map<string, AudioBuffer>) => void,
): Promise<Map<string, AudioBuffer>> {
  const all = new Map<string, AudioBuffer>();
  // mono and stereo packs render concurrently (separate offline threads)
  await Promise.all([false, true].map(async (stereo) => {
    const list = jobs.filter((j) => j.stereo === stereo);
    let chunk: RenderJob[] = [];
    let sec = 0;
    const flush = async () => {
      if (!chunk.length) return;
      const m = await renderPack(sampleRate, chunk, stereo);
      m.forEach((v, k) => all.set(k, v));
      onChunk?.(m);
      chunk = [];
      sec = 0;
    };
    for (const j of list) {
      chunk.push(j);
      sec += j.dur + GAP;
      if (sec > maxSec) await flush();
    }
    await flush();
  }));
  return all;
}
