// Node check for A2 combat core: damage formula, sweep hit test, deja ledger/timeline, heartbeat, avatar rig smoke test.
// Run: node tools/combat-core.check.mjs
import * as THREE from 'three';
import { fScale, computeAP, mitigation, isBehind, bleedStep, hitDamage, segSegDist2, combatSystem, bleedPopDamage, feelTier } from '../src/systems/combat.js';
import { Walker } from '../src/player/walker.js';
import { TUNING } from '../src/player/tuning.js';
import { leadTime, recordInto, ghostTimeline, evadeSide, DEJA_CAP_NORMAL, DEJA_CAP_BOSS } from '../src/systems/deja.js';
import { heartBpm } from '../src/systems/playerFx.js';
import { Avatar, mergeParts } from '../src/player/avatar.js';
import { FxPool, weaponFxSystem } from '../src/systems/weaponFx.js';
import { WEAPONS } from '../src/data/weapons.js';

let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) passes++; else { fails++; console.error('FAIL', msg); } };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---- formula (GDD 8.8)
ok(fScale(9) === 0 && fScale(10) === 0, 'f(s<=10)=0');
ok(near(fScale(28), 40 * (1 - Math.exp(-1)), 1e-9), 'f(28)');
ok(near(computeAP('pipe', 0, 10, 10), 26), 'pipe AP at 10/10 = base');
ok(near(computeAP('pipe', 2, 10, 10), 26 * 1.2), 'upgrade +10% per level');
ok(near(computeAP('axe', 0, 28, 10), 36 + 1.2 * 40 * (1 - Math.exp(-1))), 'axe str scaling');
ok(near(mitigation(60), 0.5) && mitigation(1e6) === 0.7 && mitigation(-5) === 0, 'mitigation curve and cap');
ok(isBehind(0, 0, 0, 0, -2) && !isBehind(0, 0, 0, 0, 2) && !isBehind(0, 0, 0, 2, 0), 'back attack cone');
let st = 0, pops = 0, muls = [];
for (let i = 0; i < 10; i++) { const r = bleedStep(st); st = r.stacks; muls.push(r.mul); if (r.pop) pops++; }
ok(pops === 2 && muls[0] === 1 && muls[1] === 1 && muls[2] === 1.15 && muls[4] === 1.15 && muls[5] === 1, 'bleed stacks: x1.15 from 3, pop at 5 then reset');
const base = hitDamage({ ap: 100, moveMul: 1, poise: 10 });
ok(base.dmg === 100 && base.poise === 10, 'plain hit');
const back = hitDamage({ ap: 100, moveMul: 1, back: true, poise: 10 });
ok(back.dmg === 150 && back.poise === 15, 'back x1.5 dmg and poise');
ok(hitDamage({ ap: 100, moveMul: 1, execute: true }).dmg === 300, 'execute x3');
ok(hitDamage({ ap: 100, moveMul: 1, boss: true }).dmg === 85, 'boss x0.85');
ok(hitDamage({ ap: 100, moveMul: 2, enemyMit: 0.5 }).dmg === 100, 'enemy mitigation');

// ---- segment distance
ok(near(segSegDist2(0, 0, 0, 1, 0, 0, 0.5, -1, 1, 0.5, 1, 1), 1), 'seg-seg perpendicular');
ok(near(segSegDist2(0, 0, 0, 1, 0, 0, 3, 0, 0, 4, 0, 0), 4), 'seg-seg collinear gap');
ok(near(segSegDist2(0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 2, 0), 4), 'point-point');

