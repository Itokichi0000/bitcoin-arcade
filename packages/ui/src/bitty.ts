// bittyくんの画像（原画は Zappy Bitty の public/assets/bitty.png。素材の出どころは CREDITS.md を参照）
// Phaser: this.load.image('bitty', bittyUrl) ／ DOM: <img src={bittyUrl}>
import bitty256 from '../assets/bitty-256.png';
import bitty512 from '../assets/bitty-512.png';

export const bittyUrl = bitty256; // 256×215
export const bittyLargeUrl = bitty512; // 512×430
export const BITTY_ASPECT = 215 / 256; // 高さ / 幅
