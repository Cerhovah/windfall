// 자유 탐험의 균형 시뮬레이션: 강화 사다리·능력치·기술 배율·보스 방어·내려찍기·부적을 한꺼번에 켜고 잰다.
//   1) 처치 의뢰: 게시판에서 받아 끝낼 때까지. 실제 스폰 지점·길목·사냥터 표식을 그대로 쓴다. 모두 8분 안
//   2) 보스 시간: 실제 Walker·combat·bosses·items·stats로 싸우는 봇. 권장 레벨과 ±3 레벨, 권장 레벨에서 얻을 수 있는 가장 좋은 장비
// 난수는 정해진 씨앗이라 돌릴 때마다 같은 표가 나온다. ALL=1이면 무기마다 재서 '가장 좋은 장비'를 다시 고른다.
// node --import ./tools/_nocss.mjs tools/balance.sim.mjs
import './_seed.mjs'; // seeded Math.random: must stay the first import
import * as THREE from 'three';
import { bake, height, normal, regionAt } from '../src/world/heightfield.js';
import { physics } from '../src/world/physicsWorld.js';
import { EventBus } from '../src/core/events.js';
import { newState } from '../src/core/save.js';
import { Walker } from '../src/player/walker.js';
import { BOSSES, BOSS_ORDER } from '../src/data/bosses.js';
import { WEAPONS } from '../src/data/weapons.js';
import { weaponAPCalc, reqMet, OPEN_UPGRADE_TIER, OPEN_UPGRADE_MAX, CHARMS } from '../src/data/items.js';
import { ORIGINS } from '../src/data/memories.js';
import { ENEMIES, SPAWN_ZONES, SPAWN_EXCLUDE, VILLAGE_FALLBACK, REST_FALLBACK, buildSpawnSites, zoneTable, pickKind, groupSize, openGroupCap, mulberry, hashStr, scaleStats } from '../src/data/enemies.js';
import { VILLAGE_DEFS } from '../src/data/villages.js';
import { POIS, REGION_LEVEL } from '../src/data/pois.js';
import { BOARDS, KILL_POOL, bountyReward } from '../src/data/bounties.js';
import { statsSystem } from '../src/systems/stats.js';
import { itemsSystem, charmSlotsForLevel } from '../src/systems/items.js';
import { combatSystem } from '../src/systems/combat.js';
import { bossesSystem } from '../src/systems/bosses.js';
import { bountiesSystem } from '../src/systems/bounties.js';
import { roadsideSystem, huntFoes } from '../src/systems/roadside.js';
import { tierFrom } from '../src/systems/progress.js';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('  FAIL', msg); } };
const section = (s) => console.log('\n== ' + s);
const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
const pct = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))];
const clock = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '  -');
const T0 = performance.now();
bake();

// ================================================================== 장비와 능력치
const PTS = ['str', 'vit', 'str', 'sen']; // 보통 플레이어: 둘에 하나는 근력, 나머지는 체력과 감응
function statsAt(job, level, order = PTS) { const s = { ...ORIGINS[job].stats }; for (let i = 0; i < level - 1; i++) s[order[i % order.length]]++; return s; }
/** 권장 레벨의 보통 장비(P5의 기준표와 같은 무기·강화) */
const REF = {
  scale: { level: 5, weapon: 'pipe', lv: 0, bosses: 0 }, neulbom: { level: 9, weapon: 'mace', lv: 2, bosses: 1 },
  minkyu: { level: 13, weapon: 'mace', lv: 3, bosses: 2 }, root: { level: 17, weapon: 'mace', lv: 4, bosses: 3 },
};
/** 의도한 시간(초): 서두르지 않는 봇의 가운뎃값(docs/OPEN_WORLD.md "보스"). 아무리 좋은 장비라도 권장 레벨에서 이 60% 아래로 내려가지 않는다. */
const INTENDED = { scale: 135, neulbom: 122, minkyu: 164, root: 180 };
const lightRate = (W) => W.light.reduce((a, m) => a + m.mul, 0) / W.light.reduce((a, m) => a + m.windup + m.active + Math.min(m.recovery, m.cancel ?? m.recovery), 0);
const reach = (level) => REGION_LEVEL.filter(([lo]) => lo <= level).length;
/**
 * 권장 레벨에서 얻을 수 있는 가장 좋은 것: 제 레벨 안의 지역을 다 돌고 앞의 보스를 다 잡은 사람.
 * 강화는 진행 단계의 한도까지(은화·재료는 넉넉하다고 본다), 무기·부적은 레벨 +2까지의 장소와 그 지역에 사는 적·잡은 보스가 주는 것.
 */
function obtainable(level, bosses) {
  const R = reach(level), t = tierFrom(level, bosses, R);
  let lv = 2; while (lv < OPEN_UPGRADE_MAX && (OPEN_UPGRADE_TIER[lv + 1] || 1) <= t) lv++;
  const here = POIS.filter((P) => P.level <= level + 2 && P.region < R + 1), rw = (k) => here.map((P) => P.reward?.[k]).filter(Boolean);
  const lives = (kind) => (ENEMIES[kind].regions || []).some((r) => r < R);
  const charms = Object.values(CHARMS).filter((c) => c.origin === 'drop' && (ENEMIES[c.from] ? lives(c.from) : BOSS_ORDER.slice(0, bosses).some((id) => c.from === 'boss:' + id))).map((c) => c.id);
  return { tier: t, lv, slots: charmSlotsForLevel(level), weapons: [...new Set(['pipe', 'sickle', ...rw('weapon')])], charms: [...charms, ...rw('charm')] };
}
/** 봇이 살릴 수 있는 피해 부적, 센 것부터 */
const DMG_CHARMS = ['minkyu_rank', 'wolf_fang', 'husk_thorn', 'harpoon_tip', 'rusty_nail'];
function bestCharms(G, W) { return DMG_CHARMS.filter((c) => G.charms.includes(c) && (c !== 'harpoon_tip' || W.light[0].thrust)).slice(0, G.slots); }

