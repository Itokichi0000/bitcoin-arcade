// ビットコイン ○×クイズ の もんだい集。スタッフが直すのは このファイルだけでよい。
//
// 書きかた
// - text   … もんだい（画面に大きく出る。ひらがな多め・30文字くらいまで。言葉のあいだに半角スペース）
// - answer … true = ○（ただしい）／ false = ×（まちがい）
// - note   … 正解発表のあとの「なるほど！」の1行（40文字くらいまで）
// - level  … 1 = こども向け（1〜3もんめ）、2 = ふつう（4〜7もんめ）、3 = むずかしい（8〜10もんめ。10もんめは 2ばい）
// - group  … 同じことを聞く もんだい（○版と×版など）に同じ名前をつける。1回のプレイで同じ group は1つしか出ない
//
// 守ること：事実だけ。あいまい・議論のある話、価格、特定の会社や人の評価、投資のすすめは のせない。
// 1レベルに 最低4もん（1プレイで使う数）より ずっと多く入れておく（毎回ちがう もんだいが出るように）。

export interface Question {
  id: string;
  level: 1 | 2 | 3;
  text: string;
  answer: boolean;
  note: string;
  group?: string;
}

export const QUESTIONS: Question[] = [
  // ---------------- レベル1：こども向け ----------------
  { id: 'k-mark', level: 1, text: 'ビットコインの マークは「₿」である', answer: true, note: 'B に たての せんが 2ほん。これが ビットコインの しるしだよ' },
  { id: 'k-paper', level: 1, text: 'ビットコインは かみの おさつで できている', answer: false, note: 'ビットコインは デジタルの おかね。スマホや パソコンで つかうよ' },
  { id: 'k-world', level: 1, text: 'ビットコインは インターネットで せかいじゅうに おくれる', answer: true, note: 'くにを こえても、インターネットが あれば とどくよ' },
  { id: 'k-sats', level: 1, text: 'ビットコインの ちいさな たんいを「サトシ（sats）」という', answer: true, note: '1サトシは 1おくぶんの 1 BTC。「サッツ」とも よぶよ', group: 'sat-name' },
  { id: 'k-japan', level: 1, text: 'ビットコインは にほんでしか つかえない', answer: false, note: 'せかいじゅうの ひとが つかっているよ' },
  { id: 'k-split', level: 1, text: 'ビットコインは 1 BTC より こまかく わけて つかえる', answer: true, note: '0.001 BTC のように、こまかく わけられるよ' },
  { id: 'k-bank', level: 1, text: 'ビットコインを もつには ぎんこうの こうざが ひつよう', answer: false, note: 'ウォレット（おさいふアプリ）が あれば じぶんで もてるよ' },
  { id: 'k-wallet', level: 1, text: 'ビットコインの おさいふを「ウォレット」という', answer: true, note: 'スマホの アプリの ウォレットも あるよ' },
  { id: 'k-night', level: 1, text: 'ビットコインは よるや おやすみの ひは おくれない', answer: false, note: '24じかん 365にち、いつでも おくれるよ' },

  // ---------------- レベル2：ふつう ----------------
  { id: 'm-2009', level: 2, text: 'ビットコインは 2009ねんに うごきはじめた', answer: true, note: '2009ねん 1がつに、さいしょの ブロックが できたよ', group: 'start' },
  { id: 'm-satoshi', level: 2, text: 'ビットコインを かんがえた ひとは「サトシ・ナカモト」と なのった', answer: true, note: 'ほんとうは だれなのか、いまも わかっていないよ' },
  { id: 'm-cap', level: 2, text: 'ビットコインは ぜんぶで 2100まん BTC までしか ふえない', answer: true, note: 'はっこう じょうげんは 2100まん BTC。ルールで きまっているよ', group: 'cap' },
  { id: 'm-cap-x', level: 2, text: 'ビットコインは ひつようなら いくらでも ふやせる', answer: false, note: '2100まん BTC まで、と ルールで きまっているよ', group: 'cap' },
  { id: 'm-1e8', level: 2, text: '1 BTC は 1おく サトシ', answer: true, note: '1 BTC = 100,000,000 sats だよ', group: 'sats' },
  { id: 'm-1e3', level: 2, text: '1 BTC は 1000 サトシ', answer: false, note: 'ほんとうは 1おく サトシ！ 1サトシは とても ちいさいよ', group: 'sats' },
  { id: 'm-10min', level: 2, text: 'ブロックは へいきん やく10ぷんごとに できる', answer: true, note: 'むずかしさを ちょうせいして、へいきん 10ぷんに しているよ', group: 'block' },
  { id: 'm-1sec', level: 2, text: 'ブロックは へいきん やく1びょうごとに できる', answer: false, note: 'ほんとうは へいきん やく10ぷん ごとだよ', group: 'block' },
  { id: 'm-halv4', level: 2, text: 'はんげんきは やく4ねんごとに くる', answer: true, note: '21まん ブロックごと ＝ やく4ねんごとに くるよ', group: 'halving' },
  { id: 'm-halv1', level: 2, text: 'はんげんきは まいとし くる', answer: false, note: 'はんげんきは やく4ねんに 1かい だよ', group: 'halving' },
  { id: 'm-ln', level: 2, text: 'ライトニングは ビットコインを すぐ・やすく おくれる しくみ', answer: true, note: 'こまかい しはらいも、いっしゅんで おくれるよ', group: 'ln' },
  { id: 'm-ceo', level: 2, text: 'ビットコインには しゃちょうが いて、ルールを ひとりで きめている', answer: false, note: 'しゃちょうも ほんしゃも ない。みんなで うごかしているよ' },
  { id: 'm-seed', level: 2, text: 'ウォレットの「ひみつの ことば」は ひとに おしえても だいじょうぶ', answer: false, note: 'ぜったい ないしょ！ おしえると ビットコインを とられちゃうよ' },
  { id: 'm-mining', level: 2, text: 'マイニングでは コンピューターが けいさんして ブロックを つくる', answer: true, note: 'ブロックを つくると、ごほうびの ビットコインが もらえるよ' },
  { id: 'm-ledger', level: 2, text: 'とりひきの きろくは、みんなで おなじ ちょうぼを もっている', answer: true, note: 'この ちょうぼを「ブロックチェーン」と いうよ' },
  { id: 'm-satname', level: 2, text: 'たんいの「サトシ」は サトシ・ナカモトの なまえから きている', answer: true, note: 'ビットコインを かんがえた ひとの なまえが たんいに なったよ', group: 'sat-name' },

  // ---------------- レベル3：むずかしい ----------------
  { id: 'h-halv-half', level: 3, text: 'はんげんきが くると、あたらしく もらえる ビットコインが はんぶんに なる', answer: true, note: 'だから あたらしい ビットコインが ふえる はやさが ゆっくりに なるよ', group: 'halving' },
  { id: 'h-genesis', level: 3, text: 'さいしょの ブロックは「ジェネシス ブロック」と よばれる', answer: true, note: '2009ねんに できた、ブロックチェーンの はじまりだよ', group: 'start' },
  { id: 'h-mined', level: 3, text: 'ビットコインは もう ぜんぶ ほりおわっている', answer: false, note: 'さいごの ぶんが ほられるのは、2140ねん ごろの よていだよ', group: 'cap' },
  { id: 'h-exact10', level: 3, text: 'ブロックは かならず ぴったり 10ぷんごとに できる', answer: false, note: '10ぷんは へいきん。はやい ときも、おそい ときも あるよ', group: 'block' },
  { id: 'h-immutable', level: 3, text: 'ブロックチェーンに のった きろくは、かんたんには かきかえられない', answer: true, note: 'たくさんの けいさんと、みんなの チェックで まもられているよ' },
  { id: 'h-ln-wait', level: 3, text: 'ライトニングで おくると、ブロックを 10ぷん またないと とどかない', answer: false, note: 'ライトニングは ブロックを またずに、いっしゅんで とどくよ', group: 'ln' },
  { id: 'h-diff', level: 3, text: 'マイニングの むずかしさは やく2しゅうかんごとに ちょうせいされる', answer: true, note: '2016 ブロックごとに みなおしているよ', group: 'block2' },
  { id: 'h-paper', level: 3, text: 'ビットコインの しくみを かいた ろんぶんが でたのは 2008ねん', answer: true, note: '2008ねん 10がつに「ホワイトペーパー」が こうかいされたよ' },
  { id: 'h-pizza', level: 3, text: '2010ねん、1まん BTC で ピザが 2まい かわれた', answer: true, note: '5がつ22にちは「ビットコイン ピザ デー」と よばれているよ' },
  { id: 'h-210k', level: 3, text: 'はんげんきは 21まん ブロックごとに くる', answer: true, note: '21まん ブロック × やく10ぷん ＝ やく4ねん だよ', group: 'halving' },
  { id: 'h-node', level: 3, text: 'だれでも じぶんの パソコンで ビットコインの ノードを うごかせる', answer: true, note: 'ノードは ルールを チェックする コンピューター。だれでも さんかできるよ' },
  { id: 'h-1sat', level: 3, text: '1 サトシは 0.00000001 BTC', answer: true, note: 'しょうすうてんの あとに 0 が 7こ、そのあと 1。1おくぶんの 1 だよ', group: 'sats' },
  { id: 'h-1sat-x', level: 3, text: '1 サトシは 0.01 BTC', answer: false, note: '1 サトシは 0.00000001 BTC。1おくぶんの 1 だよ', group: 'sats' },
];
