// 자유 탐험 전투 압박 시뮬레이션: 실제 적 시스템·연출가로 두 가지를 잰다(이야기 모드 값과 나란히).
//   1) 들판 적 셋 사이에 가만히 서 있으면 몇 초에 쓰러지는가(목표 15~20초, 고치기 전 52초)
//   2) 권장 레벨의 보통 플레이어가 정예 야영지(적 6: 쭉정이 4 · 덜 익은 것 1 · 정예 1)를 치우며 잃는 체력(목표 최대 체력의 40~60%)
//   3) 사냥꾼이 이끄는 야영지의 싸움이 끝나는가(사냥꾼은 튕겨내서 몸을 굳힌다. 깨어나지 못하면 플레이어가 서 있기만 한다). 어긋나면 종료 코드 1
// node --import ./tools/_nocss.mjs tools/openpace.sim.mjs [--json]   (tools/openworld.test.mjs가 --json으로 따로 띄워 값을 단언한다)
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import { Walker } from '../src/player/walker.js';
import { physics } from '../src/world/physicsWorld.js';
import { mulberry } from '../src/data/enemies.js';
import { POI_BY_ID, POI_RULES } from '../src/data/pois.js';

let gen = mulberry(1);
const realRandom = Math.random;
Math.random = () => gen(); // enemies.js가 모듈 로드 때 Math.random을 잡는다
const { enemiesSystem: E } = await import('../src/systems/enemies.js');
const { directorSystem: D } = await import('../src/systems/director.js');
Math.random = realRandom;

