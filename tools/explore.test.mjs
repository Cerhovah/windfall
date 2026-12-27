// 탐험 층 검사: 빛기둥 색, 보상 안내, 확정 조각, 전망 지점, 솟는 바람(실제 Walker로 타 본다), 시험(고리·화로), 야영지 구성, 크기.
// 마을과 자연물의 실제 콜라이더를 올린 헤드리스 세계에서 돈다. 사용: node --import ./tools/_nocss.mjs tools/explore.test.mjs
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// ---- 야영지 비용(따로 띄운 프로세스에서 돈다: 굽지 않은 평지, 이 파일의 콜라이더 없음). openpace.sim 의 싸움에 두 가지를 더한다:
//   플레이어가 가까운 적에게 걸어 붙고(멀리서 던지는 적이 끝나지 않는다), 튕겨 나간 경직에서 깨어난다. 쓰러지지 않게 체력을 크게 두고 받은 피해를 168(레벨 9)로 나눈다.
//   쓰러지면 거기서 피해가 끊겨, 빨리 죽는 구성이 싸게 나온다.
if (process.argv.includes('--camps')) {
  const { run } = await import('./openpace.sim.mjs');
  const { enemiesSystem: E } = await import('../src/systems/enemies.js');
  const { POI_BY_ID: T, POI_RULES: R0 } = await import('../src/data/pois.js');
  const step = E.update;
  E.update = function (dt, g) {
    const p = g.player;
    if (p.state === 'hitstun' || p.state === 'knockdown') { p.stunT -= dt; if (!(p.stunT > 0)) p.state = 'idle'; }
    if (p.state === 'idle') {
      let b = null; for (const e of E.list) if (e.alive && !e.hidden && (!b || e.dist < b.dist)) b = e;
      if (b && b.dist > 2.6) { const d = Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z) || 1; p.pos.x += (b.pos.x - p.pos.x) / d * 5 * dt; p.pos.z += (b.pos.z - p.pos.z) / d * 5 * dt; p.pos.y = g.physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 3).y; }
    }
    return step.call(this, dt, g);
  };
  const HP = 168, seeds = Array.from({ length: 32 }, (_, i) => 11 + i * 13);
  const cost = (foes, elite) => { // 레벨 9: 체력 108 + 10 × 6, 0.8초마다 50, 닿는 공격의 35%를 맞는다
    const all = [...foes.map(([k, n]) => [k, n, { region: 2 }]), [elite[0], 1, { region: 2, affixes: elite[1], levelMul: 1.25, leader: true, hpx: R0.campEliteHp }]];
    const rs = seeds.map((s) => run({ mode: 'open', level: 9, foes: all, hpx: R0.campHp, hp: 20000, hit: 0.35, dmg: 28 * 1.78, flasks: 0, max: 240 }, s));
    // 물병까지 갖춘 레벨 9: 체력 132, 광부 가죽(받는 피해 -32%), 쇠메 +2(0.8초마다 35), 병 4개. 닿는 공격의 25%를 맞는다. 몇 판에서 쓰러지는가
    const real = seeds.map((s) => run({ mode: 'open', level: 9, foes: all, hpx: R0.campHp, hp: 132 / 0.68, hit: 0.25, dmg: 35, flasks: 4, max: 300 }, s));
    return { dies: real.filter((r) => r.dead).length, cost: rs.reduce((a, r) => a + r.taken, 0) / rs.length / HP, hits: rs.reduce((a, r) => a + r.hits, 0) / rs.length, open: rs.filter((r) => r.t > 239).length };
  };
  const OLD = { camp06: [[['shell', 3], ['chaff', 2]], ['hunter', ['sturdy']]], camp07: [[['mole', 2], ['shell', 2]], ['shell', ['plate']]] }; // 79f175d 의 구성
  console.log(JSON.stringify(Object.fromEntries(Object.entries(OLD).map(([id, o]) => [id, { old: cost(...o), now: cost(T[id].foes, T[id].elite) }]))));
  process.exit(0);
}
const ctx = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

const { bake, height, normal, roadDist, regionAt } = await import('../src/world/heightfield.js');
const { restoreMask } = await import('../src/world/restore.js');
const { physics } = await import('../src/world/physicsWorld.js');
const { EventBus } = await import('../src/core/events.js');
const LM = await import('../src/data/landmarks.js');
const { VILLAGE_DEFS } = await import('../src/data/villages.js');
bake();
restoreMask.build();
const { villagesSystem } = await import('../src/systems/villages.js');
const { natureSystem } = await import('../src/systems/nature.js');
const { poisSystem: S } = await import('../src/systems/pois.js');
const D = await import('../src/data/pois.js');
const { ENEMIES, AFFIXES, affixAllowed, scaleStats, eliteEssence } = await import('../src/data/enemies.js');
const { CHARMS, ARMOR, itemName, charmRankable, SHARD_NEED } = await import('../src/data/items.js');
const { WEAPONS } = await import('../src/data/weapons.js');
const { openText } = await import('../src/data/strings.js');
const { Walker } = await import('../src/player/walker.js');

let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log('  FAIL', msg); } };
const section = (t) => console.log('== ' + t);
const { POIS, POI_RULES: R, POI_BY_ID, VENTS, SIGNPOSTS, POI_PAD } = D;

