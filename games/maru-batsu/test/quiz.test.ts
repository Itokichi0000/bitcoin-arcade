// ビットコイン ○×クイズ：身振り判定（合成ランドマーク）と もんだい選び・点数の単体テスト
import { describe, expect, it } from 'vitest';
import * as C from '../src/config';
import { dToScreen, initBody, stepBody, zoneOf, type BodyState } from '../src/gesture';
import { QUESTIONS } from '../src/questions';
import { explainMs, judge, longestRun, pickQuestions, rankOf, rng, thinkMs } from '../src/rules';
import { cxFor, synthFrame, type SynthPose } from '../src/synth-pose';

const DT = 1 / 30;

function run(sec: number, pose: (t: number) => SynthPose | null, s: BodyState = initBody()) {
  const zones = new Set<string>();
  let flips = 0;
  for (let i = 0; i < sec * 30; i++) {
    const prev = s.zone;
    s = stepBody(s, synthFrame(pose(i * DT)), DT);
    if (i > 10 && s.zone !== prev) flips++;
    zones.add(String(s.zone));
  }
  return { s, zones, flips };
}

describe('からだの位置 → ○ / × / まんなか', () => {
  for (const sw of [0.08, 0.16, 0.26]) {
    it(`肩幅 ${sw}（子ども・遠い〜大人・近い）でも ○・×・まんなか が わかる`, () => {
      expect(run(1, () => ({ cx: cxFor('o', sw), sw, jitter: 0.004 })).s.zone).toBe('o');
      expect(run(1, () => ({ cx: cxFor('x', sw), sw, jitter: 0.004 })).s.zone).toBe('x');
      expect(run(1, () => ({ cx: 0.5, sw, jitter: 0.004 })).s.zone).toBe(null);
    });
  }

  it('まんなかに立って少しゆれても（肩幅の 0.25）どちらにもならない', () => {
    const r = run(3, (t) => ({ cx: 0.5 + Math.sin(t * 5) * 0.25 * 0.16, sw: 0.16, jitter: 0.004 }));
    expect([...r.zones]).toEqual(['null']);
  });

  it('さかいめ あたりで ゆれても パタパタしない（ヒステリシス）', () => {
    const sw = 0.16;
    const edge = 0.5 - C.ZONE_IN * sw;
    // まず ○ に入る
    let s = run(0.6, () => ({ cx: cxFor('o', sw), sw })).s;
    // さかいめの すぐ内側で ゆれる（ZONE_OUT より外）
    const r = run(3, (t) => ({ cx: edge + 0.06 * sw + Math.sin(t * 9) * 0.06 * sw, sw, jitter: 0.004 }), s);
    expect(r.flips).toBe(0);
    s = r.s;
    expect(s.zone).toBe('o');
  });

  it('左から右へ あるくと ○ → まんなか → × の順に かわる', () => {
    const sw = 0.14;
    const seq: string[] = [];
    let s = initBody();
    for (let i = 0; i < 90; i++) {
      const cx = cxFor('o', sw) + ((cxFor('x', sw) - cxFor('o', sw)) * i) / 89;
      s = stepBody(s, synthFrame({ cx, sw }), DT);
      if (seq[seq.length - 1] !== String(s.zone)) seq.push(String(s.zone));
    }
    for (let i = 0; i < 15; i++) s = stepBody(s, synthFrame({ cx: cxFor('x', sw), sw }), DT);
    if (seq[seq.length - 1] !== String(s.zone)) seq.push(String(s.zone));
    expect(seq).toEqual(['o', 'null', 'x']);
  });

  it('横を向いて肩幅が細く見えても、位置が とびすぎない', () => {
    const sw = 0.16;
    let s = run(1, () => ({ cx: 0.5, sw })).s;
    s = run(1, () => ({ cx: 0.5 + 0.2 * sw, sw, side: 0.8 }), s).s;
    expect(s.zone).toBe(null);
    expect(Math.abs(s.d)).toBeLessThan(C.ZONE_IN);
  });

  it('一瞬 見失っても 答えは そのまま。長く見失うと いない扱い', () => {
    let s = run(1, () => ({ cx: cxFor('x'), sw: 0.16 })).s;
    s = run(0.4, () => null, s).s;
    expect(s.present).toBe(true);
    expect(s.zone).toBe('x');
    s = run(1.0, () => null, s).s;
    expect(s.present).toBe(false);
  });

  it('腰が映っていなくても（カメラに近い）判定できる', () => {
    expect(run(1, () => ({ cx: cxFor('o'), sw: 0.24, hideLegs: true })).s.zone).toBe('o');
  });

  it('zoneOf のヒステリシス', () => {
    expect(zoneOf(-0.5, null)).toBe(null);
    expect(zoneOf(-0.5, 'o')).toBe('o');
    expect(zoneOf(-0.3, 'o')).toBe(null);
    expect(zoneOf(0.6, null)).toBe('x');
  });

  it('画面の位置：まんなか → 帯のはし → パネルのまんなか と なめらかに ふえる', () => {
    const o = { center: 960, band: 76, panelMid: 363, panelEdge: 638 };
    expect(dToScreen(0, o)).toBe(960);
    expect(dToScreen(C.ZONE_IN, o)).toBeCloseTo(960 + 76);
    expect(dToScreen(-1.3, o)).toBeCloseTo(960 - 363);
    expect(dToScreen(9, o)).toBe(960 + 638);
    let last = -Infinity;
    for (let d = -3; d <= 3; d += 0.05) {
      const x = dToScreen(d, o);
      expect(x).toBeGreaterThanOrEqual(last);
      last = x;
    }
  });
});

