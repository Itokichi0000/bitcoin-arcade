// ビットコイン年表（docs/games/zappy-bitty.md の追加項目）。くぐったすき間1つで1年すすむ。
// 出来事のある年だけ、画面に短い説明を出す。来場者は子どもも多いので、事実を短く・やさしい言葉で。
export const FIRST_YEAR = 2009;
export const LAST_YEAR = 2024;

export const EVENTS: Record<number, string> = {
  2009: 'ビットコイン たんじょう！',
  2010: 'ピザ2まいを 1まんBTCで かった',
  2011: '1BTCが 1ドルに',
  2012: 'はじめての はんげんき',
  2013: '1BTCが 1000ドルを こえた',
  2015: 'ライトニングの アイデアが はっぴょう',
  2016: '2かいめの はんげんき',
  2017: 'SegWit が はじまった',
  2018: 'ライトニングが うごきだした',
  2020: '3かいめの はんげんき',
  2021: 'Taproot が はじまった',
  2024: '4かいめの はんげんき',
};

export function yearOf(score: number): number {
  return Math.min(LAST_YEAR, FIRST_YEAR + Math.max(0, Math.floor(score)));
}
