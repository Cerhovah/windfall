// A6 마름 UI·HUD·화면 순수 로직 검사: 문구 표, 문체 단계, 거짓 표시, 이름 소각, 작황표, 코드, 낙과 등록, 상점 가격.
// Run: node --import ./tools/_nocss.mjs tools/screens.test.mjs
import assert from 'node:assert/strict';
import {
  MSG, HEADS, resolve, fill, stageFor, lieActive, hpInflation, displayedHp, burnedName, gradeFor, glyph, GLITCH,
  ACHIEVEMENTS, CHAPTERS, ORIGINS, AGE_BANDS, GODS,
} from '../src/data/maleum.js';
import { computeTable, scoreOf, NPC_TABLE } from '../src/systems/ranking.js';
import { validateName, sanitizeName, applyOrigin, DEFAULT_NAME } from '../src/systems/charSetup.js';
import { detectKind, cleanCode, summarize, normalizeGhost, ghostScore } from '../src/systems/codes.js';
import { nativePrice, maleumCanPay, upgradeCost, keyLabel, josa, fmtPlayTime, weaponAPFallback, NATIVE_GOODS, MALEUM_GOODS } from '../src/systems/screens.js';
import { cdFrac } from '../src/ui/hud.js';
import { encodeCode, decodeCode } from '../src/core/codec.js';
import { newState } from '../src/core/save.js';

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const BANNED = ['성좌', '도깨비', '스타 스트림', '그림자 군주', '게이트 브레이크', '헌터 협회', '플레이어', '탑의 관리자', '튜토리얼 층', '과즙', '즙이 튄다'];

