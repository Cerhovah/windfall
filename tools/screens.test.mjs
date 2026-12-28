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
  const st = applyOrigin(newState('한별이', 'story'), { name: '한별이', job: 'grad', age: '30s', skin: 2, hair: 1, cloth: 3 });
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
  const st = newState('정다온', 'story'); st.chapter = 3; st.ripen = 2;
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

// ---- 쉬운 낱말(주인 규칙: 이름만 보고 알 수 있어야 한다). 표시 문자열에 옛 낱말이 남지 않게 하고, 새 문구도 느낌표 없이 한다체로.
await t('plain terminology in display strings (rewards · HUD · screens · rest sites)', async () => {
  const { readFileSync } = await import('node:fs');
  const OLD = [['꺾기', '마무리 일격'], ['짓무름', '출혈'], ['채비', '제작'], ['강화 개체', '정예'], ['엘리트', '정예'], ['연속 적중', '연속 타격'], ['접두', '특성'], ['접사', '특성']];
  const files = ['src/systems/loot.js', 'src/data/loot.js', 'src/systems/items.js', 'src/data/items.js', 'src/systems/stats.js', 'src/data/memories.js', 'src/data/traits.js', 'src/ui/hud.js',
    'src/systems/restSites.js', 'src/systems/screens.js', 'src/systems/collect.js', 'src/systems/daily.js', 'src/data/stamps.js', 'src/data/contracts.js'];
  // 주석을 뺀 문자열 리터럴만 본다
  const literals = (src) => { const out = []; const code = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/^\s*\/\/.*$/, '').replace(/([;,{})\]])\s*\/\/.*$/, '$1')).join('\n'); const re = /'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`|"((?:[^"\\\n]|\\.)*)"/g; let m; while ((m = re.exec(code))) out.push(m[1] ?? m[2] ?? m[3] ?? ''); return out; };
  for (const f of files) {
    const lits = literals(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
    for (const s of lits) for (const [old, now] of OLD) assert.ok(!s.includes(old), `${f}: '${old}' → '${now}' — ${s.slice(0, 60)}`);
  }
  const { CHARMS, CONSUMABLES, RECIPES, charmLine } = await import('../src/data/items.js');
  const { PERKS } = await import('../src/data/traits.js');
  const texts = [];
  for (const c of Object.values(CHARMS)) texts.push(c.name, c.text, c.cost || '', c.t2 || '', c.r3 || '', charmLine(c.id, 3));
  for (const p of Object.values(PERKS)) texts.push(p.name, p.text);
  for (const c of Object.values(CONSUMABLES)) texts.push(c.name, c.desc);
  for (const r of RECIPES) texts.push(r.label);
  for (const s of texts) { assert.ok(!/[!！]/.test(s), `느낌표: ${s}`); for (const b of BANNED) assert.ok(!s.includes(b), `금지어 ${b}: ${s}`); assert.ok(!/(습니다|세요|해요)[.\s]*$/.test(s), `한다체: ${s}`); }
  // 쉼터: 이야기 속 이름(흰 등·화덕)은 남기고, 메뉴와 안내에는 '쉼터'를 함께 쓴다
  const rest = readFileSync(new URL('../src/systems/restSites.js', import.meta.url), 'utf8');
  assert.ok(rest.includes('쉼터 · 흰 등') && rest.includes('쉼터 · 화덕') && rest.includes("'제작'") && rest.includes("'무기 기술'"), 'rest menu: generic 쉼터 label, 제작, 무기 기술');
  const scr = readFileSync(new URL('../src/systems/screens.js', import.meta.url), 'utf8');
  for (const w of ['숙성 = 레벨 업', '진액 = 경험치', '당도 =', '작황 시계 =', '기시감 =', '과심석 =', '재얼음 =', '쉼터 =']) assert.ok(scr.includes(w), `낱말 풀이: ${w}`);
});
await t('HUD buff row / cue helpers exist', async () => {
  const { hudSystem } = await import('../src/ui/hud.js');
  for (const fn of ['cue', '_renderBuffs', '_tickCue', 'loot']) assert.equal(typeof hudSystem[fn], 'function', fn);
  const st = newState('정다온');
  assert.deepEqual(st.skillPick, {}); assert.deepEqual(st.perks, { picks: [], pending: 0, offer: null }); assert.deepEqual(st.gear.shards, {}); assert.deepEqual(st.items.timers, {});
});

// ================================================================ 자유 탐험의 화면: 강화 · 상점 · 비교 · 설정 · 쉼터 메뉴
// 실제 items/stats/screens/restSites를 작은 가짜 DOM 위에서 돌린다(그리지 않고 글과 단추만 본다).
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.style = { setProperty() {} }; this._cls = new Set(); this._on = {}; this.attrs = {}; this.parentNode = null; this._t = ''; }
  get classList() { const c = this._cls; return { add: (...a) => a.forEach((x) => c.add(x)), remove: (...a) => a.forEach((x) => c.delete(x)), toggle: (x, on) => { const v = on === undefined ? !c.has(x) : !!on; if (v) c.add(x); else c.delete(x); return v; }, contains: (x) => c.has(x) }; }
  set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); } get className() { return [...this._cls].join(' '); }
  set innerHTML(v) { this.children = []; this._t = ''; } get innerHTML() { return ''; }
  set textContent(v) { this.children = []; this._t = String(v); } get textContent() { return this._t + this.children.map((c) => c.textContent ?? c.t ?? '').join(''); }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; } append(...cs) { cs.forEach((c) => this.appendChild(typeof c === 'string' ? { t: c } : c)); }
  replaceChildren(...cs) { this.children = []; this.append(...cs); } remove() {} querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; }
  addEventListener(k, f) { (this._on[k] || (this._on[k] = [])).push(f); } removeEventListener() {} setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k]; }
  all() { return this.children.flatMap((c) => (c instanceof El ? [c, ...c.all()] : [])); }
  has(cls) { return this._cls.has(cls); }
  get disabled() { return this.attrs.disabled !== undefined; }
  click() { if (!this.disabled) for (const f of this._on.click || []) f({ stopPropagation() {}, preventDefault() {}, target: this }); }
  btn(re) { return this.all().filter((e) => e.tagName === 'button').find((e) => re.test(e.textContent)); }
}
const THREE = await import('three');
const { screensSystem: SC, SETTINGS_DEFAULTS } = await import('../src/systems/screens.js');
const realConfirm = SC.confirm, realCloseAll = SC._closeAll; // 잠깐 바꿔 끼운 뒤 되돌려 놓는다
const { itemsSystem: I, BASIC_SMITH_CAP } = await import('../src/systems/items.js');
const { statsSystem: ST, STAT_KEYS, STAT_DESC, OPEN_WIL, OPEN_SEN_SKILL } = await import('../src/systems/stats.js');
const { contractsSystem: CT, OPEN_CURSE_RESTS } = await import('../src/systems/contracts.js');
const { restSitesSystem: RS, untilHour, REST_UNTIL, SMITH_SITES_OPEN, SHOP_VILLAGE_OPEN, SITES } = await import('../src/systems/restSites.js');
const { tierFrom } = await import('../src/systems/progress.js');
const { WEAPONS } = await import('../src/data/weapons.js');
const { ARMOR, CHARMS, LAMPS, NATIVE_SHOP } = await import('../src/data/items.js');
const { EventBus } = await import('../src/core/events.js');
const { mulberry32 } = await import('../src/core/noise.js');
globalThis.document = { createElement: (x) => new El(x), createTextNode: (x) => ({ t: x }), body: new El('body'), head: null, documentElement: new El('html'), addEventListener() {}, getElementById: () => null };

function openGame(mode = 'open') {
  const events = new EventBus(), state = newState('시험', mode), run = { bosses: 0, regions: 1 };
  const g = {
    events, state, run, sys: {}, mode: 'play', time: 0, settings: { ...SETTINGS_DEFAULTS }, saves: 0, scene: new THREE.Scene(), its: [], msgs: [], modal: null, cutsceneDepth: 0,
    ui: { modalOpen: false, prompt() {}, showClickToPlay() {}, closeModal() {}, modals: [], toast: (x) => g.msgs.push(x), subtitle: (x) => g.msgs.push(x), fade: async () => {}, openModal(el, o) { g.modal = el; return () => { g.modal = null; o?.onClose?.(); }; } },
    input: { enabled: true, pressed: () => false, bindings: { dodge: ['Space'], jump: ['AltLeft', 'AltRight'], forward: ['KeyW', 'ArrowUp'], hotbar1: ['Digit1'], pause: ['Escape'] } },
    audio: { sfx() {} }, sky: { day: 3, hours: 12, bloodMoon: false, setTime(h, o) { this.hours = h; if (o?.day !== undefined) this.day = o.day; } },
    physics: { groundAt: (x, z) => ({ y: 0 }), resolve: () => null }, rig: { shake() {}, snap() {} }, hitstop() {},
    flag: (k) => state.flags[k], setFlag(k, v = true) { state.flags[k] = v; }, addInteractable(it) { g.its.push(it); return it; }, save() { g.saves++; }, saveSettings() { g.settingsSaved = true; },
  };
  g.player = { isWalker: true, pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, state: 'idle', hp: 50, stamina: 100, abilities: {}, weaponSeg: { base: new THREE.Vector3(), tip: new THREE.Vector3(), active: false },
    get hpMax() { return ST.derived.hpMax; }, get staminaMax() { return ST.derived.staminaMax; }, heal() {}, setState() {}, teleport(x, y, z, yaw) { this.pos.set(x, y, z); this.yaw = yaw; } };
  g.sys.progress = { tier: () => (mode === 'open' ? tierFrom(state.ripen || 1, run.bosses, run.regions) : 1) };
  for (const s of [ST, I, CT]) { g.sys[s.name] = s; s.init(g); }
  for (const s of [ST, I, CT]) s.onNewGame(state, g);
  ST._recompute(g);
  g.sys.screens = SC; SC.game = g; SC._shopIts = null; SC._pauseDepth = 0;
  g.sys.restSites = RS; RS.game = g; RS.menu = null; RS.resting = false; RS.timeline = { wait: async () => {} };
  return g;
}
const body = () => new El('div');

