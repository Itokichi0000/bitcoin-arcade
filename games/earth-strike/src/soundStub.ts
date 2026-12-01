// 音の空の実装（サウンドチームの src/sound/index.ts が入るまで）。同じ形で、何も鳴らさない。
import type { SoundApi } from './contracts';

export function createSound(_ctx: AudioContext, _out: AudioNode): SoundApi {
  return {
    play() {},
    music() {},
    setIntensity() {},
    pause() {},
    resume() {},
    dispose() {},
  };
}
