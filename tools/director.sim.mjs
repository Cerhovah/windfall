// 전투 연출가 시뮬레이션: 같은 5분짜리 조우 순서를 세 가지 플레이어 성향으로 돌려 긴장 곡선을 비교한다.
// 실제 적 시스템(src/systems/enemies.js)과 연출가(src/systems/director.js)를 그대로 쓰고, 플레이어만 대본으로 움직인다.
// node --import ./tools/_nocss.mjs tools/director.sim.mjs [seed ...] [-v]
// 시드를 주지 않으면 다섯 시드(11, 23, 37, 51, 77)를 돌려 성향별 평균 표를 낸다. -v: 시드마다 시간표·곡선을 모두 찍는다.
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import { Walker } from '../src/player/walker.js';
import { physics } from '../src/world/physicsWorld.js';
import { mulberry } from '../src/data/enemies.js';

const ARGS = process.argv.slice(2);
const VERBOSE = ARGS.includes('-v');
const SEEDS = ARGS.filter((a) => /^\d+$/.test(a)).map(Number);
if (!SEEDS.length) SEEDS.push(11, 23, 37, 51, 77);
let SEED = SEEDS[0];
let gen = mulberry(SEED);
Math.random = () => gen(); // enemies.js가 모듈 로드 때 Math.random을 잡으므로 import 전에 바꿔 둔다
const { enemiesSystem: E } = await import('../src/systems/enemies.js');
const { directorSystem: D } = await import('../src/systems/director.js');

/** 성향: hit = 적 공격이 닿았을 때 맞을 확률, avoid = 피하는 방법 비율, dmg = 0.8초마다 가장 가까운 적에게 주는 피해 */
const PROFILES = {
  '고전(많이 맞음)': { hit: 0.6, avoid: { dodge: 0.7, block: 0.3 }, dmg: 8, heavyEvery: 0 },
  '보통': { hit: 0.28, avoid: { dodge: 0.6, block: 0.25, parry: 0.15 }, dmg: 13, heavyEvery: 5 },
  '숙련(완벽 회피)': { hit: 0.04, avoid: { just: 0.5, parry: 0.3, dodge: 0.2 }, dmg: 19, heavyEvery: 4 },
};
/** 같은 조우 순서(초, [종류, 수]...). 들판 스폰 구역 f0b 안, 5화. */
const SCHEDULE = [
  [10, [['chaff', 4]]],
  [55, [['shell', 2], ['chaff', 3]]],
  [115, [['chaff', 5], ['shell', 1]]],
  [170, [['wolf', 4]]],
  [220, [['shell', 3], ['chaff', 3]]],
];
const DURATION = 300, DT = 1 / 60, HOME = [-440, 530];

