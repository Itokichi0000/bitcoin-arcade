// 声での操作。Chrome の「端末内の音声認識」（SpeechRecognition.processLocally）だけを使い、声をパソコンの外に送らない。
// 日本語モデルが入っていなければ install()（ユーザー操作の中で呼ぶ）で入れる。入っていない・使えないときは何もしない。
// 言葉 → 操作の対応（parse）は純粋な関数なのでテストできる（tests/voice.test.ts）。

export type VoiceState = 'unsupported' | 'needs-install' | 'installing' | 'ready' | 'listening' | 'error';

export interface VoiceOptions {
  lang?: string;
  phrases?: string[]; // 聞き取りやすくする言葉（コマンド・ゲーム名）
  continuous?: boolean; // true：ずっと聞く（メニュー）／false：1回話したら止まる（管理画面の押して話す）
  onText(text: string, final: boolean): void;
  onState?(s: VoiceState, detail?: string): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SR = any;
function SRClass(): SR | undefined {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function createVoice(o: VoiceOptions) {
  const lang = o.lang ?? 'ja-JP';
  let state: VoiceState = 'unsupported';
  let rec: SR = null;
  let wanted = false; // 聞いていたい（止められても自動で再開する）
  let restartTimer = 0;

  const set = (s: VoiceState, d?: string) => {
    state = s;
    o.onState?.(s, d);
  };

  async function check(): Promise<VoiceState> {
    const C = SRClass();
    if (!C || typeof C.available !== 'function') {
      set('unsupported', 'このブラウザは端末内の音声認識に対応していません');
      return state;
    }
    try {
      const a: string = await C.available({ langs: [lang], processLocally: true });
      if (a === 'available') set(state === 'listening' ? 'listening' : 'ready');
      else if (a === 'downloadable') set('needs-install', '日本語の音声モデルが入っていません');
      else if (a === 'downloading') set('installing', '日本語の音声モデルをダウンロード中');
      else set('unsupported', 'このパソコンでは日本語の端末内認識が使えません');
    } catch (e) {
      set('error', (e as Error).message);
    }
    return state;
  }

  // 日本語モデルを入れる（クリック・キー操作の中で呼ぶこと）
  async function install(): Promise<boolean> {
    const C = SRClass();
    if (!C?.install) return false;
    set('installing', '日本語の音声モデルをダウンロード中');
    try {
      const ok: boolean = await C.install({ langs: [lang], processLocally: true });
      await check();
      return ok;
    } catch (e) {
      set('error', `モデルを入れられません：${(e as Error).message}`);
      return false;
    }
  }

  function makeRec() {
    const C = SRClass();
    const r = new C();
    r.lang = lang;
    r.processLocally = true; // 外に送らない
    r.continuous = o.continuous ?? true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    // 言葉のヒント（対応していなければ無視）
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const P = (window as any).SpeechRecognitionPhrase;
      if (P && o.phrases?.length) r.phrases = o.phrases.map((p) => new P(p, 5));
    } catch {
      /* 使えなくてもよい */
    }
    r.onresult = (e: SR) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        o.onText(String(res[0]?.transcript ?? ''), !!res.isFinal);
      }
    };
    r.onerror = (e: SR) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        wanted = false;
        set('error', 'マイクが使えません（許可されていない）');
      } else if (e.error === 'language-not-supported') {
        wanted = false;
        set('needs-install', '日本語の音声モデルが入っていません');
      } else set('error', String(e.error));
    };
    r.onend = () => {
      rec = null;
      if (wanted && (o.continuous ?? true)) restartTimer = window.setTimeout(startNow, 300);
      else if (state === 'listening') set('ready');
    };
    return r;
  }

  function startNow() {
    if (!wanted || rec) return;
    try {
      rec = makeRec();
      rec.start();
      set('listening');
    } catch (e) {
      rec = null;
      set('error', (e as Error).message);
    }
  }

  return {
    get state() {
      return state;
    },
    check,
    install,
    async start() {
      wanted = true;
      if (state !== 'ready' && state !== 'listening' && (await check()) !== 'ready') return false;
      startNow();
      return true;
    },
    stop() {
      wanted = false;
      clearTimeout(restartTimer);
      try {
        rec?.abort();
      } catch {
        /* もう止まっている */
      }
      rec = null;
      if (state === 'listening') set('ready');
    },
  };
}