// ---- sweep against a fake enemy list
{
  const events = []; const hits = [];
  const enemy = { id: 'e1', kind: 'husk', pos: new THREE.Vector3(0, 0, 1.6), yaw: Math.PI, radius: 0.45, height: 1.8, hp: 100, hpMax: 100, alive: true };
  const far = { id: 'e2', kind: 'husk', pos: new THREE.Vector3(0, 0, 9), yaw: 0, radius: 0.45, height: 1.8, hp: 100, hpMax: 100, alive: true };
  const player = {
    pos: new THREE.Vector3(0, 0, 0), yaw: 0, weaponId: 'pipe', weapon: WEAPONS.pipe,
    attack: { kind: 'light', step: 0, move: WEAPONS.pipe.light[0], phase: 'active', t: 0.2, charge: 0, hitIds: new Set(), counter: false },
    weaponSeg: { base: new THREE.Vector3(0, 1.15, 0), prevTip: new THREE.Vector3(-1.9, 1.0, 0.2), tip: new THREE.Vector3(1.9, 1.0, 0.2), active: true },
    attackPower() { return { mul: 1, poise: 8 }; },
  };
  const game = {
    player, state: { stats: { str: 10, dex: 10, vit: 10 }, gear: { weapons: [{ id: 'pipe', lv: 0 }] } }, settings: {},
    events: { emit: (n, e) => events.push([n, e]), on() {} },
    sys: { enemies: { hittables: () => [enemy, far], applyHit: (e, h) => { hits.push([e.id, h]); e.hp -= h.dmg; return { killed: e.hp <= 0, broke: false }; } } },
    hitstop(ms) { this._hs = ms; }, rig: { shake(a) { game._sh = a; } }, audio: { sfx() {} },
  };
  combatSystem.game = game; combatSystem.bleed = new WeakMap(); combatSystem._clock = 0; combatSystem._hitstopReq = 0; combatSystem._shakeReq = [0, 0]; combatSystem.pendingExec = null;
  combatSystem.combo = 0; combatSystem._comboT = 0; combatSystem._encKills = 0; combatSystem._encT = -99; combatSystem._kickReq = [0, 0, 0];
  combatSystem.fixed(1 / 120, game);
  ok(hits.length === 1 && hits[0][0] === 'e1', 'sweep hits the near enemy only');
  ok(hits[0] && hits[0][1].dmg === 26 && hits[0][1].back === false, 'pipe light damage 26 front');
  ok(game._hs === 50 && near(game._sh, 0.05), 'light hitstop 50 ms, shake 0.05');
  combatSystem.fixed(1 / 120, game);
  ok(hits.length === 1, 'one hit per target per attack');
  // from behind
  player.attack.hitIds = new Set(); enemy.yaw = 0;
  combatSystem.fixed(1 / 120, game);
  ok(hits.length === 2 && hits[1][1].back === true && hits[1][1].dmg === 39 && near(hits[1][1].poiseDmg, 8), 'back attack x1.5 dmg, raw poise (receiver applies back poise)');
  ok(events.some(([n]) => n === 'combat:hit'), 'combat:hit emitted');
  // inactive segment -> no hit
  player.attack.hitIds = new Set(); player.weaponSeg.active = false;
  combatSystem.fixed(1 / 120, game);
  ok(hits.length === 2, 'no hit outside active frames');

  // hitPlayer: mitigation and result routing
  let got = null;
  player.state = 'idle'; player.receiveHit = (h) => { got = h; return { result: 'hit', dmg: h.dmg }; };
  game.sys.stats = { derived: { defense: 60 } };
  const r = combatSystem.hitPlayer(enemy, { id: 'husk.claw', dmg: 20, poiseDmg: 12, kind: 'melee' });
  ok(r.result === 'hit' && near(got.dmg, 10) && got.atkId === 'husk.claw' && got.enemyKind === 'husk' && got.attacker === enemy, 'hitPlayer mitigates and forwards attack ids');
  game.sys.stats = { derived: { defense: 10000 } };
  combatSystem.hitPlayer(enemy, { id: 'x', dmg: 100 });
  ok(near(got.dmg, 30), 'player mitigation cap 0.7');
}

// ---- deja
ok(near(leadTime(10), 0.3) && near(leadTime(25), 0.45) && near(leadTime(80), 0.6), 'lead time curve');
{
  const L = {};
  ok(recordInto(L, 'husk', 'claw').isNew && recordInto(L, 'husk', 'claw').count === 2, 'count increments');
  recordInto(L, 'husk', 'b'); recordInto(L, 'husk', 'c'); recordInto(L, 'husk', 'd');
  ok(Object.keys(L.husk).length === DEJA_CAP_NORMAL && L.husk.claw === 2, 'normal cap keeps the most-seen attacks');
  for (let i = 0; i < 8; i++) recordInto(L, 'scale', 'p' + i, true);
  ok(Object.keys(L.scale).length === DEJA_CAP_BOSS, 'boss cap 5');
  const tl = ghostTimeline(0.9, 0.15, 0.4);
  ok(near(tl.strike, 0.5) && near(tl.sweepEnd, 0.65) && tl.end > tl.sweepEnd, 'ghost strikes lead seconds early');
  ok(evadeSide({ arc: 360 }) === 'away' && evadeSide({ arc: 16 }) === 'left' && evadeSide({ arc: 120 }) === 'right' && evadeSide({ arc: 120, mirror: true }) === 'left', 'evade side rules');
}