function run(name, prof, seed, verbose) {
  SEED = seed;
  gen = mulberry(SEED);
  const events = new EventBus();
  const flags = {};
  const game = {
    events, physics, scene: new THREE.Scene(), mode: 'play', time: 0,
    state: { chapter: 5, ledger: { clock: 0, deaths: 0 }, sugar: 0, essence: 0, items: { flask: 4, flaskMax: 4, emberPot: 0, oil: 0 }, flags, origin: {} },
    sky: { hours: 12, day: 2 }, sys: {}, ui: null, input: { pressed: () => false },
    flag: (k) => flags[k], addInteractable: (it) => it, hitstop() {}, rig: { shake() {}, viewYaw: () => 0 }, fx: { emit() {} },
  };
  const p = new Walker(events); p.game = game; game.player = p;
  p.pos.set(HOME[0], 0, HOME[1]); p.yaw = 0; p.hp = p.hpMax;
  const S = { attacks: 0, hits: 0, avoided: 0, deaths: 0, kills: 0, flasks: 0, punish: 0, calls: 0, feints: 0, variants: 0, morale: 0, reinforce: 0, reinforced: 0, ambush: 0, phaseT: { buildup: 0, peak: 0, relief: 0 }, enemySec: 0, tokT: 0, tokSum: 0, aggSum: 0, intSum: 0, intMax: 0, combatT: 0, tok: { 0: 0, 1: 0, 2: 0, 3: 0 },
    strainSum: 0, strainMax: 0, strugT: 0, strongT: 0, peakWaves: 0, peakElites: 0, peakAdds: 0, refunds: 0, fled: 0,
    atkBy: { buildup: 0, peak: 0, relief: 0 }, combatBy: { buildup: 0, peak: 0, relief: 0 }, aggroPeakMax: 0, strainPeakSum: 0, strainOffSum: 0 };
  let deadT = 0;
  const pick = (table) => { let r = gen(); for (const k in table) { r -= table[k]; if (r <= 0) return k; } return Object.keys(table)[0]; };
  game.sys.combat = {
    hitPlayer(e, atk) {
      if (p.state === 'dead') return { result: 'ignored' };
      // 붉은 결(튕겨내기 불가)은 튕겨낼 수 없다: 튕겨내려던 몫은 맞는다
      if (gen() < prof.hit) return hurt(atk.dmg);
      const how = pick(prof.avoid);
      if (how === 'parry' && atk.unparryable) return hurt(atk.dmg);
      S.avoided++;
      if (how === 'just') { events.emit('player:dodge', {}); events.emit('player:evade', {}); events.emit('combat:justdodge', { attacker: e }); return { result: 'dodge' }; }
      if (how === 'dodge') { events.emit('player:dodge', {}); events.emit('player:evade', {}); return { result: 'dodge' }; }
      if (how === 'parry') { events.emit('player:parry', { attacker: e }); events.emit('combat:parry', { attacker: e }); E.onParried(e); return { result: 'parry' }; }
      events.emit('player:block', {}); p.hp -= atk.dmg * 0.2;
      return { result: 'block' };
    },
  };
  function hurt(dmg) {
    S.hits++;
    p.hp -= dmg;
    events.emit('player:hurt', { dmg, hp: p.hp });
    if (p.hp <= 0) { p.hp = 0; p.state = 'dead'; deadT = 3; S.deaths++; game.state.ledger.deaths++; game.state.ledger.clock = Math.min(10, game.state.ledger.clock + 1); events.emit('player:death', { pos: p.pos.clone() }); return { result: 'dead' }; }
    return { result: 'hit' };
  }
  events.on('enemy:attack', (d) => { if (!d.attack.followOnly || d.attack.variant) { S.attacks++; S.atkBy[D.core.phase]++; } });
  events.on('enemy:dead', () => S.kills++);
  events.on('enemy:punish', () => S.punish++);
  events.on('enemy:call', () => S.calls++);
  events.on('enemy:feint', () => S.feints++);
  events.on('enemy:windup', (d) => { if (d.variant && d.variant !== 'feint') S.variants++; });
  events.on('enemy:morale', (d) => { S.morale++; S.fled += d.fled || 0; });
  events.on('director:refund', () => S.refunds++);
  events.on('director:reinforce', (d) => { if (d.why === 'peak') { S.peakWaves++; S.peakAdds += d.n; if (d.elite) S.peakElites++; S.reinforced += d.n; return; } S.reinforce++; S.reinforced += d.n; });
  events.on('director:ambush', (d) => { S.ambush++; S.reinforced += d.n; });
  const phaseLog = [];
  events.on('director:phase', (d) => phaseLog.push(`${game.time.toFixed(0)}s→${d.phase}`));
  E.init(game); game.sys.enemies = E; E.ready = true;
  D.init(game); game.sys.director = D; D.needLand = false; D.rng = () => gen();
  D.onNewGame(game.state);

  const rows = [], curve = [];
  let next = 0, hitT = 0, swing = 0;
  for (let t = 0; t < DURATION; t += DT) {
    game.time = t;
    while (next < SCHEDULE.length && t >= SCHEDULE[next][0]) {
      let i = 0;
      for (const [kind, n] of SCHEDULE[next][1]) for (let k = 0; k < n; k++, i++) {
        const a = (i / 6) * Math.PI * 2 + next, r = 9 + (i % 3) * 1.5;
        E.spawn(kind, p.pos.x + Math.sin(a) * r, p.pos.z + Math.cos(a) * r, { aggro: true, noBurrow: true, noCorpse: true, leader: k === 0 && n >= 3, packId: 'enc' + next, tagName: '박정우' });
      }
      next++;
    }
    if (p.state === 'dead') {
      deadT -= DT;
      if (deadT <= 0) { p.state = 'idle'; p.hp = p.hpMax; game.state.items.flask = game.state.items.flaskMax; events.emit('player:revive', {}); }
    } else {
      // 병: 체력 45% 아래에서 한 병(0.8초 동안 무방비 → 적이 노릴 수 있다)
      if (p.hp < p.hpMax * 0.45 && game.state.items.flask > 0 && p.state !== 'flask') { game.state.items.flask--; S.flasks++; p.state = 'flask'; p.flaskT = 0.8; events.emit('player:flask', {}); }
      if (p.state === 'flask') { p.flaskT -= DT; if (p.flaskT <= 0) { p.state = 'idle'; p.hp = Math.min(p.hpMax, p.hp + p.hpMax * 0.4); } }
      // 공격: 0.8초마다 가장 가까운 적을 친다. heavyEvery번째는 강공격(보호막을 깬다).
      hitT -= DT;
      if (hitT <= 0 && p.state === 'idle') {
        hitT = 0.8;
        let best = null;
        for (const e of E.list) if (e.alive && e.aggro && !e.hidden && e.dist < 4.5 && (!best || e.dist < best.dist)) best = e;
        if (best) { swing++; const heavy = prof.heavyEvery > 0 && swing % prof.heavyEvery === 0; p.yaw = Math.atan2(best.pos.x - p.pos.x, best.pos.z - p.pos.z); E.applyHit(best, { dmg: prof.dmg * (heavy ? 1.6 : 1), poiseDmg: heavy ? 26 : 10, kind: heavy ? 'heavy' : 'light' }); }
      }
    }
    E.update(DT, game);
    D.update(DT, game);
    const d = D.core;
    S.phaseT[d.phase] += DT; S.intSum += d.intensity; S.intMax = Math.max(S.intMax, d.intensity);
    if (E.aggroCount > 0) {
      const sn = d.strain();
      S.enemySec += E.aggroCount * DT; S.combatT += DT; S.tokSum += d.tokens() * DT; S.aggSum += d.aggression() * DT; S.tok[d.tokens()] += DT;
      S.combatBy[d.phase] += DT; S.strainSum += sn * DT; S.strainMax = Math.max(S.strainMax, sn);
      if (d.struggling) S.strugT += DT; if (d.strong) S.strongT += DT;
      if (d.phase === 'peak') { S.aggroPeakMax = Math.max(S.aggroPeakMax, E.aggroCount); S.strainPeakSum += sn * DT; } else S.strainOffSum += sn * DT;
    }
    const sec = Math.round(t / DT);
    if (sec % 120 === 0) curve.push(d.strain());
    if (sec % 900 === 0) rows.push(`${String(Math.round(t)).padStart(4)}s  ${d.phase.padEnd(7)}  I ${d.intensity.toFixed(2)}  공격권 ${d.tokens()}  압박 ${d.aggression().toFixed(2)}  어그로 ${String(E.aggroCount).padStart(2)}  체력 ${String(Math.round((p.hp / p.hpMax) * 100)).padStart(3)}%  병 ${game.state.items.flask}  실력 ${d.skill.toFixed(2)}${d.strong ? ' 강함' : d.struggling ? ' 몰림' : ''}`);
  }
  E.despawnAll();
  const c = Math.max(1e-6, S.combatT);
  const per = (n, t) => (t > 1 ? (n / t) * 60 : 0);
  const R = {
    name, S, stats: { ...D.core.stats }, avgTok: S.tokSum / c, avgAgg: S.aggSum / c, avgInt: S.intSum / (DURATION / DT),
    atkPerMin: (S.attacks / c) * 60, perEnemy: (S.attacks / Math.max(1, S.enemySec)) * 60, hitsPerMin: (S.hits / c) * 60,
    strain: S.strainSum / c, strainMax: S.strainMax, strug: S.strugT / c, strong: S.strongT / c, tok3: S.tok[3] / c, tok1: S.tok[1] / c,
    atkPeak: per(S.atkBy.peak, S.combatBy.peak), atkBuild: per(S.atkBy.buildup, S.combatBy.buildup), atkRelief: per(S.atkBy.relief, S.combatBy.relief),
    strainPeak: S.combatBy.peak > 1 ? S.strainPeakSum / S.combatBy.peak : 0, strainOff: S.strainOffSum / Math.max(1e-6, c - S.combatBy.peak),
    combat: S.combatT,
  };
  if (!verbose) return R;
  const bars = ' ▁▂▃▄▅▆▇█';
  const spark = curve.map((v) => bars[Math.min(8, Math.round(v * 8))]).join('');
  console.log(`\n=== ${name} (시드 ${seed}, 맞을 확률 ${prof.hit}, 한 방 ${prof.dmg}) ===`);
  console.log(rows.join('\n'));
  console.log(`실력 대비 긴장도 곡선(2초 간격, 0~1): ${spark}`);
  console.log(`단계 전환: ${phaseLog.join(' ') || '-'}`);
  const pct = (v) => `${Math.round((v / DURATION) * 100)}%`;
  console.log(`단계 비율  고조 ${pct(S.phaseT.buildup)} · 절정 ${pct(S.phaseT.peak)} · 이완 ${pct(S.phaseT.relief)}   절정 ${D.core.stats.peaks}회 · 이완 ${D.core.stats.reliefs}회`);
  console.log(`교전 ${S.combatT.toFixed(0)}초  평균 긴장도 ${R.avgInt.toFixed(2)} (최고 ${S.intMax.toFixed(2)})  실력 대비 ${R.strain.toFixed(2)} (최고 ${R.strainMax.toFixed(2)})  평균 공격권 ${R.avgTok.toFixed(2)} [1: ${Math.round(R.tok1 * 100)}% · 2: ${Math.round((S.tok[2] / c) * 100)}% · 3: ${Math.round(R.tok3 * 100)}%]  평균 압박 배율 ${R.avgAgg.toFixed(2)}`);
  console.log(`적 공격 ${S.attacks}회 (교전 1분당 ${R.atkPerMin.toFixed(1)} — 고조 ${R.atkBuild.toFixed(1)} · 절정 ${R.atkPeak.toFixed(1)} · 이완 ${R.atkRelief.toFixed(1)}, 적 한 체가 1분에 ${R.perEnemy.toFixed(1)}회)  맞음 ${S.hits} · 피함 ${S.avoided}  사망 ${S.deaths}  병 ${S.flasks}  처치 ${S.kills}`);
  console.log(`절정 증원 ${S.peakWaves}회(정예 ${S.peakElites}, +${S.peakAdds}체) · 증원 ${S.reinforce}회 · 매복 ${S.ambush}회 · 추가 ${S.reinforced}체 (호출 시도 ${S.calls}회, 거둠 ${S.refunds})  응징 돌진 ${S.punish}  속임 동작 ${S.feints} · 변형 공격 ${S.variants}  사기 붕괴 ${S.morale}(달아남 ${S.fled})`);
  return R;
}