// ---------------------------------------------------------------- 言葉 → 操作
// カタカナ→ひらがな、空白や記号を取る（認識結果のゆれを吸収）
export function normalize(s: string): string {
  return s
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s、。！？!?・ー〜]/g, '')
    .toLowerCase();
}

const has = (t: string, words: string[]) => words.some((w) => t.includes(normalize(w)));

// メニュー（来場者）
export type MenuVoice = { type: 'next' } | { type: 'prev' } | { type: 'ok' } | { type: 'cancel' } | { type: 'game'; gameId: string; start: boolean };

export const MENU_WORDS = {
  next: ['つぎ', 'みぎ', 'した', 'ネクスト'],
  prev: ['まえ', 'ひだり', 'うえ', 'もどる', 'もどって'],
  ok: ['あそぶ', 'あそびたい', 'これにする', 'これで', 'スタート', 'けってい', 'はじめる', 'はじめて', 'やりたい'],
  cancel: ['やめる', 'やめて', 'キャンセル'],
};

// ゲームの呼び名（タイトルのほかに、子どもが言いそうな言い方）
export const GAME_ALIASES: Record<string, string[]> = {
  'bitty-defense': ['ぼうえいたい', 'ぼうえい', 'ディフェンス', 'ユーフォー', 'UFO'],
  'bitty-shooter': ['シューター', 'シューティング', 'インベーダー'],
  'satoshi-eater': ['サトシ', 'イーター', 'めいろ', 'おばけ'],
  'sats-slash': ['スラッシュ', 'コイン', 'きる', 'にんじゃ'],
  'zappy-bitty': ['ザッピー', 'ザッピービッティ', 'とり'],
  'zappy-jump': ['ジャンプ'],
  'bitty-dodge': ['よけろ', 'よける', 'よけ', 'ドッジ'],
  'bitty-freeze': ['ピタッと', 'ぴたっと', 'だるま', 'ころんだ', 'おに', 'とまれ'],
  'bitty-whack': ['もぐらたたき', 'もぐら', 'たたき', 'たたく'],
  'maru-batsu': ['まるばつ', 'マルバツ', '○×', 'クイズ', 'ビットコインクイズ'],
  'block-stack': ['つみあげ', 'つみあげろ', 'つむ', 'ブロック', 'ブロックチェーン', 'つみき', 'タワー'],
  'earth-strike': ['アースストライク', 'アース', 'ストライク', 'うちゅうじん', 'ぼせん', 'むし'],
  'pose-wall': ['ポーズ', 'かべ', 'くぐれ', 'くぐる', 'すりぬけ', 'インフレのかべ'],
};

// いちばん長く一致した呼び名のゲーム（例：「ビットコインクイズ」は「コイン」ではなく「ビットコインクイズ」に当たる）。
// 「ジャンプ」を含むときは必ずジャンプでZappy Bitty（「ジャンプでザッピービッティ」は両方に当たるため）
export function matchGame(t: string, gameIds: string[]): string | null {
  let best: string | null = null;
  let bestLen = 0;
  for (const id of gameIds) {
    for (const w of GAME_ALIASES[id] ?? [id]) {
      const n = normalize(w);
      if (!n || !t.includes(n)) continue;
      const len = n.length + (id === 'zappy-jump' ? 100 : 0);
      if (len > bestLen) {
        best = id;
        bestLen = len;
      }
    }
  }
  return best;
}

