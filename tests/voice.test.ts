// 声 → 操作の対応
import { describe, expect, it } from 'vitest';
import { normalize, parseAdmin, parseMenu } from '../apps/shell/src/voice';

const IDS = ['bitty-defense', 'bitty-shooter', 'satoshi-eater', 'sats-slash', 'zappy-bitty', 'zappy-jump'];

describe('メニューの声', () => {
  it('つぎ・まえ・あそぶ・やめる', () => {
    expect(parseMenu('つぎ', IDS)).toEqual({ type: 'next' });
    expect(parseMenu('まえ', IDS)).toEqual({ type: 'prev' });
    expect(parseMenu('これにする！', IDS)).toEqual({ type: 'ok' });
    expect(parseMenu('スタート', IDS)).toEqual({ type: 'ok' });
    expect(parseMenu('やめる', IDS)).toEqual({ type: 'cancel' });
  });
  it('ゲーム名で選び、「〜であそぶ」ならそのまま始める', () => {
    expect(parseMenu('サトシ', IDS)).toEqual({ type: 'game', gameId: 'satoshi-eater', start: false });
    expect(parseMenu('シューターであそぶ', IDS)).toEqual({ type: 'game', gameId: 'bitty-shooter', start: true });
    expect(parseMenu('ジャンプのやつ', IDS)).toMatchObject({ gameId: 'zappy-jump' });
    expect(parseMenu('ザッピー', IDS)).toMatchObject({ gameId: 'zappy-bitty' });
    expect(parseMenu('ジャンプでザッピービッティ', IDS)).toMatchObject({ gameId: 'zappy-jump' });
    expect(parseMenu('ビットコインクイズ', [...IDS, 'maru-batsu'])).toMatchObject({ gameId: 'maru-batsu' });
    expect(parseMenu('コインをきるやつ', [...IDS, 'maru-batsu'])).toMatchObject({ gameId: 'sats-slash' });
  });
  it('長い会話や関係ない言葉は無視', () => {
    expect(parseMenu('きょうはいいてんきですねそれでこのあとどこにいきましょうか', IDS)).toBeNull();
    expect(parseMenu('こんにちは', IDS)).toBeNull();
  });
  it('カタカナ・空白のゆれを吸収', () => {
    expect(normalize('ス タ ー ト')).toBe(normalize('すたーと'));
  });
});

describe('管理画面の声', () => {
  it('遠隔操作', () => {
    expect(parseAdmin('メニューに戻して', IDS)).toEqual({ type: 'menu' });
    expect(parseAdmin('一時停止', IDS)).toEqual({ type: 'pause' });
    expect(parseAdmin('再開', IDS)).toEqual({ type: 'resume' });
    expect(parseAdmin('支払いを完了にして', IDS)).toEqual({ type: 'credit' });
    expect(parseAdmin('キャンセル', IDS)).toEqual({ type: 'cancel-payment' });
    expect(parseAdmin('リロード', IDS)).toEqual({ type: 'reload' });
  });
  it('切り替え・音量・ゲーム', () => {
    expect(parseAdmin('無料モードをオンにして', IDS)).toEqual({ type: 'free', on: true });
    expect(parseAdmin('無料モード消して', IDS)).toEqual({ type: 'free', on: false });
    expect(parseAdmin('準備中にして', IDS)).toEqual({ type: 'notice', on: true });
    expect(parseAdmin('準備中おわり', IDS)).toEqual({ type: 'notice', on: false });
    expect(parseAdmin('音量あげて', IDS)).toEqual({ type: 'volume', delta: 0.1 });
    expect(parseAdmin('音量を下げて', IDS)).toEqual({ type: 'volume', delta: -0.1 });
    expect(parseAdmin('サトシイーターをスタート', IDS)).toEqual({ type: 'start', gameId: 'satoshi-eater' });
    expect(parseAdmin('スラッシュを隠して', IDS)).toEqual({ type: 'hide', gameId: 'sats-slash', hide: true });
    expect(parseAdmin('お知らせ まもなく交代です', IDS)).toEqual({ type: 'message', text: 'まもなく交代です' });
    expect(parseAdmin('むりょう', IDS)).toBeNull(); // オン・オフがわからないときは何もしない
  });
});