const names = Object.keys(PROFILES);
const all = names.map(() => []);
for (let si = 0; si < SEEDS.length; si++) names.forEach((name, i) => all[i].push(run(name, PROFILES[name], SEEDS[si], VERBOSE || (si === 0 && SEEDS.length === 1))));
const avg = (list, f) => list.reduce((a, r) => a + f(r), 0) / list.length;
const rng = (list, f) => { const v = list.map(f); return `${Math.min(...v).toFixed(1)}~${Math.max(...v).toFixed(1)}`; };
const pad = (v, n) => String(v).padStart(n);
console.log(`\n=== 성향별 비교 (시드 ${SEEDS.join(', ')} 평균, 같은 5분 조우) ===`);
console.log('성향              받는 공격/교전 1분 (시드별 범위)  맞음/분  몰림  강함  공격권 1·3 비율  압박  실력 대비 긴장도 평균·최고  절정  절정 증원(정예)  절정 때 공격/분·긴장  그 밖  증원·호출·매복  변형  사망');
const sum = names.map((name, i) => {
  const L = all[i];
  const o = {
    name, atk: avg(L, (r) => r.atkPerMin), hit: avg(L, (r) => r.hitsPerMin), strug: avg(L, (r) => r.strug), strong: avg(L, (r) => r.strong), tok1: avg(L, (r) => r.tok1), tok3: avg(L, (r) => r.tok3),
    agg: avg(L, (r) => r.avgAgg), strain: avg(L, (r) => r.strain), strainMax: avg(L, (r) => r.strainMax), peaks: avg(L, (r) => r.stats.peaks), waves: avg(L, (r) => r.S.peakWaves), elites: avg(L, (r) => r.S.peakElites),
    atkPeak: avg(L, (r) => r.atkPeak), strainPeak: avg(L, (r) => r.strainPeak), atkOff: avg(L, (r) => (r.atkBuild * r.S.combatBy.buildup + r.atkRelief * r.S.combatBy.relief) / Math.max(1e-6, r.S.combatBy.buildup + r.S.combatBy.relief)), strainOff: avg(L, (r) => r.strainOff),
    rein: avg(L, (r) => r.stats.reinforce), calls: avg(L, (r) => r.stats.calls), amb: avg(L, (r) => r.stats.ambush), variants: avg(L, (r) => r.S.variants + r.S.feints), deaths: avg(L, (r) => r.S.deaths), reliefs: Math.min(...L.map((r) => r.stats.reliefs)), fled: avg(L, (r) => r.S.fled),
    tok: avg(L, (r) => r.avgTok), int: avg(L, (r) => r.avgInt),
  };
  console.log(`${name.padEnd(14)}  ${pad(o.atk.toFixed(1), 6)} (${rng(L, (r) => r.atkPerMin)})        ${pad(o.hit.toFixed(1), 5)}  ${pad(Math.round(o.strug * 100), 3)}%  ${pad(Math.round(o.strong * 100), 3)}%  ${pad(Math.round(o.tok1 * 100), 3)}% · ${pad(Math.round(o.tok3 * 100), 2)}%      ${o.agg.toFixed(2)}  ${o.strain.toFixed(2)} · ${o.strainMax.toFixed(2)}               ${o.peaks.toFixed(1)}   ${o.waves.toFixed(1)} (${o.elites.toFixed(1)})        ${pad(o.atkPeak.toFixed(1), 5)} · ${o.strainPeak.toFixed(2)}        ${pad(o.atkOff.toFixed(1), 5)} · ${o.strainOff.toFixed(2)}  ${o.rein.toFixed(1)}/${o.calls.toFixed(1)}/${o.amb.toFixed(1)}  ${o.variants.toFixed(1)}  ${o.deaths.toFixed(1)}`);
  return o;
});
const [weak, mid, strong] = sum;
const okLower = weak.atk < mid.atk * 0.75 && weak.atk < strong.atk * 0.8;
const okPeaks = strong.waves >= 1 && strong.atkPeak > strong.atkOff && strong.strainPeak > strong.strainOff * 1.15 && strong.tok3 > 0.05;
const okDiff = strong.tok > weak.tok && strong.agg > weak.agg && weak.int > strong.int;
const okRelief = sum.every((r) => r.reliefs >= 1);
const okFlee = sum.every((r) => r.fled === 0);
console.log(`\n몰린 성향이 받는 공격이 뚜렷이 적은가(보통의 75%, 숙련의 80% 미만): ${okLower ? '예' : '아니오'}  (${weak.atk.toFixed(1)} vs ${mid.atk.toFixed(1)} · ${strong.atk.toFixed(1)})`);
console.log(`숙련 성향에 내용 있는 절정이 오는가(절정 증원 ≥ 1, 절정 때 공격·긴장이 평소보다 높다): ${okPeaks ? '예' : '아니오'}  (공격/분 ${strong.atkPeak.toFixed(1)} vs ${strong.atkOff.toFixed(1)}, 긴장 ${strong.strainPeak.toFixed(2)} vs ${strong.strainOff.toFixed(2)})`);
console.log(`압박이 성향에 따라 달라지는가(숙련 쪽 공격권·배율이 높고, 고전 쪽 긴장도가 높다): ${okDiff ? '예' : '아니오'}`);
console.log(`모든 성향·모든 시드에서 이완 단계가 나오는가: ${okRelief ? '예' : '아니오'}    달아난 적이 없는가: ${okFlee ? '예' : '아니오'}`);
process.exit(okLower && okPeaks && okDiff && okRelief && okFlee ? 0 : 1);