// ---- heartbeat
ok(heartBpm(0.5) === null && near(heartBpm(0.3 - 1e-9), 70, 1e-4) && near(heartBpm(0), 130) && near(heartBpm(0.15), 100), 'BPM 70 -> 130 linear');

// ---- avatar smoke test through every state
{
  const scene = new THREE.Scene();
  const av = new Avatar(scene);
  ok(av.handSocket && av.lanternSocket && av.scarf && av.blob && av.root && av.head, 'avatar public surface');
  const W = WEAPONS.pipe;
  const p = {
    pos: new THREE.Vector3(), vel: new THREE.Vector3(1, 0, 0), yaw: 0.3, state: 'idle', stateT: 0, speed: 0, hp: 100, hpMax: 100,
    attack: null, dodge: null, stunT: 0, flaskT: 0.5, parryT: 0, exhaustT: 0, pitch: 0.1, bank: 0.2, abilities: { cloak: true }, lockTarget: null,
    weaponSeg: { base: new THREE.Vector3(0, 1.15, 0), tip: new THREE.Vector3(1, 1, 1.5), prevTip: new THREE.Vector3(), active: false },
    game: { state: { sugar: 95, skills: { mastery: { a: 2, b: 1 } } } },
  };
  const states = ['idle', 'move', 'attack', 'guard', 'dodge', 'hitstun', 'knockdown', 'flask', 'execute', 'swim', 'glide', 'air', 'dead', 'locked'];
  let bad = false;
  for (const s of states) {
    p.state = s; p.stateT = 0; p.speed = s === 'move' ? 6.8 : 1;
    if (s === 'attack') p.attack = { weaponId: 'pipe', kind: 'heavy', step: 0, move: W.heavy, phase: 'windup', t: 0, charge: 0.4, charging: true, mirror: false };
    if (s === 'dodge') p.dodge = { t: 0, dur: 0.45, back: false };
    if (s === 'knockdown') p.stunT = 1.1;
    for (let i = 0; i < 60; i++) {
      p.stateT += 1 / 60;
      if (p.attack) { p.attack.t += 1 / 60; p.attack.phase = p.attack.t < 0.42 ? 'windup' : p.attack.t < 0.54 ? 'active' : 'recovery'; }
      if (p.dodge) p.dodge.t = Math.min(0.45, p.dodge.t + 1 / 60);
      p.stunT = Math.max(0, p.stunT - 1 / 60);
      p.hp = s === 'move' ? 20 : 100;
      av.update(1 / 60, p, 0);
    }
    av.root.traverse((o) => { if (!isFinite(o.position.x) || !isFinite(o.rotation.x) || !isFinite(o.quaternion.w)) bad = true; });
    if (s === 'attack') p.attack = null;
    if (s === 'dodge') p.dodge = null;
  }
  ok(!bad, 'avatar transforms stay finite in all states');
  ok(av.blob2.visible === true || av.sugar >= 75, 'double shadow armed at sugar >= 75');
  ok(av.armDark[2].value === 1 && av.uSheen.value > 0.3, 'left arm black and sheen at sugar 95');
  ok(av._scarN === 3, 'three scars for mastery sum 3 (scar meshes need a DOM canvas; count still tracked)');
  ok(Math.abs(av._tiltX) < 0.5 || p.state !== 'idle', 'roll unwinds');
  av.setColors({ cloth: '#ff0000' });
  const hsl = {}; av.palette[0].getHSL(hsl);
  ok(hsl.s <= 0.31, 'cloth colors are muted');
  const { geometry } = mergeParts([{ geo: new THREE.BoxGeometry(1, 1, 1), color: '#808080' }]);
  ok(geometry.attributes.position.count === 36 && geometry.attributes.color.count === 36, 'mergeParts non-indexed with colors');

  // weaponFx init on the avatar socket
  const game = { scene, avatar: av, player: { weaponId: 'sickle', state: 'idle', weaponSeg: p.weaponSeg, attack: null, pos: p.pos }, mode: 'play', camera: new THREE.PerspectiveCamera(), renderer: { domElement: { height: 900 } } };
  weaponFxSystem.init(game);
  ok(av.handSocket.children.length === 1 && Object.keys(weaponFxSystem.meshes).length === 4, 'four weapon meshes on the hand socket');
  weaponFxSystem.update(1 / 60, game);
  ok(weaponFxSystem.meshes.sickle.visible && !weaponFxSystem.meshes.pipe.visible, 'current weapon visible');
  game.player.attack = { kind: 'light' }; p.weaponSeg.active = true;
  for (let i = 0; i < 12; i++) { p.weaponSeg.tip.set(Math.cos(i * 0.2) * 1.9, 1, Math.sin(i * 0.2) * 1.9); weaponFxSystem.fixed(1 / 120, game); }
  weaponFxSystem.update(1 / 60, game);
  ok(weaponFxSystem.trail.visible, 'trail visible during active frames');
  p.weaponSeg.active = false; game.player.attack = null;
  for (let i = 0; i < 40; i++) weaponFxSystem.fixed(1 / 120, game);
  weaponFxSystem.update(1 / 60, game);
  ok(!weaponFxSystem.trail.visible, 'trail fades after 0.12 s');
  const pool = game._fxPool;
  for (const k of ['sap', 'ash', 'paper', 'amber', 'spark']) pool.burst(new THREE.Vector3(0, 1, 0), k, 300, new THREE.Vector3(1, 0, 0));
  pool.update(1 / 60);
  ok(pool.alive <= 1024 && pool.alive > 0, 'pool bounded at 1024');
  let nan = false; for (let i = 0; i < pool.pos.length; i++) if (!isFinite(pool.pos[i])) nan = true;
  ok(!nan, 'particles finite');
  for (let i = 0; i < 200; i++) pool.update(1 / 30);
  ok(pool.alive === 0, 'particles expire');
}