const DT = 1 / 60, HOME = [-440, 530];
/** sc: {mode:'open'|'story', foes:[[kind,n,opts?]], hp, hit(맞을 확률), dmg(0.8초마다 주는 피해, 0이면 가만히), flasks, max(초)} */
export function run(sc, seed = 11) {
  gen = mulberry(seed);
  const old = Math.random; Math.random = () => gen();
  const wasInterior = physics.interior; physics.interior = false; // 다른 검사(깊은목)가 남긴 실내 상태에서 불려도 들판에서 잰다
  try {
    const events = new EventBus(), flags = {};
    const game = {
      events, physics, scene: new THREE.Scene(), mode: 'play', time: 0,
      state: { mode: sc.mode, chapter: 1, ripen: sc.level || 1, ledger: { clock: 0, deaths: 0 }, sugar: 0, essence: 0, items: { flask: sc.flasks | 0, flaskMax: Math.max(1, sc.flasks | 0), emberPot: 0, oil: 0 }, flags, origin: {}, progress: { regions: [0], bosses: {}, sites: {}, hints: {} } },
      sky: { hours: 12, day: 2 }, sys: {}, ui: null, input: { pressed: () => false },
      flag: (k) => flags[k], addInteractable: (it) => it, hitstop() {}, rig: { shake() {}, viewYaw: () => 0 }, fx: { emit() {} },
    };
    const p = new Walker(events); p.game = game; game.player = p;
    p.pos.set(HOME[0], physics.groundAt(HOME[0], HOME[1], 9999).y, HOME[1]); p.yaw = 0; // 지형을 구운 검사 안에서도 땅 위에 선다
    game.sys.stats = { derived: { hpMax: sc.hp } }; p.hp = sc.hp;
    const S = { taken: 0, hits: 0, attacks: 0, dead: false, t: 0, kills: 0, flasks: 0, stuns: 0, stunSec: 0 };
    const hurt = (dmg) => {
      S.hits++; S.taken += dmg; p.hp -= dmg;
      events.emit('player:hurt', { dmg, hp: p.hp });
      if (p.hp <= 0) { p.hp = 0; p.state = 'dead'; S.dead = true; events.emit('player:death', { pos: p.pos.clone() }); return { result: 'dead' }; }
      return { result: 'hit' };
    };
    game.sys.combat = {
      hitPlayer(e, atk) {
        if (p.state === 'dead') return { result: 'ignored' };
        if (gen() < sc.hit) return hurt(atk.dmg);
        events.emit('player:dodge', {}); events.emit('player:evade', {});
        return { result: 'dodge' };
      },
    };
    events.on('enemy:attack', (d) => { if (!d.attack.followOnly) S.attacks++; });
    events.on('enemy:dead', () => S.kills++);
    E.init(game); game.sys.enemies = E; E.ready = true;
    D.init(game); game.sys.director = D; D.needLand = false; D.rng = () => gen();
    D.onNewGame(game.state);
    gen = mulberry(seed); // THREE 객체의 uuid도 Math.random을 쓴다: 만든 메시 수가 달라져도 싸움은 같은 난수로 시작한다
    let i = 0, total = 0;
    for (const [kind, n, o] of sc.foes) for (let k = 0; k < n; k++, i++, total++) {
      const a = (i / 6) * Math.PI * 2, r = 5 + (i % 3) * 1.5;
      const { hpx, ...so } = o || {};
      const e = E.spawn(kind, p.pos.x + Math.sin(a) * r, p.pos.z + Math.cos(a) * r, { aggro: true, noBurrow: true, noCorpse: true, packId: 'enc', ...so });
      const k = (sc.hpx || 1) * (hpx || 1);
      if (e && k !== 1) { e.hpMax = Math.round(e.hpMax * k); e.hp = e.hpMax; }
    }
    let hitT = 0.6, wake = -1;
    for (let t = 0; t < (sc.max || 180); t += DT) {
      game.time = t; S.t = t;
      if (p.state === 'dead') break;
      // 사냥꾼이 튕겨내면 몸이 굳는다(enemies._enemyParry가 stunT를 준다). 풀어 주는 것은 Walker.step이고 여기서는 부르지 않으므로 그만큼 지나면 직접 깨운다
      if (p.state === 'hitstun' || p.state === 'knockdown') { if (wake < 0) { wake = t + (p.stunT || 0); S.stuns++; } S.stunSec += DT; if (t >= wake) { p.state = 'idle'; wake = -1; } } else wake = -1;
      if (sc.dmg > 0) {
        if (p.hp < p.hpMax * 0.4 && game.state.items.flask > 0 && p.state !== 'flask') { game.state.items.flask--; S.flasks++; p.state = 'flask'; p.flaskT = 0.8; events.emit('player:flask', {}); }
        if (p.state === 'flask') { p.flaskT -= DT; if (p.flaskT <= 0) { p.state = 'idle'; p.hp = Math.min(p.hpMax, p.hp + p.hpMax * 0.4); } }
        hitT -= DT;
        if (hitT <= 0 && p.state === 'idle') {
          hitT = 0.8;
          let best = null;
          for (const e of E.list) if (e.alive && e.aggro && !e.hidden && e.dist < 4.5 && (!best || e.dist < best.dist)) best = e;
          if (best) { p.yaw = Math.atan2(best.pos.x - p.pos.x, best.pos.z - p.pos.z); E.applyHit(best, { dmg: sc.dmg, poiseDmg: 10, kind: 'light', attacker: p }); }
        }
        if (S.kills >= total) break;
      }
      E.update(DT, game);
      D.update(DT, game);
    }
    E.despawnAll();
    return { ...S, lostPct: S.taken / sc.hp, atkPerMin: S.attacks / Math.max(1, S.t) * 60 };
  } finally { Math.random = old; physics.interior = wasInterior; }
}

export const SEEDS = Array.from({ length: 20 }, (_, i) => 11 + i * 13); // 한 판의 표준편차가 3초라 다섯 판으로는 평균이 1.3초씩 흔들렸다
export const avg = (f) => SEEDS.reduce((a, s) => a + f(s), 0) / SEEDS.length;
export const IDLE = (mode, foes) => ({ mode, foes, hp: 100, hit: 1, dmg: 0, flasks: 0, max: 180 });
/** 권장 레벨 3의 보통 플레이어: 체력 108, 0.8초마다 28(쇠파이프 +0, 근력 11), 닿는 공격의 35%를 맞는다, 병 3개 */
export const CAMP = (mode) => ({ mode, level: 3, foes: [['chaff', 4], ['unripe', 1], ['unripe', 1, { affixes: ['volatile'], levelMul: 1.25, leader: true, hpx: mode === 'open' ? POI_RULES.campEliteHp : 1 }]], hpx: mode === 'open' ? POI_RULES.campHp : 1, hp: 108, hit: 0.35, dmg: 28, flasks: 3, max: 240 });