// ---------------------------------------------------------------- 헤드리스 놀이
const flags = {}, toasts = [], cues = [], spawned = [], dismissed = [], ways = [], marks = [], log = [];
let level = 1, salt = 0, nextId = 1;
const freshState = (mode) => ({ mode, trust: {}, ledger: { clock: 7 }, ripen: 1, pois: {}, items: {}, flags, gear: { weapons: [], charms: [], owned: { armor: [], charms: [] }, shards: {} } });
const game = {
  scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 5000), physics, restore: restoreMask, events: new EventBus(), mode: 'play', time: 0,
  state: freshState('open'), interior: null, interactables: [],
  sky: { hours: 12, colors: { hemi: 0.2 }, uniforms: { uNight: { value: 0 } }, bindGame() {}, setInterior() {} },
  terrain: { setVisible() {} }, water: { setVisible() {}, addPool: () => null }, ui: { showBanner() {} }, audio: { sfx() {} },
  flag: (k) => flags[k], setFlag: (k, v = true) => { flags[k] = v; },
  addInteractable(it) { this.interactables.push(it); return it; }, removeInteractable() {}, sys: {},
};
game.scene.fog = new THREE.Fog(0x9a978d, 18, 175);
const player = game.player = new Walker(game.events);
player.game = game; player.abilities.cloak = true; player.wing.noColdCeiling = false;
player.pos.set(-300, 136, 330);
villagesSystem.init(game); game.sys.villages = villagesSystem;
natureSystem.init(game);
Object.assign(game.sys, {
  hud: { loot: (e) => toasts.push(e), cue: (t, o) => cues.push({ t, ...o }), setBoss() {}, setMarker: (id, m) => marks.push([id, m]) },
  progress: { level: () => level, tier: () => 1 },
  stats: { addEssence() {}, addSalt(n) { salt += n; } },
  items: {
    addCharmShard(id, n) { const G = game.state.gear; if (!charmRankable(id)) return { ok: false }; G.shards[id] = (G.shards[id] | 0) + n; return { ok: true, rank: 1, up: false, next: { have: 1, need: 3 } }; },
    addItem: () => true, giveWeapon: (id) => game.state.gear.weapons.push({ id }), giveArmor: (id) => game.state.gear.owned.armor.push(id), giveCharm: (id) => game.state.gear.owned.charms.push(id),
  },
  enemies: {
    spawn(kind, x, z, opts) { const e = { id: nextId++, kind, inUse: true, alive: true, hp: 10, hpMax: 10, poiseMax: 10, aggro: false, pos: new THREE.Vector3(x, height(x, z), z) }; spawned.push({ kind, x, z, opts, e }); return e; },
    dismiss(e) { e.alive = false; e.inUse = false; dismissed.push(e); }, despawn(e) { e.alive = false; e.inUse = false; }, alert() {},
  },
  screens: { map: { setWaypoint: (x, z) => ways.push([x, z]) } },
});
const cols = () => { const s = new Set(); for (const l of physics.static.values()) for (const c of l) s.add(c); return s; };
const worldCols = [...cols()];
S.init(game);
for (const k of ['poi:discover', 'poi:clear', 'poi:trial']) game.events.on(k, (p) => log.push({ k, ...p }));
const reset = (mode = 'open') => { game.state = freshState(mode); for (const k in flags) delete flags[k]; toasts.length = cues.length = spawned.length = dismissed.length = log.length = ways.length = 0; salt = 0; level = 1; S.onNewGame(game.state); };
const at = (x, z) => player.pos.set(x, height(x, z), z);
const kill = (rec) => { rec.e.alive = false; game.events.emit('enemy:dead', { enemy: rec.e }); rec.e.inUse = false; };
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- 표
section('장소 표: 생성기와 같은가 · 접사 · 야영지 구성');
{
  let same = true, out = '';
  try { out = execFileSync(process.execPath, [path.join(ROOT, 'tools/pois.gen.mjs'), '--verify'], { cwd: ROOT, encoding: 'utf8' }); } catch (e) { same = false; out = String(e.stdout || e); }
  ok(same, 'src/data/pois.js 는 tools/pois.seeds.mjs 에서 다시 만든 것과 같다\n' + out.split('\n').filter((l) => l.includes('FAIL')).join('\n'));
  for (const P of POIS) for (const [kind, af] of [P.elite, P.boss && [P.boss.kind, P.boss.affixes]].filter(Boolean)) {
    ok(!af.includes('leech'), `${P.id}: 지운 흡혈 접사가 없다`);
    ok(af.every((a, i) => AFFIXES[a] && affixAllowed(ENEMIES[kind], a, af.filter((_, j) => j !== i))), `${P.id}: ${kind}에 ${af.join('+')}를 달 수 있다`);
  }
  ok(POI_BY_ID.boss03.boss.affixes.join() === 'swift,sturdy' && POI_BY_ID.boss05.boss.affixes.join() === 'command,plate' && POI_BY_ID.boss06.boss.affixes.join() === 'plate,volatile', '숨은 우두머리 셋의 새 접사');
  // 토박이 절반 이상. 적에게서 얻는 경험치는 바꾸기 전 구성과 5% 안쪽(바꾸기 전 값을 그대로 적어 둔다).
  // 네 곳은 더 줄어도 된다: 한 대에 체력의 절반을 넘게 깎던 우두머리 사냥꾼을 무리의 하나로 내렸다(사냥꾼 경험치 360 → 192).
  // 닿는 공격의 25%를 맞고 물병 넷을 든 권장 레벨이 서른두 판에 쓰러진 횟수: camp04 19 → 0, camp06 19 → 2, camp11 29 → 4, camp12 29 → 8.
  const XP_TOL = { camp04: 0.3, camp06: 0.25, camp11: 0.3, camp12: 0.3 };
  ok(POIS.every((q) => q.type !== 'camp' || q.elite[0] !== 'hunter'), '야영지의 우두머리는 사냥꾼이 아니다');
  const OLD_XP = { camp01: 164, camp02: 125, camp03: 215, camp04: 515, camp05: 239, camp06: 525, camp07: 250, camp08: 212, camp09: 322, camp10: 326, camp11: 689, camp12: 831 };
  for (const P of POIS.filter((q) => q.type === 'camp')) {
    const own = (k) => D.NATIVE_KINDS[P.region].includes(k), all = P.foes.reduce((a, f) => a + f[1], 0), nat = P.foes.reduce((a, f) => a + (own(f[0]) ? f[1] : 0), 0);
    ok(nat / all >= 0.5 && (nat + (own(P.elite[0]) ? 1 : 0)) / (all + 1) >= 0.5, `${P.id}: 토박이 ${nat}/${all}`);
    for (const k of D.NATIVE_KINDS[P.region]) ok(ENEMIES[k] && (!ENEMIES[k].regions || ENEMIES[k].regions.includes(P.region)), `토박이 표: ${k}는 지역 ${P.region}에 산다`);
    let xp = eliteEssence(scaleStats(ENEMIES[P.elite[0]], P.region, 0, 1.25, 1, true).essence, P.elite[1].length);
    for (const [k, n] of P.foes) xp += n * scaleStats(ENEMIES[k], P.region, 0, 1, 1, true).essence;
    ok(Math.abs(xp / OLD_XP[P.id] - 1) <= (XP_TOL[P.id] ?? 0.05), `${P.id}: 적 경험치 ${OLD_XP[P.id]} → ${xp}`);
  }
}