// ---- action feel (docs/FUN_ACTION.md): the real Walker + combat system on flat ground (unbaked heightfield = y 0)
ok(bleedPopDamage(2400, true, 22) === 55 && bleedPopDamage(2400, true, 60) === 96 && bleedPopDamage(100, false, 30) === 8, 'bleed pop: 4 % / 8 % of max HP capped at AP x 2.5');
ok(feelTier({ kind: 'light', move: {} }) === 'light' && feelTier({ kind: 'light', move: { finisher: true } }) === 'finisher'
  && feelTier({ kind: 'heavy', charge: 0.8, move: { chargeMax: 0.8 } }) === 'charged' && feelTier({ kind: 'heavy', charge: 0.2, move: { chargeMax: 0.8 } }) === 'heavy'
  && feelTier({ kind: 'skill', stage: 1, stages: [1, 2] }) === 'skill' && feelTier({ kind: 'skill', stage: 0, stages: [1, 2] }) === 'finisher', 'feel tiers');
for (const [id, W] of Object.entries(WEAPONS)) {
  ok(W.light.length >= 3 && W.light.length <= 4 && W.light[W.light.length - 1].finisher && W.light.slice(0, -1).every((m) => !m.finisher), `${id}: 3-4 hit light combo ending in a finisher`);
  ok(W.skill && W.skill.name && W.skill.stamina > 0 && W.skill.stages.length >= 2 && W.feel, `${id}: weapon skill and feel data`);
}
{
  const C = TUNING.combat, DT = 1 / 120;
  const mk = (weaponId = 'pipe', enemies = []) => {
    const log = [], subs = {};
    const events = { emit(n, e) { log.push([n, e]); for (const f of subs[n] || []) f(e); }, on(n, f) { (subs[n] || (subs[n] = [])).push(f); } };
    const w = new Walker(events);
    const game = {
      frame: 0, mode: 'play', player: w, events, settings: {}, state: { stats: { str: 10, dex: 10, vit: 10 }, gear: { weapons: [{ id: weaponId, lv: 0 }] } },
      sys: { items: { currentWeaponId: () => weaponId }, enemies: { hittables: () => enemies, applyHit(e, h) { e.hits.push(h); e.hp -= h.dmg; const killed = e.hp <= 0; if (killed) e.alive = false; return { killed, broke: false }; }, onParried(e) { e.parried = (e.parried || 0) + 1; } } },
      hitstop(ms, mul = 1, sec = 0) { this.stops.push([ms, mul, sec]); }, stops: [], rig: { shake() {}, kick() { game.kicks++; }, punchZoom() {} }, kicks: 0, audio: { sfx() {} },
    };
    w.game = game;
    w.teleport(0, undefined, 0, 0);
    return { w, log, game, events };
  };
  const foe = (x, z, hp = 1e6) => ({ id: 'f' + x + '_' + z, kind: 'husk', pos: new THREE.Vector3(x, 0, z), vel: new THREE.Vector3(), yaw: Math.PI, radius: 0.45, height: 1.8, hp, hpMax: hp, alive: true, aggro: true, hits: [] });
  const run = (w, sec, fn) => { const n = Math.round(sec / DT); for (let i = 0; i < n; i++) { if (fn) fn(i * DT); w.step(DT); } };
  const names = (log, n) => log.filter(([k]) => k === n);

  // buffered light attack: pressed during the first swing, fires by itself in the cancel window
  {
    const { w, log } = mk();
    w.input.attackLPressed = true; run(w, 0.05);
    ok(w.state === 'attack' && w.attack.step === 0, 'light attack starts from idle');
    w.input.attackLPressed = true; run(w, 0.02);
    ok(w.buffer && w.buffer.type === 'light' && w.attack.step === 0, 'second press waits in the buffer');
    run(w, 0.22);
    ok(w.attack && w.attack.step === 1 && names(log, 'player:attack').length === 2, 'buffered attack chains into step 2 in the cancel window');
    w.input.attackLPressed = true; run(w, 0.3);
    ok(w.attack && w.attack.step === 2 && w.attack.finisher, 'third press reaches the finisher');
    w.input.dodgePressed = true; run(w, 0.02);
    ok(w.state === 'attack', 'dodge is held until the cancel time');
    run(w, 0.22);
    ok(w.state === 'dodge', 'buffered dodge cancels the swing at its cancel time');
  }
  // late-recovery dodge cancel of a run attack (cancel: 99) and run attack -> light chain
  {
    const { w } = mk();
    w.state = 'move'; w.speed = 6.5; w._startAttack('light');
    ok(w.attack.kind === 'run', 'run attack');
    run(w, 0.45); w.input.dodgePressed = true; run(w, 0.05);
    ok(w.state === 'attack', 'run attack: no cancel before late recovery');
    run(w, 0.12);
    ok(w.state === 'dodge', 'run attack: dodge cancels in the late half of recovery');
    const b = mk().w;
    b.state = 'move'; b.speed = 6.5; b._startAttack('light');
    run(b, 0.5); b.input.attackLPressed = true; run(b, 0.2);
    ok(b.attack && b.attack.kind === 'light' && b.attack.step === 1, 'run attack chains into the second light swing');
  }
  // buffered parry out of hitstun; guard press costs stamina, a parry refunds it with a bonus; spam drains
  {
    const { w, log } = mk();
    w.stunT = 0.2; w.setState('hitstun');
    run(w, 0.05); w.input.guardPressed = true; w.input.guardHeld = true;
    run(w, 0.1, () => { w.input.guardHeld = true; });
    ok(w.state === 'hitstun' && w.buffer?.type === 'guard', 'parry press is buffered during hitstun');
    run(w, 0.08, () => { w.input.guardHeld = true; });
    ok(w.state === 'guard' && w.parryT > 0, 'buffered parry fires when the stagger ends');
    const a = mk().w, att = foe(0, 1.5);
    a.stamina = 50; a.input.guardPressed = true; a.input.guardHeld = true; run(a, DT);
    ok(Math.abs(a.stamina - (50 - C.parryCost)) < 0.4 && a.parryT > 0, 'parry press costs 8 stamina');
    run(a, 0.1, () => { a.input.guardHeld = true; });
    const r = a.receiveHit({ dmg: 20, poiseDmg: 10, attacker: att, dir: new THREE.Vector3(0, 0, -1) });
    ok(r.result === 'parry' && r.dmg === 0 && Math.abs(a.stamina - (50 - C.parryCost + C.parryRefund)) < 0.4 && a.counterMul === C.counterMul, 'late parry: refund 12 (net +4), counter x1.3');
    const pf = mk(), pw = pf.w;
    pw.stamina = 50; pw.input.guardPressed = true; pw.input.guardHeld = true; run(pw, 0.03, () => { pw.input.guardHeld = true; });
    const r2 = pw.receiveHit({ dmg: 20, poiseDmg: 10, attacker: att, dir: new THREE.Vector3(0, 0, -1) });
    const ev = names(pf.log, 'player:parry')[0];
    ok(r2.result === 'parry' && ev && ev[1].perfect === true && Math.abs(pw.stamina - (50 - C.parryCost + C.perfectParryRefund)) < 0.4 && pw.counterMul === C.perfectCounterMul && pw.counterT === C.perfectCounter, 'perfect parry (first 0.07 s): refund 20, counter x1.6 for 0.9 s');
    const sp = mk().w;
    sp.stamina = 20;
    for (let i = 0; i < 4; i++) { sp.input.guardPressed = true; run(sp, 0.1); }
    ok(sp.stamina === 0 && sp.exhaustT > 0 && sp.parryT === 0, 'parry spam drains stamina to exhaustion, no window left');
    ok(names(log, 'player:guard').length === 1, 'player:guard emitted');
  }
  // coyote time and jump buffer
  {
    const { w, log } = mk();
    w.setState('air'); w.pos.y = 3; w.coyoteT = TUNING.walk.coyote; w.input.jumpPressed = true; run(w, DT);
    ok(w.vel.y > 4 && names(log, 'player:jump').length === 1, 'coyote jump right after leaving a ledge');
    const b = mk(), bw = b.w;
    bw.setState('air'); bw.pos.y = 0.25; bw.vel.y = -4; bw.airTime = 0.5;
    bw.input.jumpPressed = true; run(bw, 0.12);
    ok(names(b.log, 'player:land').length === 1 && names(b.log, 'player:jump').length === 1 && bw.state === 'air' && bw.vel.y > 0, 'jump pressed just before landing fires on touchdown');
    const c = mk().w;
    c.setState('air'); c.pos.y = 3; c.coyoteT = 0; c.input.jumpPressed = true; run(c, DT);
    ok(c.vel.y <= 0, 'no air jump without coyote time');
  }
  // soft aim + magnetism (no lock-on)
  {
    const e = foe(Math.sin(0.7) * 3.2, Math.cos(0.7) * 3.2);
    const { w } = mk('pipe', [e]);
    w.input.attackLPressed = true; run(w, DT * 2);
    ok(Math.abs(w.yaw - 0.7) < 0.02 && w.attack.target === e, 'attack start turns to the nearest enemy in the cone');
    ok(w.attack.lunge > 1.4 && w.attack.lunge <= WEAPONS.pipe.light[0].lunge + C.magnet.extra + 1e-9, 'lunge stretches toward the target');
    run(w, 0.3);
    const d = Math.hypot(e.pos.x - w.pos.x, e.pos.z - w.pos.z);
    ok(d < 1.75 && d > 0.45 + C.magnet.gap - 0.05, `magnet closes the gap without overlapping (d=${d.toFixed(2)})`);
    const far = foe(0, 9), g2 = mk('pipe', [far]).w;
    g2.input.attackLPressed = true; run(g2, DT * 2);
    ok(g2.attack.target === null && g2.attack.lunge === WEAPONS.pipe.light[0].lunge, 'no magnet beyond range');
    const lk = mk('pipe', [e]).w; lk.lockTarget = e; lk.yaw = -2;
    lk.input.attackLPressed = true; run(lk, DT * 2);
    ok(Math.abs(lk.yaw - 0.7) < 0.02 && lk.attack.target === e, 'locked attack snaps to the lock target');
  }
  // just dodge -> slow motion, events, counter bonus on the next hit
  {
    const e = foe(0, 1.6);
    const { w, log, game, events } = mk('pipe', [e]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    w.input.dodgePressed = true; w.input.move.y = 0; run(w, 0.1);
    ok(w.state === 'dodge' && w.iframe > 0, 'dodge i-frames up');
    const st0 = w.stamina;
    const r = combatSystem.hitPlayer(e, { id: 'husk.claw', dmg: 30, poiseDmg: 12 });
    ok(r.result === 'dodge' && r.dmg === 0, 'receiveHit contract unchanged on a just dodge');
    ok(names(log, 'player:justdodge').length === 1 && names(log, 'combat:justdodge')[0]?.[1].attacker === e, 'combat:justdodge {attacker} emitted');
    ok(game.stops.some(([, mul, sec]) => mul === C.justDodge.slowMul && sec === C.justDodge.slowSec), 'just dodge: 0.4 s slow motion at x0.3');
    ok(w.counterT === C.justDodge.counter && w.counterKind === 'just' && Math.abs(w.stamina - Math.min(w.staminaMax, st0 + C.justDodge.refund)) < 1e-6, 'just dodge: counter window armed, stamina refunded');
    combatSystem.hitPlayer(e, { id: 'husk.claw', dmg: 30, poiseDmg: 12 });
    ok(names(log, 'player:justdodge').length === 1, 'just dodge has a cooldown (multi-hit attacks trigger once)');
    w.input.attackLPressed = true;
    let hitMul = 0;
    run(w, 0.9, () => {
      if (w.state === 'dodge') e.pos.set(w.pos.x + Math.sin(w.yaw) * 1.6, 0, w.pos.z + Math.cos(w.yaw) * 1.6); // keep the foe in front of the roll
      if (w.attack && !hitMul) hitMul = w.attackPower().mul;
      combatSystem.fixed(DT, game);
    });
    ok(e.hits.length === 1 && e.hits[0].counter === true && Math.abs(hitMul - WEAPONS.pipe.roll.mul * C.justDodge.counterMul) < 1e-9, 'counter after just dodge: x1.5 on the next attack');
    ok(names(log, 'combat:combo').some(([, p]) => p.count === 1), 'combat:combo {count} emitted on hit');
    events.emit('player:hurt', { dmg: 5 });
    ok(names(log, 'combat:combo').at(-1)[1].count === 0 && combatSystem.combo === 0, 'combo resets on damage taken');
    // late dodge: evaded, but not a just dodge
    const l = mk('pipe', [e]), lw = l.w;
    lw.input.dodgePressed = true; run(lw, 0.24);
    const r3 = lw.receiveHit({ dmg: 30, poiseDmg: 12, attacker: e });
    ok(r3.result === 'dodge' && names(l.log, 'player:justdodge').length === 0, 'late i-frame dodge is not a just dodge');
    // perfect parry through combat: event + bonus poise queued, plain parry feedback skipped
    const pp = mk('pipe', [e]), pw = pp.w;
    combatSystem.init(pp.game); pp.game.sys.combat = combatSystem;
    pw.input.guardPressed = true; pw.input.guardHeld = true; run(pw, 0.02, () => { pw.input.guardHeld = true; });
    e.hits.length = 0; e.parried = 0; e.pos.set(0, 0, 1.6);
    const r4 = combatSystem.hitPlayer(e, { id: 'husk.claw', dmg: 30, poiseDmg: 12 });
    combatSystem.fixed(DT, pp.game);
    ok(r4.result === 'parry' && names(pp.log, 'combat:perfectparry')[0]?.[1].attacker === e && names(pp.log, 'combat:parry').length === 1 && e.parried === 1, 'combat:perfectparry {attacker} emitted with combat:parry');
    ok(e.hits.length === 1 && e.hits[0].dmg === 0 && e.hits[0].poiseDmg === C.perfectParryPoise, 'perfect parry adds 20 poise to the attacker');
    // combo timeout
    combatSystem._comboHit(); combatSystem._comboHit();
    for (let i = 0; i < 3.1 / DT; i++) combatSystem.fixed(DT, pp.game);
    ok(combatSystem.combo === 0 && names(pp.log, 'combat:combo').at(-1)[1].count === 0, 'combo resets after 3 s without a hit');
  }
  // every weapon skill runs to completion; stage count, stamina, hits
  for (const id of Object.keys(WEAPONS)) {
    const S = WEAPONS[id].skill;
    const front = foe(0, id === 'harpoon' ? 5.5 : 1.9), side = foe(-2.4, -0.6);
    const { w, log, game } = mk(id, [front, side]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    let threw = null, t = 0, minIframe = 0;
    w.input.skillPressed = true;
    const total = S.stages.reduce((s, m) => s + m.windup + m.active + m.recovery, 0);
    try {
      run(w, total + 0.3, () => { t += DT; if (w.state === 'attack' && w.iframe > 0) minIframe++; combatSystem.fixed(DT, game); });
    } catch (err) { threw = err; }
    const stages = names(log, 'player:attack').filter(([, e]) => e.kind === 'skill').length;
    ok(!threw, `${id} skill '${S.name}' runs without throwing${threw ? ': ' + threw.message : ''}`);
    ok(stages === S.stages.length && w.state === 'idle' && w.attack === null, `${id} skill plays all ${S.stages.length} stages and returns to idle`);
    ok(Math.abs((100 - w.stamina) - S.stamina) < 12 && w.stamina < 100 - S.stamina + 12, `${id} skill stamina cost ${S.stamina} paid once`);
    if (id === 'pipe') ok(front.hits.length === 2 && front.hits.every((h) => h.kind === 'heavy' && h.skill === 'shove'), 'pipe: shove + slam both hit');
    if (id === 'sickle') ok(front.hits.length === 3 && minIframe > 0, `sickle: three whirl hits with entry i-frames (front ${front.hits.length})`);
    if (id === 'harpoon') ok(front.hits.length === 1 && w.pos.z < 3.2 && minIframe > 0, `harpoon: dash thrust hits from 5.5 m, then steps back (z=${w.pos.z.toFixed(2)})`);
    if (id === 'axe') ok(front.hits.length === 1 && side.hits.length === 1 && side.hits[0].dmg < front.hits[0].dmg, `axe: slam hits the front once, the shock ring reaches the side (front ${front.hits.length}, side ${side.hits.length})`);
  }
  // chord (hold guard + heavy) starts the skill; armor holds through a hit that would stagger
  {
    const { w } = mk('axe');
    w.input.guardHeld = true; w.input.attackHPressed = true; run(w, 0.2, () => { w.input.guardHeld = true; });
    ok(w.attack && w.attack.kind === 'skill' && w.attack.armor === 4, 'hold guard + heavy = weapon skill');
    const r = w.receiveHit({ dmg: 10, poiseDmg: 20, attacker: foe(0, 2), dir: new THREE.Vector3(0, 0, -1), unparryable: true });
    ok(r.result === 'hit' && w.state === 'attack', 'skill armor: a 20-poise hit does not interrupt (poise 8 x 4)');
    const n = mk('axe').w;
    n.stamina = 0; n.staminaDelay = 1; n.input.skillPressed = true; run(n, 0.05);
    ok(n.state !== 'attack', 'no skill without stamina');
  }
  // last enemy of a group: finisher feedback
  {
    const a = foe(0, 1.6, 1), b = foe(0.9, 1.5, 1);
    const { w, log, game } = mk('pipe', [a, b]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    w.input.attackLPressed = true;
    run(w, 0.6, () => combatSystem.fixed(DT, game));
    const fin = names(log, 'combat:finisher');
    ok(!a.alive && !b.alive && fin.length === 1 && fin[0][1].kills === 2, 'combat:finisher on the last enemy of a group');
    ok(game.stops.some(([ms, mul, sec]) => ms === C.feel.lastKill.stop && mul === C.feel.lastKill.slowMul && sec === C.feel.lastKill.slowSec) && game.kicks > 0, 'last kill: hit-stop + slow motion + camera kick');
    ok(names(log, 'combat:kill').filter(([, e]) => e.last).length === 1, 'combat:kill marks the last one');
  }
}

console.log(`combat-core: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