// ================================================================== 1. 처치 의뢰
section('처치 의뢰: 게시판에서 받아 끝낼 때까지(분)');
{
  const sites = buildSpawnSites(SPAWN_ZONES, {
    height, slopeY: (x, z) => normal(x, z, 2).y, regionAt, rests: REST_FALLBACK, exclude: SPAWN_EXCLUDE,
    isBlocked: (x, z) => VILLAGE_FALLBACK.some((v) => Math.hypot(x - v.x, z - v.z) < v.r),
  }).filter((s) => !s.elite);
  const regionOf = (x, z) => (Math.hypot(x, z) < 215 ? 5 : regionAt(x, z));
  const DETOUR = 1.2, RUN = 6.0, REST = 12; // 돌아가는 몫, 뛰다 걷다 하는 속도(m/s), 쉬는 데 드는 시간(초)
  /** 적 하나를 쓰러뜨리는 시간: 다가가고 틈을 보는 3초 + 체력 ÷ (약공격 초당 피해의 45%) */
  const killTime = (kind, region) => {
    const L = REGION_LEVEL[region][0] + 1, s = statsAt('conv', L), W = WEAPONS[L < 9 ? 'pipe' : 'mace'];
    const ap = weaponAPCalc(W, L < 9 ? (L > 5 ? 1 : 0) : L < 13 ? 2 : L < 17 ? 3 : 4, s.str, s.dex);
    return 3 + scaleStats(ENEMIES[kind], region, 0, 1, 1, true).hpMax / (ap * lightRate(W) * 0.45);
  };
  /** 추적 표식을 따라 사냥한다. 가는 길 30 m 안에 있는 무리와는 싸우고 지나간다. 빌 곳이 없으면 쉼터에서 쉬고 다시 돈다. */
  function hunt(village, region, bounty, seed, night, guided = true) {
    const C = VILLAGE_DEFS[village].center, player = { pos: { x: C[0], y: 0, z: C[1] } }, events = new EventBus();
    const b = { ...bounty, id: `${village}:0:1`, village, slot: 0, region, have: 0, state: 'taken' };
    const game = { events, player, state: { mode: 'open', ripen: 9, bounties: { seq: {}, list: { [village]: [b] }, track: b.id } }, sys: {} };
    const RS = Object.create(roadsideSystem); RS.game = game; RS._pts = null; RS._cleared = new Set(); RS._live = new Map(); RS._props = new Map();
    const BS = Object.create(bountiesSystem); BS.game = game;
    game.sys = { roadside: RS, bounties: BS, enemies: { sites: [] } };
    let gen = seed, t = 0, trips = 0;
    const reset = () => {
      RS._cleared.clear();
      game.sys.enemies.sites = sites.map((s) => { const T = zoneTable(s, true), rng = mulberry(hashStr(s.id + ':' + gen)), k = pickKind(T, night, rng); return { ...s, dead: false, kind: null, foes: [[k, openGroupCap(k, s.region, groupSize(ENEMIES[k], night, rng))]] }; });
      gen += 1000;
    };
    reset();
    const packs = () => [
      ...game.sys.enemies.sites.filter((s) => !s.dead).map((s) => ({ x: s.x, z: s.z, foes: s.foes, s })),
      ...RS._points().filter((P) => P.what === 'pack' && !RS._cleared.has(P.id)).map((P) => ({ x: P.x, z: P.z, foes: huntFoes(P, BS.wants(P.region)) || P.foes, elite: BS.wants(P.region)?.elite, P })),
    ];
    const fight = (q) => {
      if (q.s) q.s.dead = true; else RS._cleared.add(q.P.id);
      let i = 0;
      for (const [k, n] of q.foes) for (let j = 0; j < n; j++) {
        t += killTime(k, q.s ? q.s.region : q.P.region) * (q.elite && i === 0 ? 1.4 : 1);
        if (regionOf(q.x, q.z) === region && (b.kind === 'elite' ? q.elite && i === 0 : k === b.enemy)) b.have++;
        if (b.have >= b.need) return true;
        i++;
      }
      return false;
    };
    const p = player.pos;
    for (let step = 0; step < 300 && t < 5400; step++) {
      const all = packs(), spots = BS._huntSpots(b);
      // 표식이 없던 때(guided = false): 가까운 무리부터 닥치는 대로 돈다
      const mark = guided ? spots[0] : all.filter((q) => regionOf(q.x, q.z) === region).map((q) => ({ ...q, d: Math.hypot(q.x - p.x, q.z - p.z) })).sort((u, v) => u.d - v.d)[0];
      if (!mark) { // 다 비웠다: 가까운 쉼터에서 쉰다
        const r = REST_FALLBACK.slice().sort((u, v) => Math.hypot(u[0] - p.x, u[1] - p.z) - Math.hypot(v[0] - p.x, v[1] - p.z))[0];
        t += Math.hypot(r[0] - p.x, r[1] - p.z) * DETOUR / RUN + REST; p.x = r[0]; p.z = r[1]; reset(); trips++; continue;
      }
      // 구역 표식이면 그 구역에서 가장 가까운 무리로
      let goal = all.find((q) => Math.hypot(q.x - mark.x, q.z - mark.z) < 1);
      if (!goal) goal = all.filter((q) => q.s && q.s.zone === mark.zone).sort((u, v) => Math.hypot(u.x - p.x, u.z - p.z) - Math.hypot(v.x - p.x, v.z - p.z))[0];
      const dx = goal.x - p.x, dz = goal.z - p.z, L = Math.hypot(dx, dz) || 1;
      const way = all.filter((q) => { if (q === goal) return false; const k = ((q.x - p.x) * dx + (q.z - p.z) * dz) / L; return k > 0 && k < L && Math.abs((q.x - p.x) * dz - (q.z - p.z) * dx) / L < 30; });
      t += L * DETOUR / RUN;
      for (const q of [...way, goal]) if (fight(q)) return { t, trips };
      p.x = goal.x; p.z = goal.z;
    }
    return { t: Infinity, trips };
  }
  const time = (B, r, bounty, guided = true) => {
    const a = [], n = 40;
    for (const night of [false, true]) for (let s = 0; s < n; s++) a.push(hunt(B.village, r, bounty, s, night, guided).t);
    return a;
  };
  let worst = 0;
  for (const B of BOARDS) for (const r of B.regions) {
    for (const [enemy, need] of KILL_POOL[r]) {
      const a = time(B, r, { kind: 'kill', enemy, need, reward: bountyReward('kill', r) }), m = med(a), q = pct(a, 0.9);
      worst = Math.max(worst, m);
      console.log(`  지역 ${r} ${ENEMIES[enemy].name} ${need}: ${clock(m)} (열에 아홉 ${clock(q)})`);
      ok(m <= 480, `지역 ${r} ${enemy} x${need}: ${clock(m)} (8분 안)`);
      ok(q <= 480, `지역 ${r} ${enemy} x${need}: 열에 아홉은 ${clock(q)} (8분 안)`);
    }
    const e = time(B, r, { kind: 'elite', need: 2, reward: bountyReward('elite', r) });
    console.log(`  지역 ${r} 정예 2: ${clock(med(e))} (열에 아홉 ${clock(pct(e, 0.9))})`);
    ok(med(e) <= 600, `지역 ${r} 정예 의뢰 ${clock(med(e))} (10분 안)`);
  }
  // 예전 의뢰: 쭉정이 열 마리를 표식 없이 찾던 것
  for (const [v, r] of [['soeul', 2], ['iki', 3]]) {
    const a = time(BOARDS.find((B) => B.village === v), r, { kind: 'kill', enemy: 'chaff', need: 10, reward: bountyReward('kill', r) }, false);
    console.log(`  (예전) 지역 ${r} 쭉정이 10, 표식 없이: ${clock(med(a))}`);
    ok(med(a) > 480 && !KILL_POOL[r].some(([k]) => k === 'chaff'), `지역 ${r}의 쭉정이 열 마리는 8분을 넘으므로 후보에 없다`);
  }
  console.log(`  가장 긴 것 ${clock(worst)}  [${((performance.now() - T0) / 1000).toFixed(1)}s]`);
}