await t('gear preview equals the real result and changes nothing (random builds, both modes)', () => {
  const rng = mulberry32(77), pick = (a) => a[Math.floor(rng() * a.length)];
  const wIds = Object.keys(WEAPONS), aIds = Object.keys(ARMOR), cIds = Object.keys(CHARMS), lIds = Object.keys(LAMPS);
  const D = () => { ST._recompute(SC.game); const d = ST.derived, e = I.currentEntry(); return { ap: I.weaponAP(e), defense: d.defense, weight: d.weight, capacity: d.capacity, ratio: d.weightRatio, tier: d.weightTier, hpMax: d.hpMax, staminaMax: d.staminaMax, skillMul: d.skillMul, flaskMul: d.flaskMul, blockStaminaMul: d.blockStaminaMul, procDurMul: d.procDurMul, reqMet: d.reqMet }; };
  const same = (a, b, what) => { for (const k in a) { if (typeof a[k] === 'number') assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${what} ${k}: 미리보기 ${a[k]} / 실제 ${b[k]}`); else assert.equal(a[k], b[k], `${what} ${k}`); } };
  let seen = 0;
  for (let r = 0; r < 60; r++) {
    const g = openGame(r % 3 ? 'open' : 'story'), G = g.state.gear;
    G.weapons = [0, 1, 2].map(() => ({ id: pick(wIds), lv: Math.floor(rng() * 9), settled: rng() < 0.2 })); G.main = Math.floor(rng() * 3);
    G.owned.armor = aIds.slice(); G.owned.charms = cIds.slice(); G.owned.lamps = lIds.slice(); G.charms = [null, null, null, null];
    G.armor = { head: pick(aIds), body: pick(aIds), lamp: 'old' };
    for (let i = 0; i < 3; i++) { const id = pick(cIds); if (!G.charms.includes(id)) G.charms[i] = id; }
    for (const k of STAT_KEYS) g.state.stats[k] = 10 + Math.floor(rng() * 18);
    I._fxDirty = true; ST._recompute(g);
    // fxSum은 객체 하나를 다시 쓰며 예전 열쇠를 0으로 남긴다: 0이 아닌 값만 견준다
    const FX = () => JSON.stringify(Object.entries(I.fxSum()).filter(([, v]) => v).sort());
    const before = JSON.stringify(g.state), fx0 = FX();
    same(I.previewGear({}).now, D(), '지금');
    const ci = pick(cIds), slot = Math.floor(rng() * 4), stat = pick(STAT_KEYS), w = Math.floor(rng() * 3), a = pick(aIds), b = pick(aIds);
    const cases = [
      [{ main: w }, () => I.setMain(w)], [{ armor: { head: a, body: b } }, () => { I.equipArmor('head', a); I.equipArmor('body', b); }],
      [{ charm: { slot, id: ci } }, () => I.equipCharm(slot, ci)], [{ charm: { slot, id: null } }, () => I.equipCharm(slot, null)], [{ stats: { [stat]: 1 } }, () => { g.state.stats[stat] += 1; }],
    ];
    for (const [change, apply] of cases) {
      const P = I.previewGear(change);
      assert.equal(JSON.stringify(g.state), before, '미리보기는 상태를 바꾸지 않는다'); assert.equal(FX(), fx0, '효과 합도 그대로');
      apply(); I._fxDirty = true; same(P.next, D(), JSON.stringify(change)); seen++;
      for (const k in P.delta) assert.ok(Math.abs(P.delta[k] - (P.next[k] - P.now[k])) < 1e-9);
      Object.assign(g.state, JSON.parse(before)); I._fxDirty = true; ST._recompute(g);
    }
  }
  assert.ok(seen === 300);
});
await t('stat descriptions show the numbers the formulas use', () => {
  // 숫자마다 제 구절에 붙어 있어야 한다(옆 구절의 같은 숫자로 통과하지 않게)
  const pc = (x) => `${Math.round(x * 1000) / 10}%`;
  for (const [k, part] of [['sen', `+${pc(OPEN_SEN_SKILL)}`], ['wil', `병 회복량 +${pc(OPEN_WIL.flask)}`], ['wil', `숫돌 시간 +${pc(OPEN_WIL.proc)}`], ['wil', `막기 기력 소모 −${pc(OPEN_WIL.guard)}`]]) assert.ok(STAT_DESC[k].includes(part), `${k}: '${part}' 없음 — ${STAT_DESC[k]}`);
  const g = openGame(); g.state.stats.sen = 12; ST._recompute(g);
  assert.ok(ST.statGain('sen').some((x) => /기술 피해 \+8% → \+12%/.test(x)), ST.statGain('sen').join());
  assert.ok(ST.statGain('vit').some((x) => /최대 체력 \d+ → \d+/.test(x)));
});
await t('smith: +1..+8 in open mode, the workbench stops at +2, tier gates give a reason, story stops at +5', () => {
  const g = openGame(); g.state.salt = 5000; for (const k of ['scrap', 'iceShard', 'coreStone']) g.state.items[k] = 99;
  const xp = g.state.essence;
  SC.openSmith({ village: 'binul' });
  assert.ok(g.modal.textContent.includes('작업대') && g.modal.textContent.includes(`+${BASIC_SMITH_CAP}까지`));
  g.modal.btn(/\+1 강화/).click(); g.modal.btn(/\+2 강화/).click();
  assert.equal(g.state.gear.weapons[0].lv, 2); assert.equal(g.state.salt, 5000 - 90); assert.equal(g.state.essence, xp, '경험치는 들지 않는다');
  const b3 = g.modal.btn(/\+3 강화/); assert.ok(b3 && b3.disabled, '+3 단추는 눌리지 않는다'); b3.click();
  assert.equal(g.state.gear.weapons[0].lv, 2); assert.ok(/이 작업대에서는 \+2까지만/.test(g.modal.textContent), g.modal.textContent);
  SC.openSmith();
  assert.ok(g.modal.textContent.includes('대장간') && /진행 단계 1 \/ 2/.test(g.modal.textContent) && g.modal.btn(/\+3 강화/).disabled, '단계가 모자라면 까닭을 적는다');
  g.state.ripen = 21; g.run.bosses = 4; g.run.regions = 6; SC.openSmith();
  for (let l = 3; l <= 8; l++) { const b = g.modal.btn(new RegExp(`\\+${l} 강화`)); assert.ok(b && !b.disabled, '+' + l); b.click(); }
  assert.equal(g.state.gear.weapons[0].lv, 8); assert.ok(g.modal.textContent.includes('더 손볼 데가 없다') && !g.modal.btn(/강화/));
  assert.ok(g.modal.textContent.includes('+5까지는 10%') && g.modal.textContent.includes('6%'));
  const s = openGame('story'); s.state.salt = 5000; s.state.essence = 9999; s.state.trust = { soeul: 5 }; s.state.gear.weapons[0].lv = 5; SC.openSmith();
  assert.ok(s.modal.textContent.includes('더 손볼 데가 없다') && !s.modal.btn(/강화/) && s.modal.textContent.includes('쇠말의 대장간'), '이야기 모드는 +5에서 끝');
});
await t('shops: 빈울 counter and workbench only in open mode, previews before buying, story list unchanged', () => {
  const V = (x) => new THREE.Vector3(x, 0, 0), vill = { villages: { yeommak: { shop: V(1) }, soeul: { shop: V(2) } }, special: { smithy: { anvil: V(3) } }, bakery: { counter: V(4) }, postOffice: { workshop: V(5) } };
  const g = openGame(); g.sys.villages = vill; SC._registerShops();
  const at = (x) => g.its.find((i) => i.pos().x === x);
  assert.ok(at(4).enabled() && at(5).enabled() && at(1).enabled(), '자유 탐험: 처음부터');
  at(5).onInteract(); assert.ok(g.modal.textContent.includes('작업대'));
  at(4).onInteract(); assert.ok(g.modal.textContent.includes('빈울 빵집') && g.modal.textContent.includes('굽은 낫') && g.modal.textContent.includes('흰 도장'), g.modal.textContent);
  g.state.salt = 70; at(4).onInteract();
  const card = g.modal.all().find((e) => e.has('tw-good') && e.textContent.includes('굽은 낫'));
  assert.ok(card.all().some((e) => e.has('tw-delta') && /공격력 \d+ → \d+/.test(e.textContent)), '사기 전에 비교가 보인다: ' + card.textContent);
  card.btn(/사기/).click(); assert.ok(g.state.gear.weapons.some((w) => w.id === 'sickle') && g.state.salt === 0);
  // 진열 순서: 남는 물건(무기·부적) → 쓰고 없어지는 것 → 이미 가진 것 → 부적 조각
  const L = I.shopList('native', 'binul'), kinds = L.map((e) => (e.kind === 'shard' ? 3 : e.reason === 'owned' ? 2 : ['consumable', 'mat'].includes(e.kind) ? 1 : 0));
  assert.deepEqual(kinds, kinds.slice().sort((a, b) => a - b), L.map((e) => e.key).join()); assert.ok(kinds[0] === 0 && L.find((e) => e.id === 'sickle').reason === 'owned');
  const s = openGame('story'); s.sys.villages = vill; SC._registerShops();
  const st = (x) => s.its.find((i) => i.pos().x === x);
  assert.ok(!st(4).enabled() && !st(5).enabled() && !st(1).enabled() && !st(3).enabled(), '이야기 모드: 화 번호 조건 그대로');
  s.state.chapter = 5; assert.ok(st(1).enabled() && st(3).enabled() && !st(4).enabled());
  assert.ok(I.shopList('native', 'yeommak').every((e) => !e.key.startsWith('ow_')));
  assert.deepEqual(I.shopList('native', 'yeommak').map((e) => e.key), NATIVE_SHOP.filter((e) => !e.village || e.village === 'yeommak').map((e) => e.key), '이야기 모드의 진열 순서는 표 그대로');
});
await t('shop preview of a new weapon equals buying and holding it (one weapon, two weapons)', () => {
  for (const extra of [[], ['axe']]) {
    const g = openGame(); g.state.salt = 500; for (const id of extra) I.giveWeapon(id, { silent: true }); ST._recompute(g);
    const L0 = JSON.stringify(g.state.gear), P = I.previewGear({ main: { id: 'sickle', lv: 0 } }).next;
    assert.equal(JSON.stringify(g.state.gear), L0, '미리보기는 무기를 늘리지 않는다');
    assert.ok(I.buy('native', 'ow_sickle', { village: 'binul' }).ok); I.setMain(g.state.gear.weapons.findIndex((w) => w.id === 'sickle')); ST._recompute(g);
    const d = ST.derived;
    assert.ok(Math.abs(P.weight - d.weight) < 1e-9 && P.tier === d.weightTier && Math.abs(P.ap - I.weaponAP()) < 1e-9, `무기 ${1 + extra.length}개: 미리보기 무게 ${P.weight} 단계 ${P.tier} / 실제 ${d.weight} ${d.weightTier}`);
  }
});
await t('gear screen: after equipping a charm the weapon rows and the comparison start from the same attack', () => {
  const g = openGame(), G = g.state.gear; G.weapons.push({ id: 'axe', lv: 0 }); G.owned.charms.push('rusty_nail'); ST._recompute(g);
  I.equipCharm(0, 'rusty_nail'); // 책을 펴 둔 동안에는 stats.update가 돌지 않는다
  const b = body(); SC._renderGear(b); const row = b.textContent.match(/공격력 (\d+) ·/), chip = b.textContent.match(/공격력 (\d+) → \d+/);
  assert.ok(row && chip && row[1] === chip[1], `${row?.[0]} / ${chip?.[0]}`);
});
await t('shop window: goods keep their places after a purchase, so a double click never buys the next one', () => {
  const g = openGame(); g.state.salt = 500; SC._nativeShop({ village: 'binul' });
  const cards = () => g.modal.all().filter((e) => e.has('tw-good')), names = () => cards().map((e) => e.children[0].textContent), before = names();
  cards()[0].btn(/사기/).click(); const left = g.state.salt; cards()[0].btn(/사기/).click();
  assert.deepEqual(names(), before); assert.ok(left === 430 && g.state.salt === left, `은화 ${g.state.salt}`);
});
await t('gear screen: weapon comparison, weight line and lamp buttons (open), old rows in story', () => {
  const g = openGame(); g.state.gear.weapons.push({ id: 'axe', lv: 0 }); g.state.gear.owned.lamps = ['old', 'saltlamp', 'keeper']; g.state.gear.owned.armor.push('miner');
  let b = body(); SC._renderGear(b);
  assert.ok(/공격력 \d+ → \d+/.test(b.textContent) && /무게 \d+% → \d+%/.test(b.textContent) && /30%까지 가벼움/.test(b.textContent) && b.textContent.includes('70%까지 보통'), b.textContent.slice(0, 400));
  // 합계 줄과 비교 줄이 같은 방어에서 시작한다(예전에는 합계 8, 비교 12 → 16이었다)
  const total = b.textContent.match(/방어 (\d+) \(방어구 (\d+)\)/), chip = b.textContent.match(/방어 (\d+) → \d+/);
  assert.ok(total && chip && total[1] === chip[1] && +total[1] === Math.round(ST.derived.defense) && total[1] !== total[2], `방어 합계 ${total?.[0]} / 비교 ${chip?.[0]}`);
  SC._renderBookTab = () => {};
  const lb = b.btn(/불지기 등/); assert.ok(lb, '불지기 등 단추'); lb.click(); assert.equal(g.state.gear.armor.lamp, 'keeper', '자유 탐험에는 화 번호 조건이 없다');
  const s = openGame('story'); s.state.gear.owned.lamps = ['old', 'saltlamp', 'keeper']; b = body(); SC._renderGear(b);
  assert.ok(!b.btn(/불지기 등/) && !b.all().some((e) => e.has('tw-delta')), '이야기 모드 화면은 예전 그대로');
  assert.equal(I.equipArmor('lamp', 'keeper'), false, '이야기 모드: 8화 전에는 불지기 등을 들 수 없다'); s.state.chapter = 8; assert.equal(I.equipArmor('lamp', 'keeper'), true);
  delete SC._renderBookTab;
});
await t('settings: goal, tips and glide rows exist and work; a stolen key names the action that lost it', () => {
  const g = openGame(); let b = body(); SC.applyExtraSettings = () => {}; SC._setGfx(b, () => {}); const c = body(); SC._setA11y(c);
  const row = (root, name) => root.all().find((e) => e.has('tw-set') && e.textContent.includes(name));
  for (const [root, name, key, def] of [[b, '다음 목표 표시', 'hudNextGoal', true], [b, '도움말', 'tips', true], [c, '활공 상하 반전', 'invertAir', false], [c, '활공 보조', 'assist', false]]) {
    const R = row(root, name); assert.ok(R, name); assert.equal(SETTINGS_DEFAULTS[key], def, key);
    R.btn(/켬|끔/).click(); assert.equal(g.settings[key], !def, key + ' 바뀐다');
  }
  assert.deepEqual(SC._bindKey('jump', 'Space'), ['dodge']); assert.deepEqual(g.input.bindings.jump, ['Space']); assert.deepEqual(g.input.bindings.dodge, []);
  const msg = SC._lostKeyText('Space', ['dodge']); assert.ok(msg.includes("'구르기'") && msg.includes('Space') && msg.includes('키가 없다'), msg);
  assert.deepEqual(SC._bindKey('dodge', 'KeyB'), [], '남의 키가 아니면 알릴 것이 없다');
  assert.deepEqual(SC._bindKey('dodge', 'Digit1'), ['hotbar1']); assert.ok(SC._lostKeyText('Digit1', ['hotbar1']).includes('퀵아이템 1'));
  // 실제 조작 탭: 단추를 누르고 키를 누르면, 무엇에서 가져왔는지가 창 안에 남는다(알림은 창 뒤에 깔려 보이지 않는다)
  if (!globalThis.window) globalThis.window = { addEventListener() {}, removeEventListener() {} };
  for (const mode of ['open', 'story']) {
    openGame(mode); const k = body(), draw = () => { k.innerHTML = ''; SC._setCtrl(k, draw); }; SC._keyNote = ''; draw();
    const press = (name, code) => { k.all().find((e) => e.has('tw-key-row') && e.textContent.startsWith(name)).all().find((e) => e.tagName === 'button').click(); SC._capture({ code, preventDefault() {}, stopPropagation() {} }); };
    press('점프', 'Space');
    const note = k.all().find((e) => e.has('tw-keynote')); assert.ok(note && note.textContent.includes("'구르기'"), mode + ': ' + k.textContent.slice(0, 120));
    assert.ok(k.all().some((e) => e.has('nokey') && e.textContent.startsWith('구르기')));
    press('구르기', 'KeyB'); assert.ok(!k.all().some((e) => e.has('tw-keynote') || (e.has('nokey') && e.textContent.startsWith('구르기'))), '키를 다시 주면 사라진다');
  }
  // 창이 열려 있을 때의 알림은 창 위로 올라온다(자유 탐험만)
  { const o = openGame(); o.ui.toasts = { style: {} }; o.ui.modalOpen = true; SC._msg('x'); assert.equal(o.ui.toasts.style.zIndex, '1'); o.ui.modalOpen = false; SC._msg('x'); assert.equal(o.ui.toasts.style.zIndex, '');
    const y = openGame('story'); y.ui.toasts = { style: {} }; y.ui.modalOpen = true; SC._msg('x'); assert.equal(y.ui.toasts.style.zIndex, undefined); }
  openGame('story'); b = body(); SC._setGfx(b, () => {}); assert.ok(!row(b, '다음 목표 표시'), '이야기 모드에는 목표 줄 설정이 없다');
  delete SC.applyExtraSettings;
});
await t('rest sites: smiths, shops, respec and waiting in the open menu; story menu unchanged', async () => {
  const menu = (g, id) => { const S = SITES.find((x) => x.id === id); RS.menu = { S, panel: new El('div'), list: new El('div'), foot: new El('div'), note: new El('div'), page: 'main', close() { RS.menu = null; } }; RS._renderMain(); return RS.menu; };
  assert.deepEqual(SMITH_SITES_OPEN, ['smithy', 'moss', 'icecamp']); assert.equal(SHOP_VILLAGE_OPEN.icecamp, 'bingmak');
  for (const [id, smith, shop, respec] of [['smithy', 1, 1, 1], ['moss', 1, 1, 1], ['icecamp', 1, 1, 1], ['yeommak', 0, 1, 1], ['endfire', 0, 0, 1], ['binul', 0, 0, 0]]) {
    const M = menu(openGame(), id);
    assert.equal(!!M.list.btn(/대장간/), !!smith, id + ' 대장간'); assert.equal(!!M.list.btn(/^상점/), !!shop, id + ' 상점'); assert.equal(!!M.list.btn(/능력치 다시 나누기/), !!respec, id + ' 능력치'); assert.ok(M.list.btn(/시간 보내기/), id + ' 시간 보내기');
  }
  // 능력치 다시 나누기: 되묻고, 점수는 그대로 돌아온다
  let ask = null, yes = false; SC.confirm = async (o) => { ask = o; return yes; };
  let g = openGame(); g.state.stats.str += 4; g.state.ripen = 5; const openLv = ST.openLevelUp; ST.openLevelUp = () => { g.opened = true; }; ST._recompute(g);
  let M = menu(g, 'moss'); M.list.btn(/능력치 다시 나누기/).click(); await 0; await 0; await 0; assert.equal(g.state.stats.pts | 0, 0, '취소하면 그대로다'); assert.ok(ask.text.includes('4점') && ask.fine.includes('무료') && RS.menu === M);
  yes = true; M.list.btn(/능력치 다시 나누기/).click(); await 0; await 0; await 0; await 0; assert.equal(g.state.stats.pts, 4); assert.ok(g.opened); ST.openLevelUp = openLv;
  M = menu(g, 'moss'); assert.ok(M.list.btn(/^레벨 업/).textContent.includes('남은 능력치 점수 4'), '나누다 만 점수는 메뉴에 보인다: ' + M.list.btn(/^레벨 업/).textContent);
  // 금기를 어기는 밥과 쉬기도 되묻는다. 메뉴가 그사이 닫혔으면 하지 않는다
  { const g = openGame(), rest0 = RS.rest; let rested = 0; RS.rest = async () => { rested++; }; g.sys.contracts = { ...g.sys.contracts, wouldViolate: () => 'ippalmun', warn() {} }; const tick = async () => { for (let i = 0; i < 6; i++) await 0; };
    let M = menu(g, 'smithy'); yes = false; ask = null; M.list.btn(/^밥/).click(); await tick(); assert.ok(ask.danger && /금기/.test(ask.text) && !g.state.rest.meals?.smithy, '취소: 먹지 않았다'); yes = true; M.list.btn(/^밥/).click(); await tick(); assert.ok(g.state.rest.meals.smithy);
    M = menu(g, 'gate'); const lamp = SITES.find((x) => x.id === 'gate').kind === 'lamp'; assert.ok(lamp); yes = false; M.list.btn(/^쉬기/).click(); await tick(); assert.equal(rested, 0); yes = true; M.list.btn(/^쉬기/).click(); await tick(); assert.equal(rested, 1);
    M = menu(g, 'gate'); SC.confirm = async () => { RS.menu = null; return true; }; M.list.btn(/^쉬기/).click(); await tick(); assert.equal(rested, 1, '묻는 사이에 메뉴가 닫혔다'); RS.rest = rest0; SC.confirm = async (o) => { ask = o; return yes; }; }
  // 다음 회차: 되돌릴 수 없으니 되묻는 창으로 묻는다. 끝을 본 옛 이야기 기록은 심연 아래에서 깨어나지 않는다
  { const g = openGame(); let started = 0; ask = null; yes = false; g.sys.loot = { canNextCycle: () => true, startNextCycle: () => { started++; } }; SC.confirm = async (o) => { ask = o; return yes; };
    let M = menu(g, 'moss'); M.list.btn(/다음 회차/).click(); M.list.btn(/다음 회차/).click(); await 0; await 0; assert.ok(!started && ask.danger && /처음으로 돌아간다/.test(ask.fine) && RS.menu === M, '취소하면 메뉴가 그대로다');
    yes = true; M.list.btn(/다음 회차/).click(); await 0; await 0; assert.ok(started === 1 && RS.menu === null); SC.confirm = realConfirm;
    const rest = (mode, done, last) => { const st = newState('시험', mode); st.rest = { last, visited: ['first', last] }; if (done) st.flags['ending.done'] = true; RS._initRest(st); return st.rest.last; };
    assert.deepEqual([rest('story', true, 'b3end'), rest('story', false, 'b3end'), rest('story', true, 'smithy'), rest('open', true, 'b3end')], ['yeommak', 'b3end', 'smithy', 'b3end']);
    { const st = newState('시험', 'story'); st.flags['ending.done'] = true; st.rest = { last: 'b3end', visited: ['first', 'b3end'] }; RS._initRest(st); st.rest.last = 'b3end'; RS._initRest(st); assert.equal(st.rest.last, 'b3end', '끝을 본 뒤에 다시 내려가 쉰 것은 그대로다'); } }
  // 핏빛 달
  g = openGame(); g.sky.hours = 22; g.sky.bloodMoon = true; M = menu(g, 'binul'); M.list.btn(/시간 보내기/).click();
  assert.ok(!M.list.btn(/아침까지/) && !M.list.btn(/해 질 녘까지/) && M.note.textContent.includes('핏빛 달'));
  // 이야기 모드
  g = openGame('story'); g.state.chapter = 8; M = menu(g, 'icecamp'); assert.ok(!M.list.btn(/대장간|시간 보내기|다시 나누기|^상점/), M.list.textContent);
  M = menu(g, 'smithy'); assert.ok(M.list.btn(/대장간/) && M.list.btn(/^상점/) && !M.list.btn(/시간 보내기/));
});
await t('rest until morning / dusk: the day advances, one rest event, refused on a blood moon, in a boss fight and in story', async () => {
  assert.deepEqual(untilHour(12, 3, 18), { hours: 6, day: 3 }); assert.deepEqual(untilHour(20, 3, 7), { hours: 11, day: 4 }); assert.deepEqual(untilHour(2, 4, 7), { hours: 5, day: 4 }); assert.deepEqual(untilHour(18, 3, 18), { hours: 24, day: 4 });
  const run = async (setup, until, mode) => { const g = openGame(mode); setup?.(g); let n = 0, at = null; g.events.on('rest', () => { n++; at = [g.sky.hours, g.sky.day]; }); const r = await RS.rest('binul', { until }); return { g, n, at, r }; };
  let R = await run((g) => { g.state.rest = { visited: [], meals: { yeommak: 3 } }; }, 'dusk');
  assert.ok(R.r && R.n === 1 && R.g.sky.day === 3 && R.g.sky.hours === REST_UNTIL.dusk.hour, '낮 12시 → 같은 날 해 질 녘'); assert.deepEqual(R.at, [18, 3], '적이 돌아올 때 이미 새 시각이다'); assert.equal(R.g.saves, 1);
  assert.equal(R.g.state.rest.meals.yeommak, R.g.sky.day, '같은 날이면 밥은 이미 먹은 것');
  R = await run((g) => { g.sky.hours = 21; g.state.rest = { visited: [], meals: { yeommak: 3 } }; }, 'morning');
  assert.ok(R.n === 1 && R.g.sky.day === 4 && R.g.sky.hours === 7 && R.g.state.rest.meals.yeommak !== R.g.sky.day, '밤 → 다음 날 아침, 밥을 다시 먹을 수 있다');
  for (const [name, setup, mode] of [['핏빛 달', (g) => { g.sky.bloodMoon = true; }], ['보스전', (g) => { g.sys.bosses = { active: {} }; }], ['이야기 모드', null, 'story']]) {
    R = await run(setup, 'morning', mode); assert.ok(R.r === false && R.n === 0 && R.g.sky.hours === 12 && R.g.sky.day === 3, name);
  }
  R = await run(null, undefined); assert.ok(R.r && R.n === 1 && R.g.sky.hours === 12, '그냥 쉬면 시각은 그대로');
  R = await run((g) => { g.sky.hours = 17.49; g.ui.fade = async (on) => { if (on) g.sky.hours = 17.51; }; }, 'dusk'); assert.ok(R.g.sky.day === 3 && R.g.sky.hours === 18, `화면이 어두워지는 사이에 하루가 더 가지 않는다(${R.g.sky.day}일)`);
});
await t('fast travel to a discovered vista: works without pois, same guards as fastTravel', async () => {
  const g = openGame(); let ft = 0, rest = 0; g.events.on('fasttravel', () => ft++); g.events.on('rest', () => rest++);
  assert.deepEqual(RS.travelSpots(), [], 'pois가 아직 주지 않으면 빈 목록'); assert.equal(await RS.fastTravelTo('vista01'), false);
  const list = [{ id: 'vista01', name: '들판 한가운데 언덕', x: -484, z: 364 }]; g.sys.pois = { travelPoints: () => list };
  g.sys.bosses = { active: {} }; assert.equal(await RS.fastTravelTo(list[0]), false, '보스전 중에는 안 된다'); assert.ok(g.msgs.some((m) => m.includes('보스')));
  g.sys.bosses = null; assert.equal(await RS.fastTravelTo({ id: 'vista09', x: 0, z: 0 }), false, '발견하지 않은 곳으로는 못 간다');
  assert.equal(await RS.fastTravelTo('vista01'), true); assert.ok(Math.hypot(g.player.pos.x + 484, g.player.pos.z - 364) < 5 && ft === 1 && rest === 0);
  openGame('story').sys.pois = { travelPoints: () => list }; assert.deepEqual(RS.travelSpots(), []);
});
await t('map: a discovered vista travels on click, tooltips carry the reward text (open only)', async () => {
  const P = (id, found) => ({ id, type: 'vista', name: id, x: 40, z: 60, level: 3, found, cleared: found, label: '전망', icon: '◎', color: '#fff' });
  const pois = { travelPoints: () => [{ id: 'v1', name: '첫 언덕', x: 40, z: 60 }], rewardInfo: (id) => ({ text: '보상 ' + id, tier: 'common', first: true }) };
  const M = { commit() {}, draw() {}, version: 1, waypoint: null, set: 0, setWaypoint() { this.set++; }, explored: () => 0, regionRows: () => [], villages: () => [], beacons: () => [], bosses: () => [], restSites: () => [], seenAt: () => true, pois: () => [P('v1', true), P('v2', true), P('v3', false)] };
  const open = async (mode, markers) => {
    const g = openGame(mode); g.sys.pois = pois; if (markers) g.sys.hud = { ...g.sys.hud, markers }; SC._map = M; SC._mapState = null; M.set = 0; const b = body(); SC._renderMap(b);
    const ics = b.all().filter((e) => e.has('poi')), tip = b.all().find((e) => e.has('tw-map-tip')); assert.equal(ics.length, 2, '발견한 곳만');
    // 720 화면에서 옆 칸 맨 아랫줄은 잘린다: 자유 탐험의 말풍선은 지도 위에 있고, 가리킬 때만 보인다
    const onMap = b.all().find((e) => e.has('tw-map-view')).children.includes(tip); assert.equal(onMap, mode === 'open');
    if (onMap) { assert.equal(tip.style.display, 'none'); for (const f of ics[0]._on.mouseenter) f(); assert.equal(tip.style.display, ''); for (const f of ics[0]._on.mouseleave) f(); assert.equal(tip.style.display, 'none'); }
    return { g, b, ics, read: (e) => { for (const f of e._on.mouseenter || []) f(); return tip.textContent; } };
  };
  let o = await open('open');
  assert.ok(o.read(o.ics[0]).includes('보상 v1') && o.read(o.ics[0]).includes('누르면 빠른 이동') && !o.read(o.ics[1]).includes('빠른 이동'), o.read(o.ics[0])); assert.ok(o.b.textContent.includes('발견한 전망 지점'));
  o.ics[1].click(); assert.equal(M.set, 1, '옮겨 갈 수 없는 곳은 표식을 찍는다');
  let went = null; const ft = RS.fastTravelTo; RS.fastTravelTo = (p) => { went = p.id; }; SC.confirm = async () => true; SC._closeAll = () => {};
  o.ics[0].click(); await null; await null; assert.equal(went, 'v1');
  // HUD 표식(가까운 장소 셋)이 아이콘을 덮어도 말풍선과 누르기는 밑의 장소를 따른다. 발견하지 않은 곳의 표식은 전처럼 표식만 찍는다.
  const hudM = new Map([['poi0', { x: 40, z: 60, label: 'v1 · 전망' }], ['far', { x: 900, z: 900, label: '목표' }], ['bounty', { x: 40, z: 60, label: '의뢰 · v1' }], ['xpdrop', { x: 41, z: 60, label: '떨어뜨린 경험치 9' }]]);
  went = null; o = await open('open', hudM); let q = o.b.all().filter((e) => e.has('tw-map-q')); assert.equal(q.length, 4); assert.equal(o.read(q[0]), o.read(o.ics[0]));
  assert.equal(o.read(q[2]), '의뢰 · ' + o.read(o.ics[0])); assert.ok(o.read(q[3]).startsWith('떨어뜨린 경험치 9'), '제 뜻이 있는 표식은 그대로');
  { // '다음' 표식이 아직 '?'인 곳에 놓였다: 이름은 숨긴 채 권장 레벨을 알려 준다. 이름 있는 곳에 놓인 다른 표식의 말은 그대로다
    const pois0 = M.pois, U = { id: '?x1', type: 'unknown', name: '?', x: 300, z: -80, level: 7, found: true, cleared: false, label: '모르는 장소', icon: '?', color: '#fff' };
    M.pois = () => [...pois0(), U]; M.set = 0; const w = SC._mapState; const g = openGame('open'); g.sys.pois = pois; g.sys.hud = { ...g.sys.hud, markers: new Map([['next', { x: 300, z: -80, label: '다음 · 전망 지점' }], ['own', { x: 303, z: -80, label: '표식' }]]) }; SC._map = M; const b2 = body(); SC._renderMap(b2);
    const tip2 = b2.all().find((e) => e.has('tw-map-tip')), m2 = b2.all().filter((e) => e.has('tw-map-q')), read2 = (e) => { for (const f of e._on.mouseenter || []) f(); return tip2.textContent; };
    assert.ok(/^다음 · 전망 지점 · 권장 레벨 7 · \d+ m · 누르면 표식을 찍는다$/.test(read2(m2[0])), read2(m2[0])); assert.ok(!read2(m2[0]).includes('?') && !read2(m2[1]).includes('권장 레벨'), read2(m2[1])); m2[0].click(); assert.equal(M.set, 1, '누르면 전처럼 표식만 찍는다');
    // 안개 속이라 지도에 '?'조차 없는 곳(새 게임의 첫 목표가 그렇다)도 같다. 아이콘은 늘어나지 않는다
    M.pois = () => [...pois0(), { ...U, id: 'x1', type: 'vista', name: '숨은 이름', found: false }]; const b3 = body(); SC._renderMap(b3); const tip3 = b3.all().find((e) => e.has('tw-map-tip')), m3 = b3.all().filter((e) => e.has('tw-map-q'))[0]; for (const f of m3._on.mouseenter || []) f();
    assert.ok(/^다음 · 전망 지점 · 권장 레벨 7 · \d+ m · 누르면 표식을 찍는다$/.test(tip3.textContent), tip3.textContent); assert.equal(b3.all().filter((e) => e.has('poi')).length, pois0().filter((P) => P.found).length);
    M.pois = pois0; M.set = 0; SC._mapState = w; }
  M.set = 0; q[0].click(); await null; await null; assert.ok(went === 'v1' && M.set === 0); assert.ok(o.read(q[1]).includes('누르면 표식을 찍는다')); q[1].click(); assert.equal(M.set, 1);
  went = null; o.g.sys.enemies = { aggroCount: 1 }; o.ics[0].click(); await null; await null; assert.equal(went, null, '싸우는 중에는 가지 않는다');
  RS.fastTravelTo = ft; SC.confirm = realConfirm; SC._closeAll = realCloseAll;
  o = await open('story', hudM); q = o.b.all().filter((e) => e.has('tw-map-q')); assert.ok(o.read(q[0]).includes('누르면 표식을 찍는다'), '이야기 모드의 표식은 그대로'); const x = o.read(o.ics[0]); assert.ok(!x.includes('보상') && !x.includes('빠른 이동'), x); SC._map = null; SC._mapState = null;
});
await t('a broken contract heals after two rests and can be signed again (open); story keeps the curse', () => {
  const g = openGame(), C = g.state.contracts; assert.equal(OPEN_CURSE_RESTS, 2);
  assert.ok(CT.sign('hime', 0)); CT.breakContract('hime'); assert.ok(C.curses.includes('hime') && C.broken.hime && !CT.signed('hime'));
  assert.equal(CT.list().find((x) => x.id === 'hime').healRests, 2);
  const b = body(); SC._renderContracts(b); assert.ok(b.textContent.includes('2번 더 쉬면 풀린다'), b.textContent);
  const back = JSON.parse(JSON.stringify(g.state)); // 저장했다 불러와도 이어진다
  g.events.emit('rest', { site: 'moss', kind: 'hearth' }); assert.ok(C.curses.includes('hime') && CT.list().find((x) => x.id === 'hime').healRests === 1);
  g.events.emit('rest', { site: 'moss', kind: 'hearth' }); assert.ok(!C.curses.includes('hime') && !C.broken.hime);
  assert.ok(CT.sign('hime', 0) && CT.signed('hime'), '다시 맺을 수 있다');
  g.state = back; CT.onLoad(back, g); assert.equal(CT.list().find((x) => x.id === 'hime').healRests, 2);
  const s = openGame('story'); CT.sign('hime', 0, { open: true }); CT.breakContract('hime');
  for (let i = 0; i < 4; i++) s.events.emit('rest', { site: 'moss', kind: 'hearth' });
  assert.ok(s.state.contracts.curses.includes('hime') && s.state.contracts.broken.hime, '이야기 모드: 저주는 쉬어서 풀리지 않는다');
});

// ================================================================ 공개 전 점검에서 나온 것: 지도 누르기 · 키 배치 · 계약 창 · 퀵아이템 · 쉼터 메뉴
const readSrc = async (p) => (await import('node:fs')).readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
await t('map: a shelter or vista within reach of the pointer takes the click, even under a goal, bounty or own mark; the hover names both', async () => {
  const lamp = { id: 'binul', name: '문 앞', kind: 'lamp', x: -300, z: 400, found: true };
  const M = { commit() {}, draw() {}, version: 1, waypoint: null, set: 0, setWaypoint(x, z) { this.set++; this.waypoint = x === null ? null : { x, z }; }, explored: () => 0, regionRows: () => [], villages: () => [], beacons: () => [], bosses: () => [], restSites: () => [lamp], seenAt: () => true, pois: () => [] };
  const draw = (mode, markers, interior) => { const g = openGame(mode); if (interior) g.interior = interior; g.sys.hud = { markers }; SC._map = M; SC._mapState = null; M.set = 0; M.waypoint = null; const b = body(); SC._renderMap(b); const tip = b.all().find((e) => e.has('tw-map-tip')); return { g, b, q: b.all().filter((e) => e.has('tw-map-q')), site: b.all().find((e) => e.has('tw-map-site')), read: (e) => { for (const f of e._on.mouseenter || []) f(); return tip.textContent; } }; };
  let went = null; const ft = RS.fastTravel; RS.fastTravel = (id) => { went = id; }; SC.confirm = async () => true; SC._closeAll = () => {};
  const settle = async () => { for (let i = 0; i < 6; i++) await null; };
  const marks = () => new Map([['next', { x: -296, z: 402, icon: '◇', color: '#ffe2a0', label: '다음 · 저울' }], ['far', { x: 500, z: 500, icon: '◆', label: '의뢰 · 사냥' }]]);
  for (const mode of ['open', 'story']) {
    const o = draw(mode, marks()); if (mode === 'open') assert.ok(o.read(o.q[0]).includes('다음 · 저울') && o.read(o.q[0]).includes('문 앞'), o.read(o.q[0]));
    if (mode === 'open') { assert.ok(o.read(o.site).includes('문 앞') && o.read(o.site).includes('다음 · 저울'), o.read(o.site)); }
    went = null; o.q[0].click(); await settle(); assert.ok(went === 'binul' && M.set === 0, `${mode}: 쉼터 위의 표식을 누르면 쉼터로 간다(${went}, ${M.set})`);
    went = null; o.q[1].click(); await settle(); assert.ok(went === null && M.set === 1, '떨어진 표식은 전처럼 표식을 찍는다');
    assert.ok(o.q[0].has('off') && /^-\d+px$/.test(o.q[0].style.marginTop) && !o.q[1].has('off'), '표식은 쉼터 위로 비켜 서고, 겹치지 않으면 제자리다');
  }
  // 들판의 사건은 나침반·지도·범례가 같은 모양이고, 떨어뜨린 경험치(✦)와 다르다
  { const { MARK_ICON, hudSystem } = await import('../src/ui/hud.js'); const H = Object.create(hudSystem); Object.assign(H, { markers: new Map(), markerEls: new Map(), strip: new El('div') }); for (const id of ['worldEvent', 'xpdrop']) H.setMarker(id, { x: 700, z: -700, icon: '✦', color: '#8fd3c9', label: id });
    const o = draw('open', H.markers), leg = (t2) => o.b.all().find((e) => e.has('tw-map-legend')).children.find((e) => e.textContent.endsWith(t2)).textContent; assert.deepEqual(o.q.map((e) => e.textContent), [MARK_ICON.worldEvent, '✦']); assert.notEqual(MARK_ICON.worldEvent, '✦'); assert.equal(leg('들판의 사건'), o.q[0].textContent + '들판의 사건'); assert.equal(leg('떨어뜨린 경험치'), '✦떨어뜨린 경험치'); assert.equal(H.strip.children[0].textContent, MARK_ICON.worldEvent); }
  const L = draw('open', marks()).b.textContent; for (const w of ['다음 목표', '받은 의뢰', '들판의 사건', '떨어뜨린 경험치', '직접 찍은 표식']) assert.ok(L.includes(w), '범례: ' + w);
  assert.ok(!/받은 의뢰|들판의 사건|다음 목표/.test(draw('story', marks()).b.textContent), '이야기 모드의 범례는 그대로');
  { const p0 = M.pois; M.pois = () => [{ id: '?a', type: 'unknown', name: '?', x: 0, z: 0, level: 12, hard: true, found: true, label: '모르는 장소(버거움)', icon: '?', color: '#f55' }, { id: '?b', type: 'unknown', name: '?', x: 90, z: 0, level: 2, found: true, label: '모르는 장소', icon: '?', color: '#fff' }]; const t2 = draw('open', new Map()).b.all().find((e) => e.has('lg')).textContent; assert.ok(t2.includes('모르는 장소(버거움)') && t2.replace('모르는 장소(버거움)', '').includes('모르는 장소'), t2); M.pois = p0; }
  // 깊은목 아래에서 편 지도: 어디에 있는지 말로 적고, 나는 구덩이 어귀에 선다
  const D = draw('open', new Map([['next', { x: 5, z: -300, icon: '◇', label: '다음 · 뿌리' }], ['abyssNext', { x: 9, z: 9, icon: '▼', label: '아래로' }], ['xpdrop', { x: 40, z: -280, icon: '✦', label: '떨어뜨린 경험치 9' }], ['bounty', { x: 500, z: 500, icon: '◆', label: '의뢰 · 사냥' }]]), { abyss: true, k: 3, floor: 3 }); assert.deepEqual(D.q.map((e) => e.textContent), ['◆'], '아래층의 자리는 땅 위 지도에 찍지 않는다'); assert.ok(/깊은목 아래 B\d/.test(D.b.textContent), D.b.textContent.slice(-200)); assert.ok(!/깊은목 아래 B/.test(L));
  D.g.player.pos.set(400, -1200, -700); const me = D.b.all().find((e) => e.has('tw-map-me')); SC._updateMapLive(); assert.deepEqual([me.style.left, me.style.top].map((v) => Math.round(parseFloat(v))), SC._mapView.toPct(0, 0).map(Math.round));
  RS.fastTravel = ft; SC.confirm = realConfirm; SC._closeAll = realCloseAll; SC._map = null; SC._mapState = null; SC._mapView = null;
  // 아래층 쉼터는 섬 지도에 자리가 없다(발견해도 엉뚱한 땅의 안개가 걷히지 않는다)
  openGame(); const pts = RS.mapPoints(); assert.ok(pts.some((p) => p.interior) && pts.filter((p) => p.interior).every((p) => p.x === null && p.z === null) && pts.filter((p) => !p.interior).every((p) => Number.isFinite(p.x)));
});
await t('a question: the second click of a double click does not answer it, the focus goes to no, only one at a time', async () => {
  const g = openGame(), op = SC._open; let shut = 0, focus = null; const now = performance.now; let t0 = now.call(performance);
  SC._open = (el, o) => { g.modal = el; g.modalOpt = o; for (const b of el.all().filter((e) => e.tagName === 'button')) b.focus = () => { focus = b.textContent; }; return () => { shut++; o.onClose(); }; };
  performance.now = () => t0;
  try {
    const btn = (s) => g.modal.all().find((e) => e.tagName === 'button' && e.textContent === s);
    let got = null; SC.confirm({ text: '지운다', yes: '지우고 시작', no: '취소', danger: true }).then((v) => { got = v; });
    assert.equal(focus, '취소'); assert.equal(await SC.confirm({ text: '또' }), false, '떠 있는 동안에는 하나 더 뜨지 않는다');
    const press = (s, o = {}) => { for (const f of btn(s)._on.click) f({ target: btn(s), detail: 1, timeStamp: t0, ...o }); };
    assert.ok(btn('지우고 시작').has('wait'), '아직 눌리지 않는 동안 흐리게 보인다');
    t0 += 120; btn('지우고 시작').click(); t0 += 780; press('지우고 시작'); await 0; assert.ok(got === null && !shut, '1초 안의 누르기는 답이 아니다');
    t0 += 300; press('지우고 시작', { timeStamp: t0 - 1100 }); await 0; assert.ok(got === null, '화면이 멎었다가 늦게 받은 누르기: 누른 때로 잰다');
    // 키보드: Tab과 화살표가 두 단추 사이를 오간다
    { const key = (k) => { let stop = 0; for (const f of g.modal._on.keydown) f({ key: k, preventDefault() { stop++; }, stopPropagation() { stop++; } }); return stop; }; const doc = globalThis.document, act = doc.activeElement; const seq = []; doc.activeElement = btn('취소'); for (const b of g.modal.all().filter((e) => e.tagName === 'button')) b.focus = () => { doc.activeElement = b; }; for (const k of ['Tab', 'Tab', 'ArrowRight', 'ArrowLeft', 'KeyA']) { key(k); seq.push(doc.activeElement.textContent); } doc.activeElement = act; assert.deepEqual(seq, ['지우고 시작', '취소', '지우고 시작', '취소', '취소']); }
    press('지우고 시작'); await 0; assert.ok(got === true && shut === 1);
    // 되돌릴 수 있는 물음(이동)은 기다리지 않는다. 같은 자리의 두 번째 누르기만 거른다
    let go = null; SC.confirm({ text: '간다', yes: '이동' }).then((v) => { go = v; }); assert.ok(!btn('이동').has('wait')); t0 += 150; press('이동', { detail: 2 }); await 0; assert.equal(go, null); t0 += 60; press('이동'); await 0; assert.equal(go, true);
    let no = null; SC.confirm({ text: '지운다' }).then((v) => { no = v; }); btn('취소').click(); await 0; assert.equal(no, false, "'취소'는 바로 눌린다");
    let esc = null; SC.confirm({ text: '지운다' }).then((v) => { esc = v; }); g.modalOpt.onClose(); await 0; assert.equal(esc, false); assert.ok(!SC._asking);
  } finally { performance.now = now; SC._open = op; SC._asking = false; }
});
await t('settings: a click outside the waiting row cancels and says so; only a click on the row binds a mouse button; reset keeps damage numbers on', () => {
  assert.equal(SETTINGS_DEFAULTS.damageNumbers, true, "'기본 켬'이면 처음 값도 켬이다");
  const g = openGame(); Object.assign(g.input.bindings, { attackL: ['Mouse0'], lantern: ['KeyL'], flask: ['KeyC'], skillM: ['KeyG'] });
  const k = body(), draw = () => { k.innerHTML = ''; SC._setCtrl(k, draw); }; SC._keyNote = ''; draw();
  const row = (name) => k.all().find((e) => e.has('tw-key-row') && e.textContent.startsWith(name)).all().find((e) => e.tagName === 'button');
  const press = (target, button = 0) => { let eaten = false; SC._captureM({ target, button, preventDefault() { eaten = true; }, stopPropagation() { eaten = true; } }); return eaten; };
  row('등불').click(); assert.ok(row('등불').has('capture')); const other = row('소금물 병');
  assert.equal(press(other), false, '누른 곳의 클릭은 그대로 넘어간다'); assert.ok(!SC._capture && !row('등불').has('capture') && row('등불').textContent === 'L' && row('소금물 병') === other, '단추가 되돌아오고 목록은 다시 그려지지 않는다');
  assert.deepEqual([g.input.bindings.attackL, g.input.bindings.lantern], [['Mouse0'], ['KeyL']]); assert.ok(k.all().find((e) => e.has('tw-keynote'))?.textContent.includes("'등불'"), k.textContent.slice(0, 200));
  row('등불').click(); SC._capture({ code: 'Escape', preventDefault() {}, stopPropagation() {} }); assert.deepEqual(g.input.bindings.lantern, ['KeyL']);
  // 두 번 누르기: 같은 칸의 두 번째 왼쪽 누르기는 키로 치지 않는다. 잠시 뒤에 누르면 건다
  row('등불').click(); assert.equal(press(row('등불')), true); assert.ok(SC._capture && row('등불').has('capture')); assert.deepEqual([g.input.bindings.attackL, g.input.bindings.lantern], [['Mouse0'], ['KeyL']]);
  SC._capture({ code: 'Escape', preventDefault() {}, stopPropagation() {} });
  { const now = performance.now; let t = now.call(performance); performance.now = () => t; try { row('등불').click(); t += 700; press(row('등불')); } finally { performance.now = now; } assert.deepEqual(g.input.bindings.lantern, ['Mouse0']); Object.assign(g.input.bindings, { attackL: ['Mouse0'], lantern: ['KeyL'] }); draw(); }
  row('등불').click(); assert.equal(press(row('등불'), 1), true); assert.deepEqual(g.input.bindings.lantern, ['Mouse1'], '제 칸 위에서 누른 단추만 건다');
  // 자유 탐험에 없는 스킬의 이름은 알림에 나오지 않는다. 퀵아이템 칸의 키도 되찾을 줄이 있다
  row('등불').click(); SC._capture({ code: 'KeyG', preventDefault() {}, stopPropagation() {} }); assert.ok(!k.textContent.includes('마름 스킬'), k.textContent.slice(0, 200));
  for (let i = 1; i <= 4; i++) assert.ok(row(`퀵아이템 ${i}번 칸`));
});
await t('screens show the bound keys, not the default ones; the controls help has the weapon skill and the glide', () => {
  const g = openGame(); const B = g.input.bindings; Object.assign(B, { forward: ['KeyI'], left: ['KeyJ'], back: ['KeyK'], right: ['KeyL'], swap: ['KeyO'], useItem: ['KeyU'], map: ['KeyN'], inventory: ['KeyY'], journal: ['KeyH'], weaponSkill: ['KeyP'], skill1: ['Digit8'], skill2: ['Digit9'], jump: ['KeyB'], hotbar1: ['Digit1'], hotbar2: ['Digit2'], hotbar3: ['Digit3'], hotbar4: ['Digit4'] });
  const op = SC._open; SC._open = (el) => { g.modal = el; return () => {}; };
  SC.openControls(); let x = g.modal.textContent; assert.ok(x.includes('IJKL / 마우스') && !x.includes('WASD') && x.includes('무기 기술P') && x.includes('활공') && x.includes('I 급강하, K 감속') && x.includes('U / 1~4'), x);
  g.settings.invertAir = true; SC.openControls(); assert.ok(g.modal.textContent.includes('K 급강하, I 감속')); g.settings.invertAir = false;
  { const st = openGame('story'); st.player.abilities = { cloak: false }; SC._open = (el) => { st.modal = el; return () => {}; }; SC.openControls(); assert.ok(!st.modal.textContent.includes('활공'), '이야기 모드: 날개를 얻기 전에는 활공 줄이 없다'); st.player.abilities.cloak = true; SC.openControls(); assert.ok(st.modal.textContent.includes('활공')); openGame(); SC.game = g; SC._open = (el) => { g.modal = el; return () => {}; }; }
  let b = body(); SC._renderGear(b); x = b.textContent; assert.ok(x.includes('O 교체') && !x.includes('X 교체') && x.includes('U로 쓰고 1~4로 고른다'), x.slice(0, 200)); B.hotbar1 = ['KeyZ']; b = body(); SC._renderGear(b); assert.ok(b.textContent.includes('Z · 2 · 3 · 4로 고른다'));
  b = body(); SC._renderSkills(b); assert.ok(b.textContent.includes('계약 스킬 · 8 / 9')); b = body(); SC._renderContracts(b); assert.ok(b.textContent.includes('8 · 빈 슬롯') && !b.textContent.includes('Q · '), b.textContent.slice(0, 200));
  SC._book = null; const rb = SC._renderBookTab; SC._renderBookTab = () => {}; SC.openBook('status'); x = g.modal.all().find((e) => e.has('tw-foot')).textContent; assert.ok(x.includes('Y 상태') && x.includes('N 지도') && !x.includes('Tab'), x); SC._book = null; SC._renderBookTab = rb; SC._open = op;
  // 두 번째 슬롯이 열린 뒤에는 '레벨 8에 열린다'고 하지 않는다. 큰 수에는 자릿점
  g.state.contracts.open = 1; b = body(); SC._renderContracts(b); assert.ok(b.textContent.includes('레벨 8에 두 번째 슬롯이 열린다')); g.state.contracts.open = 2; b = body(); SC._renderContracts(b); assert.ok(!b.textContent.includes('두 번째 슬롯이 열린다'));
  g.state.salt = 17480; SC.openSmith(); assert.ok(g.modal.textContent.includes('17,480') && !g.modal.textContent.includes('17480')); SC.openShop('native', { village: 'binul' }); assert.ok(g.modal.textContent.includes('17,480'));
});
await t('contract window: before signing it says what the skill does, what the taboo is and what breaking it costs', () => {
  document.head = new El('head'); const g = openGame(); let back = 0; for (const id of ['hime', 'dolabom', 'ippalmun', 'kkoribaram']) g.setFlag(`god.${id}.met`, true);
  CT.openSwap({ onClose: () => back++ }); const x = g.modal.textContent; let shown = 0;
  for (const c of CT.list().filter((e) => x.includes(e.skill))) { shown++; assert.ok(x.includes(c.skillText) && x.includes('금기: ' + c.taboo) && x.includes('어기면 ' + c.curse), c.id); } assert.ok(shown >= 1, x);
  g.modal.btn(/닫기/).click(); assert.equal(back, 1, '닫으면 연 곳(쉼터 메뉴)으로 돌아간다'); document.head = null;
});
await t('open mode: the health charm is not named after levels; an empty quick slot speaks and moves to an owned item; the smith shows the real attack at the top', () => {
  const g = openGame(); assert.ok(!/레벨|숙성/.test(I.charmInfo('ripener').name) && I.shopList('native', 'binul').find((e) => e.id === 'ripener').name === I.charmInfo('ripener').name, I.charmInfo('ripener').name);
  g.state.gear.owned.charms.push('ripener'); let b = body(); SC._renderGear(b); assert.ok(b.textContent.includes(I.charmInfo('ripener').name) && !/레벨 촉진제|숙성 촉진제/.test(b.textContent));
  for (const k of ['ampoule', 'emberPot', 'saltPinch', 'oilCan', 'tonic', 'whetstone', 'essenceLump']) g.state.items[k] = 0;
  g.player.state = 'idle'; g.time = 10; g.msgs.length = 0; I._quickSayT = 0; g.state.gear.quickIdx = 0; I.useQuick(); assert.equal(g.msgs.length, 1); assert.ok(/없다/.test(g.msgs[0])); I.useQuick(); assert.equal(g.msgs.length, 1, '연달아 눌러도 한 번만');
  g.time = 20; g.state.items.tonic = 2; I.useQuick(); const cur = () => g.state.gear.quick[g.state.gear.quickIdx]; assert.ok(cur() === 'tonic' && g.state.items.tonic === 2 && g.msgs.at(-1).includes('바꿨다'), `${cur()} ${g.msgs.at(-1)}`);
  g.state.gear.weapons[0].lv = I.upgradeMax(); assert.equal(I.upgradeInfo(0).apNow, I.weaponAP(g.state.gear.weapons[0])); SC.openSmith(); assert.ok(g.modal.textContent.includes(`공격력 ${Math.round(I.weaponAP(g.state.gear.weapons[0]))}`), g.modal.textContent.slice(0, 200));
  const s = openGame('story'); assert.equal(I.charmInfo('ripener').name, '숙성 촉진제'); s.time = 10; s.msgs.length = 0; I._quickSayT = 0; s.state.items.ampoule = 0; I.useQuick(); assert.ok(!s.msgs.some((m) => /바꿨다|가진 퀵아이템/.test(m)), '이야기 모드는 그대로');
});
await t('rest menu: sub pages explain themselves, the way out stays outside the scrolling list, windows opened from it come back to it', () => {
  const menu = (g, id) => { const S = SITES.find((x) => x.id === id); RS.menu = { S, panel: new El('div'), list: new El('div'), foot: new El('div'), note: new El('div'), page: 'main', close() { RS.menu = null; } }; RS._renderMain(); return RS.menu; };
  const g = openGame(); let M = menu(g, 'smithy'); assert.ok(M.foot.btn(/떠나기/) && !M.list.btn(/떠나기/));
  g.sys.combat = { weaponSkills: () => [{ id: 'a', name: '밀어 찍기', desc: '설명', stamina: 10, cd: 5, active: true }, { id: 'b', name: '받아치기', desc: '설명', stamina: 10, cd: 5 }] }; g.keyLabel = (a) => (a === 'weaponSkill' ? 'P' : 'F');
  RS._renderSkills(); assert.ok(/무기마다 기술 하나/.test(M.note.textContent) && M.note.textContent.includes('P'), M.note.textContent); assert.ok(M.foot.btn(/돌아가기/) && !M.list.btn(/돌아가기/)); M.foot.btn(/돌아가기/).click(); assert.ok(M.foot.btn(/떠나기/) && !/무기마다/.test(M.note.textContent));
  RS._renderCraft(); assert.ok(M.note.textContent.length > 5, '제작 쪽의 설명'); M.foot.btn(/돌아가기/).click();
  // 레벨 업 창은 닫으면 쉼터 메뉴를 다시 여는 약속을 받는다
  const lv = ST.openLevelUp; let opt = null; ST.openLevelUp = (o) => { opt = o; }; M.list.btn(/^레벨 업/).click(); assert.equal(typeof opt?.onClose, 'function'); ST.openLevelUp = lv;
  RS.menu = null;
});
await t('HUD and photo mode: every weapon has its own icon; chips on paper use a dark text colour; long lines keep words whole', async () => {
  const { WEAPON_ICONS } = await import('../src/ui/hud.js'); const { WEAPON_ORDER } = await import('../src/data/weapons.js'); assert.deepEqual([...WEAPON_ICONS].sort(), [...WEAPON_ORDER].sort());
  const { fontPx } = await import('../src/systems/photo.js'); assert.equal(fontPx('500 10px "Pretendard", sans-serif'), 10); assert.equal(fontPx('12.5px serif'), 12.5);
  const ph = await readSrc('src/systems/photo.js'); assert.ok(!/parseFloat\(ctx\.font\)/.test(ph), '글자 굵기를 크기로 읽지 않는다'); for (const sel of ['.twp-chip', '.twp-chip.on', '.twp-row input[type=text]', '.twp-row select']) { const r = ph.split('\n').find((l) => l.startsWith(sel + ' {')); assert.ok(r && !/color: var\(/.test(r), sel + ': ' + r); }
  const css = await readSrc('src/ui/style.css'), scr = await readSrc('src/ui/screens.css'); assert.ok(/#prompt \{[^}]*word-break: keep-all/.test(css)); assert.ok(/\.tw-pause \{[^}]*overflow-y: auto/.test(scr)); assert.ok(/\.hud\.open \.hud-skill\.maleum[^}]*display: none/.test(css));
  assert.ok(/#ui \.wf-sys \.wf-perkcell \{[^}]*animation: wfPerkIn/.test(css) && /@keyframes wfPerkIn[^\n]*pointer-events: none/.test(css), '새로 생긴 특기 카드는 잠깐 눌리지 않는다: 단추마다 걸어야 듣는다');
  assert.ok(/\.hud-row\.sugar \.lbl \{[^}]*white-space: nowrap/.test(css), '이야기 모드의 당도 이름표는 글자를 140%로 키워도 한 줄이다');
});

await t('한 줄 신호의 자리: 다른 글을 비키고, 주인공까지 내려가지 않고, 떠 있는 동안 위로 뛰지 않는다', async () => {
  const { hudSystem } = await import('../src/ui/hud.js');
  const box = (l, t, r, b) => ({ left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }), H0 = globalThis.innerHeight; globalThis.innerHeight = 540;
  const set = (o) => { const cls = new Set(), el = { style: {}, getBoundingClientRect: () => o.cue }, all = { stay: o.stay || [], toast: o.toast || [], soft: o.soft || [] };
    const wrap = (L) => L.map((q) => ({ getBoundingClientRect: () => q }));
    const root = { querySelectorAll: (s) => wrap(/ow-row/.test(s) ? [...all.stay, ...(o.quest ? [o.quest] : [])] : /toast/.test(s) ? all.toast : all.soft), querySelector: () => (o.quest ? wrap([o.quest])[0] : null), classList: { toggle: (k, v) => (v ? cls.add(k) : cls.delete(k)), remove: (k) => cls.delete(k) } };
    const H = Object.assign(Object.create(hudSystem), { cueEl: el, _cue: { dx: 0, y: null }, game: { ui: { root } } });
    return { H, cls, all, go() { H._placeCue(); const [x, y] = (el.style.translate || '0px 0px').split(' ').map((v) => parseInt(v, 10)); return [x, y || 0]; } }; };
  let T = set({ cue: box(300, 60, 660, 90), quest: box(700, 60, 940, 200) }); assert.deepEqual(T.go(), [0, 0], '비어 있으면 제자리');
  T = set({ cue: box(300, 60, 660, 90), stay: [box(20, 80, 400, 100)] }); assert.deepEqual(T.go(), [0, 48], '경험치 줄 아래');
  T = set({ cue: box(300, 60, 660, 90), quest: box(600, 60, 940, 300) }); assert.deepEqual(T.go(), [-70, 0], '목표 칸이 길면 그 아래가 아니라 왼쪽으로');
  T = set({ cue: box(300, 60, 660, 90), soft: [box(200, 70, 700, 230)] }); assert.deepEqual(T.go(), [0, 0]); assert.ok(T.cls.has('cue-over'), '아래로 내리면 주인공을 덮는다: 지역 이름을 흐리게 하고 그 위에');
  T = set({ cue: box(300, 60, 660, 90), toast: [box(300, 60, 660, 100), box(300, 104, 660, 144)] }); const a = T.go(); T.all.toast = [box(300, 60, 660, 100)]; const b = T.go(); T.all.toast = []; const c = T.go(); assert.deepEqual([a, b, c], [[0, 92], [0, 92], [0, 92]], '알림이 하나씩 사라져도 그 자리');
  for (let i = 0; i < 400; i++) { const q = (n) => 40 + ((i * 7919 + n * 104729) % 460), o = set({ cue: box(300, 60, 660, 100), quest: box(560 + (i % 5) * 40, 60, 940, 100 + q(1)), stay: [box(20, q(2) / 3, 200 + q(3), q(2) / 3 + 20)], toast: [box(300, q(4), 660, q(4) + 40)], soft: [box(200, q(5), 700, q(5) + 60)] }), [, y] = o.go(); assert.ok(100 + y <= 243, `언제나 화면 높이의 45% 위: ${100 + y}`); }
  globalThis.innerHeight = H0;
});

console.log(`\n${n} checks passed`);