/** 사냥꾼이 이끄는 야영지(권장 레벨의 보통 플레이어). 쓰러지면 거기서 끊기므로 체력을 크게 두고 싸움이 끝나는지, 얼마나 굳어 있었는지를 본다. */
export const HUNTER_CAMP = (id) => { const P = POI_BY_ID[id], o = { region: P.region }; return { mode: 'open', level: P.level, foes: [...P.foes.map(([k, n]) => [k, n, o]), [P.elite[0], 1, { ...o, affixes: P.elite[1], levelMul: 1.25, leader: true, hpx: POI_RULES.campEliteHp }]], hpx: POI_RULES.campHp, hp: 20000, hit: 0.35, dmg: 28 * (1 + 0.09 * (P.level - 3)), flasks: 0, max: 240 }; };

/** 스무 시드 평균(초 / 최대 체력 대비 비율). 지형을 굽지 않은 평지에서 잰 값이라 다른 검사는 이 파일을 따로 띄워(--json) 읽는다. */
export function summary() {
  const out = {};
  for (const mode of ['story', 'open']) {
    const c = SEEDS.map((s) => run(CAMP(mode), s));
    out[mode] = {
      idle: avg((s) => run(IDLE(mode, [['chaff', 3]]), s).t), idleMix: avg((s) => run(IDLE(mode, [['chaff', 2], ['shell', 1]]), s).t),
      camp: c.reduce((x, r) => x + r.lostPct, 0) / c.length, campSec: c.reduce((x, r) => x + r.t, 0) / c.length, campDeaths: c.filter((r) => r.dead).length,
    };
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('openpace.sim.mjs') && process.argv.includes('--json')) {
  console.log(JSON.stringify(summary()));
  process.exit(0);
}
if (process.argv[1] && process.argv[1].endsWith('openpace.sim.mjs')) {
  for (const mode of ['story', 'open']) {
    const a = avg((s) => run(IDLE(mode, [['chaff', 3]]), s).t), b = avg((s) => run(IDLE(mode, [['chaff', 2], ['shell', 1]]), s).t);
    const c = SEEDS.map((s) => run(CAMP(mode), s));
    console.log(`${mode.padEnd(5)}  가만히 서서 쓰러지기까지: 쭉정이 3 ${a.toFixed(1)}초 · 쭉정이 2+껍데기 병사 1 ${b.toFixed(1)}초   정예 야영지(레벨 3): 잃은 체력 ${Math.round(c.reduce((x, r) => x + r.lostPct, 0) / c.length * 100)}% (${c.map((r) => Math.round(r.lostPct * 100)).join(', ')}) · ${(c.reduce((x, r) => x + r.t, 0) / c.length).toFixed(0)}초 · 쓰러짐 ${c.filter((r) => r.dead).length}/${c.length}`);
  }
  let bad = 0;
  for (const id of ['camp04', 'camp06']) {
    const sc = HUNTER_CAMP(id), total = sc.foes.reduce((a, f) => a + f[1], 0), R = SEEDS.slice(0, 8).map((s) => run(sc, s));
    const m = (f) => R.reduce((a, r) => a + f(r), 0) / R.length, stuns = R.reduce((a, r) => a + r.stuns, 0), each = R.reduce((a, r) => a + r.stunSec, 0) / Math.max(1, stuns);
    const open = R.filter((r) => r.kills < total).length, ok = POI_BY_ID[id].elite[0] === 'hunter' && open === 0 && stuns > 0 && each > 0.4 && each < 0.55;
    if (!ok) bad++;
    console.log(`${ok ? '' : 'FAIL '}사냥꾼 야영지 ${id}(레벨 ${sc.level}): ${m((r) => r.t).toFixed(0)}초 · 쓰러뜨린 적 ${m((r) => r.kills).toFixed(1)}/${total} · 끝나지 않은 판 ${open}/${R.length} · 튕겨 나가 굳은 것 ${(stuns / R.length).toFixed(1)}번, 한 번에 ${each.toFixed(2)}초`);
  }
  process.exit(bad ? 1 : 0);
}
