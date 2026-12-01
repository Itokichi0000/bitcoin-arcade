// BOLT11 請求書から、支払いの識別子（payment hash）と期限だけを取り出す最小の解読。
// barkd は請求書の文字列しか返さないので、ここで payment hash と期限を得る。署名の検証はしない（自分の barkd が作った請求書なので）。
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

export interface Bolt11Info {
  paymentHash: string; // 16進64文字
  timestamp: number; // 秒
  expirySecs: number;
  expiresAt: number; // ミリ秒
}

export function decodeBolt11(invoice: string): Bolt11Info {
  const s = invoice.trim().toLowerCase().replace(/^lightning:/, '');
  const sep = s.lastIndexOf('1');
  if (sep < 1) throw new Error('bolt11: separator not found');
  const words: number[] = [];
  for (const c of s.slice(sep + 1)) {
    const v = CHARSET.indexOf(c);
    if (v < 0) throw new Error('bolt11: bad character');
    words.push(v);
  }
  const data = words.slice(0, -6); // 末尾6語はチェックサム
  const SIG_WORDS = 104; // 末尾は署名（65バイト）
  if (data.length < 7 + SIG_WORDS) throw new Error('bolt11: too short');
  const timestamp = fromWords(data.slice(0, 7));
  let i = 7;
  let paymentHash = '';
  let expirySecs = 3600; // 既定値（BOLT11）
  while (i + 3 <= data.length - SIG_WORDS) {
    const type = data[i];
    const len = data[i + 1] * 32 + data[i + 2];
    const field = data.slice(i + 3, i + 3 + len);
    i += 3 + len;
    if (type === 1 && len === 52) paymentHash = toHex(toBytes(field).slice(0, 32)); // 'p'
    else if (type === 6) expirySecs = fromWords(field); // 'x'
  }
  if (!paymentHash) throw new Error('bolt11: payment hash not found');
  return { paymentHash, timestamp, expirySecs, expiresAt: (timestamp + expirySecs) * 1000 };
}

function fromWords(ws: number[]): number {
  let n = 0;
  for (const w of ws) n = n * 32 + w;
  return n;
}

function toBytes(ws: number[]): number[] {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const w of ws) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

function toHex(bytes: number[]): string {
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}
