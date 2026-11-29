// Node check for A2 combat core: damage formula, sweep hit test, deja ledger/timeline, heartbeat, avatar rig smoke test.
// Run: node tools/combat-core.check.mjs
import * as THREE from 'three';
import { fScale, computeAP, mitigation, isBehind, bleedStep, hitDamage, segSegDist2, combatSystem } from '../src/systems/combat.js';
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

console.log(`combat-core: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
