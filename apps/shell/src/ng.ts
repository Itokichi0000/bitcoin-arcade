// 名前・観客の表示名のNGワードフィルター。
// 一致したら名前全体を置き換える（部分だけ伏せると読めてしまうことがあるため）。
const NG = [
  'しね', 'しぬ', 'ころす', 'ころせ', 'うんこ', 'うんち', 'ちんこ', 'ちんぽ', 'まんこ', 'おっぱい',
  'せっくす', 'えろ', 'ばか', 'あほ', 'かす', 'くず', 'ぶす', 'きもい', 'れいぷ',
  'FUCK', 'SHIT', 'SEX', 'DICK', 'PUSSY', 'BITCH', 'KILL', 'NIGG', 'CUNT', 'PORN',
];
const FALLBACK = 'ななし';

function normalize(s: string): string {
  // カタカナ→ひらがな、全角英数→半角、大文字化、記号除去
  return s
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toUpperCase()
    .replace(/[\s！!ー\-_.・]/g, '')
    .replace(/0/g, 'O')
    .replace(/1/g, 'I');
}

export function isNg(s: string): boolean {
  const n = normalize(s);
  return NG.some((w) => n.includes(normalize(w)));
}

export function cleanName(s: string): string {
  const t = [...s.trim()].slice(0, 6).join('');
  if (!t) return FALLBACK;
  return isNg(s) || isNg(t) ? FALLBACK : t;
}
