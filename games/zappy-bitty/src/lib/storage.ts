// ブース版：元の lib/storage.ts から、ゲームが使う型と既定値だけを残したもの（保存はしない）
export interface Equipped {
  skin: string;
  hat: string | null;
  face: string | null;
  neck: string | null;
  trail: string | null;
}

export const DEFAULT_EQUIPPED: Equipped = { skin: 'default', hat: null, face: null, neck: null, trail: null };
