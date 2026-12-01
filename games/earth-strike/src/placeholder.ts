// 仮の manifest（アートチームの src/assets/manifest.ts が入るまで）。
// url が空のものは、本体が手続き生成の形（models.ts・swarm.ts・world.ts）を使う。
import type { Manifest } from './contracts';

export const PLACEHOLDER: Manifest = {
  bug: { url: '', scale: 1, anims: { run: 'run', attack: 'attack', die: 'die' } },
  bugElite: { url: '', scale: 1.8, anims: { run: 'run', attack: 'attack', die: 'die' } },
  ufo: { url: '', scale: 1, anims: { idle: 'idle' } },
  walker: { url: '', scale: 1, anims: { walk: 'walk', fire: 'fire', die: 'die' } },
  mothership: { url: '', scale: 1, weakPoints: ['weak_0', 'weak_1', 'weak_2', 'weak_3', 'weak_4'] },
  city: { url: '', scale: 1, destructible: [] },
  pickups: { shotgun: '', rocket: '', laser: '' },
  textures: {},
};