describe('もんだい', () => {
  it('30もん以上あって、id がかぶらず、各レベルに十分ある', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(QUESTIONS.length);
    for (const lv of [1, 2, 3] as const) {
      const need = C.LEVEL_PLAN.filter((l) => l === lv).length;
      expect(QUESTIONS.filter((q) => q.level === lv).length).toBeGreaterThanOrEqual(need * 2);
    }
    for (const q of QUESTIONS) {
      expect(q.text.length).toBeLessThanOrEqual(40);
      expect(q.note.length).toBeLessThanOrEqual(42);
    }
  });

  it('1プレイぶん：レベルの順、同じ group なし、○×が かたよらない（たくさんの種で）', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const qs = pickQuestions(rng(seed));
      expect(qs.length).toBe(C.LEVEL_PLAN.length);
      qs.forEach((q, i) => expect(q.level).toBe(C.LEVEL_PLAN[i]));
      const groups = qs.filter((q) => q.group).map((q) => q.group);
      expect(new Set(groups).size).toBe(groups.length);
      expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length);
      expect(longestRun(qs)).toBeLessThanOrEqual(3);
      const nO = qs.filter((q) => q.answer).length;
      expect(nO).toBeGreaterThanOrEqual(3);
      expect(qs.length - nO).toBeGreaterThanOrEqual(3);
      qs.forEach((q) => seen.add(q.id));
    }
    // 毎回ちがう もんだいが出る（ほぼ全部の もんだいが いつかは出る）
    expect(seen.size).toBeGreaterThanOrEqual(QUESTIONS.length - 2);
  });

  it('となりあった種（つづけて遊んだとき）でも 1もんめが ばらける', () => {
    const firsts = new Set<string>();
    for (let seed = 1000; seed < 1020; seed++) firsts.add(pickQuestions(rng(seed))[0].id);
    expect(firsts.size).toBeGreaterThanOrEqual(5);
  });
});

describe('点数', () => {
  const qO = QUESTIONS.find((q) => q.answer)!;
  it('正解・不正解・まんなか', () => {
    expect(judge(qO, 'o', 0, 0, false)).toMatchObject({ correct: true, combo: 1, points: 100 });
    expect(judge(qO, 'x', 3, 5, false)).toMatchObject({ correct: false, combo: 0, points: 0 });
    expect(judge(qO, null, 3, 5, false)).toMatchObject({ correct: false, combo: 0, points: 0 });
  });
  it('れんぞく・ズバリ・さいごは2ばい', () => {
    expect(judge(qO, 'o', 2, 0, false).points).toBe(100 + 40);
    expect(judge(qO, 'o', 20, 0, false).comboBonus).toBe(C.SCORE_COMBO_MAX);
    // ズバリ：かんがえる時間のうち 同じ答えにいた わりあい × SCORE_SURE_MAX（1点きざみ）
    expect(judge(qO, 'o', 0, 2.65, false, 5.3).sureBonus).toBe(Math.floor(C.SCORE_SURE_MAX / 2));
    expect(judge(qO, 'o', 0, 2.6, false, 5.3).sureBonus).toBeLessThan(judge(qO, 'o', 0, 2.7, false, 5.3).sureBonus);
    expect(judge(qO, 'o', 0, 99, false).sureBonus).toBe(C.SCORE_SURE_MAX);
    expect(judge(qO, 'o', 0, 0, true).points).toBe(100 * C.FINAL_MULT);
  });
  it('称号', () => {
    expect(rankOf(0).title).toBe(C.RANKS[0].title);
    expect(rankOf(10).title).toBe(C.RANKS[C.RANKS.length - 1].title);
  });
});

describe('時間', () => {
  it('かんがえる時間：長い もんだい・こども向け・さいごは 長い。範囲に おさまる', () => {
    const short = { text: 'みじかい もんだい', level: 2 as const };
    const long = { text: 'とても ながい もんだい ですよ これは ほんとうに ながい もんだい', level: 2 as const };
    expect(thinkMs(long, false)).toBeGreaterThan(thinkMs(short, false));
    expect(thinkMs({ ...short, level: 1 }, false)).toBe(thinkMs(short, false) + C.THINK_EASY_BONUS_MS);
    expect(thinkMs(short, true)).toBe(thinkMs(short, false) + C.THINK_FINAL_BONUS_MS);
    for (const q of QUESTIONS) {
      const t = thinkMs(q, false);
      expect(t).toBeGreaterThanOrEqual(C.THINK_MIN_MS);
      expect(t).toBeLessThanOrEqual(C.THINK_MAX_MS + C.THINK_EASY_BONUS_MS);
    }
  });
  it('なるほど！の時間は範囲に おさまる', () => {
    for (const q of QUESTIONS) {
      expect(explainMs(q)).toBeGreaterThanOrEqual(C.EXPLAIN_MIN_MS);
      expect(explainMs(q)).toBeLessThanOrEqual(C.EXPLAIN_MAX_MS);
    }
  });
  it('1プレイ（10もん）は 120びょう いない', () => {
    for (let s = 1; s <= 30; s++) {
      const qs = pickQuestions(rng(s));
      const ms = qs.reduce((a, q, i) => {
        const final = i === qs.length - 1;
        return a + C.INTRO_MS + thinkMs(q, final) + C.LOCK_MS + C.REVEAL_MS + explainMs(q) + (final ? C.FINAL_BANNER_MS : 0);
      }, 0);
      expect(ms).toBeLessThan(120_000);
    }
  });
});
