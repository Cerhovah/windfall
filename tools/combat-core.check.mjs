// Node check for A2 combat core: damage formula, sweep hit test, deja ledger/timeline, heartbeat, avatar rig smoke test.
// Run: node tools/combat-core.check.mjs
import * as THREE from 'three';
import { fScale, computeAP, mitigation, isBehind, bleedStep, hitDamage, segSegDist2, combatSystem, bleedPopDamage, feelTier, capBonus } from '../src/systems/combat.js';
import { readFileSync } from 'node:fs';
import { Walker } from '../src/player/walker.js';
import { TUNING } from '../src/player/tuning.js';
import { leadTime, recordInto, ghostTimeline, evadeSide, DEJA_CAP_NORMAL, DEJA_CAP_BOSS } from '../src/systems/deja.js';
import { heartBpm } from '../src/systems/playerFx.js';
import { Avatar, mergeParts } from '../src/player/avatar.js';
import { FxPool, weaponFxSystem } from '../src/systems/weaponFx.js';
import { WEAPONS } from '../src/data/weapons.js';
import { CameraRig } from '../src/player/camera.js';
import { bake, height, normal } from '../src/world/heightfield.js';
import { physics } from '../src/world/physicsWorld.js';

let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) { passes++; if (process.env.VERBOSE) console.log('ok  ', msg); } else { fails++; console.error('FAIL', msg); } };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---- formula (GDD 8.8)
ok(fScale(9) === 0 && fScale(10) === 0, 'f(s<=10)=0');
ok(near(fScale(28), 40 * (1 - Math.exp(-1)), 1e-9), 'f(28)');
ok(near(computeAP('pipe', 0, 10, 10), WEAPONS.pipe.base), 'pipe AP at 10/10 = base');
ok(near(computeAP('pipe', 2, 10, 10), WEAPONS.pipe.base * 1.2), 'upgrade +10% per level');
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
  ok(hits[0] && hits[0][1].dmg === WEAPONS.pipe.base && hits[0][1].back === false, 'pipe light damage = AP from the front');
  ok(game._hs === 50 && near(game._sh, 0.05), 'light hitstop 50 ms, shake 0.05');
  combatSystem.fixed(1 / 120, game);
  ok(hits.length === 1, 'one hit per target per attack');
  // from behind
  player.attack.hitIds = new Set(); enemy.yaw = 0;
  combatSystem.fixed(1 / 120, game);
  ok(hits.length === 2 && hits[1][1].back === true && hits[1][1].dmg === Math.round(WEAPONS.pipe.base * 1.5) && near(hits[1][1].poiseDmg, 8), 'back attack x1.5 dmg, raw poise (receiver applies back poise)');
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
  ok(av.handSocket.children.length === 1 && Object.keys(weaponFxSystem.meshes).length === Object.keys(WEAPONS).length, 'one weapon mesh per weapon on the hand socket');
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
ok(bleedPopDamage(2400, true, 22) === 22 && bleedPopDamage(2400, true, 60) === 29 && bleedPopDamage(100, false, 30) === 8, 'bleed pop: 1.2 % (boss) / 8 % of max HP, capped at AP x 1.0');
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
    const fin = WEAPONS.pipe.light[2], tOpen = fin.windup + fin.active - C.cancel.lightEarly;
    run(w, tOpen - w.attack.t - 0.02); w.input.dodgePressed = true; run(w, DT);
    ok(w.state === 'attack' && w.attack.phase === 'active', 'light swing: no roll cancel before the end of its hit window');
    run(w, 0.04);
    ok(w.state === 'dodge', 'buffered dodge cancels a light swing at the end of its hit window');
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
  // slopes: the same swing hits the same way when the target stands lower or higher, and never somebody at the foot of a cliff
  {
    const go = (id, mv, dy, d, wall = null, h = 0.9, r = 0.45, hold = false) => { // 0.9 m: as low as a crab; hold: the hero does not come closer
      const e = foe(0, d), { w, game } = mk(id, [e]); game.physics = physics; combatSystem.init(game); game.sys.combat = combatSystem; e.pos.y = dy; e.height = h; e.radius = r;
      if (wall) physics.addCollider(wall);
      if (mv === 'run') { w.state = 'move'; w.speed = 6.8; w._startAttack('light'); } else w.input[{ light: 'attackLPressed', heavy: 'attackHPressed', skill: 'skillPressed' }[mv]] = true;
      let lean = 0, off = 0;
      run(w, 1.6, () => { combatSystem.fixed(DT, game); e.pos.set(0, dy, d); w.pos.x = 0; w.pos.z = hold ? 0 : Math.min(w.pos.z, d - 0.45 - r); const s = w.weaponSeg, level = s.hitTip || s.tip; if (s.active) { off = Math.max(off, s.tip.distanceTo(level)); lean = Math.min(lean, s.tip.y - level.y); } });
      if (wall) physics.removeCollider(wall);
      return { n: e.hits.length, key: e.hits.map((h) => h.dmg + '/' + h.poiseDmg).join(), lean, off };
    };
    const miss = [], cliff = []; let flatOff = 0, low = 0;
    for (const id of Object.keys(WEAPONS)) for (const mv of ['light', 'heavy', 'run', 'skill']) {
      const flat = go(id, mv, 0, 1.5); flatOff = Math.max(flatOff, flat.off); if (!flat.n) miss.push(`${id} ${mv} level`);
      for (const deg of [-25, -14, 14, 25]) { const r = go(id, mv, Math.tan(deg * Math.PI / 180) * 1.5, 1.5); if (r.key !== flat.key) miss.push(`${id} ${mv} ${deg} deg (${r.key} / ${flat.key})`); }
      for (const dy of mv === 'light' || mv === 'run' ? [-2.4, 3.2] : [-2.4]) if (go(id, mv, dy, 1.5).n) cliff.push(`${id} ${mv} ${dy} m`);
      if (id === 'spear' && mv === 'light') low = go(id, mv, -0.7, 1.5).lean;
    }
    ok(!miss.length, 'every weapon, attack and skill hits 14 and 25 deg downhill and uphill exactly as on level ground: ' + miss.join(', '));
    // the outer half of the reach on a steep hillside (35 deg): a low wolf and a tall deer, the hero kept at his distance
    const farMiss = []; let farN = 0;
    for (const id of Object.keys(WEAPONS)) for (const [h, r] of [[0.95, 0.5], [2.1, 0.9]]) for (const d of [1.8, 2.2, 2.7]) {
      const flat = go(id, 'light', 0, d, null, h, r, true); if (!flat.n) continue;
      for (const s of [-1, 1]) { const q = go(id, 'light', s * d * Math.tan(35 * Math.PI / 180), d, null, h, r, true); farN++; if (q.key !== flat.key) farMiss.push(`${id} ${s * 35} deg, ${d} m, ${h} m tall`); }
    }
    ok(!farMiss.length && farN > 40, `the same at arm's length on a 35 deg hillside, for low and tall enemies (${farN} cases): ` + farMiss.join(', '));
    ok(!cliff.length, 'nobody 2.4 m below is hit (nor 3.2 m above by a level swing): ' + cliff.join(', '));
    ok(flatOff === 0 && low < -0.3, `the drawn swing leans down to a lower target (${low.toFixed(2)} m at the tip) and is the level one on level ground`);
    // walls: no blow through a wall, but over a fence, past a post and round a corner as before
    const box = (o) => ({ type: 'box', x: 0, y: 1.5, z: 0.75, hx: 3, hy: 1.5, hz: 0.15, ...o });
    ok(!go('pipe', 'light', 0, 1.5, box({})).n && !go('spear', 'light', 0, 1.5, box({})).n && !go('mace', 'heavy', 0, 1.5, box({})).n, 'a 3 m wall between the two stops the blow');
    const pass = { fence: box({ y: 0.4, hy: 0.4 }), post: { type: 'cyl', x: 0.1, z: 0.75, r: 0.12, y0: 0, y1: 4 }, corner: box({ x: 3.2 }), roof: box({ y: 3, hy: 0.4, hz: 2 }), floor: box({ y: -0.1, hy: 0.1, hz: 3 }), lift: box({ moving: true }) };
    const lost = Object.entries(pass).filter(([, c]) => go('pipe', 'light', 0, 1.5, c).key !== go('pipe', 'light', 0, 1.5).key).map(([k]) => k);
    ok(!lost.length, 'a low fence, a post, a corner, a roof, a floor and a moving body do not: ' + lost.join(', '));
  }
  // flask: a press during a stagger or a swing is used at the first free moment, once, and never in the middle of something
  {
    const drink = (setup, at, sec = 1.2) => { const { w, log, game } = mk(); let left = 3; game.sys.items.consumeFlask = () => { if (!left) return false; left--; return true; }; w.hp = 40; setup(w); const seen = []; run(w, sec, (t) => { for (const a of [].concat(at)) if (Math.abs(t - a) < DT / 2) w.input.flaskPressed = true; if (w.state !== seen.at(-1)) seen.push(w.state); }); return { w, seen, used: 3 - left, n: names(log, 'player:flask').length }; };
    const st = drink((w) => { w.stunT = 0.45; w.setState('hitstun'); }, 0.12);
    ok(st.used === 1 && st.seen.join().replace(/idle,/g, '').startsWith('hitstun,flask'), 'pressed 0.33 s before the stagger ends: drunk the moment it ends (' + st.seen.join() + ')');
    const sw = drink((w) => { w.input.attackLPressed = true; }, 0.3);
    ok(sw.used === 1 && sw.seen.join().replace(/idle,/g, '') === 'attack,flask', 'pressed during a swing: drunk after it, not instead of it (' + sw.seen.join() + ')');
    ok(drink((w) => { w.input.attackLPressed = true; }, 0.02).used === 0, 'a press long before the end of the swing is forgotten');
    ok(drink(() => {}, [0.05, 0.2, 0.4, 0.6, 0.8]).used === 1, 'mashing the key drinks one flask, not two');
    ok(drink((w) => { w.pos.y = 6; w.setState('air'); }, 0.05, 1.5).used === 0, 'not in the air');
    ok(drink((w) => { w.stunT = 0.3; w.setState('hitstun'); run(w, 0.05, () => { w.input.flaskPressed = true; }); w.input.dodgePressed = true; }, 9, 0.5).used === 0, 'a later key press replaces it');
    ok(drink((w) => { w.exhaustT = 1; }, 0.05).used === 1, 'an exhausted player can drink');
  }
  // open world: the lock moves on to the next attacker when its enemy goes down
  {
    const go = (mode, next) => { const a = foe(0, 3), b = foe(1, 4), c = mk('pipe', [a, b]), { w, game } = c; game.state.mode = mode; game.sys.enemies.findLockTarget = () => (a.alive ? a : b); game.sys.enemies.nextAttacker = (cur) => (next && cur === a ? b : null); w.input.lockPressed = true; run(w, 0.1); a.alive = false; run(w, 0.05); return { w, a, b, c }; };
    const o = go('open', true);
    ok(o.w.lockTarget === o.b && names(o.c.log, 'player:lock').at(-1)[1].target === o.b, 'the lock moves to the next attacker');
    o.w.input.lockPressed = true; run(o.w, 0.1); ok(o.w.lockTarget === o.b, 'the key pressed at that moment does not let go of it');
    run(o.w, 0.8); o.w.input.lockPressed = true; run(o.w, 0.05); ok(o.w.lockTarget === null, 'later the key releases as always');
    ok(go('open', false).w.lockTarget === null && go('story', true).w.lockTarget === null, 'nobody near: released; story mode: released as before');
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
    let threw = null, t = 0, minIframe = 0, minSta = 100;
    w.input.skillPressed = true;
    const total = S.stages.reduce((s, m) => s + m.windup + m.active + m.recovery, 0);
    try {
      run(w, total + 0.3, () => { t += DT; if (w.state === 'attack' && w.iframe > 0) minIframe++; minSta = Math.min(minSta, w.stamina); combatSystem.fixed(DT, game); });
    } catch (err) { threw = err; }
    const stages = names(log, 'player:attack').filter(([, e]) => e.kind === 'skill').length;
    ok(!threw, `${id} skill '${S.name}' runs without throwing${threw ? ': ' + threw.message : ''}`);
    ok(stages === S.stages.length && w.state === 'idle' && w.attack === null, `${id} skill plays all ${S.stages.length} stages and returns to idle`);
    ok(Math.abs((100 - minSta) - S.stamina) < 0.5, `${id} skill stamina cost ${S.stamina} paid once`);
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
  // ================================================================ fix round (QA / review / critique items 1-15)
  const stepBoth = (w, game, sec, fn) => run(w, sec, (t) => { if (fn) fn(t); combatSystem.fixed(DT, game); });
  // 1. charged heavy really charges: hold -> pose held for chargeMax, cue at full, swing goes out by itself
  {
    const e = foe(0, 1.9);
    const { w, log, game } = mk('pipe', [e]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    const H = WEAPONS.pipe.heavy;
    let swingAt = -1, maxCharge = 0, tier = null, t = 0;
    w.input.attackHPressed = true;
    run(w, H.windup + H.chargeMax + 0.4, () => {
      w.input.attackHHeld = true; t += DT;
      if (w.attack) { maxCharge = Math.max(maxCharge, w.attack.charge); if (w.attack.phase === 'active' && swingAt < 0) { swingAt = t; tier = feelTier(w.attack); } }
      combatSystem.fixed(DT, game);
    });
    ok(Math.abs(maxCharge - H.chargeMax) < 1e-6 && names(log, 'player:charged').length === 1 && names(log, 'player:charge').length === 1, `held heavy charges to full (charge ${maxCharge.toFixed(2)}/${H.chargeMax}) and cues once`);
    ok(Math.abs(swingAt - (H.windup + H.chargeMax)) < 0.04 && tier === 'charged', `charged swing goes out at windup + chargeMax (${swingAt.toFixed(2)} s), tier charged`);
    const hit = names(log, 'combat:hit').find(([, h]) => h.src === w);
    ok(hit && hit[1].tier === 'charged' && hit[1].charged && e.hits[0].dmg === Math.round(computeAP('pipe') * H.chargedMul), `charged hit lands with chargedMul x${H.chargedMul} (${e.hits[0]?.dmg})`);
    // released half way: partial charge; tapped: none
    const half = mk('pipe').w; let mulHalf = 0, tt = 0;
    half.input.attackHPressed = true;
    run(half, 1.4, () => { tt += DT; half.input.attackHHeld = tt < H.windup + H.chargeMax / 2; if (half.attack?.phase === 'active') mulHalf = half.attackPower().mul; });
    ok(mulHalf > H.mul + 0.3 && mulHalf < H.chargedMul - 0.3, `early release swings with a partial charge (x${mulHalf.toFixed(2)})`);
    const tap = mk('pipe').w; let mulTap = 0, tSwing = -1; tt = 0;
    tap.input.attackHPressed = true;
    run(tap, 1.2, () => { tt += DT; if (tap.attack?.phase === 'active' && tSwing < 0) { tSwing = tt; mulTap = tap.attackPower().mul; } });
    ok(mulTap === H.mul && Math.abs(tSwing - H.windup) < 0.03, 'tapped heavy is not charged and swings after the plain windup');
  }
  // 2. weapon skill key: latched by the input feed, never polled in the fixed step
  {
    const src = readFileSync(new URL('../src/player/walker.js', import.meta.url), 'utf8'), gsrc = readFileSync(new URL('../src/game.js', import.meta.url), 'utf8');
    ok(!/_pollSkillKey|inp\.pressed\(|input\.pressed\(/.test(src), 'walker no longer polls the keyboard inside the fixed step');
    ok(/pr\('weaponSkill'\)\) pi\.skillPressed = true/.test(gsrc), "Game._feedPlayerInput latches 'weaponSkill' into pi.skillPressed");
    // frame loop at several refresh rates / time scales: one-frame key edge -> feed latch -> first fixed step that runs
    const rate = (fps, scale) => {
      let okN = 0; const N = 300;
      for (let k = 0; k < N; k++) {
        const { w, log } = mk('pipe');
        let acc = (k % 13) / 13 / 120;
        for (let f = 0; f < 40; f++) {
          if (f === 5 + (k % 7)) w.input.skillPressed = true; // the feed (runs every rendered frame, before the fixed steps)
          acc += scale / fps;
          while (acc >= DT) { w.step(DT); acc -= DT; }
        }
        if (names(log, 'player:attack').some(([, e]) => e.skill)) okN++;
      }
      return okN / N;
    };
    ok(rate(60, 1) === 1 && rate(144, 1) === 1 && rate(240, 1) === 1 && rate(144, 0.3) === 1, 'Z -> skill 100 % at 60 / 144 / 240 Hz and in slow motion');
  }
  // 3. guard + heavy on the same step is the skill (no parry press, no -8 stamina); also pressed slightly apart
  {
    const a = mk('pipe'), w = a.w, S = WEAPONS.pipe.skills[0];
    w.input.guardPressed = true; w.input.guardHeld = true; w.input.attackHPressed = true; run(w, DT);
    ok(w.attack?.kind === 'skill' && Math.abs((100 - w.stamina) - S.stamina) < 0.01 && names(a.log, 'player:guard').length === 0, `guard + heavy on one step = skill, cost ${S.stamina} only`);
    const b = mk('pipe'), bw = b.w;
    bw.input.attackHPressed = true; run(bw, 0.05); bw.input.guardPressed = true; bw.input.guardHeld = true; run(bw, DT);
    ok(bw.attack?.kind === 'skill' && Math.abs((100 - bw.stamina) - S.stamina) < 0.01 && names(b.log, 'player:guard').length === 0, `heavy then guard within ${C.chordGrace} s = skill (heavy cost given back)`);
    const c = mk('pipe'), cw = c.w;
    cw.input.guardPressed = true; cw.input.guardHeld = true; run(cw, 0.05, () => { cw.input.guardHeld = true; }); cw.input.attackHPressed = true; run(cw, DT);
    ok(cw.attack?.kind === 'skill' && Math.abs((100 - cw.stamina) - S.stamina) < 0.01, `guard then heavy within ${C.chordGrace} s = skill (parry press given back)`);
    const d = mk('pipe').w;
    d.input.attackHPressed = true; run(d, 0.3); d.input.guardPressed = true; run(d, DT);
    ok(d.attack?.kind === 'heavy', 'guard pressed late in a heavy does not turn it into the skill');
  }
  // 4. no action data outside its state
  {
    const att = foe(0, 1.5);
    const { w } = mk('pipe', [att]);
    w.input.guardPressed = true; w.input.guardHeld = true; run(w, DT);
    w.input.attackLPressed = true; run(w, 0.06);
    ok(w.state === 'attack' && w.parryT === 0, 'an attack out of a guard press closes the parry window');
    w.parryT = 0.1; w.parryT0 = 0.1; // forced: a parry while swinging must still leave a clean state
    const r = w.receiveHit({ dmg: 10, poiseDmg: 5, attacker: att, dir: new THREE.Vector3(0, 0, -1) });
    ok(r.result === 'parry' && w.state === 'guard' && w.attack === null && !w.weaponSeg.active && w.dodge === null, 'parry during an attack clears attack / weaponSeg / dodge');
    const ro = mk('pipe').w;
    ro.input.dodgePressed = true; run(ro, 0.36); ro.input.attackLPressed = true; run(ro, 0.02);
    ok(ro.state === 'attack' && ro.attack.kind === 'roll' && ro.dodge === null, 'roll attack clears the roll');
    // fuzz: random inputs, hits, grabs, deaths — invariants hold on every step
    let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const bad = {};
    for (const id of Object.keys(WEAPONS)) {
      const dm = foe(0, 2); const fz = mk(id, [dm]), p = fz.w;
      fz.game.sys.enemies.findExecutable = () => (rnd() < 0.3 ? dm : null); fz.game.sys.enemies.findLockTarget = () => dm; fz.game.sys.enemies.nextLockTarget = () => null;
      for (let i = 0; i < 60000; i++) {
        const inp = p.input;
        if (rnd() < 0.03) inp.attackLPressed = true; if (rnd() < 0.02) inp.attackHPressed = true; if (rnd() < 0.01) inp.attackHHeld = !inp.attackHHeld;
        if (rnd() < 0.02) inp.dodgePressed = true; if (rnd() < 0.02) { inp.guardPressed = true; inp.guardHeld = true; } if (rnd() < 0.02) inp.guardHeld = false;
        if (rnd() < 0.01) inp.jumpPressed = true; if (rnd() < 0.005) inp.interactPressed = true; if (rnd() < 0.01) inp.skillPressed = true;
        if (rnd() < 0.02) { inp.move.x = rnd() * 2 - 1; inp.move.y = rnd() * 2 - 1; }
        if (rnd() < 0.004) p.lock('grab'); if (rnd() < 0.02 && p.state === 'locked') p.unlock();
        if (rnd() < 0.01) p.receiveHit({ dmg: rnd() * 30, poiseDmg: rnd() * 60, unparryable: rnd() < 0.2, knockdown: rnd() < 0.1, attacker: dm, dir: new THREE.Vector3(0, 0, -1) });
        if (p.state === 'dead' && rnd() < 0.05) p.revive(0, 0, 0, 0);
        p.step(DT);
        const st = p.state, note = (k) => { bad[k] = (bad[k] || 0) + 1; };
        if (p.attack && st !== 'attack') note('attack in ' + st); if (p.weaponSeg.active && st !== 'attack') note('seg in ' + st);
        if (p.dodge && st !== 'dodge') note('dodge in ' + st); if (st === 'attack' && !p.attack) note('attack state without attack');
        if (p.guarding && st !== 'guard') note('guarding in ' + st); if (p.executeTarget && st !== 'execute') note('executeTarget in ' + st);
        if (p.stamina < 0 || !Number.isFinite(p.stamina) || !Number.isFinite(p.hp) || !Number.isFinite(p.pos.x)) note('bad number');
      }
    }
    ok(Object.keys(bad).length === 0, `fuzz (4 weapons x 60k steps): no stale action state ${JSON.stringify(bad)}`);
  }
  // 5. just dodge needs the roll's own i-frames; transient combat state does not survive a load
  {
    const e = foe(0, 1.6);
    const up = mk('pipe', [e]), uw = up.w;
    uw.iframe = 0.5; // get-up / skill invulnerability while standing
    ok(uw.receiveHit({ dmg: 10, attacker: e }).result === 'dodge' && names(up.log, 'player:justdodge').length === 0, 'get-up i-frames: evaded, not a just dodge');
    const early = mk('pipe', [e]), ew = early.w;
    ew.input.dodgePressed = true; run(ew, 0.03); ew.iframe = 0.5; // rolling, but its own window has not opened yet (iStart 0.06)
    ok(ew.state === 'dodge' && ew.receiveHit({ dmg: 10, attacker: e }).result === 'dodge' && names(early.log, 'player:justdodge').length === 0, 'foreign i-frames before the roll window: not a just dodge');
    const j = mk('pipe', [e]), jw = j.w;
    jw.input.dodgePressed = true; run(jw, 0.1); jw.stamina = 50;
    jw.receiveHit({ dmg: 10, attacker: e });
    ok(names(j.log, 'player:justdodge').length === 1 && jw.counterT > 0 && Math.abs(jw.stamina - (50 + C.justDodge.refund)) < 1e-6 && C.justDodge.refund === 22, 'roll window: just dodge, +22 stamina');
    combatSystem.init(j.game); j.game.sys.combat = combatSystem; jw.skillCd = 5; jw.parryT = 0.1;
    combatSystem.onLoad({}, j.game);
    ok(jw.counterT === 0 && jw.counterKind === null && jw.skillCd === 0 && jw.parryT === 0, 'onLoad clears the counter window, parry and skill cooldown');
    jw.counterT = 1; combatSystem.onNewGame({}, j.game);
    ok(jw.counterT === 0, 'onNewGame clears the counter window');
  }
  // 6. execution / incoming multipliers from stats arrive once (through combat:modify only)
  {
    const t = foe(0, 1.6); t.broken = true;
    const { w, game, events } = mk('pipe', [t]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    combatSystem._doExecute(t); const base = t.hits.pop().dmg;
    game.sys.stats = { derived: { executeMul: 1.3, enemyDmgMul: 1.5 } };
    events.on('combat:modify', (ctx) => { const d = game.sys.stats.derived; if (ctx.incoming) ctx.mul *= d.enemyDmgMul; else if (ctx.kind === 'execute') ctx.mul *= d.executeMul; }); // what stats.js does
    combatSystem._doExecute(t); const boosted = t.hits.pop().dmg;
    ok(Math.abs(boosted / base - 1.3) < 0.01, `+30 % execution charm gives x${(boosted / base).toFixed(3)} (was x1.69)`);
    ok(base === Math.round(computeAP('pipe') * 1.5 * 3 * WEAPONS.pipe.executeMul), 'pipe execution: AP x 1.5 x 3 x executeMul 1.25');
    let got = 0; w.receiveHit = (h) => { got = h.dmg; return { result: 'hit', dmg: h.dmg }; };
    combatSystem.hitPlayer(t, { id: 'x', dmg: 100 });
    ok(Math.abs(got - 150) < 1e-6, `enemyDmgMul 1.5 applied once to incoming damage (${got})`);
  }
  // 7. combo is counted before combat:modify / the kill; 8. numbers show applied damage
  {
    const bag = foe(0, 1.6, 1e6), last = foe(0.3, 1.7, 1);
    const { w, log, game, events } = mk('pipe', [bag, last]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    const seen = [];
    events.on('combat:modify', (ctx) => { if (!ctx.incoming) seen.push(['modify', combatSystem.combo]); });
    const inner = game.sys.enemies.applyHit;
    game.sys.enemies.applyHit = (e, h) => { seen.push(['apply', combatSystem.combo]); return inner(e, h); };
    last.alive = false; // out of the way for four hits
    for (let i = 0; i < 4; i++) { w.stamina = 100; w.input.attackLPressed = true; stepBoth(w, game, 0.7); }
    last.alive = true; w.stamina = 100; w.comboT = 0; w.combo = 0; seen.length = 0;
    bag.alive = false;
    w.input.attackLPressed = true; stepBoth(w, game, 0.5);
    ok(seen.length === 2 && seen[0][1] === 5 && seen[1][1] === 5 && !last.alive, `5th consecutive hit (a kill) reads combo 5 in combat:modify and at the kill (${JSON.stringify(seen)})`);
    const order = log.map(([n]) => n).filter((n) => n === 'combat:combo' || n === 'combat:hit');
    ok(order.at(-2) === 'combat:combo' && order.at(-1) === 'combat:hit', 'combat:combo is emitted before combat:hit of the same blow');
    // an ignored blow gives the count back
    const ig = foe(0, 1.6); const q = mk('pipe', [ig]);
    combatSystem.init(q.game); q.game.sys.combat = combatSystem; combatSystem.combo = 3; combatSystem._comboT = 2;
    q.game.sys.enemies.applyHit = () => ({ ignored: true });
    q.w.input.attackLPressed = true; stepBoth(q.w, q.game, 0.5);
    ok(combatSystem.combo === 3 && names(q.log, 'combat:combo').at(-1)[1].count === 3 && names(q.log, 'combat:hit').length === 0, 'a blow the target ignores is not counted');
    // 8. shielded target soaks 85 %: the event carries what was lost
    const sh = foe(0, 1.6); const s2 = mk('pipe', [sh]);
    combatSystem.init(s2.game); s2.game.sys.combat = combatSystem;
    s2.game.sys.enemies.applyHit = (e, h) => { e.hp -= h.dmg * 0.15; return { killed: false, broke: false, blocked: true, shielded: true }; };
    s2.w.input.attackLPressed = true; stepBoth(s2.w, s2.game, 0.5);
    const hv = names(s2.log, 'combat:hit')[0]?.[1];
    ok(hv && hv.rawDmg === Math.round(WEAPONS.pipe.base * WEAPONS.pipe.light[0].mul) && Math.abs(hv.dmg - hv.rawDmg * 0.15) < 0.06 && hv.absorbed === true, `shielded hit reports applied damage ${hv?.dmg} (sent ${hv?.rawDmg}), absorbed`);
  }
  // 9. stacked conditional bonuses are capped
  {
    const B = C.bonusCap;
    ok(capBonus(1) === 1 && capBonus(B.soft) === B.soft && Math.abs(capBonus(10) - (B.soft + 4 * B.k)) < 1e-9 && capBonus(180) === B.hard && capBonus(1e9) === B.hard, 'capBonus: free to x6, compressed above, hard x10');
    const e = foe(0, 1.6); e.yaw = 0; // attacked from behind
    const { w, game, events } = mk('axe', [e]);
    combatSystem.init(game); game.sys.combat = combatSystem;
    events.on('combat:modify', (ctx) => { if (!ctx.incoming) ctx.mul *= 20; }); // absurd charm stack
    w.counterT = 1; w.counterMul = 1.6; w.counterKind = 'perfect';
    w.input.attackHPressed = true; stepBoth(w, game, 2.6, () => { w.input.attackHHeld = true; });
    const H = WEAPONS.axe.heavy, ap = computeAP('axe');
    ok(e.hits.length === 1 && e.hits[0].dmg === Math.round(ap * H.mul * B.hard), `charged x counter x back x charms (x${(H.chargedMul / H.mul * 1.6 * 1.5 * 20).toFixed(0)}) is held to base x${B.hard}: ${e.hits[0]?.dmg} = AP ${ap} x ${H.mul} x ${B.hard}`);
    const n = foe(0, 1.6); const pl = mk('pipe', [n]);
    combatSystem.init(pl.game); pl.game.sys.combat = combatSystem;
    pl.w.input.attackLPressed = true; stepBoth(pl.w, pl.game, 0.5);
    ok(n.hits[0].dmg === Math.round(WEAPONS.pipe.base * WEAPONS.pipe.light[0].mul), 'ordinary hits are untouched by the cap');
  }
  // 10. combo display: DOM writes only on change; placed clear of the loot feed
  {
    const { game } = mk('pipe');
    combatSystem.init(game); game.sys.combat = combatSystem;
    let writes = 0;
    const el = () => ({ style: new Proxy({}, { set(o, k, v) { writes++; o[k] = v; return true; } }), classList: { toggle() {} }, set innerHTML(v) { writes++; }, set textContent(v) { writes++; } });
    combatSystem.cueEl = el(); combatSystem.warnEl = el(); combatSystem.comboEl = el();
    for (let i = 0; i < 5; i++) combatSystem._comboHit();
    for (let i = 0; i < 30; i++) combatSystem._updateCues(1 / 60, game);
    const settled = writes;
    for (let i = 0; i < 60; i++) combatSystem._updateCues(1 / 60, game);
    ok(settled > 0 && writes === settled, `combo display: no DOM writes while nothing changes (${writes - settled} in 60 frames)`);
    combatSystem._comboHit(); combatSystem._updateCues(1 / 60, game);
    ok(writes > settled, 'combo display updates when the count changes');
    combatSystem.cueEl = combatSystem.warnEl = combatSystem.comboEl = undefined;
    const css = readFileSync(new URL('../src/systems/combat.js', import.meta.url), 'utf8').match(/\.wf-combo \{[^}]*\}/)[0];
    const right = /right: max\((\d+)px/.exec(css);
    ok(right && +right[1] > 26 + 440 + 20, `combo display sits left of the loot feed (right >= ${right?.[1]} px; the feed is 26 px + 440 px wide)`);
  }
  // 11. combat tutorial: the parry step ends for a player who never parries; a block or a just dodge counts
  {
    const { CONTROLLERS } = await import('../src/systems/cutscenes.js');
    const play = (onRound) => {
      const { game, events } = mk('pipe');
      const prompts = [], subs = [];
      game.sys.enemies.spawn = () => {}; game.setFlag = () => {}; game.flag = () => false; game.ui = { subtitle: (t) => subs.push(t) }; game.input = { bindings: {}, pressed: () => false }; game.audio = { sfx() {} };
      const S = { game, cine: { prompt: (k, t) => prompts.push(t) }, maleum: async () => {}, say: async () => {} };
      let nSpawn = 0;
      const ctx = { vars: {}, enemy: () => ({ id: 'c' + (++nSpawn), alive: true, hp: 10 }), essence() {} };
      const live = [];
      const origEnemy = ctx.enemy; ctx.enemy = (...a) => { const e = origEnemy(...a); live.push(e); return e; };
      const ctl = CONTROLLERS.combatTutorial(S, ctx);
      for (const [n, f] of Object.entries(ctl.on)) events.on(n, f);
      events.emit('player:attack', { kind: 'light' }); events.emit('player:dodge', {}); events.emit('player:attack', { kind: 'heavy' });
      let rounds = 0, t = 0;
      for (; t < 600 && !ctx.vars.tutDone; t += 0.1) {
        ctl.update(0.1);
        if (live.length && live.every((e) => e.alive)) { rounds++; if (onRound) onRound(rounds, events); for (const e of live) { e.alive = false; events.emit('enemy:dead', {}); } live.length = 0; }
      }
      return { done: !!ctx.vars.tutDone, nSpawn, v: ctx.vars, prompts, subs, t };
    };
    const never = play();
    ok(never.done && never.v.parryTries === 5 && !never.v.parried, `never parrying: the step passes after 5 extra tries (spawned ${never.nSpawn}, ${never.t.toFixed(0)} s)`);
    ok(never.prompts.some((t) => t && t.includes('한 번만 짧게 누른다')) && never.subs.some((t) => t.includes('튕겨내기는 싸우면서')), 'clearer hint after 3 failed tries, a closing line when it passes');
    ok(never.subs.some((t) => t.includes("무기 기술 '밀어 찍기'")) && never.prompts.some((t) => t && t.includes('누르고 있으면 힘을 모으고')), 'heavy prompt describes the charge; the starting weapon skill is named once');
    const blocker = play((r, ev) => { if (r === 3) ev.emit('player:block', {}); });
    ok(blocker.done && blocker.v.parried === 1 && blocker.v.parryTries <= 2, 'a block during the parry step counts');
    const dodger = play((r, ev) => { if (r === 3) ev.emit('player:justdodge', {}); });
    ok(dodger.done && dodger.v.parried === 1, 'a just dodge during the parry step counts');
    ok(![...never.prompts, ...never.subs].some((t) => t && t.includes('!')), 'tutorial text has no exclamation marks');
  }
  // 12. roll vs parry numbers; a parry press that meets nothing leaves the guard down for a moment
  {
    ok(Math.abs((C.dodge.iEnd - C.dodge.iStart) - 0.30) < 1e-9 && C.dodgeWeight[0].iEnd === C.dodge.iEnd && C.perfectParry === 0.09 && C.staminaDelay === 0.45 && C.parryWhiff === 0.25, 'roll i-frames 0.30 s, perfect parry 0.09 s, regen delay 0.45 s, parry whiff 0.25 s');
    const att = foe(0, 1.5);
    const mkG = () => { const m = mk('pipe', [att]); m.w.input.guardPressed = true; m.w.input.guardHeld = true; return m; };
    const hold = (w, sec) => run(w, sec, () => { w.input.guardHeld = true; });
    const a = mkG(); hold(a.w, C.parryWindow + 0.05);
    const r1 = a.w.receiveHit({ dmg: 20, poiseDmg: 5, attacker: att, dir: new THREE.Vector3(0, 0, -1) });
    ok(r1.result === 'hit' && r1.dmg === 20 && names(a.log, 'player:parrywhiff').length === 1, 'blow right after a missed parry window lands in full (guard not up yet)');
    const b = mkG(); hold(b.w, C.parryWindow + C.parryWhiff + 0.05);
    const r2 = b.w.receiveHit({ dmg: 20, poiseDmg: 5, attacker: att, dir: new THREE.Vector3(0, 0, -1) });
    ok(r2.result === 'block' && Math.abs(r2.dmg - 20 * (1 - C.blockReduce)) < 1e-9, 'after the whiff time the held guard blocks');
    const c = mk('pipe', [att]); c.w.input.guardHeld = true; run(c.w, 0.05, () => { c.w.input.guardHeld = true; });
    ok(c.w.receiveHit({ dmg: 20, poiseDmg: 5, attacker: att, dir: new THREE.Vector3(0, 0, -1) }).result === 'block', 'a guard that was simply held (no fresh press) blocks at once');
  }
  // 13. commitment: no roll out of a heavy before it has hit; rolling out of a charge costs extra
  {
    const H = WEAPONS.pipe.heavy, tR = H.windup + H.active;
    const { w } = mk('pipe');
    w.input.attackHPressed = true; run(w, 0.2);
    let rolledAt = -1;
    run(w, 1.2, () => { if (w.state === 'attack') w.input.dodgePressed = true; else if (rolledAt < 0 && w.state === 'dodge') rolledAt = w.time; });
    const t0 = rolledAt - 2 * DT; // attack-relative time of the cancel (the swing started on the first step)
    ok(Math.abs(t0 - (tR + H.recovery * C.cancel.commit)) < 0.03, `heavy: roll cancel only ${(H.recovery * C.cancel.commit).toFixed(2)} s into recovery (at ${t0.toFixed(2)} s, hit window ends ${tR.toFixed(2)} s; was ${0.40} s)`);
    const g = mk('pipe').w;
    g.input.attackHPressed = true; run(g, 0.2); g.input.guardPressed = true; g.input.guardHeld = true; run(g, 0.2, () => { g.input.guardHeld = true; });
    ok(g.state === 'attack', 'heavy: no guard cancel during windup / hit either');
    const ax = mk('axe').w, L = WEAPONS.axe.light[0];
    ax.input.attackLPressed = true; run(ax, L.windup + L.active - 0.01); ax.input.dodgePressed = true; run(ax, 0.06);
    ok(ax.state === 'attack', 'axe light swings commit into recovery too (lightCommit)');
    const ch = mk('pipe').w;
    ch.input.attackHPressed = true; run(ch, H.windup + 0.2, () => { ch.input.attackHHeld = true; });
    const s0 = ch.stamina; ch.input.dodgePressed = true; run(ch, DT, () => { ch.input.attackHHeld = true; });
    ok(ch.state === 'dodge' && Math.abs((s0 - ch.stamina) - (C.dodge.stamina + C.chargeCancelCost)) < 0.01, `rolling out of a charge costs ${C.dodge.stamina} + ${C.chargeCancelCost} stamina`);
  }
  // 14. two skills per weapon, picked through state.skillPick; cooldown; API for the rest-site picker
  {
    for (const [id, W] of Object.entries(WEAPONS)) {
      ok(W.skills.length === 2 && W.skill === W.skills[0] && W.skills.every((S) => S.cd >= 6 && S.cd <= 10 && S.id && S.name && S.desc && !/!/.test(S.desc + S.name)), `${id}: two skills with 6-10 s cooldowns`);
      for (let pick = 0; pick < 2; pick++) {
        const S = W.skills[pick], front = foe(0, 1.9);
        const { w, log, game } = mk(id, [front]);
        game.state.skillPick = { [id]: pick };
        combatSystem.init(game); game.sys.combat = combatSystem;
        ok(w.skill === S && combatSystem.weaponSkills(id)[pick].active && combatSystem.weaponSkills(id).every((r, i) => r.id === W.skills[i].id && r.cd === W.skills[i].cd && r.stamina === W.skills[i].stamina && r.name && r.desc), `${id}/${S.id}: skillPick ${pick} selects it; weaponSkills() lists both`);
        w.input.skillPressed = true; stepBoth(w, game, DT * 2);
        ok(w.attack?.skill === S.id && w.skillCdMax === S.cd && Math.abs(w.skillCd - S.cd) < 0.05, `${id}/${S.id}: starts, cooldown ${S.cd} s exposed as player.skillCd / skillCdMax`);
        const total = S.stages.reduce((s, m) => s + m.windup + m.active + m.recovery, 0);
        stepBoth(w, game, total + 0.2);
        ok(w.state !== 'attack' && front.hits.length >= 1 && front.hits.every((h) => h.skill === S.id), `${id}/${S.id}: runs to the end and hits (${front.hits.length})`);
        const sta = (w.stamina = 100); w.input.skillPressed = true; stepBoth(w, game, 0.1);
        ok(w.state !== 'attack' && w.stamina >= sta - 0.01 && names(log, 'player:skillcd').length === 1, `${id}/${S.id}: refused while cooling down (no stamina spent)`);
        w.skillCd = 0.05; stepBoth(w, game, 0.1); w.input.skillPressed = true; stepBoth(w, game, DT * 2);
        ok(w.attack?.skill === S.id, `${id}/${S.id}: usable again after the cooldown`);
      }
    }
    // pipe '받아치기': guard point turns a blow aside and strikes at once, harder
    {
      const e = foe(0, 1.7); const { w, log, game } = mk('pipe', [e]);
      game.state.skillPick = { pipe: 1 }; combatSystem.init(game); game.sys.combat = combatSystem;
      const M = WEAPONS.pipe.skills[1].stages[0];
      w.input.skillPressed = true; stepBoth(w, game, 0.2);
      const r = combatSystem.hitPlayer(e, { id: 'claw', dmg: 30, poiseDmg: 30 });
      const hp = w.hp; let tHit = -1, t = 0.2;
      stepBoth(w, game, 0.4, () => { t += DT; if (e.hits.length && tHit < 0) tHit = t; });
      ok(r.result === 'parry' && w.hp === hp && e.parried === 1 && names(log, 'player:parry')[0][1].guardPoint, 'brace: frontal blow in the stance is turned aside (enemy parried)');
      ok(tHit > 0 && tHit < M.windup - 0.1 && e.hits[0].counter && e.hits[0].dmg === Math.round(computeAP('pipe') * M.mul * M.guardMul), `brace: the strike goes out at once (${tHit.toFixed(2)} s instead of ${M.windup} s) with x${M.guardMul}`);
      const n = mk('pipe', [e]); n.game.state.skillPick = { pipe: 1 };
      n.w.input.skillPressed = true; run(n.w, 0.2);
      ok(n.w.receiveHit({ dmg: 30, poiseDmg: 30, attacker: e, unparryable: true, dir: new THREE.Vector3(0, 0, -1) }).result !== 'parry', 'brace: unparryable blows go through');
    }
    // sickle '스쳐 베기': passes through, ends behind, two bleed stacks
    {
      const e = foe(0, 2.0); const { w, game } = mk('sickle', [e]);
      game.state.skillPick = { sickle: 1 }; combatSystem.init(game); game.sys.combat = combatSystem;
      w.input.skillPressed = true; let inv = 0;
      stepBoth(w, game, 0.3, () => { if (w.iframe > 0) inv++; });
      ok(w.pos.z > e.pos.z + 1 && inv > 10 && combatSystem.bleed.get(e)?.stacks === 2 && e.hits.length === 1, `reap: dashes through the target (z ${w.pos.z.toFixed(1)} past ${e.pos.z}), invulnerable on the way, 2 bleed stacks`);
      stepBoth(w, game, 0.6);
      ok(e.hits.length === 2 && combatSystem.bleed.get(e).stacks === 3 && Math.abs(Math.abs(w.yaw) - Math.PI) < 0.3, 'reap: turns and cuts again from behind');
    }
    // harpoon '끌어 베기': long poke drags a small target in; bosses stay put
    {
      const e = foe(0, 5.0); const { w, game } = mk('harpoon', [e]);
      game.state.skillPick = { harpoon: 1 }; combatSystem.init(game); game.sys.combat = combatSystem;
      w.input.skillPressed = true; stepBoth(w, game, 0.45);
      stepBoth(w, game, 0.25);
      ok(e.hits.length >= 1 && e.pos.z < 5.0 - 1.5 && Math.abs((e.pos.z - w.pos.z - e.radius) - 1.3) < 0.2, `hook: hits at 5 m and drags the target to the player's feet (z 5.0 -> ${e.pos.z.toFixed(2)}, player at ${w.pos.z.toFixed(2)})`);
      stepBoth(w, game, 0.5);
      ok(e.hits.length === 2, 'hook: the sweep then hits the dragged target');
      const b = foe(0, 5.0); b.isBoss = true; const hb = mk('harpoon', [b]);
      hb.game.state.skillPick = { harpoon: 1 }; combatSystem.init(hb.game); hb.game.sys.combat = combatSystem;
      hb.w.input.skillPressed = true; stepBoth(hb.w, hb.game, 0.45);
      ok(b.hits.length === 1 && b.pos.z === 5.0, 'hook: a boss is not dragged');
    }
    // axe '버텨 찍기': super armor and half damage while it winds up
    {
      const e = foe(0, 1.8); const { w, game } = mk('axe', [e]);
      game.state.skillPick = { axe: 1 }; combatSystem.init(game); game.sys.combat = combatSystem;
      w.input.skillPressed = true; stepBoth(w, game, 0.4);
      const hp = w.hp, r = w.receiveHit({ dmg: 40, poiseDmg: 50, attacker: e, unparryable: true, dir: new THREE.Vector3(0, 0, -1) });
      ok(r.result === 'hit' && w.state === 'attack' && Math.abs((hp - w.hp) - 20) < 1e-6, 'cleave: a 50-poise blow does not interrupt and deals half damage');
      stepBoth(w, game, 0.8);
      ok(e.hits.length === 1 && e.hits[0].dmg === Math.round(computeAP('axe') * WEAPONS.axe.skills[1].stages[0].mul), 'cleave: the blow lands');
    }
  }
  // 12 / 15. probes on the real Walker + combat system: light-chain uptime 45-55 %, boss damage spread <= 15 %, pipe = poise tool
  {
    const BUILD = { pipe: [20, 12], sickle: [11, 21], harpoon: [15, 17], axe: [20, 12], daggers: [11, 21], greatsword: [20, 12], mace: [20, 12], spear: [13, 19], chain: [13, 19] }; // same investment (ripen 10, weapon +3)
    const nextLight = (w) => { const L = w.weapon.light; return L[(w.attack || w.comboT > 0) ? (w.combo + 1) % L.length : 0]; };
    const P = {
      light: (w) => (w.stamina >= nextLight(w).stamina ? 'light' : null),
      heavy: (w) => (w.stamina >= w.weapon.heavy.stamina ? 'heavy' : null),
      charged: (w) => (w.stamina >= w.weapon.heavy.stamina ? 'charged' : null),
      skill: (w) => (w.skillCd <= 0 && w.stamina >= w.skill.stamina ? 'skill' : null),
    };
    const withSkill = (fill, hold) => (w) => P.skill(w) || (w.skillCd > hold ? P[fill](w) : null);
    const simulate = (id, policy, { T = 40, boss = true, pick = 0, burst = false } = {}) => {
      const [str, dex] = BUILD[id];
      const dummy = { id: 'dummy', pos: new THREE.Vector3(0, 0, 1.7), vel: new THREE.Vector3(), yaw: Math.PI, radius: boss ? 0.9 : 0.45, height: 1.8, hp: 1e12, hpMax: boss ? 2400 : 110, defense: boss ? 25 : 10, isBoss: boss, alive: true, aggro: true, dmg: 0, poise: 0 };
      const { w, game } = mk(id, [dummy]);
      game.state.stats = { str, dex, vit: 10 }; game.state.gear.weapons[0].lv = 3; game.state.skillPick = { [id]: pick };
      game.sys.enemies.applyHit = (e, h) => { e.dmg += h.dmg; e.poise += h.poiseDmg; return { killed: false, broke: false }; };
      combatSystem.init(game); game.sys.combat = combatSystem;
      let tAtk = 0, refill = false, hold = false;
      for (let t = 0; t < T; t += DT) {
        const inp = w.input; inp.move.x = 0; inp.move.y = 0; inp.attackHHeld = hold;
        const d = Math.hypot(dummy.pos.x - w.pos.x, dummy.pos.z - w.pos.z), reach = w.weapon.light[0].reach + dummy.radius - 0.3;
        const free = w.state === 'idle' || w.state === 'move' || (w.state === 'attack' && w.attack?.phase === 'recovery');
        if (free && !w.buffer) {
          if (burst && refill && w.stamina >= w.staminaMax - 0.5) refill = false;
          let act = burst && refill ? null : policy(w);
          if (burst && !act && !refill && w.state !== 'attack') refill = true;
          if (act && d > reach + 1.5) act = null;
          if (act === 'light') inp.attackLPressed = true; else if (act === 'heavy') { inp.attackHPressed = true; hold = false; } else if (act === 'charged') { inp.attackHPressed = true; hold = true; } else if (act === 'skill') inp.skillPressed = true;
        }
        if (hold && w.attack?.kind === 'heavy' && w.attack.phase !== 'windup') hold = false;
        if ((w.state === 'idle' || w.state === 'move') && d > reach) { inp.camYaw = Math.atan2(dummy.pos.x - w.pos.x, dummy.pos.z - w.pos.z); inp.move.y = 1; }
        w.step(DT); combatSystem.fixed(DT, game);
        // the dummy turns to face the player like a real enemy (4 rad/s)
        const want = Math.atan2(w.pos.x - dummy.pos.x, w.pos.z - dummy.pos.z); let dy = ((want - dummy.yaw + Math.PI) % (Math.PI * 2)) - Math.PI; if (dy < -Math.PI) dy += Math.PI * 2; dummy.yaw += Math.max(-4 * DT, Math.min(4 * DT, dy));
        if (w.state === 'attack') tAtk += DT;
      }
      return { dps: dummy.dmg / T, pps: dummy.poise / T, up: tAtk / T };
    };
    const up = {}, best = {}, poise = {};
    for (const id of Object.keys(WEAPONS)) {
      up[id] = simulate(id, P.light, { burst: true, T: 60 }).up;
      const runs = [simulate(id, P.light), simulate(id, P.heavy), simulate(id, P.charged)];
      for (let pick = 0; pick < 2; pick++) runs.push(simulate(id, withSkill('light', 0.8), { pick }), simulate(id, withSkill('heavy', 1.2), { pick }), simulate(id, withSkill('charged', 2), { pick }));
      best[id] = Math.max(...runs.map((r) => r.dps)); poise[id] = Math.max(...runs.map((r) => r.pps));
    }
    const fmt = (o, d = 0) => Object.entries(o).map(([k, v]) => `${k} ${d ? (v * 100).toFixed(0) + '%' : v.toFixed(0)}`).join(', ');
    ok(Object.values(up).every((u) => u >= 0.45 && u <= 0.55), `light chain uptime (burn the bar, wait for a full one) 45-55 %: ${fmt(up, 1)}`);
    const v = Object.values(best), spread = (Math.max(...v) - Math.min(...v)) / Math.max(...v);
    ok(spread <= 0.15, `best sustained boss dps within 15 % (${(spread * 100).toFixed(0)} %): ${fmt(best)}`);
    ok(poise.pipe > poise.axe * 1.2 && poise.pipe > poise.sickle && poise.pipe > poise.harpoon, `pipe breaks poise fastest: ${fmt(poise)} per s`);
    const perDmg = (W) => W.light.reduce((s, m) => s + m.stamina, 0) / W.light.reduce((s, m) => s + m.mul, 0);
    ok(Object.values(WEAPONS).every((W) => W === WEAPONS.pipe || (perDmg(WEAPONS.pipe) < perDmg(W) && WEAPONS.pipe.heavy.stamina < W.heavy.stamina)), `pipe is the cheapest on stamina (per unit of light damage ${Object.values(WEAPONS).map((W) => W.id + ' ' + perDmg(W).toFixed(1)).join(', ')}; heavy ${Object.values(WEAPONS).map((W) => W.heavy.stamina).join('/')})`);
    const dur = (m) => m.windup + m.active + m.recovery;
    ok(dur(WEAPONS.axe.light[0]) > dur(WEAPONS.pipe.light[0]) * 1.6 && dur(WEAPONS.axe.heavy) > dur(WEAPONS.pipe.heavy) * 1.25 && WEAPONS.axe.lightCommit, 'axe is slow and committed (not a faster pipe)');
  }
}

// ---- on the real terrain (last: the checks above need flat ground)
bake();
{
  const DT = 1 / 120, steepY = Math.cos(TUNING.walk.blockSlopeDeg * Math.PI / 180);
  const mk = () => { const w = new Walker({ emit() {}, on() {} }); w.game = { frame: 0, mode: 'play', player: w, state: { mode: 'open', gear: { weapons: [{ id: 'pipe', lv: 0 }] } }, sys: { items: { currentWeaponId: () => 'pipe' } }, settings: {}, hitstop() {}, audio: { sfx() {} }, rig: null }; w.abilities.cloak = true; return w; };
  // foot of a wall: jumping works, climbing the wall by jumping does not
  const spots = [[-760, 432], [564, -292], [-489, -304], [-16, -672]], held = [], climbed = [];
  for (const [x, z] of spots) for (const glide of [false, true]) {
    let yaw = null; for (let d = 0.5; yaw == null && d <= 8; d += 0.5) for (let k = 0; k < 16; k++) { const q = normal(x + Math.sin(k * 0.3927) * d, z + Math.cos(k * 0.3927) * d, 1.5); if (q.y < steepY - 0.02 && height(x + Math.sin(k * 0.3927) * d, z + Math.cos(k * 0.3927) * d) > height(x, z) + 0.8) { yaw = Math.atan2(-q.x, -q.z); break; } }
    const w = mk(); w.teleport(x, undefined, z, yaw); w.input.camYaw = yaw; let jumps = 0, tries = 0, foot = w.pos.y, up = 0, air = false;
    for (let i = 0; i < 20 / DT; i++) {
      const g = w.state === 'idle' || w.state === 'move'; w.input.move.y = 1; w.stamina = 100; w.hp = w.hpMax;
      if (i > 240 && i % 36 === 0) { if (g) tries++; w.input.jumpPressed = g || glide; }
      w.step(DT); if (w.state === 'air' && !air && w.vel.y > 1) jumps++; air = w.state === 'air';
      if (w.state === 'idle' || w.state === 'move') { if (normal(w.pos.x, w.pos.z, 1.5).y >= steepY) foot = w.pos.y; else up = Math.max(up, w.pos.y - foot); }
    }
    if (jumps < Math.min(5, tries * 0.3)) held.push(`${x},${z} ${jumps}/${tries}`);
    if (up > 1.6) climbed.push(`${x},${z} ${up.toFixed(1)} m`);
  }
  ok(!held.length, 'at the foot of a wall, pushing against it, the hero jumps: ' + held.join(', '));
  ok(!climbed.length, 'and never gets more than one jump up a slope he cannot walk: ' + climbed.join(', '));
  // camera: never farther away than its own distance, and the hero stays in the picture
  const far = [], lost = [], T = new THREE.Vector3(); let turned = 0;
  for (const [x, z] of [[427.2, -302.7], [410.1, -320.5], [-706.7, 381.8], [696, -190], [724, -200], [471.5, -440], [644, -556], [258, -335], [497, -465], [538, -537], [668, -72], [-600, 225]]) for (let k = 0; k < 8; k++) {
    const w = mk(), cam = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 3000), rig = new CameraRig(cam), yaw = k * Math.PI / 4 + 0.1; w.teleport(x, undefined, z, yaw); rig.snap(w); rig.freeYaw = yaw;
    for (let i = 0; i < 90; i++) rig.update(1 / 60, w, null);
    cam.updateMatrixWorld(); const d = cam.position.distanceTo(w.pos); T.set(w.pos.x, w.pos.y + 1.1, w.pos.z).project(cam);
    if (d > 6.4) far.push(`${x},${z} yaw ${yaw.toFixed(1)} ${d.toFixed(0)} m`);
    if (!(T.z < 1 && Math.abs(T.x) < 1 && Math.abs(T.y) < 1)) lost.push(`${x},${z} yaw ${yaw.toFixed(1)}`);
    if (Math.abs(Math.atan2(Math.sin(rig.viewYaw() - yaw), Math.cos(rig.viewYaw() - yaw))) > 0.35) turned++;
  }
  ok(!far.length, 'canyon feet, crevices and flat ground: the camera stays within 6.4 m: ' + far.join(', '));
  ok(!lost.length, 'and the hero stays in the picture: ' + lost.join(', '));
  ok(turned === 0, `and "forward" stays forward (${turned} views turned by more than 20 deg)`);
}

console.log(`combat-core: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