// ---------------------------------------------------------------- 야영지 비용
section('야영지 비용: 고원의 두 야영지가 옛 구성보다 비싸지 않다');
{
  const C = JSON.parse(execFileSync(process.execPath, ['--import', path.join(ROOT, 'tools/_nocss.mjs'), fileURLToPath(import.meta.url), '--camps'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').pop());
  const pc = (v) => Math.round(v * 100) + '%';
  for (const [id, c] of Object.entries(C)) console.log(`  ${id}: 치우는 데 드는 체력(방어 없이) 옛 구성 ${pc(c.old.cost)} → ${pc(c.now.cost)}, 맞은 수 ${c.old.hits.toFixed(1)} → ${c.now.hits.toFixed(1)}`);
  ok(Object.values(C).every((c) => c.old.open === 0 && c.now.open === 0), '모든 싸움이 끝까지 간다');
  // 구성을 바꾸면 이 수가 ±5% 흔들린다. 지금 구성은 옛 구성의 76%쯤이다.
  ok(C.camp06.now.cost <= C.camp06.old.cost * 0.85, `서쪽 고원 야영지: 옛 구성의 ${pc(C.camp06.now.cost / C.camp06.old.cost)}`);
  ok(C.camp07.now.cost <= C.camp07.old.cost, `벼랑 위 야영지: 옛 구성의 ${pc(C.camp07.now.cost / C.camp07.old.cost)}`);
  // 비용(평균)만으로는 두 대에 쓰러지는 싸움이 안 보인다: 작황표 사냥꾼이 우두머리일 때 camp06은 평균이 지금과 같은데도 서른두 판에 스물여덟 번 쓰러졌다.
  for (const [id, c] of Object.entries(C)) ok(c.now.dies <= 4, `${id}: 물병 넷을 든 레벨 9가 서른두 판에 ${c.now.dies}번 쓰러진다(옛 구성 ${c.old.dies}번)`);
}

// ---------------------------------------------------------------- 빛기둥
section('빛기둥: 색은 난이도, 모르는 곳은 가까이에서만');
{
  const T = (l, lv) => D.beamTier(l, lv);
  ok(T(16, 1) === 2 && T(6, 1) === 2 && T(5, 1) === 1 && T(3, 1) === 1 && T(2, 1) === 0 && T(1, 9) === 0, '차이 1 이하 제 색, 2~4 호박색, 5 이상 붉은색');
  reset();
  const near = (id, d) => { const P = POI_BY_ID[id]; player.pos.set(P.x + d, 200, P.z); S._refreshBeams(false); return POIS.indexOf(P); };
  const col = (i) => { const c = new THREE.Color(); S.beams.getColorAt(i, c); return c; };
  const same = (a, b) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 1e-3;
  const RED = new THREE.Color(D.BEAM_TINT[2]), AMBER = new THREE.Color(D.BEAM_TINT[1]);
  for (const id of ['vista10', 'vista11']) {
    level = 1; let i = near(id, 300);
    ok(S._beamA.array[i] > 0.9 && same(col(i), RED), `${id}: 레벨 1에게 300 m 밖에서도 붉게 보인다`);
    level = 16; i = near(id, 300);
    ok(same(col(i), S._beamCol[i]), `${id}: 레벨 16에게는 제 색`);
    level = 13; i = near(id, 300);
    ok(same(col(i), AMBER), `${id}: 레벨 13에게는 호박색`);
  }
  // 세 색은 눈으로 갈린다: 어느 종류의 제 색도 호박색·붉은색과 헷갈리지 않는다(Lab 거리)
  const lab = (c) => { const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), x = f((0.4124 * c.r + 0.3576 * c.g + 0.1805 * c.b) / 0.9505), y = f(0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b), z = f((0.0193 * c.r + 0.1192 * c.g + 0.9505 * c.b) / 1.089); return new THREE.Vector3(116 * y - 16, 500 * (x - y), 200 * (y - z)); };
  const apart = (x, y) => lab(x).distanceTo(lab(y));
  ok(apart(RED, AMBER) > 60, `호박색과 붉은색 ${apart(RED, AMBER).toFixed(0)}`);
  for (const t of Object.keys(D.POI_TYPES)) { const c = S._beamCol[POIS.findIndex((P) => P.type === t)], m = Math.min(apart(c, AMBER), apart(c, RED)); ok(m > 60, `${t}: 제 색이 호박색·붉은색과 갈린다 (${m.toFixed(0)})`); }
  level = 1;
  const a = (id, d) => S._beamA.array[near(id, d)], half = (v) => v > 0.05 && v < 0.6;
  ok(a('camp01', 200) === 0 && half(a('camp01', 100)), '모르는 야영지: 200 m 밖에서는 없고 100 m에서는 흐리게');
  ok(a('vista01', 440) > 0 && a('vista01', 470) === 0, '전망 지점: 460 m까지');
  S._w('camp01').d = 1;
  ok(a('camp01', 200) === 1, '발견한 야영지: 200 m에서 또렷하게');
  Object.assign(S._w('camp01'), { c: 1, o: 1, r: 0 });
  ok(a('camp01', 200) === 0, '끝낸 야영지: 없다');
  S._w('camp01').r = R.campRearmRests;
  ok(Math.abs(a('camp01', 200) - 0.6) < 0.01, '다시 모인 야영지: 0.6배');
  // 바뀐 것이 없으면 아무것도 올리지 않는다
  const v = () => [S.beams.instanceColor.version, S.beams.instanceMatrix.version, S._beamA.version].join();
  S._refreshBeams(false); const v0 = v();
  for (let i = 0; i < 20; i++) S._refreshBeams(false);
  ok(v() === v0, '바뀐 것이 없으면 색·행렬·짙기를 다시 올리지 않는다');
  const c0 = S.beams.instanceColor.version;
  player.pos.x += 40; S._refreshBeams(false); S._refreshBeams(true);
  ok(S.beams.instanceColor.version === c0, '걸어도 색 단계가 그대로면 색을 올리지 않는다');
  level = 9; S._refreshBeams(false);
  ok(S.beams.instanceColor.version > c0, '레벨이 오르면 색을 고친다');
  ok(S.drawCalls() <= 12, `그리기 ${S.drawCalls()}회 ≤ 12`);
  { const twice = []; let n = 0; S.beams.parent.traverse((o) => { if (!/^poi-/.test(o.name)) return; n++; const m = o.material; if (m?.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) twice.push(o.name); }); // three 는 반투명 양면을 두 번 그린다
    ok(n >= 11 && !twice.length, `그리기 횟수와 실제가 같다(두 번 그리는 것 없음: ${twice.join(', ')})`); }
}

// ---------------------------------------------------------------- 보상 안내·확정 조각
section('보상 안내: 말한 것을 그대로 준다 · 첫 소탕과 첫 통과의 확정 조각');
{
  const TIERS = ['common', 'rare', 'epic', 'legend'];
  for (const P of POIS) {
    reset();
    let I = S.rewardInfo(P.id);
    ok(I && I.text && TIERS.includes(I.tier) && I.first === true, `${P.id}: 모르는 곳도 무엇을 주는지 말한다 (${I?.text})`);
    const names = [WEAPONS[P.reward.weapon]?.name, ARMOR[P.reward.armor]?.name, CHARMS[P.reward.charm]?.name, ...(P.reward.items || []).map(([k]) => itemName(k))].filter(Boolean).map(openText); // 화면 낱말
    if (P.reward.weapon || P.reward.armor) ok(I.tier === 'epic' && /장비/.test(I.text) && !names.some((n) => I.text.includes(n)), `${P.id}: 발견하기 전에는 이름을 말하지 않는다`);
    S._w(P.id).d = 1;
    I = S.rewardInfo(P.id);
    ok(names.every((n) => I.text.includes(n)), `${P.id}: 발견하면 이름까지 말한다 (${I.text})`);
    ok(openText(I.text) === I.text, `${P.id}: 이야기 모드의 낱말이 섞이지 않는다 (${I.text})`);
    // 끝낸다: 야영지는 소탕 뒤 상자, 나머지는 그대로
    toasts.length = 0;
    if (P.type === 'vista') S._lookOut(P);
    else if (P.type === 'camp' || P.guard) { S._clear(P); S._openChest(P); } else if (P.type === 'boss' || P.type === 'shrine') S._clear(P); else S._openChest(P);
    const said = openText(toasts.map((t) => `${t.text} ${t.sub || ''}`).join(' / ')); // hud.loot 이 같은 규칙으로 바꾼다
    ok(names.every((n) => said.includes(n)), `${P.id}: 준 것을 알림이 모두 말한다 (${said})`);
    const G = game.state.gear, shards = Object.values(G.shards).reduce((s, n) => s + n, 0), sure = P.type === 'camp' || P.type === 'shrine';
    ok(shards === (sure ? 1 : 0), `${P.id}: 확정 조각 ${shards}`);
    if (sure) {
      ok(/부적 조각/.test(I.text) && I.tier !== 'common' && toasts[0].sub.includes('부적 조각'), `${P.id}: 첫 소탕 알림이 부적 조각을 말한다 (${toasts[0].sub})`);
      const id = Object.keys(G.shards)[0]; ok(charmRankable(id), `${P.id}: 단계가 있는 부적의 조각 (${id})`);
      S._w(P.id).r = 9; const before = shards; S._clear(P);
      ok(Object.values(G.shards).reduce((s, n) => s + n, 0) === before, `${P.id}: 다시 소탕하면 확정 조각은 없다`);
      // 채울 부적이 하나도 없으면 같은 값의 은화
      reset();
      for (const id2 of Object.keys(CHARMS)) game.state.gear.shards[id2] = SHARD_NEED[0] + SHARD_NEED[1];
      S._clear(P);
      ok(salt === D.poiPayout(P, 1, true).coin + R.shardCoin && R.shardCoin > 0, `${P.id}: 조각이 들어갈 곳이 없으면 은화 +${R.shardCoin} (${salt})`);
    }
    if (P.type !== 'shrine' && P.type !== 'boss' && !(sure)) ok(S.rewardInfo(P.id).first === false, `${P.id}: 끝낸 뒤에는 첫 보상이 없다고 말한다`);
  }
  // 상자·제단의 안내 글에 보상이 들어 있다
  reset(); game.physics.interior = false;
  const labels = game.interactables.filter((it) => { try { return it.enabled(); } catch (_) { return false; } }).map((it) => (typeof it.label === 'function' ? it.label() : it.label));
  ok(labels.some((l) => /상자를 연다 · /.test(l)) && labels.some((l) => /시험을 시작한다 · .*부적 조각/.test(l)) && labels.some((l) => /둘러본다 · /.test(l)), '안내 글이 보상을 말한다');
  ok(!labels.some((l) => /undefined|NaN|null/.test(l)), '안내 글에 빈 값이 없다');
}

// ---------------------------------------------------------------- 전망 지점
section('전망 지점: 알림 한 줄 · 이동 자리');
{
  reset();
  ok(S.travelPoints().length === 0, '처음에는 이동 자리가 없다');
  const V = POI_BY_ID.vista10, inR = POIS.filter((P) => P !== V && Math.hypot(P.x - V.x, P.z - V.z) <= R.vistaRevealR);
  at(V.x + 40, V.z); S._scan(game);
  // 40 m 안에 다른 장소가 있을 수도 있으니 전망 지점의 알림만 센다
  const hub = toasts.filter((t) => t.sub?.includes('전망 지점'));
  ok(hub.length === 1 && hub[0].sub.includes(`${inR.length}곳`) && toasts.length <= 1 + POIS.filter((P) => P !== V && Math.hypot(P.x - V.x - 40, P.z - V.z) < R.discoverR).length, `전망 지점에 닿으면 알림 한 줄 (${toasts.map((t) => t.sub).join(' / ')})`);
  ok(inR.every((P) => S.state(P.id).d), `${R.vistaRevealR} m 안 ${inR.length}곳이 지도에 오른다`);
  ok(S.travelPoints().map((p) => p.id).join() === 'vista10', '이동 자리는 직접 간 전망 지점뿐');
  const tp = S.travelPoints()[0];
  ok(tp.name === V.name && Math.hypot(tp.x - V.x, tp.z - V.z) < 6 && Number.isFinite(height(tp.x, tp.z)), 'travelPoints: {id, name, x, z}');
  const seen = POIS.find((P) => P.type === 'vista' && P !== V && inR.includes(P));
  ok(seen && S.state(seen.id).d && S.state(seen.id).f, '멀리서 본 전망 지점은 지도에만 오른다');
  toasts.length = 0; at(seen.x, seen.z); S._scan(game);
  ok(toasts.some((t) => t.text === seen.name) && S.travelPoints().some((p) => p.id === seen.id), '그곳에 직접 가면 그때 이동 자리가 된다');
  toasts.length = 0; S._scan(game);
  ok(toasts.length === 0, '같은 알림을 되풀이하지 않는다');
  ok(!S.state(V.id).c, '둘러보기(완료)는 따로 남아 있다');
  S._lookOut(V);
  ok(S.state(V.id).c && S.travelPoints().length === 2, '둘러봐도 이동 자리는 그대로');
  // 예전 기록: 발견했다는 표시만 있는 전망 지점은 그대로 이동 자리다
  const old = freshState('open'); old.pois = { vista03: { d: 1 }, camp01: { d: 1, c: 1, r: 1 } }; game.state = old; S.onLoad(old);
  ok(S.travelPoints().map((p) => p.id).join() === 'vista03', '예전 기록도 읽힌다');
  // 자리가 안전한가: 물 밖이고 평평하다
  for (const P of POIS.filter((q) => q.type === 'vista')) ok(height(P.x, P.z) > 1 && normal(P.x, P.z, 1.5).y > 0.9, `${P.id}: 이동 자리가 평평하다`);
}

// ---------------------------------------------------------------- 우두머리 서명
section('숨은 우두머리: signature');
{
  reset();
  for (const P of POIS.filter((q) => q.type === 'boss')) {
    spawned.length = 0; at(P.x, P.z);
    const G = S._spawnGroup(P);
    ok(G && spawned.filter((s) => s.opts.signature === P.id).length === 1 && spawned.find((s) => s.opts.signature)?.kind === P.boss.kind, `${P.id}: 우두머리에게만 서명을 넘긴다`);
    S._dropGroup(G, true);
  }
  // 야영지: 들판의 적이 그 종류의 자리를 거의 다 차지했어도(한 자리만 남았다) 정예는 반드시 나온다
  const E = game.sys.enemies, spawn = E.spawn;
  for (const P of POIS.filter((q) => q.type === 'camp')) {
    spawned.length = 0; at(P.x, P.z); let left = 1;
    E.spawn = function (kind, ...a) { if (kind === P.elite[0] && left-- <= 0) return null; return spawn.call(this, kind, ...a); };
    const G = S._spawnGroup(P); E.spawn = spawn;
    ok(G && spawned.filter((s) => s.opts.leader && s.kind === P.elite[0] && s.opts.affixes === P.elite[1]).length === 1, `${P.id}: 자리가 모자라도 정예가 선다`);
    if (G) S._dropGroup(G, true);
  }
}

// ---------------------------------------------------------------- 크기
section('크기와 색조: 막는 덩어리·상호작용 거리·빛기둥이 함께 자란다');
{
  reset();
  const byType = {}, m = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  for (const P of POIS) {
    const k = D.poiScale(P), list = POIS.filter((o) => o.type === P.type);
    ok(k >= 0.85 && k <= 1.2, `${P.id}: 크기 ${k}`);
    (byType[P.type] || (byType[P.type] = new Set())).add(k);
    S.meshes[P.type].getMatrixAt(list.indexOf(P), m); m.decompose(v, q, s);
    ok(Math.abs(s.x - k) < 1e-3 && Math.abs(s.y - k) < 1e-3, `${P.id}: 그림의 크기`);
    // 빛기둥 발치: 그 자리 구조물의 꼭대기 바로 위(크기와 방향이 어긋나면 허공이나 돌 속에 선다)
    { const B = S._beamPos[POIS.indexOf(P)], g = S.meshes[P.type].geometry.attributes.position; let top = -Infinity; for (let i = 0; i < g.count; i++) { const w = new THREE.Vector3().fromBufferAttribute(g, i).applyMatrix4(m); if (Math.hypot(w.x - B.x, w.z - B.z) < 1.3 * k) top = Math.max(top, w.y); } ok(Math.abs(B.y - top) < 1.8 * k, `${P.id}: 빛기둥 발치 ${(B.y - top).toFixed(1)} m`); }
    // 기둥·벽 콜라이더: 그림과 같은 배율로 옮기고 키운다
    for (const c of S._cols.filter((o) => o.poi === P.id)) { const d = Math.hypot(c.x - P.x, c.z - P.z) / k, w = Math.hypot(d, 0); ok(w < POI_PAD[P.type] + 1 && c.r / k < 1.75, `${P.id}: 콜라이더가 터 안에 있다`); }
    const it = game.interactables.find((o) => o.pos.distanceTo && Math.hypot(o.pos.x - P.x, o.pos.z - P.z) < 6 && o.radius >= 2.4);
    ok(P.type === 'boss' || it, `${P.id}: 손이 닿는 자리가 있다`);
    // 손이 닿는 자리까지 콜라이더에 막히지 않는다: 어느 쪽에서든 반지름 안에 설 자리가 있다
    if (it) { let free = 0; for (let a = 0; a < 24; a++) { const x = it.pos.x + Math.sin(a / 24 * TAU) * it.radius * 0.8, z = it.pos.z + Math.cos(a / 24 * TAU) * it.radius * 0.8; if (!S._cols.some((c) => c.poi === P.id && Math.hypot(c.x - x, c.z - z) < c.r + 0.35)) free++; } ok(free >= 8, `${P.id}: 설 자리 ${free} / 24`); }
  }
  for (const [t, set] of Object.entries(byType)) ok(set.size >= 4 || POIS.filter((P) => P.type === t).length < 5, `${t}: 크기가 여러 가지다 (${set.size})`);
  const c1 = new THREE.Color(), c2 = new THREE.Color(), camps = POIS.filter((P) => P.type === 'camp');
  S.meshes.camp.getColorAt(camps.findIndex((P) => P.region === 1), c1); S.meshes.camp.getColorAt(camps.findIndex((P) => P.region === 3), c2);
  ok(Math.abs(c1.r - c2.r) + Math.abs(c1.g - c2.g) + Math.abs(c1.b - c2.b) > 0.1, '지역마다 색조가 다르다');
}

// ---------------------------------------------------------------- 이정표
section('이정표: 가리키는 곳을 지도에 찍는다');
{
  reset();
  for (const G of SIGNPOSTS) {
    ok(Number.isFinite(G.tx) && Number.isFinite(G.tz) && height(G.tx, G.tz) > 0.5 && Math.hypot(G.tx - G.x, G.tz - G.z) > 60, `${G.road} → ${G.to}: 자리 (${G.tx}, ${G.tz})`);
    const vil = Object.values(VILLAGE_DEFS).find((d) => d.name === G.to);
    if (vil) ok(G.tx === vil.center[0] && G.tz === vil.center[1], `${G.to}: 마을 한가운데`);
    const it = game.interactables.find((o) => o.pos.x === G.x && o.pos.z === G.z);
    ways.length = 0; it.onInteract(game);
    ok(ways.length === 1 && ways[0][0] === G.tx && ways[0][1] === G.tz, `${G.road} → ${G.to}: 지도에 찍힌다`);
  }
  const map = game.sys.screens.map; game.sys.screens.map = null; cues.length = 0;
  const it = game.interactables.find((o) => o.pos.x === SIGNPOSTS[0].x); it.onInteract(game);
  ok(cues.length === 1 && !cues[0].t.includes('지도') && !it.label().includes('지도'), '지도가 없으면 거리만 말한다');
  game.sys.screens.map = map;
}

// ---------------------------------------------------------------- 솟는 바람
section('솟는 바람: 자리 규칙');
{
  reset();
  const WAY = VENTS.filter((V) => !V.exit), EXIT = VENTS.filter((V) => V.exit);
  ok(WAY.length >= 10 && WAY.length <= 14, `바람 ${WAY.length}개`);
  for (let r = 0; r < 6; r++) ok(WAY.filter((V) => V.region === r).length === 2, `지역 ${r}: 둘`);
  ok(EXIT.length > 0 && EXIT.length <= 32 && VENTS.every((V, i) => V.id === `vent${String(i + 1).padStart(2, '0')}` && (V.exit === true) === (i >= WAY.length)), `골짜기에서 나오는 바람 ${EXIT.length}개는 늘 뒤에 붙는다(번호가 밀리지 않는다)`);
  ok(S.updrafts.drawCalls() === 1 && S.updrafts.mesh.count === VENTS.length, '몇 개든 그리기 1회');
  for (const V of VENTS) {
    const y = height(V.x, V.z);
    ok(Math.abs(y - V.y) < 0.6 && y > 1.5 && y + V.h < 420, `${V.id}: 꼭대기 ${(y + V.h).toFixed(0)} m`);
    ok(V.r >= 10 && V.r <= 14 && V.s >= 11 && V.s <= 13, `${V.id}: 반지름 ${V.r}, 세기 ${V.s}`);
    ok((Math.hypot(V.x, V.z) < 215 ? 5 : regionAt(V.x, V.z)) === V.region, `${V.id}: 지역 ${V.region}`);
    ok(Object.values(LM.ARENAS).every((a) => Math.hypot(a.x - V.x, a.z - V.z) > a.r + V.r), `${V.id}: 아레나 밖`);
    ok(Object.values(VILLAGE_DEFS).every((d) => Math.hypot(d.center[0] - V.x, d.center[1] - V.z) > d.radius + V.r), `${V.id}: 마을 밖`);
    ok(LM.REST_SITES.every((s) => Math.hypot(s.x - V.x, s.z - V.z) >= 25), `${V.id}: 쉼터에서 25 m 밖`);
    ok(roadDist(V.x, V.z) > V.r, `${V.id}: 길 위가 아니다`);
    // 기둥 안에 벽이 없다(마을·자연물·장소의 실제 콜라이더)
    const hit = [...cols()].filter((c) => { const rr = c.type === 'cyl' ? c.r : Math.min(c.hx, c.hz), top = c.type === 'cyl' ? c.y1 : c.y + c.hy; return Math.hypot(c.x - V.x, c.z - V.z) < rr + V.r * 0.6 && top > y + 2.5; });
    ok(hit.length === 0, `${V.id}: 기둥 안에 막는 것이 없다 (${hit.length})`);
  }
  ok(physics.updrafts.filter((u) => u.tag === 'vent').length === VENTS.length, '물리에 기둥이 들어 있다');
  const V = VENTS[0];
  ok(physics.updraftAt(V.x, V.y + 30, V.z) > 10, '자유 탐험: 힘이 있다');
  game.interior = { kind: 'abyss' }; ok(physics.updraftAt(V.x, V.y + 30, V.z) === 0, '실내: 힘이 없다'); game.interior = null;
  // 이야기 모드: 바람도 빛기둥도 없다
  reset('story');
  ok(physics.updrafts.every((u) => u.tag !== 'vent') && physics.updraftAt(V.x, V.y + 30, V.z) === 0 && !S.beams.visible && !S.updrafts.mesh.visible && !S.marks.visible, '이야기 모드: 바람과 빛기둥이 없다');
  at(V.x, V.z); cues.length = 0; S.update(0.5, game);
  ok(cues.length === 0 && Object.keys(game.state.pois).length === 0, '이야기 모드: 안내도 발견도 없다');
  reset();
  at(V.x, V.z); S.update(0.5, game); S.update(0.5, game);
  ok(cues.filter((c) => /솟는 바람/.test(c.t)).length === 1 && !/[A-Z]|Space/.test(cues.find((c) => /솟는 바람/.test(c.t)).t), '처음 만나면 타는 법을 한 번 알려 준다(키 이름은 적지 않는다)');
  reset(); at(V.x, V.z); S.update(0.1, game);
  ok(cues.filter((c) => /솟는 바람/.test(c.t)).length === 1, '새 놀이를 시작하면 곧바로 다시 알려 준다');
}

// ---- 실제 Walker 로 탄다
const DT = 1 / 120;
const wrap = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
/** 땅에서 뛰어 활공한다. steer(p) → move.x. stop(p, t) 가 참이면 끝. */
function fly(p, steer, stop, max = 90, tick = null, press = 0.2, run = false) {
  let t = 0, launched = false;
  for (; t < max; t += DT) {
    const I = p.input; I.move.x = 0; I.move.y = 0; I.jumpPressed = false; I.sprint = false;
    if (run && t < 0.4) I.move.y = 1;
    if (p.state === 'idle' || p.state === 'move') { if (launched && t > 1.5) break; if (t > (run ? 0.3 : 0.1) && !launched) { I.jumpPressed = true; launched = true; } }
    if (p.state === 'air' && p.airTime > press) I.jumpPressed = true;
    if (p.state === 'glide') I.move.x = steer(p, t);
    p.step(DT); S.fixed(DT, game);
    tick?.(DT);
    if (stop(p, t)) break;
  }
  return t;
}
const mkWalker = (x, z) => {
  const p = game.player;
  p.teleport(x, physics.groundAt(x, z, 999).y, z, 0); p.vel.set(0, 0, 0); p.setState('idle'); p.stamina = 100; p.wing.bank = 0; p.wing.pitch = 0;
  return p;
};
/** 목표를 향해 도는 조종(오른쪽 = +1 이 yaw 를 줄인다). */
const toward = (p, x, z) => { const e = wrap(Math.atan2(x - p.pos.x, z - p.pos.z) - Math.atan2(p.vel.x, p.vel.z)); return Math.max(-1, Math.min(1, -e * 2.2)); };
section('솟는 바람: 땅에서 꼭대기까지, 그리고 내려앉기까지');
{
  reset();
  const times = [], tries = [0, 0, 0];
  for (const V of VENTS) {
    const y0 = height(V.x, V.z);
    for (const key of [1, -1]) {
      let top = 0, t = 0, n = 0;
      // 골짜기의 좁은 틈에서는 벽을 스쳐 다시 내려설 수 있다. 다른 쪽을 보고 뛰어 세 번 안에는 오른다
      do { top = 0; const p = mkWalker(V.x, V.z); p.yaw = p.input.camYaw = n * 2.1; t = fly(p, () => key, (w) => { top = Math.max(top, w.pos.y - y0); return top >= V.h - 12; }, 60); } while (++n < (V.exit ? 3 : 1) && top < V.h - 12);
      ok(top >= V.h - 12, `${V.id}: ${key > 0 ? '오른쪽' : '왼쪽'}으로 돌며 ${V.h} m 가운데 ${top.toFixed(0)} m (${t.toFixed(0)}초, ${n}번째)`);
      tries[n - 1]++;
      times.push(t);
    }
  }
  // 활공을 펴는 때가 늦어도(떨어지는 중이어도), 달리다 뛰어도 떠오른다
  for (const V of [VENTS[0], VENTS[9]]) for (const press of [0.2, 0.5, 0.85]) for (const run of [false, true]) for (const off of [0, 4]) {
    const p = mkWalker(V.x + off, V.z), y0 = height(V.x, V.z); p.input.camYaw = -1.2;
    let top = 0;
    fly(p, () => 1, (w) => { top = Math.max(top, w.pos.y - y0); return top >= V.h - 14; }, 45, null, press, run);
    ok(top >= V.h - 14, `${V.id}: ${run ? '달리다' : '서서'} 뛰고 ${press}초 뒤에 펴도 떠오른다 (${off} m 비켜서, ${top.toFixed(0)} m)`);
  }
  // 활공하지 않고 떨어져도 다치지 않는다
  { const V = VENTS[0], p = mkWalker(V.x, V.z), hp = p.hp; let hi = 0; fly(p, () => 0, (w) => { hi = Math.max(hi, w.pos.y - height(V.x, V.z)); return false; }, 4, null, 99); ok(hi > 2 && hi < 4 && p.hp === hp && p.state !== 'hitstun', `기둥 안의 뜀은 ${hi.toFixed(1)} m, 내려앉아도 다치지 않는다`); }
  // 어느 쪽으로 달리다 뛰든(비탈 아래로도) 날개를 펴지 않은 뜀은 다치지 않는다. 더 높이 뜬 만큼 그냥 뛸 때보다 멀리 떨어지기 때문이다. 20 m가 넘는 벼랑은 그대로다.
  { let hurt = 0, hops = 0, deep = 0, low = 0;
    for (const V of VENTS) for (const off of [0, 5]) for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU, p = mkWalker(V.x + Math.sin(a + 1) * off, V.z + Math.cos(a + 1) * off); p.hp = p.hpMax; p.input.camYaw = a;
      let y0 = null, y1 = 0;
      for (let t = 0; t < 6; t += DT) {
        p.input.move.x = 0; p.input.move.y = 1; p.input.sprint = true; p.input.jumpPressed = false;
        if (t > 0.3 && y0 === null && (p.state === 'idle' || p.state === 'move')) { p.input.jumpPressed = true; y0 = p.pos.y; }
        p.step(DT); S.fixed(DT, game); y1 = p.pos.y;
        if (y0 !== null && t > 0.6 && p.state !== 'air') break;
      }
      p.input.sprint = false;
      if (y0 - y1 > 19) { deep++; continue; }
      hops++; low = Math.max(low, y0 - y1); if (p.hp < p.hpMax) hurt++;
    }
    ok(hops > 150 && low > 6 && hurt === 0, `바람을 타고 뛴 뒤 그대로 내려서도 다치지 않는다 (${hops}번 가운데 ${hurt}번, 가장 낮은 곳 ${low.toFixed(0)} m 아래, 벼랑 ${deep}번)`);
    // 벼랑에서까지 봐주지는 않고, 내리찍기는 늦추지 않는다
    mkWalker(VENTS[0].x, VENTS[0].z); player.input.move.y = 0; for (let i = 0; i < 60; i++) player.step(DT); // 앞의 벼랑에서 미끄러지던 것을 가라앉힌다
    const V = VENTS[0], p = mkWalker(V.x, V.z), hop = () => { p.teleport(V.x, V.y, V.z); p.input.jumpPressed = true; p.step(DT); p.input.jumpPressed = false; p.vel.y = -20; };
    hop(); S.fixed(DT, game); ok(p.state === 'air' && p.vel.y > -14, '바람을 타고 뛰면 떨어지는 속도가 줄어든다');
    hop(); p.pos.y = V.y - 25; S.fixed(DT, game); ok(p.vel.y === -20, '20 m 아래로는 그냥 떨어진다');
    hop(); p.plunge = {}; S.fixed(DT, game); ok(p.vel.y === -20, '내리찍기는 늦추지 않는다'); p.plunge = null;
    p.teleport(V.x + 60, height(V.x + 60, V.z), V.z); p.input.jumpPressed = true; p.step(DT); p.input.jumpPressed = false; p.vel.y = -20; S.fixed(DT, game); ok(p.vel.y === -20, '바람 밖에서 뛴 것은 그대로다'); }
  // 활공을 모르는 채 바람에서 뛴 사람: 떨어짐은 바람이 솟는 땅에서부터 잰다. 그 땅이나 더 높은 곳에 내려서면 0, 아무리 깊은 벼랑이라도 이 떨어짐 하나로는 죽지 않는다.
  // (고리 바로 밖이나 아래쪽에서 뛰면 솟구치지 않아, 비탈로 4 m만 내려서도 다치던 것까지 함께 본다)
  { let hops = 0, dead = 0, level = 0, levelHurt = 0, soft = 0, softHurt = 0, deep = 0, off20 = 0, worst = 0;
    const hop = (V, off, a, gait, hp) => {
      const b = a * 3 + off, p = mkWalker(V.x + Math.sin(b) * off, V.z + Math.cos(b) * off); p.hp = hp; p.input.camYaw = a;
      let up = false, y1 = p.pos.y, ring = false;
      for (let t = 0; t < 14; t += DT) {
        p.input.move.x = 0; p.input.move.y = gait ? 1 : 0; p.input.sprint = gait === 2; p.input.jumpPressed = false;
        if (t > 0.3 && !up && (p.state === 'idle' || p.state === 'move')) { p.input.jumpPressed = up = true; ring = Math.hypot(p.pos.x - V.x, p.pos.z - V.z) <= V.r + 3; }
        p.step(DT); S.fixed(DT, game); y1 = p.pos.y;
        if (up && t > 0.6 && p.state !== 'air') break;
      }
      p.input.sprint = false; p.input.move.y = 0;
      const r = { lost: hp - p.hp, dead: p.state === 'dead', below: V.y - y1, ring };
      if (r.dead) p.revive(V.x, V.y, V.z);
      return r;
    };
    for (const V of VENTS) for (const off of [0, 4, 9]) for (let i = 0; i < 8; i++) for (const gait of [0, 1, 2]) {
      const r = hop(V, off, i / 8 * TAU, gait, player.hpMax); if (!r.ring) continue;
      hops++; if (r.dead) dead++;
      if (r.below <= 0.5) { level++; if (r.lost > 0) levelHurt++; } else if (r.below <= 20) { soft++; if (r.lost > 0) softHurt++; } else { deep++; worst = Math.max(worst, r.lost); if (r.below < 30) off20 = Math.max(off20, r.lost); }
    }
    ok(hops >= 200 && dead === 0, `활공 없이 바람에서 ${hops}번 뛰어 ${dead}번 죽었다`);
    ok(level >= 60 && levelHurt === 0, `바람이 솟는 땅과 같거나 높은 곳에 내려선 ${level}번 가운데 다친 것 ${levelHurt}번`);
    ok(soft >= 60 && softHurt === 0, `20 m 안쪽 아래에 내려선 ${soft}번 가운데 다친 것 ${softHurt}번`);
    ok(deep >= 5 && worst > 30 && worst < player.hpMax, `더 깊은 벼랑 ${deep}번: 다치기는 한다(가장 큰 피해 ${worst.toFixed(0)}, 30 m 안쪽 ${off20.toFixed(0)})`);
    // 체력이 얼마 없어도, 낙하 피해를 두 배로 받는 저주가 있어도 이 떨어짐 하나로는 죽지 않는다
    const V12 = VENTS.find((v) => v.id === 'vent12'), stats = game.sys.stats;
    for (const [hp, mul] of [[100, 1], [30, 1], [2, 1], [100, 2], [20, 2]]) { game.sys.stats = { ...stats, derived: { hpMax: 100, fallDmgMul: mul } }; const r = hop(V12, 0, Math.PI * 7 / 4, 2, hp); ok(r.below > 40 && !r.dead && (r.lost > 0 || hp < 5), `벼랑 ${r.below.toFixed(0)} m, 체력 ${hp}, 낙하 피해 ×${mul}: ${r.lost.toFixed(1)} 잃고 산다`); }
    game.sys.stats = stats;
    // 기둥 안에서 날개를 접으면 바람이 솟는 땅에서부터 잰다. 기둥 밖에서 접으면 보통 떨어짐이다
    const V = VENTS[0], fold = (dx, h) => { const p = mkWalker(V.x + dx, V.z); p.hp = p.hpMax; p.teleport(V.x + dx, height(V.x + dx, V.z) + h, V.z, 0); p.setState('air'); S.fixed(DT, game); p.startGlide(); S.fixed(DT, game); p.setState('air'); p.vel.set(0, 0, 0); for (let t = 0; t < 9 && p.state === 'air'; t += DT) { p.step(DT); S.fixed(DT, game); } const r = { lost: p.hpMax - p.hp, dead: p.state === 'dead' }; if (r.dead) p.revive(V.x, V.y, V.z); return r; };
    { const p = fold(0, 60), q = fold(40, 60); ok(p.lost === 0 && q.dead, `기둥 안 60 m에서 날개를 접으면 피해 ${p.lost}, 기둥 밖에서는 죽는다`); }
    // 깊이 떨어지다 내리찍어도 마찬가지. 내리찍기의 속도는 그대로다
    { const p = mkWalker(V.x, V.z); p.input.jumpPressed = true; p.step(DT); p.input.jumpPressed = false; S.fixed(DT, game); p.pos.y = V.y - 30; p.vel.y = -22; S.fixed(DT, game); const f = { fall0: 22 }; p.plunge = f; p.vel.y = -24; S.fixed(DT, game); ok(f.fall0 <= 14 && p.vel.y === -24, '바람에서 떨어지다 내리찍어도 낙하 피해가 없다'); p.plunge = null; }
    { const p = mkWalker(V.x + 60, V.z); p.setState('air'); S.fixed(DT, game); const f = { fall0: 22 }; p.plunge = f; S.fixed(DT, game); ok(f.fall0 === 22, '바람 밖의 내리찍기 규칙은 그대로다'); p.plunge = null; }
    mkWalker(V.x, V.z); player.hp = player.hpMax; S.fixed(DT, game); }
  // 도움 설정(assist)은 바람 반지름을 1.5배로 한다: 이 기둥까지 늘리면 가운데로 끌려 붙잡힌다
  { physics.updraftRadiusMul = 1.5; const old = game.player.assist; game.player.assist = { autoLevelMul: 2, stallMinus: 2, aimCone: 10 };
    let slow = 0;
    for (const V of [VENTS[0], VENTS[4]]) for (let i = 0; i < 8; i++) {
      const p = mkWalker(V.x, V.z), tx = V.x + Math.sin(i / 8 * TAU) * 600, tz = V.z + Math.cos(i / 8 * TAU) * 600, y0 = height(V.x, V.z);
      let up = -1, out = 99;
      fly(p, (w, t) => { if (up < 0 && w.pos.y - y0 > V.h - 14) up = t; return up < 0 ? 1 : toward(w, tx, tz); }, (w, t) => { if (up >= 0 && Math.hypot(w.pos.x - V.x, w.pos.z - V.z) > V.r + 2) { out = t - up; return true; } return up >= 0 && t - up > 20; }, 80);
      slow = Math.max(slow, out);
    }
    ok(slow <= 8, `도움 설정에서도 기둥에 붙잡히지 않는다 (${slow.toFixed(1)}초)`);
    physics.updraftRadiusMul = 1; game.player.assist = old; }
  // 활공하던 중에 저장된 기록을 불러와도 떨어져 죽지 않는다
  { const V = VENTS[0], p = game.player, safe = [V.x + 30, height(V.x + 30, V.z), V.z], from = (x, y, z, mode = 'open') => { game.state.mode = mode; p.teleport(x, y, z); p.safe.set(...safe); S.onLoad(game.state); };
    from(V.x, V.y + 90, V.z); ok(Math.abs(p.pos.y - height(V.x, V.z)) < 1 && p.safe.x === safe[0], '공중에서 저장된 기록: 아래 땅에서 깨어난다');
    let wx = V.x, wz = V.z; for (let r = 40; r < 900 && height(wx, wz) > -3; r += 20) for (let k = 0; k < 16 && height(wx, wz) > -3; k++) { wx = V.x + Math.sin(k / 16 * 6.283) * r; wz = V.z + Math.cos(k / 16 * 6.283) * r; }
    ok(height(wx, wz) < -3, '물 위 자리를 찾는다');
    from(wx, 80, wz); ok(Math.hypot(p.pos.x - safe[0], p.pos.z - safe[2]) < 1, '물 위에서 저장된 기록: 마지막으로 딛은 자리에서 깨어난다');
    // 실내에서 불러왔으면(그때는 땅을 볼 수 없다) 밖으로 나온 뒤에 내려놓는다
    game.interior = { kind: 'abyss' }; physics.interior = true; from(V.x, V.y + 90, V.z); ok(p.pos.y > V.y + 80, '실내에서 불러온 기록: 아직 그대로');
    game.interior = null; physics.interior = false; game.events.emit('interior', { on: false }); ok(Math.abs(p.pos.y - height(V.x, V.z)) < 1, '밖으로 나오면 아래 땅에서 깨어난다');
    p.teleport(V.x, V.y + 90, V.z); game.events.emit('interior', { on: false }); ok(p.pos.y > V.y + 80, '그 뒤로는 옮기지 않는다');
    from(V.x, V.y + 0.02, V.z); ok(p.pos.x === V.x && Math.abs(p.pos.y - V.y) < 1, '땅에서 저장된 기록은 그 자리');
    from(V.x, V.y + 90, V.z, 'story'); ok(p.pos.y > V.y + 80, '이야기 모드는 저장된 자리 그대로'); game.state.mode = 'open'; S.onLoad(game.state); }
  // 나가고 싶을 때 나갈 수 있다: 꼭대기에서 어느 쪽으로든 방향을 잡으면 곧 기둥을 벗어난다(넓은 기둥은 가운데로 끌어당겨 붙잡는다)
  let worst = 0;
  for (const V of [VENTS[0], VENTS.reduce((a, b) => (b.r * 100 + b.s > a.r * 100 + a.s ? b : a))]) for (let i = 0; i < 8; i++) for (const nose of [0, 1]) {
    const p = mkWalker(V.x, V.z), tx = V.x + Math.sin(i / 8 * TAU) * 600, tz = V.z + Math.cos(i / 8 * TAU) * 600, y0 = height(V.x, V.z);
    let up = -1, out = Infinity;
    fly(p, (w, t) => { if (up < 0 && w.pos.y - y0 > V.h - 14) up = t; if (up >= 0) w.input.move.y = nose; return up < 0 ? 1 : toward(w, tx, tz); }, (w, t) => { if (up >= 0 && Math.hypot(w.pos.x - V.x, w.pos.z - V.z) > V.r + 2) { out = t - up; return true; } return up >= 0 && t - up > 20; }, 80);
    worst = Math.max(worst, out);
    ok(out <= 8, `${V.id}: ${i * 45}°로 나가기 ${nose ? '(기수를 내리고) ' : ''}${out.toFixed(1)}초`);
  }
  console.log(`  기둥에서 나가는 데 가장 오래 걸린 것 ${worst.toFixed(1)}초`);
  console.log(`  첫 번에 오른 것 ${tries[0]}, 두 번째 ${tries[1]}, 세 번째 ${tries[2]}`);
  console.log(`  꼭대기까지 ${Math.min(...times).toFixed(0)}~${Math.max(...times).toFixed(0)}초`);
}

// ---- 쉼터에서 걸어서(또는 걸어서 바람까지, 그다음 활공으로) 닿는 곳
section('쉼터마다 다섯 곳 이상: 걷기와 활공만으로');
{
  const ST = 4, N = 513, H = new Float32Array(N * N), NY = new Float32Array(N * N), cell = (x, z) => Math.round((z + 1024) / ST) * N + Math.round((x + 1024) / ST);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = -1024 + i * ST, z = -1024 + j * ST; H[j * N + i] = height(x, z); NY[j * N + i] = normal(x, z, 1.5).y; }
  // 워커 규칙: 50°까지 천천히 오른다(자유 탐험). 여유를 두어 48°, 물에 들어가지 않는다.
  const COS = Math.cos(48 * Math.PI / 180), BUDGET = 300, RATIO = 9; // 실제 활공비 11 남짓. 여유를 둔다.
  // 벽: 발목보다 높고 머리보다 낮은 데서 시작하는 콜라이더가 덮는 칸(얇은 울타리는 칸 사이로 새지 않게 두껍게 본다)
  const WALL = new Uint8Array(N * N);
  for (const c of worldCols) {
    const w = c.type === 'cyl' ? c.r : Math.hypot(c.hx, c.hz), top = c.type === 'cyl' ? c.y1 : c.y + c.hy, bot = c.type === 'cyl' ? c.y0 : c.y - c.hy, pad = Math.max(0.6, 3 - (c.type === 'cyl' ? c.r : Math.min(c.hx, c.hz)));
    for (let z = Math.ceil((c.z - w - pad) / ST) * ST; z <= c.z + w + pad; z += ST) for (let x = Math.ceil((c.x - w - pad) / ST) * ST; x <= c.x + w + pad; x += ST) {
      if (Math.abs(x) > 1020 || Math.abs(z) > 1020) continue;
      const k = cell(x, z); if (top > H[k] + 0.5 && bot < H[k] + 1.8 && physics._contains(c, x, z, pad)) WALL[k] = 1;
    }
  }
  const walkMap = (sx, sz) => {
    const dist = new Map([[cell(sx, sz), 0]]), from = new Map(), Q = [[0, cell(sx, sz)]];
    while (Q.length) {
      let b = 0; for (let i = 1; i < Q.length; i++) if (Q[i][0] < Q[b][0]) b = i;
      const [d, c] = Q[b]; Q[b] = Q[Q.length - 1]; Q.pop();
      if (d > (dist.get(c) ?? Infinity)) continue;
      const ci = c % N, cj = (c / N) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const n = (cj + dj) * N + ci + di;
        if (WALL[n] || H[n] < -0.4 || (H[n] > H[c] + 0.02 && NY[n] < COS)) continue;
        const nd = d + Math.hypot(di * ST, dj * ST, H[n] - H[c]) * (1 + 3 * Math.max(0, 0.9 - NY[n])); // 가파른 칸은 돌아간다
        if (nd <= BUDGET && nd < (dist.get(n) ?? Infinity)) { dist.set(n, nd); from.set(n, c); Q.push([nd, n]); }
      }
    }
    return { dist, from };
  };
  const glides = (V, P) => {
    const top = height(V.x, V.z) + V.h - 12, d = Math.hypot(P.x - V.x, P.z - V.z), n = Math.ceil(d / 6);
    for (let i = 1; i <= n; i++) { const t = i / n, y = top - d * t / RATIO; if (y < Math.max(0, height(V.x + (P.x - V.x) * t, V.z + (P.z - V.z) * t)) + (i === n ? 0 : 4)) return false; }
    return true;
  };
  const flown = new Set();
  for (const s of LM.REST_SITES.filter((q) => !q.interior && height(q.x, q.z) > 0.5)) {
    const { dist, from } = walkMap(s.x, s.z);
    const foot = POIS.filter((P) => dist.has(cell(P.x, P.z))).map((P) => P.id), all = new Set(foot);
    let near = null, nd = Infinity;
    for (const V of VENTS) { const c = cell(V.x, V.z); if (!dist.has(c)) continue; if (dist.get(c) < nd) { nd = dist.get(c); near = V; } for (const P of POIS) if (glides(V, P)) all.add(P.id); }
    console.log(`  ${s.name || s.id}: ${all.size}곳 (걸어서 ${foot.length}곳, 바람까지 ${near ? nd.toFixed(0) + ' m' : '-'})`);
    ok(all.size >= 5, `${s.name || s.id}: ${all.size}곳`);
    if (!near) continue;
    // 실제 Walker 가 그 길을 걸어 바람까지 간다
    const path = []; for (let c = cell(near.x, near.z); c != null; c = from.get(c)) path.push([-1024 + (c % N) * ST, -1024 + ((c / N) | 0) * ST]);
    path.reverse();
    const p = mkWalker(s.x, s.z + 1.5);
    let k = 0, t = 0, wet = false;
    for (; t < 90 && k < path.length; t += DT) {
      const [tx, tz] = path[k];
      if (Math.hypot(tx - p.pos.x, tz - p.pos.z) < 3) { k++; continue; }
      p.input.move.x = 0; p.input.move.y = 1; p.input.camYaw = Math.atan2(tx - p.pos.x, tz - p.pos.z); p.input.jumpPressed = false;
      p.step(DT);
      if (p.state === 'swim') wet = true;
    }
    const left = Math.hypot(near.x - p.pos.x, near.z - p.pos.z);
    ok(left < near.r && !wet, `${s.name || s.id} → ${near.id}: 달려서 ${t.toFixed(0)}초 (남은 거리 ${left.toFixed(0)} m${wet ? ', 헤엄쳤다' : ''})`);
    if (flown.has(near.id)) continue;
    flown.add(near.id);
    // 그 바람을 타고 가장 먼 "닿는다"는 곳까지 정말 날아가 본다
    const far = POIS.filter((P) => glides(near, P)).sort((a, b) => Math.hypot(b.x - near.x, b.z - near.z) - Math.hypot(a.x - near.x, a.z - near.z))[0];
    let up = false, best = Infinity;
    const y0 = height(near.x, near.z);
    fly(p, (w) => { if (!up && w.pos.y - y0 >= near.h - 14) up = true; return up ? toward(w, far.x, far.z) : 1; }, (w) => { if (up) best = Math.min(best, Math.hypot(w.pos.x - far.x, w.pos.z - far.z)); return best < 12 || w.state === 'swim'; }, 160);
    ok(best < 25, `${near.id} → ${far.id}(${Math.hypot(far.x - near.x, far.z - near.z).toFixed(0)} m): 활공으로 ${best.toFixed(0)} m 앞까지`);
  }
}