export function parseMenu(text: string, gameIds: string[]): MenuVoice | null {
  const t = normalize(text);
  if (!t || t.length > 24) return null; // 長い話し声（会話）は無視
  const id = matchGame(t, gameIds);
  if (id) return { type: 'game', gameId: id, start: has(t, MENU_WORDS.ok) || /であそ/.test(t) };
  if (has(t, MENU_WORDS.cancel)) return { type: 'cancel' };
  if (has(t, MENU_WORDS.ok)) return { type: 'ok' };
  if (has(t, MENU_WORDS.next)) return { type: 'next' };
  if (has(t, MENU_WORDS.prev)) return { type: 'prev' };
  return null;
}

// 管理画面（スタッフ）
export type AdminVoice =
  | { type: 'menu' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'credit' }
  | { type: 'cancel-payment' }
  | { type: 'reload' }
  | { type: 'free'; on: boolean }
  | { type: 'notice'; on: boolean }
  | { type: 'volume'; delta: number }
  | { type: 'start'; gameId: string }
  | { type: 'hide'; gameId: string; hide: boolean }
  | { type: 'message'; text: string };

const ON = ['オン', 'つけて', '付けて', 'にして', 'だして', '出して', 'いれて', '入れて', 'はじめ'];
const OFF = ['オフ', 'けして', '消して', 'やめて', 'おわり', '終わり', 'とめて', '止めて', 'きって', '切って', 'なし'];

export function parseAdmin(text: string, gameIds: string[]): AdminVoice | null {
  const raw = text.trim();
  const t = normalize(raw);
  if (!t) return null;
  // お知らせ：「おしらせ ○○」→ 残りの文をそのまま出す
  const m = raw.match(/^(お知らせ|おしらせ|オシラセ)[\s、:：]*(.+)$/);
  if (m) return { type: 'message', text: m[2].trim() };
  const onOff = (): boolean | null => (has(t, OFF) ? false : has(t, ON) ? true : null);
  if (has(t, ['むりょう', '無料', 'フリー'])) {
    const v = onOff();
    return v === null ? null : { type: 'free', on: v };
  }
  if (has(t, ['じゅんびちゅう', '準備中', 'メンテ'])) {
    const v = onOff();
    return v === null ? null : { type: 'notice', on: v };
  }
  if (has(t, ['おんりょう', '音量', 'ボリューム', 'おと'])) {
    if (has(t, ['あげ', '上げ', 'おおきく', '大きく'])) return { type: 'volume', delta: 0.1 };
    if (has(t, ['さげ', '下げ', 'ちいさく', '小さく'])) return { type: 'volume', delta: -0.1 };
    return null;
  }
  const order = [...gameIds].sort((a, b) => (a === 'zappy-jump' ? -1 : b === 'zappy-jump' ? 1 : 0));
  for (const id of order) {
    if (!has(t, GAME_ALIASES[id] ?? [id])) continue;
    if (has(t, ['かくして', '隠して', 'ひひょうじ', '非表示'])) return { type: 'hide', gameId: id, hide: true };
    if (has(t, ['だして', '出して', 'ひょうじ', '表示'])) return { type: 'hide', gameId: id, hide: false };
    if (has(t, ['スタート', 'かいし', '開始', 'はじめ', 'あそば'])) return { type: 'start', gameId: id };
  }
  if (has(t, ['さいよみこみ', '再読み込み', 'リロード', 'よみこみ'])) return { type: 'reload' };
  if (has(t, ['かんりょう', '完了', 'はらったこと', '払ったこと', 'クレジット'])) return { type: 'credit' };
  if (has(t, ['キャンセル'])) return { type: 'cancel-payment' };
  if (has(t, ['さいかい', '再開', 'つづけて', '続けて', 'もどして再開'])) return { type: 'resume' };
  if (has(t, ['いちじていし', '一時停止', 'ストップ', 'とめて', '止めて', 'ていし', 'まって'])) return { type: 'pause' };
  if (has(t, ['メニュー', 'もどして', '戻して', 'おわらせて', '終わらせて'])) return { type: 'menu' };
  return null;
}