await t('every key has s1/s2/s3 and a known kind', () => {
  for (const [k, e] of Object.entries(MSG)) {
    for (const s of ['s1', 's2', 's3']) assert.ok(typeof e[s] === 'string' || e[s] === null, `${k}.${s}`);
    assert.ok(HEADS[e.kind], `${k} kind ${e.kind}`);
  }
  assert.ok(Object.keys(MSG).length >= 100, 'message count');
});
await t('GDD §5.4 table keys present', () => {
  for (const k of ['welcome', 'status', 'accurate', 'levelup.offer', 'levelup.done', 'levelup.refuse', 'memory.burn', 'memory.gone', 'death', 'rewind', 'clock',
    'achieve.offer', 'achieve.refuse', 'rank.update', 'rank.cull', 'shop.greet', 'shop.noreturn', 'forbid.break', 'native.contact', 'lantern', 'quota', 'quota.fail',
    'tamper', 'boss.harvest', 'region.rate', 'watch', 'final.fake', 'honest.leak', 'deja.record']) assert.ok(MSG[k], k);
  assert.equal(MSG.tamper.s3, null);
});
await t('text rules: no exclamation, no banned words, short lines', () => {
  const all = [];
  for (const e of Object.values(MSG)) for (const s of ['s1', 's2', 's3']) if (e[s]) all.push(e[s]);
  for (const a of ACHIEVEMENTS) all.push(a.name, a.after, a.desc, a.title);
  for (const s of all) {
    assert.ok(!/[!！]/.test(s), `느낌표: ${s}`);
    for (const b of BANNED) assert.ok(!s.includes(b), `금지어 ${b}: ${s}`);
    assert.ok(Array.from(s.replace(/\{\w+\}/g, '00')).length <= 40, `길이: ${s}`);
  }
});
await t('resolve picks stage text and header', () => {
  assert.deepEqual([resolve('welcome', {}, 1).head, resolve('welcome', {}, 1).text], ['[안내]', '환영합니다, 낙과 님.']);
  assert.equal(resolve('welcome', {}, 2).head, '[통지]');
  assert.equal(resolve('welcome', {}, 3).text, '또 하나 떨어졌군.');
  assert.equal(resolve('lantern', {}, 1).head, '[경고]');
  assert.equal(resolve('clock', { n: 3 }, 1).text, '작황 시계가 진행되었습니다. (3/10)');
  assert.equal(resolve('clock', {}, 1).sfx, 'thud');
  assert.equal(resolve('tamper', {}, 3), null, 's3 침묵');
  assert.equal(resolve('harvest.registered', {}, 1).head, '[수확]', '데모 클리프행어는 단계와 무관하게 [수확]');
  assert.equal(resolve('basin.dontlook', {}, 1).text, '보지 마.');
  assert.equal(resolve('nope', {}, 1), null);
  assert.equal(fill('{a}·{b}', { a: 1 }), '1·—');
});
await t('stage transitions (§5.3)', () => {
  assert.equal(stageFor({}), 1);
  assert.equal(stageFor({ refusals: 2 }), 1);
  assert.equal(stageFor({ refusals: 3 }), 2);
  assert.equal(stageFor({ ch6Done: true }), 2);
  assert.equal(stageFor({ stage: 2, refusals: 0 }), 2, 'never goes back');
  assert.equal(stageFor({ basinDone: true }), 3);
});
await t('lying status (§5.1)', () => {
  assert.equal(lieActive({ ch4Done: false, sugar: 80 }), false);
  assert.equal(lieActive({ ch4Done: true, sugar: 29 }), false);
  assert.equal(lieActive({ ch4Done: true, sugar: 30 }), true);
  assert.equal(lieActive({ ch4Done: true, sugar: 90, husk: true }), false, '쭉정이 알림 차단');
  assert.equal(hpInflation(30), 1);
  assert.ok(Math.abs(hpInflation(55) - 1.1) < 1e-9);
  assert.equal(hpInflation(100), 1.2, 'cap 20%');
  assert.deepEqual(displayedHp(100, 130, 80, true), { cur: 120, max: 156 });
  assert.deepEqual(displayedHp(100, 130, 80, false), { cur: 100, max: 130 });
});
await t('burned name letters', () => {
  assert.equal(burnedName(['정', '다', '온'], []), '정다온');
  assert.equal(burnedName(['정', '다', '온'], ['다']), '정온');
  assert.equal(burnedName(['다', '다', '온'], ['다']), '다온', '같은 글자는 하나씩');
  assert.equal(burnedName(['정', '다', '온'], ['정', '다', '온']), '낙과 0417호');
  assert.equal(burnedName(['정', '다', '온'], [1]), '정온', 'A5 형식: 글자 위치');
  assert.equal(burnedName(['정', '다', '온'], [0, 1, 2]), '낙과 0417호');
  assert.equal(gradeFor(1), '하품'); assert.equal(gradeFor(7), '중품'); assert.equal(gradeFor(15), '상품'); assert.equal(gradeFor(25), '특품');
  for (let i = 0; i < 50; i++) assert.ok(GLITCH.includes(glyph()));
});
await t('achievements, chapters, origins', () => {
  assert.equal(ACHIEVEMENTS.length, 24);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, 24);
  for (let c = 1; c <= 10; c++) { assert.ok(CHAPTERS[c].title); for (const l of CHAPTERS[c].end) assert.ok(MSG[l.key], `ch${c} ${l.key}`); }
  assert.equal(resolve('harvest.registered', {}, 1).head, '[수확]');
  assert.equal(ORIGINS.length, 5);
  for (const o of ORIGINS) assert.equal(Object.values(o.stats).reduce((a, b) => a + b, 0), 60, o.id);
  assert.equal(ORIGINS[0].id, 'conv');
  assert.ok(AGE_BANDS.length >= 4);
  assert.equal(Object.keys(GODS).length, 6);
});
await t('ranking (§16.6)', () => {
  assert.equal(scoreOf({ sugar: 18, ripen: 7, bosses: 1 }), 180 + 175 + 100);
  const t4 = computeTable({ chapter: 4, playerScore: 225, playerName: '정다온', minkyuDown: false });
  assert.equal(t4.find((r) => r.self).rank, 4, '4화 공개: 4위/4');
  assert.equal(t4.filter((r) => !r.ghost && !r.harvested).length, 4);
  const big = computeTable({ chapter: 4, playerScore: 99999, minkyuDown: false });
  assert.equal(big.find((r) => r.self).rank, 4, '탁민규 생존 중에는 4위 고정');
  const t6 = computeTable({ chapter: 6, playerScore: 700, minkyuDown: true, fourth: 'byeongtae' });
  assert.equal(t6.find((r) => r.self).rank, 1, '6화 1위 등극');
  assert.ok(t6.find((r) => r.id === 'minkyu').harvested);
  assert.equal(t6.find((r) => r.id === 'fourth').name, '노병태');
  const t8 = computeTable({ chapter: 8, playerScore: 900, minkyuDown: true, nextLabel: true, ghosts: [{ n: '하', r: 20, s: 40, b: 4 }] });
  assert.equal(t8.find((r) => r.self).note, '다음 수확 순번');
  const gh = t8.find((r) => r.ghost);
  assert.equal(gh.score, 400 + 500 + 400);
  assert.equal(gh.rank, '유령');
  assert.equal(t8.find((r) => r.self).rank, 1, '유령은 공식 순위에 들어가지 않는다');
  assert.equal(NPC_TABLE.jihan.pts.length, 11);
});
await t('charSetup name rules (§4)', () => {
  assert.deepEqual(validateName(''), { ok: true, name: DEFAULT_NAME, err: '' });
  assert.equal(validateName('정다온').ok, true);
  assert.equal(validateName('이 솔').name, '이솔');
  assert.equal(validateName('정').ok, false);
  assert.equal(validateName('가나다라마').ok, false);
  assert.equal(validateName('abc').ok, false);
  assert.equal(validateName('ㄱㄴ').ok, false, '완성형만');
  assert.equal(sanitizeName('<b>'), DEFAULT_NAME);
  const st = applyOrigin(newState('한별이'), { name: '한별이', job: 'grad', age: '30s', skin: 2, hair: 1, cloth: 3 });
  assert.deepEqual(st.origin.nameLetters, ['한', '별', '이']);
  assert.equal(st.origin.job, 'grad');
  assert.equal(st.stats.sen, 14);
  assert.equal(st.stats.pts, 0);
  assert.equal(st.player.cosmetic.cloth, 3);
});
await t('codes S/G', async () => {
  assert.equal(detectKind('  tw1-g-zabc'), 'G');
  assert.equal(cleanCode(' "tw1-s-abc\n def" '), 'TW1-S-abcdef');
  assert.equal(cleanCode(' wf1-g-xyz '), 'WF1-G-xyz');
  const g = normalizeGhost({ n: '<정>', r: 99, s: -5, t: 'x', b: 2 });
  assert.equal(g.n, '정'); assert.equal(g.r, 30); assert.equal(g.s, 0); assert.equal(g.t, 0);
  assert.equal(ghostScore({ s: 10, r: 4, b: 1 }), 100 + 100 + 100);
  const st = newState('정다온'); st.chapter = 3; st.ripen = 2;
  const code = await encodeCode('S', st);
  const d = await decodeCode(code);
  assert.equal(d.kind, 'S');
  const rows = summarize('S', d.data);
  assert.equal(rows[0][1], '정다온');
  assert.ok(rows.some(([k, v]) => k === '진행' && v.includes('남의 얼굴')));
  const gc = await encodeCode('G', { n: '정', r: 5, s: 20, t: 600, c: 4, b: 2 });
  assert.equal((await decodeCode(gc)).kind, 'G');
});
await t('shops, smith, helpers', () => {
  assert.equal(nativePrice(60, 0, 0), 60);
  assert.equal(nativePrice(60, 50, 0), 84, '당도 50 +40%');
  assert.equal(nativePrice(60, 0, 4), 48, '신뢰 4 −20%');
  assert.equal(nativePrice(60, 60, 5), 67);
  assert.equal(maleumCanPay(40, 10, 100), true);
  assert.equal(maleumCanPay(45, 10, 100), false, '누적 50% 상한');
  assert.deepEqual(upgradeCost(1), { scrap: 4, essence: 150, trust: 0 });
  assert.equal(upgradeCost(5).coreStone, 3);
  assert.equal(upgradeCost(6), null);
  assert.equal(weaponAPFallback('pipe', 0), 26);
  assert.equal(weaponAPFallback('pipe', 5, true), Math.round(26 * 1.5 * 1.25));
  assert.ok(MALEUM_GOODS.find((g) => g.id === 'ampoule').price === 2 && MALEUM_GOODS.find((g) => g.id === 'clerk').price === 16);
  assert.ok(NATIVE_GOODS.find((g) => g.id === 'oil').price === 6);
  assert.equal(keyLabel('KeyQ'), 'Q'); assert.equal(keyLabel('Mouse2'), '우클릭'); assert.equal(keyLabel('AltLeft'), '왼 Alt');
  assert.equal(josa('정온', '을', '를'), '정온을'); assert.equal(josa('다', '을', '를'), '다를');
  assert.equal(fmtPlayTime(3725), '1시간 2분');
  assert.equal(cdFrac(null), 0); assert.equal(cdFrac(0.4), 0.4); assert.equal(cdFrac({ remain: 6, max: 12 }), 0.5); assert.equal(cdFrac({ left: 3, total: 0 }), 0);
});

console.log(`\n${n} checks passed`);