// ================================================================== 2. 보스 시간
section('보스 시간(실제 전투 봇, 자유 탐험)');
{
  const DT = 1 / 120;
  /** 실제 시스템으로 된 판 하나. b: { job, level, order, weapon, lv, charms, bosses } */
  function world(b) {
    const events = new EventBus(), state = newState('시험', 'open'), list = [];
    const g = {
      THREE, events, state, scene: new THREE.Scene(), physics, sys: {}, mode: 'play', time: 0, cutsceneDepth: 0, hudVisible: true, settings: {},
      flag: (k) => state.flags[k], setFlag(k, v = true) { state.flags[k] = v; },
      rig: { playShot() {}, stopShot() {}, shake() {}, punchZoom() {}, kick() {} }, ui: { modalOpen: false, toast() {}, showBanner() {}, subtitle() {} },
      input: { enabled: true, pressed: () => false }, audio: { sfx() {} }, sky: { day: 1, hours: 12 }, hitstop() {}, save() {}, addInteractable() {},
    };
    state.origin = { ...state.origin, job: b.job, nameLetters: ['가', '나', '다'], burnedLetters: [] };
    state.ripen = b.level;
    state.stats = { ...statsAt(b.job, b.level, b.order), pts: 0 };
    const w = new Walker(events); w.game = g; g.player = w;
    g.sys.progress = { tier: () => tierFrom(b.level, b.bosses, 6) };
    g.sys.enemies = {
      register(e) { if (!list.includes(e)) list.push(e); }, unregister(e) { const i = list.indexOf(e); if (i >= 0) list.splice(i, 1); }, spawn() { return null; },
      hittables: () => list.filter((e) => e.alive !== false), applyHit: (e, h) => e.applyHit(h), nearby: () => [],
      findExecutable(p, yaw, range) { return list.find((e) => e.alive && e.broken && Math.hypot(e.pos.x - p.x, e.pos.z - p.z) - (e.radius || 0) < range) || null; },
    };
    for (const s of [statsSystem, itemsSystem, combatSystem]) { g.sys[s.name] = s; s.init(g); }
    for (const s of [statsSystem, itemsSystem]) s.onNewGame(state, g);
    state.stats = { ...statsAt(b.job, b.level, b.order), pts: 0 }; state.ripen = b.level;
    state.gear.weapons = [{ id: b.weapon, lv: b.lv }]; state.gear.main = 0; state.gear.alt = -1;
    state.gear.owned.charms = [...(b.charms || [])]; state.gear.charms = [...(b.charms || [])];
    itemsSystem._fxDirty = true; statsSystem._recompute(g);
    const S = Object.create(bossesSystem); S.active = null; S.pendingChoice = null; S._warm = null; S._fogWarm = null; S._arenaMode = undefined; S._evac = false;
    S.init(g); g.sys.bosses = S;
    return { g, w, S };
  }
  // panels, whale and fog-wall colliders of one system leave the shared physics world
  function release(S) {
    for (const b of Object.values(S.bosses)) b._removeColliders?.();
    for (const q of S.bosses.root.panels) if (q.c._cells) physics.removeCollider(q.c);
    if (S.bosses.root.catchFloor?._cells) physics.removeCollider(S.bosses.root.catchFloor);
    for (const q of Object.values(S.walls)) q.open(0);
    S.bosses.neulbom._removeUpdraft?.();
    physics.interior = false;
  }
  /**
   * 봇 한 판(tools/bosses.check.mjs의 봇과 같은 규칙). full: 맞지 않고 늘 붙어서 기력을 다 쓴다. 아니면 burst번 치고 rest초 물러난다.
   * use: 'light' | 'heavy'면 그것만 쓴다. plunge: 활공해 들어와 첫 타격을 높이 14 m의 내려찍기로 넣는다(실내인 뿌리는 할 수 없다). 체력은 물병 대신 채워 준다: 재는 것은 시간이다.
   * back: { ret, leave } 고래의 등을 될 수 있는 한 쓴다. 싸움이 시작되면 숨구멍 옆에 올려 놓고 쉬지 않고 치며, 떨어지면 땅에 선 지 ret초 뒤에 다시 올려 놓는다
   *   (실제로는 높은 데서 활공해 들어와야 오른다: 가장 유리하게 본 것이다). leave면 예고를 보고 가까운 옆구리로 굴러 내려온다.
   */
  function fight(id, build, o = {}) {
    const { g, w, S } = world(build);
    const R = { t: 0, hurt: 0, plunge: 0, hpMax: w.hpMax };
    if (o.full) combatSystem.hitPlayer = () => ({ result: 'ignored', dmg: 0 }); else delete combatSystem.hitPlayer;
    let rest = 0, burst = 0, rollCd = 0, off = 0, blocked = 0, swings = 0, landed = 0, last = null;
    g.events.on('player:hurt', (e) => { R.hurt += e.dmg; });
    g.events.on('player:attack', () => { if (swings > 0 && landed === 0) off = Math.min(1.4, off + 0.35); swings++; landed = 0; if (o.burst && ++burst >= o.burst) { burst = 0; rest = o.rest; } });
    g.events.on('combat:hit', (e) => { if (e.src === w) { landed++; if (e.kind === 'plunge') R.plunge += e.dmg; } });
    const A = S.arenaOf(id), b = S.bosses[id];
    physics.interior = A.interior; b.ensureBuilt();
    w.teleport(A.x, A.interior ? A.y + 0.05 : physics.groundAt(A.x, A.z - A.r + 3, 9999).y, A.z - A.r + 3, 0); w.hp = w.hpMax;
    S.start(id, { short: true });
    const tick = (i) => { w.step(DT); g.time += DT; combatSystem.fixed(DT, g); S.fixed(DT, g); if (i % 2 === 0) { S.update(DT * 2, g); itemsSystem.update?.(DT * 2, g); } };
    for (let i = 0; i < 0.8 / DT; i++) tick(i);
    R.hp0 = b.hpMax;
    let dive = o.plunge && !A.interior ? 1 : 0, ground = 99;
    /** 등 위의 한 걸음. 땅에 있어서 보통 봇에 맡길 때는 false */
    const rideStep = (free) => {
      const p = w.pos, inp = w.input, fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), dx = p.x - b.pos.x, dz = p.z - b.pos.z;
      if (b.onBack()) {
        ground = 0; burst = 0; rest = 0;
        if (o.back.leave && b.act?.id === 'shake' && b.act.phase === 'windup' && b.act.t > 0.35) {
          const s = dx * fz - dz * fx >= 0 ? 1 : -1; inp.camYaw = Math.atan2(fz * s, -fx * s); inp.move.y = 1;
          if (w.stamina > 20 && (free || w.state === 'attack')) inp.dodgePressed = true;
          return true;
        }
        const hx = b.pos.x + fx * 8.5 - p.x, hz = b.pos.z + fz * 8.5 - p.z, L = w.weapon.light[(w.attack || w.comboT > 0) ? (w.combo + 1) % w.weapon.light.length : 0];
        inp.camYaw = Math.atan2(hx, hz);
        if (b.broken) { if (free) inp.interactPressed = true; }
        else if (Math.hypot(hx, hz) > 1.5 + w.weapon.light[0].reach) { if (w.state === 'idle' || w.state === 'move') inp.move.y = 1; }
        else if (free && !w.buffer) { if (w.skillCd <= 0 && w.stamina >= w.skill.stamina) inp.skillPressed = true; else if ((w.skillCd <= 0 || w.skillCd >= 0.8) && w.stamina >= L.stamina) inp.attackLPressed = true; }
        return true;
      }
      if (w.grounded) ground += DT;
      if (ground < o.back.ret) return false;
      w.teleport(b.pos.x + fx * 5.6, b.pos.y + 8, b.pos.z + fz * 5.6, b.yaw); ground = 0;
      return true;
    };
    for (let i = 0; R.t < (o.until || 600) && b.alive; i++, R.t += DT) {
      const p = w.pos, inp = w.input; inp.move.x = inp.move.y = 0; inp.sprint = false;
      rollCd -= DT; if (w.state !== 'attack') rest -= DT;
      if (b.state === 'fight') {
        if (o.back && rideStep(w.state === 'idle' || w.state === 'move' || (w.state === 'attack' && w.attack?.phase === 'recovery'))) { if (w.hp < w.hpMax * 0.4) w.hp = w.hpMax; tick(i); continue; }
        if (dive === 1) { w.teleport(b.pos.x + 1.5, physics.groundAt(b.pos.x + 1.5, b.pos.z, 9999).y + 14, b.pos.z); w.setState('air'); w.vel.set(0, -1, 0); dive = 2; }
        if (dive === 2) { if (w.state === 'air' && !w.plunge) inp.attackLPressed = true; else if (w.state !== 'air') dive = 0; tick(i); continue; }
        let tgt = null, bd = Infinity, flee = null, roll = false;
        for (const e of g.sys.enemies.hittables()) {
          if ((id === 'root' && b.phase === 2 && !b.cores.includes(e)) || Math.abs(e.pos.y - p.y) > 3) continue;
          const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z) - (e.radius || 0.5); if (d < bd) { bd = d; tgt = e; }
        }
        if (!o.full) {
          for (const t of b.tentacles || []) if (t.state === 'tele' && t.t > 0.25 && Math.hypot(t.x - p.x, t.z - p.z) < 2.9) flee = Math.atan2(p.x - t.x, p.z - t.z);
          for (const pool of [S.blades, S.paper, S.letters]) for (const it of pool.items) {
            if (!it.alive || it.delay > 0 || it.spent) continue;
            const dx = p.x - it.p.x, dz = p.z - it.p.z, tt = (dx * it.v.x + dz * it.v.z) / ((it.v.x ** 2 + it.v.z ** 2) || 1);
            if (tt > 0 && tt < 0.16 && Math.hypot(dx - it.v.x * tt, dz - it.v.z * tt) < it.r + 0.5 && Math.abs(it.p.y + it.v.y * tt - p.y - 0.9) < 1.6) roll = true;
          }
        }
        const free = w.state === 'idle' || w.state === 'move' || (w.state === 'attack' && w.attack?.phase === 'recovery');
        if (roll && rollCd <= 0 && w.stamina > 22) { inp.dodgePressed = true; rollCd = 0.6; inp.camYaw = tgt ? Math.atan2(tgt.pos.x - p.x, tgt.pos.z - p.z) + Math.PI / 2 : 0; inp.move.y = 1; }
        else if (flee != null) { inp.camYaw = flee; inp.move.y = 1; }
        else if (tgt) {
          if (tgt !== last) { last = tgt; off = 0; swings = 0; }
          if (w.state === 'move') blocked = Math.hypot(w.vel.x, w.vel.z) < 0.4 && bd < 3 ? blocked + DT : 0;
          inp.camYaw = Math.atan2(tgt.pos.x - p.x, tgt.pos.z - p.z);
          if (tgt.broken && bd < 2) { off = 0; swings = 0; if (free) inp.interactPressed = true; }
          else if (rest > 0) { if (bd < 4 && (w.state === 'idle' || w.state === 'move')) { inp.camYaw += Math.PI; inp.move.y = 1; } }
          else if (bd > (blocked > 0.25 ? 9 : WEAPONS[build.weapon].light[0].reach - 0.1 - off)) { if (w.state === 'idle' || w.state === 'move') inp.move.y = 1; inp.sprint = bd > 6 && w.stamina > 40; }
          else if (free && !w.buffer) {
            const L = w.weapon.light[(w.attack || w.comboT > 0) ? (w.combo + 1) % w.weapon.light.length : 0], spare = o.full ? 0 : 22, skill = o.use !== 'light' && o.use !== 'heavy';
            if (skill && w.skillCd <= 0 && w.stamina >= w.skill.stamina + spare) inp.skillPressed = true;
            else if (skill && w.skillCd < 0.8 && w.skillCd > 0) { /* stamina for the skill */ }
            else if (o.use === 'heavy') { if (w.stamina >= w.weapon.heavy.stamina + spare) inp.attackHPressed = true; }
            else if (w.stamina >= L.stamina + spare) inp.attackLPressed = true;
          }
        }
      }
      if (o.full) { w.hp = w.hpMax; if (w.state === 'hitstun') w.stunT = 0; } else if (w.hp < w.hpMax * 0.4) w.hp = w.hpMax;
      tick(i);
    }
    delete combatSystem.hitPlayer;
    R.dead = !b.alive;
    release(S);
    return R;
  }
  const physicsInterior = (id) => (BOSSES[id].open.arena || BOSSES[id].arena).interior ?? BOSSES[id].arena.interior;
  const SLOW = { burst: 2, rest: 2.5 }, FULL = { full: true };
  const runs = (id, build, o, n) => { const a = Array.from({ length: n }, () => fight(id, build, o)); ok(a.every((r) => r.dead), `${id} L${build.level} ${build.weapon}+${build.lv}: 봇이 이긴다`); return { t: med(a.map((r) => r.t)), hurt: med(a.map((r) => r.hurt)), hpMax: a[0].hpMax, plunge: a[0].plunge, hp0: a[0].hp0 }; };
  /** 얻을 수 있는 무기를 모두 재서(ALL=1) 고른, 보스마다 가장 빠른 조합. 무기나 부적을 고치면 다시 잰다. */
  const BEST = {
    scale: { job: 'courier', order: ['str'], weapon: 'pipe' }, neulbom: { job: 'courier', order: ['str', 'sen'], weapon: 'greatsword' },
    minkyu: { job: 'courier', order: ['str'], weapon: 'greatsword' }, root: { job: 'rider', order: ['dex', 'sen'], weapon: 'spear' },
  };
  /** 보통 사람: 편의점 야간 근무자, 능력치는 PTS 순서. 세 레벨 아래면 강화도 한 단계 아래, 위면 한 단계 위 */
  const usual = (id, d = 0) => { const R = REF[id]; return { ...R, job: 'conv', order: PTS, level: R.level + d, lv: Math.max(0, R.lv + Math.sign(d)), charms: [] }; };
  if (process.env.ALL) {
    for (const id of (process.env.BOSS ? [process.env.BOSS] : BOSS_ORDER)) {
      const R = REF[id], G = obtainable(R.level, R.bosses);
      console.log(id, JSON.stringify(G));
      for (const wid of G.weapons) for (const [name, order] of [['str', ['str']], ['dex', ['dex']], ['str/sen', ['str', 'sen']], ['dex/sen', ['dex', 'sen']]]) {
        const W = WEAPONS[wid], job = name.startsWith('dex') ? 'rider' : 'courier', s = statsAt(job, R.level, order);
        if (!reqMet(W, s.str, s.dex)) continue;
        const b = { ...R, job, order, weapon: wid, lv: G.lv, charms: bestCharms(G, W) };
        const q = (o, n) => med(Array.from({ length: n }, () => fight(id, b, o).t)).toFixed(0);
        console.log(' ', wid.padEnd(10), '+' + b.lv, job, name.padEnd(7), b.charms.join('+'), '| full', q(FULL, 3), 'light only', q({ ...FULL, use: 'light' }, 3), 'slow', q(SLOW, 3));
      }
    }
  }
  // 봇의 가운뎃값은 같은 조건에서도 이만큼 흔들린다. 그래서 아래의 한계는 목표보다 5% 느슨하다(60% → 57%, 45초 → 42.8초).
  // 저울이 한계에 가장 가깝다. 한 번 휘두르면 가장 센 부위 하나만 듣게 된 뒤로 101판의 가운뎃값이 85.9초 = 63.6%(그 전에는 81.0초 = 60.0%),
  // 활공해 들어와 내려찍기로 시작하면 80.8초 = 59.8%(그 전에는 53.1%). 저울만 판수를 늘린다: 열한 판이면 SEED를 바꿀 때 값이 크게 흔들렸다.
  const NOISE = 0.05, SHARE = 0.6 * (1 - NOISE);
  const rows = {};
  for (const id of BOSS_ORDER) {
    const R = REF[id], G = obtainable(R.level, R.bosses), W = WEAPONS[BEST[id].weapon];
    ok(G.weapons.includes(W.id), `${id}: ${W.name}는 레벨 ${R.level}에서 얻을 수 있다`);
    const best = { ...R, ...BEST[id], lv: G.lv, charms: bestCharms(G, W) };
    const q = rows[id] = {
      full: runs(id, usual(id), FULL, 3), ref: runs(id, usual(id), SLOW, 3), low: runs(id, usual(id, -3), SLOW, 3), high: runs(id, usual(id, 3), SLOW, 3),
      best: runs(id, best, SLOW, id === 'scale' ? 41 : 7), bestFull: runs(id, best, FULL, 1), dive: fight(id, best, { ...FULL, plunge: true, until: 3 }),
    };
    const share = q.best.t / INTENDED[id];
    console.log(`  ${BOSSES[id].open.name}, 레벨 ${R.level}: ${R.weapon}+${R.lv} ${clock(q.ref.t)} (붙어서만 ${clock(q.full.t)}) · 레벨 -3 ${clock(q.low.t)}, +3 ${clock(q.high.t)} · 그동안 맞은 피해는 제 체력의 ${(q.ref.hurt / q.ref.hpMax).toFixed(1)}배`);
    console.log(`    가장 좋은 장비 ${W.id}+${best.lv} ${best.charms.join('+')}: ${clock(q.best.t)} = 의도한 ${clock(INTENDED[id])}의 ${(share * 100).toFixed(0)}% (붙어서만 ${clock(q.bestFull.t)}) · 내려찍기 한 번 ${Math.round(q.dive.plunge)} / ${q.dive.hp0}`);
    if (share < 0.6) console.log(`    주의: 목표 60%에 못 미친다(${(share * 100).toFixed(0)}%). 검사는 ${(SHARE * 100).toFixed(0)}%부터 떨어진다`);
    ok(share >= SHARE, `${id}: 가장 좋은 장비로도 의도한 시간의 ${(SHARE * 100).toFixed(0)}% (목표 60%, 지금 ${(share * 100).toFixed(0)}%)`);
    ok(q.low.t >= q.high.t * (1 - NOISE), `${id}: 세 레벨 아래가 세 레벨 위보다 빠르지 않다 (${clock(q.low.t)} / ${clock(q.high.t)})`);
    ok(q.low.t <= 360 && q.high.t >= SHARE * INTENDED[id], `${id}: ±3 레벨에서도 벽이나 한 방이 되지 않는다`);
    const inside = !!physicsInterior(id);
    ok(inside ? q.dive.plunge === 0 : q.dive.plunge > 0 && q.dive.plunge <= q.dive.hp0 * 0.12 + 1, `${id}: 내려찍기 한 번은 최대 체력의 12%까지, 실내에서는 없다 (${Math.round(q.dive.plunge)} / ${q.dive.hp0})`);
  }
  // 고래의 등: 숨구멍 옆은 다른 공격이 닿지 않는다. 등을 될 수 있는 한 쓰는 사람도 땅에서 싸울 때의 60%는 걸리고, 다친다.
  {
    const R = REF.neulbom, G = obtainable(R.level, R.bosses);
    for (const [name, build] of [['보통 장비', usual('neulbom')], ['가장 좋은 장비', { ...R, ...BEST.neulbom, lv: G.lv, charms: bestCharms(G, WEAPONS[BEST.neulbom.weapon]) }]]) {
      const land = runs('neulbom', build, SLOW, 9);
      for (const [how, back] of [['버틴다', { ret: 2 }], ['예고를 보고 내려온다', { ret: 2, leave: true }]]) {
        const q = runs('neulbom', build, { ...SLOW, back }, 9), share = q.t / land.t;
        console.log(`  늘봄의 등, ${name}, ${how}: ${clock(q.t)} = 땅에서 싸운 ${clock(land.t)}의 ${(share * 100).toFixed(0)}% · 맞은 피해는 제 체력의 ${(q.hurt / q.hpMax).toFixed(1)}배(땅에서는 ${(land.hurt / land.hpMax).toFixed(1)}배)`);
        ok(share >= 0.6, `늘봄의 등(${name}, ${how}): 땅에서 싸울 때의 60% (${(share * 100).toFixed(0)}%)`);
        ok(q.hurt > q.hpMax * 0.25, `늘봄의 등(${name}, ${how}): 다친다 (${Math.round(q.hurt)} / ${q.hpMax})`);
      }
    }
  }
  // 첫 보스: 약공격만, 기술과 약공격, 강공격만 쓰는 세 사람의 가운뎃값(bosses.check와 같은 정의, 여기서는 실제 능력치와 기술 배율까지)
  const T = med(['light', 'skill', 'heavy'].flatMap((use) => Array.from({ length: 5 }, () => fight('scale', usual('scale'), { ...FULL, use }).t)));
  console.log(`  저울, 레벨 5, 붙어서만(세 가지 싸움법): ${T.toFixed(1)}초`);
  ok(T >= 45 * (1 - NOISE) && T <= 75, `저울, 레벨 5, 붙어서만: ${T.toFixed(1)}초 (목표 45~75, 검사는 ${(45 * (1 - NOISE)).toFixed(1)}초부터)`);
  // 저울을 처음 만난 사람: 신호를 보고 0.35초 뒤에 구르고, 다섯 번에 한 번은 신호를 놓치고, 물병은 세 개, 체력은 저절로 차지 않는다.
  // 권장 레벨에서는 넷에 셋은 이긴다. NOVICE=<판수>로 늘린다. 저울의 피해 배율(data/bosses.js open.dmg)마다 150판씩, 레벨 1 / 3 / 5 / 7에서 이긴 비율:
  //   0.6 = 99 / 99 / 100 / 100%, 0.75 = 86 / 99 / 99 / 100%, 0.9 = 57 / 80 / 89 / 98%, 1.05 = 29 / 66 / 83 / 94%
  // 지금은 0.9다: 레벨 1로도 잘 피하면 이기지만 자주 지고, 권장 레벨에서는 열에 아홉이 이긴다(다음 보스 늘봄도 0.9라 그 위로는 올리지 않는다).
  function novice(level, lv) {
    const { g, w, S } = world({ job: 'conv', order: PTS, level, weapon: 'pipe', lv, charms: [], bosses: 0 });
    const K = { react: 0.35, sd: 0.1, miss: 0.2, lead: 0.24 }, gauss = () => { let u = 0; for (let i = 0; i < 6; i++) u += Math.random(); return (u - 3) / 0.707; };
    delete combatSystem.hitPlayer; g.state.items.flask = 3;
    const A = S.arenaOf('scale'), b = S.bosses.scale, R = { t: 0, won: false, flasks: 0, left: 0 }; b.ensureBuilt();
    w.teleport(A.x, physics.groundAt(A.x, A.z - A.r + 3, 9999).y, A.z - A.r + 3, 0); w.hp = w.hpMax; S.start('scale', { short: true });
    const seen = new WeakMap(); let act = null, plan = null, cd = 0, dcd = 0, combo = 0, wait = 0;
    for (let i = 0; R.t < 300 && b.alive && w.state !== 'dead'; i++, R.t += DT) {
      const p = w.pos, inp = w.input; inp.move.x = inp.move.y = 0; inp.sprint = false; cd -= DT; dcd -= DT; wait -= DT;
      if (b.state === 'fight') {
        const dx = b.pos.x - p.x, dz = b.pos.z - p.z, d = Math.hypot(dx, dz), at = Math.atan2(dx, dz), free = w.state === 'idle' || w.state === 'move';
        if (b.act !== act) { act = b.act; plan = act ? { t0: R.t, miss: Math.random() < K.miss, lead: Math.max(0.08, K.lead + gauss() * K.sd), done: false } : null; }
        const left = act?.phase === 'windup' ? act.windup - act.t : null, range = act?.id === 'sweep' ? 8.5 : act?.id === 'ledger' ? 20 : 7, Q = b.quota;
        let shot = false; // 원반과 장부 쪽: 하나하나 보고 0.35초가 지난 것만, 몸에 닿기 직전에
        for (const o of [...S.paper.items, ...(b.discs || [])]) {
          const q = o.p || o.pos, v = o.v || o.vel; if (!q || !v || o.alive === false || o.delay > 0) continue;
          let s = seen.get(o); if (!s || R.t - s.last > 0.1) seen.set(o, s = { t0: R.t, last: 0, miss: Math.random() < K.miss }); s.last = R.t;
          const ox = p.x - q.x, oz = p.z - q.z, tt = (ox * v.x + oz * v.z) / ((v.x ** 2 + v.z ** 2) || 1);
          if (!s.miss && R.t - s.t0 > K.react && tt > 0 && tt < 0.2 && Math.hypot(ox - v.x * tt, oz - v.z * tt) < 1.4) shot = true;
        }
        const inQ = Q && Q.phase !== 'off' && Math.hypot(p.x - A.x, p.z - A.z) < A.r && Math.abs(Math.atan2(Math.sin(Math.atan2(p.x - A.x, p.z - A.z) - Q.yaw), Math.cos(Math.atan2(p.x - A.x, p.z - A.z) - Q.yaw))) < Math.PI / 4 + 0.1;
        const roll = () => { inp.camYaw = at + (Math.random() < 0.5 ? 1 : -1) * 1.5; inp.move.y = 1; inp.dodgePressed = true; dcd = 0.55; combo = 0; };
        inp.camYaw = at;
        if (dcd <= 0 && (shot || (plan && !plan.done && !plan.miss && left != null && left <= plan.lead && R.t - plan.t0 >= K.react && d < range))) { roll(); if (plan) plan.done = true; }
        else if (w.hp < w.hpMax * 0.45 && g.state.items.flask > 0 && wait <= 0 && (left == null || d > range)) { inp.flaskPressed = true; wait = 1.2; }
        else if (inQ) { const a = Math.atan2(p.x - A.x, p.z - A.z), s = Math.sin(a - Q.yaw) >= 0 ? 1 : -1; inp.camYaw = a + s * 1.4; inp.move.y = 1; inp.sprint = true; }
        else if (b.broken) { if (d > 3) inp.move.y = 1; else if (free) inp.interactPressed = true; }
        else if (d > b.radius + 1.6) { if (free) { inp.move.y = 1; inp.sprint = d > 9; } }
        else if (cd <= 0 && w.stamina > 24 && (left == null || left > 0.5) && !w.buffer) { if (combo >= 3) { combo = 0; cd = 0.6; } else { inp.attackLPressed = true; combo++; cd = 0.42; } }
      }
      w.step(DT); g.time += DT; combatSystem.fixed(DT, g); S.fixed(DT, g); if (i % 2 === 0) { S.update(DT * 2, g); statsSystem.update?.(DT * 2, g); itemsSystem.update?.(DT * 2, g); }
    }
    R.won = !b.alive; R.left = b.hp / b.hpMax; R.hp = w.hp / w.hpMax; R.flasks = 3 - g.state.items.flask;
    release(S);
    return R;
  }
  {
    const n = +process.env.NOVICE || 40, win = {};
    console.log(`  저울을 처음 만난 사람(반응 0.35초, 신호 다섯에 하나는 놓침, 물병 3개), ${n}판씩:`);
    for (const [level, lv] of [[1, 0], [3, 0], [5, 1], [7, 1]]) {
      const a = Array.from({ length: n }, () => novice(level, lv)), W = a.filter((r) => r.won), L = a.filter((r) => !r.won);
      win[level] = W.length / n;
      console.log(`    레벨 ${level} pipe+${lv}: ${W.length}/${n}승${W.length ? ` · 이기면 ${clock(med(W.map((r) => r.t)))}, 남은 체력 ${(med(W.map((r) => r.hp)) * 100).toFixed(0)}%, 물병 ${med(W.map((r) => r.flasks))}개` : ''}${L.length ? ` · 지면 ${clock(med(L.map((r) => r.t)))}, 저울 체력 ${(med(L.map((r) => r.left)) * 100).toFixed(0)}% 남음` : ''}`);
    }
    ok(win[5] >= 0.68, `저울: 권장 레벨의 처음 만난 사람은 넷에 셋은 이긴다 (${(win[5] * 100).toFixed(0)}%)`);
    ok(win[1] <= 0.85, `저울: 레벨 1로 늘 이기지는 못한다 (이긴 것 ${(win[1] * 100).toFixed(0)}%)`); // 40판에서 한 번은 진다: 150판으로 재면 57% 안팎이다
    ok(win[7] >= win[5] - 0.1 && win[3] >= win[1] - 0.1, '저울: 레벨이 오르면 쉬워진다');
  }
  const bare = runs('root', { ...usual('root'), lv: 0 }, SLOW, 3);
  console.log(`  뿌리, 레벨 17, 강화 없는 mace: ${clock(bare.t)}`);
  ok(rows.root.ref.t <= 360 && bare.t <= 360, `뿌리: ${clock(rows.root.ref.t)}, 강화 없이 ${clock(bare.t)} (6:00 안)`);
  ok(rows.root.ref.t > rows.scale.ref.t, '마지막 보스가 첫 보스보다 길다');
}

console.log(fail ? `\nFAILED ${fail} (passed ${pass})` : `\nOK — ${pass} checks (${((performance.now() - T0) / 1000).toFixed(1)}s)`);
process.exit(fail ? 1 : 0);