// ---------------------------------------------------------------- 도전 제단
section('도전 제단: 고리 · 화로 · 물결');
{
  const run = (sec, dt = 1 / 30) => { for (let t = 0; t < sec; t += dt) S.update(dt, game); };
  const last = (state) => log.filter((e) => e.k === 'poi:trial' && e.state === state).length;
  // 첫 제단: 그대로 물결이고 처음부터 시작할 수 있다
  reset();
  const P1 = POI_BY_ID.shrine01; at(P1.x, P1.z);
  ok(S.trialRestsLeft(P1) === 0 && !P1.trial.goal && P1.trial.mode === 'waves', '첫 제단은 물결 시험이다');
  S._startTrial(P1); run(1.2);
  ok(S.trial?.wave === 0 && spawned.length === 4 && !S.marks.visible, '첫 제단: 첫 물결이 나온다');
  player.pos.x += R.trialLeaveR + 5; run(0.1);
  ok(!S.trial && last('fail') === 1, '물결 시험은 45 m 를 벗어나면 실패한다');

  // 고리: 실제로 난다
  reset();
  const P5 = POI_BY_ID.shrine05, V = S.updrafts.get(P5.trial.vent), L = P5.trial.rings;
  ok(P5.trial.goal === 'rings' && L.length >= 5 && V && Math.hypot(V.x - P5.x, V.z - P5.z) < 60, '재눈 제단: 고리 시험, 바람이 곁에 있다');
  for (const [x, y, z] of L) ok(y > height(x, z) + 8 && y < 430, `고리 (${x}, ${z}): 땅 위 ${(y - height(x, z)).toFixed(0)} m`);
  const p = game.player; p.teleport(P5.x, physics.groundAt(P5.x, P5.z, 999).y, P5.z, 0);
  ok(/고리/.test(S._trialLine(P5)), '안내 글이 고리 시험이라고 말한다');
  S._startTrial(P5); marks.length = 0;
  ok(S.marks.visible && S.trial.goal === 'rings', '고리가 보인다');
  let t = 0;
  for (; t < 40 && Math.hypot(p.pos.x - V.x, p.pos.z - V.z) > 5; t += DT) { p.input.move.x = 0; p.input.move.y = 1; p.input.camYaw = Math.atan2(V.x - p.pos.x, V.z - p.pos.z); p.step(DT); S.update(DT, game); }
  ok(Math.hypot(p.pos.x - V.x, p.pos.z - V.z) <= 5, `제단에서 바람까지 걸어간다 (${t.toFixed(0)}초)`);
  p.input.move.y = 0;
  let up = false;
  t += fly(p, (w) => { if (w.pos.y > V.top - 12) up = true; const q = S.trial && L[S.trial.ring]; return up && q ? toward(w, q[0], q[2]) : 1; }, () => !S.trial, 100, (dt) => S.update(dt, game));
  ok(last('done') === 1 && S.state('shrine05').c === 1, `고리 ${L.length}개를 지나 통과한다 (${t.toFixed(0)}초 / ${P5.trial.time}초)`);
  ok(t < P5.trial.time * 0.8, `제한 시간에 20% 넘게 여유가 있다 (${t.toFixed(0)}초)`);
  ok(!S.marks.visible && spawned.every((q) => q.opts.source !== 'poi' || !q.opts.aggro), '끝나면 고리가 사라지고, 고리 시험에는 적이 나오지 않는다');
  { const M = marks.filter((m) => m[0] === 'poiTrial'); ok(M.length === L.length + 1 && M.slice(0, -1).every((m, i) => m[1].x === L[i][0] && m[1].z === L[i][2]) && M[L.length][1] === null, `나침반 표식은 고리가 넘어갈 때만 바꾸고 끝나면 지운다 (${M.length}번)`); }
  console.log(`  고리 시험 ${t.toFixed(0)}초`);
  // 실패: 시간이 다 되거나 너무 멀어지면
  reset(); at(P5.x, P5.z); S._startTrial(P5); run(P5.trial.time - 1); ok(S.trial, '시간이 남아 있으면 이어진다');
  run(2); ok(!S.trial && last('fail') === 1 && !S.state('shrine05').c, '고리: 시간이 다 되면 실패');
  reset(); at(P5.x, P5.z); S._startTrial(P5); player.pos.x += 100; run(0.2); ok(S.trial, '고리 시험은 100 m 떨어져도 이어진다');
  player.pos.x += P5.trial.leaveR; run(0.2); ok(!S.trial, `고리: ${P5.trial.leaveR} m 를 벗어나면 실패`);
  // 순서를 건너뛸 수 없다
  reset(); at(P5.x, P5.z); S._startTrial(P5); player.pos.set(L[3][0], L[3][1], L[3][2]); run(0.2); ok(S.trial?.ring === 0, '고리는 차례로만 센다');
  // 활공할 수 없으면 물결로 겨룬다
  reset(); player.abilities.cloak = false; at(P5.x, P5.z); S._startTrial(P5); run(1.2);
  ok(S.trial?.goal === null && S.trial.wave === 0 && spawned.length > 0, '활공할 수 없으면 물결로 대신한다'); player.abilities.cloak = true;

  // 화로
  reset();
  const P4 = POI_BY_ID.shrine04, B = () => game.interactables.filter((it) => { const l = typeof it.label === 'function' && it.enabled() ? it.label() : ''; return /화로에 불/.test(l); });
  at(P4.x, P4.z);
  ok(P4.trial.goal === 'braziers' && B().length === 0, '젖은 제단: 시험 전에는 화로를 만질 수 없다');
  S._startTrial(P4); run(1.2);
  ok(B().length === 4 && spawned.length === 3 && S.marks.visible, '시험이 시작되면 화로 넷, 방해하는 적 셋');
  ok(B().every((it) => Math.hypot(it.pos.x - P4.x, it.pos.z - P4.z) > 5 && !S._cols.some((c) => Math.hypot(c.x - it.pos.x, c.z - it.pos.z) < c.r)), '화로 네 자리에 손이 닿는다');
  B()[0].onInteract(game); B()[0].onInteract(game);
  ok(B().length === 2, '붙인 화로는 다시 붙이지 않는다');
  game.events.emit('player:hurt', { dmg: 5 });
  ok(B().length === 3 && S.trial, '맞으면 하나가 꺼진다(시험은 이어진다)');
  game.events.emit('player:hurt', { dmg: 5 }); ok(B().length === 3, '연달아 맞아도 1초에 하나');
  run(1.8); ok(spawned.length === 3, '불이 하나면 다음 무리는 아직');
  while (B().length) B()[0].onInteract(game);
  run(2); ok(spawned.length === 5 && S.trial, '불을 둘 넘게 붙이면 다음 무리가 온다');
  run(P4.trial.hold - 3); game.events.emit('player:hurt', { dmg: 5 }); run(4);
  ok(S.trial, '지키는 동안 꺼지면 처음부터 다시 센다');
  B()[0].onInteract(game); run(P4.trial.hold + 0.5);
  ok(!S.trial && last('done') === 1 && S.state('shrine04').c === 1, '넷을 밝히고 지키면 통과');
  ok(dismissed.length === 5 && !S.marks.visible, '남은 적은 물러난다');
  reset(); at(P4.x, P4.z); S._startTrial(P4); run(1.2); for (const q of spawned.slice()) kill(q); run(2); for (const q of spawned.slice()) kill(q); run(3);
  ok(S.trial && last('done') === 0, '적을 다 쓰러뜨려도 화로를 밝혀야 끝난다');
  run(P4.trial.time); ok(!S.trial && last('fail') === 1, '화로: 시간이 다 되면 실패');
}

console.log(fails ? `\n${fails} / ${checks} 실패` : `\nOK — ${checks}/${checks}`);
process.exit(fails ? 1 : 0);
