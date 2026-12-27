// Weapon look, sound and move set check, plus the air actions: per-weapon stances and poses, tip clearance, signatures, swing
// pitch and trail class, the drawn weapon against the hit line, the mace split, the damage table, weapon-skill scaling with sense, Space-to-glide and the plunge attack.
// Real Walker + combat + Avatar + weaponFx on flat ground (unbaked heightfield = y 0).
// Run: node --import ./tools/_nocss.mjs tools/moveset.check.mjs   (VERBOSE=1 prints every check)
import './_seed.mjs';
import * as THREE from 'three';
import { createHash } from 'node:crypto';
import { WEAPONS, WEAPON_ORDER, weaponSignature } from '../src/data/weapons.js';
import { ENEMIES, scaleStats } from '../src/data/enemies.js';
import { weaponAPCalc } from '../src/data/items.js';
import { newState } from '../src/core/save.js';
import { TUNING } from '../src/player/tuning.js';
import { Walker } from '../src/player/walker.js';
import { Avatar, ATTACK_POSES, STANCE_NAMES } from '../src/player/avatar.js';
import { CameraRig } from '../src/player/camera.js';
import { combatSystem, feelTier } from '../src/systems/combat.js';
import { weaponFxSystem as fx, TRAIL } from '../src/systems/weaponFx.js';
import { physics } from '../src/world/physicsWorld.js';
import { capProfile } from '../src/world/vegetation.js';

let passes = 0, fails = 0;
const ok = (c, msg) => { if (c) { passes++; if (process.env.VERBOSE) console.log('ok  ', msg); } else { fails++; console.error('FAIL', msg); } };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const section = (s) => console.log('\n== ' + s);
const DT = 1 / 120, IDS = WEAPON_ORDER, P = TUNING.combat.plunge;

// ---------------------------------------------------------------- harness
function mk(weaponId = 'pipe', { mode = 'open', foes = [], stats = null, derived = null, contracts = null, rig = false } = {}) {
  const log = [], subs = {}, sounds = [];
  const events = { emit(n, e) { log.push([n, e]); for (const f of subs[n] || []) f(e); }, on(n, f) { (subs[n] || (subs[n] = [])).push(f); } };
  const w = new Walker(events), scene = new THREE.Scene();
  const game = {
    frame: 0, time: 0, mode: 'play', player: w, events, scene, settings: {}, camera: new THREE.PerspectiveCamera(60, 1.6, 0.1, 500), renderer: { domElement: { height: 720 } },
    state: { mode, stats: stats || { str: 10, dex: 10, vit: 10, sen: 10 }, gear: { weapons: [{ id: weaponId, lv: 0 }] } },
    sys: {
      items: { currentWeaponId: () => weaponId }, stats: derived ? { derived } : undefined, contracts: contracts || undefined,
      enemies: { hittables: () => foes.filter((e) => e.alive !== false), applyHit(e, h) { e.hits.push(h); e.hp -= h.dmg; const killed = e.hp <= 0; if (killed) e.alive = false; return { killed, broke: false }; } },
    },
    hitstop() {}, rig: { shake() {}, kick() {}, punchZoom() {} }, audio: { sfx(n, o) { sounds.push([n, o]); } },
  };
  w.game = game;
  w.abilities.cloak = true;
  w.teleport(0, undefined, 0, 0);
  combatSystem.init(game); game.sys.combat = combatSystem;
  const step = (sec = DT, fn) => { const n = Math.max(1, Math.round(sec / DT)); for (let i = 0; i < n; i++) { if (fn && fn(i * DT) === false) return; w.step(DT); combatSystem.fixed(DT, game); } };
  /** Put the player in the air at height h, falling at vy m/s. */
  const drop = (h, vy = 0) => { w.teleport(0, undefined, 0, 0); w.pos.y = h; w.vel.set(0, -vy, 0); w.airTime = 0.3; w.setState('air'); };
  const names = (n) => log.filter(([k]) => k === n).map(([, e]) => e);
  return { w, game, log, sounds, step, drop, names, scene };
}
const foe = (x, z, o = {}) => ({ id: 'f' + x + '_' + z, kind: 'husk', pos: new THREE.Vector3(x, 0, z), vel: new THREE.Vector3(), yaw: Math.PI, radius: 0.45, height: 1.8, hp: 1e6, hpMax: 1e6, alive: true, aggro: true, hits: [], ...o });
const land = (m, max = 4) => m.step(max, () => (m.w.state === 'air' || m.w.state === 'glide'));

// ---------------------------------------------------------------- 1. the weapon in the hand: tip and body of the mesh stay off the ground
section('tip clearance (m above the ground, lowest over 2 s)');
{
  const v = new THREE.Vector3();
  const lowest = (meshes) => { let y = Infinity; for (const m of meshes) { m.updateWorldMatrix(true, false); const a = m.geometry.attributes.position; for (let i = 0; i < a.count; i++) y = Math.min(y, v.fromBufferAttribute(a, i).applyMatrix4(m.matrixWorld).y); } return y; };
  const GAITS = [['idle', 'idle', 0], ['walk', 'move', 2.2], ['jog', 'move', 4.2], ['run', 'move', 6.8], ['locked idle', 'idle', 0, true], ['locked walk', 'move', 3.4, true]];
  const bad = [], badMesh = [], rows = [];
  for (const id of IDS) {
    const m = mk(id), { w, game, scene } = m;
    const av = new Avatar(scene); game.avatar = av; fx.init(game); game.sys.weaponFx = fx;
    const cells = [];
    for (const [name, st, sp, lock] of GAITS) {
      w.state = st; w.speed = sp; w.vel.set(0, 0, sp); w.lockTarget = lock ? foe(0, 5) : null;
      let tip = Infinity, mesh = Infinity;
      for (let i = 0; i < 150; i++) {
        fx.update(1 / 60, game); av.update(1 / 60, w, 0);
        if (i < 30) continue;
        tip = Math.min(tip, fx.tipWorld(v).y);
        if (i % 6 === 0) mesh = Math.min(mesh, lowest([fx.meshes[id], ...(fx.offMesh.visible ? [fx.offMesh] : [])]));
      }
      cells.push(`${name} ${tip.toFixed(2)}`);
      if (!(tip >= 0.05)) bad.push(`${id} ${name} ${tip.toFixed(3)}`);
      if (!(mesh >= 0)) badMesh.push(`${id} ${name} ${mesh.toFixed(3)}`);
    }
    rows.push(`  ${id.padEnd(11)}${cells.join('  ')}`);
  }
  console.log(rows.join('\n'));
  ok(!bad.length, 'weapon tip at least 0.05 m above the ground in every gait: ' + bad.join(', '));
  ok(!badMesh.length, 'no part of the weapon goes under the ground: ' + badMesh.join(', '));
  // uphill: the ground plane under the feet is used, not just the height of the feet
  const m = mk('axe'); const av = new Avatar(m.scene); m.game.avatar = av; fx.init(m.game); m.game.sys.weaponFx = fx;
  m.w.groundNormal.set(0, Math.cos(0.45), -Math.sin(0.45)); m.w.state = 'idle';
  for (let i = 0; i < 90; i++) { fx.update(1 / 60, m.game); av.update(1 / 60, m.w, 0); }
  fx.tipWorld(v);
  ok(v.y - v.z * Math.tan(0.45) > 0.05, `facing a 26 deg slope the tip stays above it (${(v.y - v.z * Math.tan(0.45)).toFixed(2)} m)`);
}

// ---------------------------------------------------------------- 1b. two-handed carries: the left hand really is on the shaft
{
  const lh = new THREE.Vector3(), rh = new THREE.Vector3(), d = new THREE.Vector3(), bad = [];
  for (const [id, gaits] of [['spear', ['idle', 'walk', 'run', 'locked']], ['harpoon', ['locked']], ['greatsword', ['locked']], ['axe', ['locked']]]) for (const g of gaits) {
    const m = mk(id), { w, game } = m, av = new Avatar(m.scene); game.avatar = av; fx.init(game); game.sys.weaponFx = fx;
    w.speed = g === 'walk' ? 2.2 : g === 'run' ? 6.8 : 0; w.state = w.speed ? 'move' : 'idle'; if (g === 'locked') w.lockTarget = foe(0, 5);
    let gap = 0;
    for (let i = 0; i < 150; i++) {
      fx.update(1 / 60, game); av.update(1 / 60, w, 0); if (i < 60) continue;
      av.offHandSocket.getWorldPosition(lh); av.handSocket.getWorldPosition(rh); d.copy(fx.tipWorld(d)).sub(rh).normalize(); lh.sub(rh); gap = Math.max(gap, lh.addScaledVector(d, -lh.dot(d)).length());
    }
    if (!(gap <= 0.1)) bad.push(`${id} ${g} ${gap.toFixed(2)}`);
  }
  ok(!bad.length, 'left hand within 0.1 m of the shaft: ' + bad.join(', '));
}

// ---------------------------------------------------------------- 2. signatures
section('signatures');
{
  const sig = Object.fromEntries(IDS.map((id) => [id, weaponSignature(id)]));
  for (const id of IDS) console.log('  ' + id.padEnd(11) + sig[id]);
  ok(new Set(Object.values(sig)).size === IDS.length && IDS.length === 9, 'every weapon has its own (hand, pose list, heavy, run, roll) signature');
  const poses = new Set(ATTACK_POSES), stances = new Set(STANCE_NAMES);
  const missing = [];
  for (const id of IDS) {
    const W = WEAPONS[id];
    if (!stances.has(W.stance)) missing.push(id + ' stance ' + W.stance);
    for (const m of [...W.light, W.heavy, W.run, W.roll, ...W.skills.flatMap((s) => s.stages)]) if (m.pose && !poses.has(m.pose)) missing.push(id + ' ' + m.pose);
    if ([...W.light, W.heavy, W.run, W.roll].some((m) => !m.pose)) missing.push(id + ' move without a pose');
  }
  ok(!missing.length, 'every pose and stance name exists in the avatar: ' + missing.join(', '));
  ok(['daggers', 'greatsword', 'mace', 'spear', 'chain'].map((id) => WEAPONS[id].stance).join() === 'dual,heft,smash,lance,whip', 'open-world weapons have their own stances');
  // the names are not just labels: the joints really differ. Sample idle and the first blow of every weapon.
  const shape = {};
  for (const id of IDS) {
    const m = mk(id), av = new Avatar(m.scene); m.game.avatar = av; fx.init(m.game); m.game.sys.weaponFx = fx;
    const s = [];
    const grab = () => { for (const b of av.bones) s.push(b.rotation.x, b.rotation.y, b.rotation.z); s.push(...av.handSocket.getWorldDirection(new THREE.Vector3()).toArray()); };
    for (let i = 0; i < 120; i++) { fx.update(DT, m.game); av.update(DT, m.w, 0); }
    grab();
    for (const press of ['attackLPressed', 'attackHPressed']) {
      m.w.input[press] = true; m.w.resetCombat(); m.w.state = 'idle';
      m.step(1.2, () => { if (m.w.attack && m.w.attack.t >= m.w.attack.move.windup + m.w.attack.move.active * 0.6) return false; fx.update(DT, m.game); av.update(DT, m.w, 0); return true; });
      grab();
    }
    shape[id] = s;
  }
  let minD = Infinity, pair = '';
  for (let i = 0; i < IDS.length; i++) for (let j = i + 1; j < IDS.length; j++) { const a = shape[IDS[i]], b = shape[IDS[j]]; const d = Math.sqrt(a.reduce((q, x, k) => q + (x - b[k]) ** 2, 0)); if (d < minD) { minD = d; pair = IDS[i] + '/' + IDS[j]; } }
  ok(minD > 1, `the closest two weapons still move differently (joint distance ${minD.toFixed(2)} rad, ${pair})`);
}

// ---------------------------------------------------------------- 3. poses never touch the hit test
section('hit timing and hitboxes');
{
  // frame data pinned to the values before the poses came in (every number of every move; the look fields are left out)
  const LOOKS = new Set(['pose']);
  const canon = (x) => (Array.isArray(x) ? '[' + x.map(canon).join() + ']' : x && typeof x === 'object' ? '{' + Object.keys(x).filter((k) => !LOOKS.has(k)).sort().map((k) => k + ':' + canon(x[k])).join() + '}' : String(x));
  const frames = (W) => ({ light: W.light, heavy: W.heavy, run: W.run, roll: W.roll, skills: W.skills.map((s) => ({ stamina: s.stamina, cd: s.cd, armor: s.armor, stages: s.stages })), base: W.base, sStr: W.sStr, sDex: W.sDex });
  const hash = (o) => createHash('sha1').update(canon(o)).digest('hex').slice(0, 10);
  const PIN = { pipe: 'a342640846', sickle: '61ee7830c9', harpoon: 'beb1f19d80', axe: '081b20b5f7', daggers: '19e1b7169a', greatsword: '74f2aa303f', spear: '1102082559', chain: 'e782820f4a' };
  const off = Object.keys(PIN).filter((id) => hash(frames(WEAPONS[id])) !== PIN[id]);
  ok(!off.length, 'frame data of every weapon but the mace is unchanged: ' + off.join(', '));
  // the mace differs from its old self only where it was split from the pipe
  const M = structuredClone(frames(WEAPONS.mace));
  M.light[1].arc = 100; delete M.light[1].low; delete M.light[2].ring; Object.assign(M.run, { poise: 24, arc: 70, lunge: 2.0 }); delete M.run.overhead;
  ok(hash(M) === '0c73975ef3', 'the mace changed in light 2, light 3 and the run attack only');
  // same inputs with and without the avatar: same weapon segment, same hits, same time
  const diff = [];
  for (const id of IDS) {
    const trace = (withAvatar) => {
      const foes = [foe(0, 1.9), foe(1.3, 1.2), foe(-1.3, 1.2)], m = mk(id, { foes }), t = [];
      let av = null;
      if (withAvatar) { av = new Avatar(m.scene); m.game.avatar = av; fx.init(m.game); m.game.sys.weaponFx = fx; }
      m.step(9, (s) => {
        const w = m.w, i = Math.round(s / DT); w.stamina = 100; w.exhaustT = 0; w.skillCd = 0;
        if (i % 60 === 0) w.input[['attackLPressed', 'attackLPressed', 'attackLPressed', 'attackLPressed', 'attackHPressed', 'skillPressed'][(i / 60) % 6]] = true;
        t.push(w.weaponSeg.active ? w.weaponSeg.tip.toArray().map((x) => x.toFixed(4)).join() : '-');
        if (av) { fx.fixed(DT, m.game); if (i % 2 === 0) { fx.update(DT * 2, m.game); av.update(DT * 2, w, 0); } }
      });
      return t.join('|') + '#' + foes.map((f) => f.hits.map((h) => h.dmg + '/' + h.poiseDmg).join()).join(';');
    };
    const a = trace(false), b = trace(true);
    if (a !== b || !a.includes('/')) diff.push(id);
  }
  ok(!diff.length, 'the drawn body never changes the weapon segment or the hits: ' + diff.join(', '));
}

// ---------------------------------------------------------------- 3b. what is seen swinging is where it hits
// Angle between the drawn weapon (hand to tip) and the hit line (weaponSeg, chest to tip) over the live frames, drawn at 60 frames/s. The plunge has
// no segment: it hits straight below, so its line is the way down while it drops. The wind-up brings the weapon round before the first live frame.
section('drawn weapon and hit line (mean/peak degrees over the live frames; left hand: largest gap to the shaft)');
{
  const FR = 1 / 60, MEAN = 15, PEAK = 30, RAD = 180 / Math.PI;
  const hand = new THREE.Vector3(), tip = new THREE.Vector3(), line = new THREE.Vector3(), lh = new THREE.Vector3(), ph = new THREE.Vector3();
  const DOWN = new THREE.Vector3(0, -1, 0), bad = [], loose = [], jumps = [], rows = [];
  /** Run one input sequence; look(attack, drawn) is called after every drawn frame, press(i) before it. */
  const film = (m, frames, press, look) => {
    const { w, game } = m, av = game.avatar;
    for (let i = 0; i < frames; i++) {
      if (press(i) === false) return;
      w.stamina = 100; w.exhaustT = 0; w.skillCd = 0;
      m.step(FR, () => { fx.fixed(DT, game); });
      fx.update(FR, game); av.update(FR, w, 0);
      const off = av._S.off && w.attack && av._strikes(w, true) && !av._strikes(w, false); // the left dagger strikes
      (off ? av.offHandSocket : av.handSocket).getWorldPosition(hand);
      if (off) { fx.offMesh.updateWorldMatrix(true, false); tip.set(0, fx.tips[w.weaponId], 0).applyMatrix4(fx.offMesh.matrixWorld); } else fx.tipWorld(tip);
      look(w.attack, off);
    }
  };
  const start = (id) => { const m = mk(id); m.game.avatar = new Avatar(m.scene); fx.init(m.game); m.game.sys.weaponFx = fx; film(m, 30, () => {}, () => {}); return m; };
  const stat = (a) => [a.reduce((q, x) => q + x, 0) / a.length, Math.max(...a)];
  for (const id of IDS) {
    const W = WEAPONS[id], got = new Map(), two = W.hand === 'two'; let gap = 0, gapAt = '', jump = 0, jumpAt = '', last = null;
    const label = (a) => (a.kind === 'light' ? 'light ' + (W.light.indexOf(a.move) + 1) : a.kind === 'skill' ? 'skill.' + (a.stage + 1) : a.kind);
    const look = (m) => (a, off) => {
      const { w } = m, l = a && !a.move.noHit ? label(a) : '';
      if (w.weaponSeg.active) { if (!got.has(l)) got.set(l, []); line.copy(w.weaponSeg.tip).sub(w.weaponSeg.base); got.get(l).push(tip.clone().sub(hand).angleTo(line) * RAD); }
      if (two && a && (a.phase === 'active' || (a.phase === 'windup' && a.t > 0.1))) {
        m.game.avatar.offHandSocket.getWorldPosition(lh).sub(hand); const d = tip.clone().sub(hand).normalize(), g = lh.addScaledVector(d, -lh.dot(d)).length(); if (g > gap) { gap = g; gapAt = l; }
      }
      // the striking hand never jumps: way in one drawn frame, relative to the body (a full turn carries it further)
      const h = hand.clone().sub(w.pos); if (last && !off && last.off === off && w.state === 'attack' && !m.game.avatar._spins(a.move)) { const d = h.distanceTo(last.h); if (d > jump) { jump = d; jumpAt = l; } } last = { h, off };
    };
    const lights = start(id); film(lights, 300, () => { const a = lights.w.attack; if (!lights.w.buffer && (!a || a.phase === 'recovery')) lights.w.input.attackLPressed = true; }, look(lights));
    const heavy = start(id); last = null; film(heavy, 110, (i) => { if (i === 0) heavy.w.input.attackHPressed = true; }, look(heavy));
    const run = start(id); last = null; film(run, 130, (i) => { run.w.input.move.y = i < 60 ? 1 : 0; run.w.input.sprint = i < 60; if (i === 60) run.w.input.attackLPressed = true; }, look(run));
    const roll = start(id); last = null; film(roll, 120, (i) => { roll.w.input.move.y = 1; if (i === 0) roll.w.input.dodgePressed = true; if (i === 16) roll.w.input.attackLPressed = true; }, look(roll));
    const skill = start(id); last = null; film(skill, 200, (i) => { if (i === 0) skill.w.input.skillPressed = true; }, look(skill));
    // plunge: every frame of the drop and the frame of the landing
    const pl = start(id), down = []; pl.drop(14); film(pl, 6, () => {}, () => {}); pl.w.input.attackLPressed = true;
    film(pl, 200, () => pl.w.state === 'air', () => { if (pl.w.plunge?.phase === 'drop') down.push(tip.clone().sub(hand).angleTo(DOWN) * RAD); });
    if (down.length) got.set('plunge', down);
    const WANT = ['light 1', 'light 2', 'light 3', 'heavy', 'run', 'roll', 'plunge'];
    for (const n of WANT) if (!got.get(n)?.length) bad.push(`${id} ${n} not measured`);
    for (const [n, a] of got) { const [mean, peak] = stat(a); if (!(mean <= MEAN && peak <= PEAK)) bad.push(`${id} ${n} ${mean.toFixed(0)}/${peak.toFixed(0)}`); }
    if (two && !(gap <= 0.1)) loose.push(`${id} ${gapAt} ${gap.toFixed(2)}`);
    if (!(jump <= 0.5)) jumps.push(`${id} ${jumpAt} ${jump.toFixed(2)}`);
    rows.push(`  ${id.padEnd(11)}${[...got].map(([n, a]) => { const [q, k] = stat(a); return `${n.replace('light ', 'L')} ${q.toFixed(0)}/${k.toFixed(0)}`; }).join('  ')}${two ? `  left hand ${gap.toFixed(2)} m` : ''}  hand step ${jump.toFixed(2)} m`);
  }
  // a round sweep that is cut short (hit, roll): the body turns on from where it is, never a jump. Largest turn of the body in one drawn frame.
  const cut = [];
  for (const [id, kind, n] of [['axe', 'light', 3], ['sickle', 'skill', 1]]) for (const at of [0.2, 0.5, 0.8]) {
    const m = start(id), { w, game } = m, y = () => game.avatar.root.rotation.y - w.yaw; let own = 0, after = 0, prev = y(), stage = 0;
    film(m, 400, () => { const a = w.attack;
      if (stage) return ++stage < 30;
      if (a && game.avatar._spins(a.move) && a.phase === 'active' && a.t >= a.move.windup + a.move.active * at) { w.setState('hitstun'); stage = 1; return true; }
      if (kind === 'skill') { if (!a) w.input.skillPressed = true; } else if (!w.buffer && (!a || a.phase === 'recovery')) w.input.attackLPressed = true;
      return true;
    }, () => { const d = Math.abs(Math.atan2(Math.sin(y() - prev), Math.cos(y() - prev))); prev = y(); if (stage) after = Math.max(after, d); else own = Math.max(own, d); });
    if (!stage || !(after <= own + 0.05)) cut.push(`${id} at ${at}: ${after.toFixed(2)} rad after, ${own.toFixed(2)} before${stage ? '' : ' (never cut)'}`);
  }
  console.log(rows.join('\n'));
  ok(!cut.length, 'a round sweep cut short never makes the body jump round: ' + cut.join(', '));
  ok(!bad.length, `the drawn weapon stays within ${MEAN} deg of the hit line on average and ${PEAK} deg at worst: ` + bad.join(', '));
  ok(!loose.length, 'two-handed swings keep the left hand on the shaft (0.1 m): ' + loose.join(', '));
  ok(!jumps.length, 'the hand never jumps more than 0.5 m in a drawn frame: ' + jumps.join(', '));
}

// ---------------------------------------------------------------- 4. meshes and draw calls
section('meshes');
{
  const visible = (av) => { let n = 0; av.handSocket.traverse((o) => { if (o.isMesh && o.visible) n++; }); av.offHandSocket.traverse((o) => { if (o.isMesh && o.visible) n++; }); return n; };
  const m = mk('daggers'), av = new Avatar(m.scene); m.game.avatar = av; fx.init(m.game); m.game.sys.weaponFx = fx;
  const show = (st) => { m.w.state = st; if (st === 'flask') m.w.flaskT = 0.5; fx.update(1 / 60, m.game); av.update(1 / 60, m.w, 0); return fx.offMesh.visible; };
  ok(show('idle') && fx.offMesh.parent === av.offHandSocket && visible(av) === 2 && fx.offMesh.castShadow === false, 'second dagger in the left hand: one more draw call, no extra shadow pass');
  ok(!show('flask') && !show('glide') && !show('swim') && show('guard') && show('attack'), 'second dagger hidden while drinking, gliding and swimming');
  m.game.mode = 'title'; ok(!show('idle'), 'second dagger hidden on the title screen');
  const others = [];
  for (const id of IDS) { const k = mk(id), a2 = new Avatar(k.scene); k.game.avatar = a2; fx.init(k.game); k.game.sys.weaponFx = fx; fx.update(1 / 60, k.game); a2.update(1 / 60, k.w, 0); if (visible(a2) !== (id === 'daggers' ? 2 : 1)) others.push(id + ' ' + visible(a2)); }
  ok(!others.length, 'every other weapon is one mesh: ' + others.join(', '));
  // chain: 6-8 links in one mesh, coiled at rest, stretched along the hit line in the live frames
  const c = mk('chain'), ca = new Avatar(c.scene); c.game.avatar = ca; fx.init(c.game); c.game.sys.weaponFx = fx;
  const links = new Set(fx._chain.roles); links.delete(0);
  ok(links.size - 1 >= 6 && links.size - 1 <= 8, `chain drawn with ${links.size - 1} links and a head in one mesh`);
  const hand = new THREE.Vector3(), tip = new THREE.Vector3();
  const span = () => { ca.handSocket.getWorldPosition(hand); return fx.tipWorld(tip).distanceTo(hand); };
  for (let i = 0; i < 60; i++) { fx.update(1 / 60, c.game); ca.update(1 / 60, c.w, 0); }
  const rest = span(); let longest = 0, gap = Infinity;
  c.w.input.attackLPressed = true;
  c.step(0.45, () => { fx.update(DT, c.game); ca.update(DT, c.w, 0); if (c.w.weaponSeg.active) { longest = Math.max(longest, span()); gap = Math.min(gap, tip.distanceTo(c.w.weaponSeg.tip)); } });
  ok(rest < 0.6 && longest > 2.2, `chain coiled at rest (${rest.toFixed(2)} m from the hand) and out along the blow (${longest.toFixed(2)} m)`);
  ok(gap < 0.25, `the drawn head reaches the hit line (${gap.toFixed(2)} m)`);
}

// ---------------------------------------------------------------- 5. sound and trail by weight
section('swing pitch and trail');
{
  const WANT = { pipe: 1, sickle: 1.2, harpoon: 0.92, axe: 0.8, daggers: 1.35, spear: 1.05, chain: 1.1, mace: 0.85, greatsword: 0.72 };
  const got = {}, bad = [];
  for (const id of IDS) {
    const ps = [];
    for (let i = 0; i < 40; i++) { const m = mk(id); m.game.events.emit('player:swing', { kind: 'light', weapon: id, move: {} }); const s = m.sounds.find(([n]) => n === 'swingLight'); ps.push(s[1].pitch); }
    got[id] = ps.reduce((a, b) => a + b, 0) / ps.length;
    if (Math.abs(got[id] / WANT[id] - 1) > 0.05) bad.push(`${id} ${got[id].toFixed(2)}`);
  }
  ok(!bad.length, 'swing pitch follows the weight: ' + (bad.join(', ') || Object.entries(got).map(([k, v]) => k + ' ' + v.toFixed(2)).join(', ')));
  const cls = (id) => TRAIL[WEAPONS[id].trail];
  ok(cls('daggers').inner > cls('spear').inner && cls('spear').inner > cls('greatsword').inner && cls('daggers').fade < cls('spear').fade && cls('spear').fade < cls('greatsword').fade, 'trail: narrow and short for light weapons, wide and long for heavy ones');
  // on the real ribbon: width at the live edge and seconds until it is gone
  const ribbon = (id) => {
    const m = mk(id), av = new Avatar(m.scene); m.game.avatar = av; fx.init(m.game); m.game.sys.weaponFx = fx;
    m.w.input.attackLPressed = true; let width = 0, after = 0;
    m.step(1.6, () => { fx.fixed(DT, m.game); fx.update(DT, m.game); if (m.w.weaponSeg.active) { width = Math.max(width, fx.sIn[fx.head].distanceTo(fx.sOut[fx.head])); after = 0; } else if (width && fx.trail.visible) after += DT; });
    return { width, after };
  };
  const a = ribbon('daggers'), b = ribbon('greatsword');
  ok(a.width < 0.6 && b.width > 1.6 && a.after < 0.1 && b.after > 0.14, `ribbon: daggers ${a.width.toFixed(2)} m / ${a.after.toFixed(2)} s, greatsword ${b.width.toFixed(2)} m / ${b.after.toFixed(2)} s`);
}

// ---------------------------------------------------------------- 6. the mace against the pipe
section('mace');
{
  const M = WEAPONS.mace;
  ok(M.light[1].arc === 60 && M.light[1].low && M.light[1].mirror && M.light[2].ring.r === 1.6 && M.light[2].ring.mul === 0.4 && M.light[2].ring.poise === 18, 'light 2 is a low backhand of 60 deg, light 3 sends a ring');
  ok(M.run.overhead && M.run.lunge === 2.6 && M.run.poise === 34, 'run attack is an overhead leap');
  const three = (id, foes) => { const m = mk(id, { foes }); m.step(2.6, () => { const w = m.w, a = w.attack; w.pos.x = 0; w.pos.z = 0; w.yaw = 0; w.stamina = 100; if (!w.buffer && (w.state === 'idle' ? w.combo === 0 && w.comboT <= 0 : a && a.step < 2 && a.phase === 'recovery')) w.input.attackLPressed = true; }); return m; };
  // front target, one to the side of the impact (outside the 40 deg blow), one too far
  const front = foe(0, 1.6), side = foe(1.75, 0.4), far = foe(0, 4.2), m = three('mace', [front, side, far]);
  const ap = combatSystem.weaponAP();
  const r = side.hits.filter((h) => near(h.poiseDmg, 18));
  ok(m.names('player:attack').length === 3 && r.length === 1 && r[0].dmg === Math.round(ap * 0.4 * (r[0].back ? 1.5 : 1)), `the ring hits what the blow missed: 0.4 x AP, poise 18 (${r.length ? r[0].dmg : 'none'} of AP ${ap})`);
  ok(front.hits.length === 3 && front.hits[2].poiseDmg === 30 && !front.hits.some((h) => h.poiseDmg === 18), 'the target of the blow is not hit twice');
  ok(!far.hits.length, 'the ring stops at 1.6 m');
  ok(m.names('player:swing').length === 3 && m.sounds.filter(([n]) => n === 'groundSlam').length === 1, 'the ring goes out once');
  { const own = { id: 'b' }, a = foe(0, 1.6, { id: 'b.arm', owner: own }), b = foe(1.2, 0.9, { id: 'b.leg', owner: own, radius: 0.3 }), c = foe(-1.75, 0.4); three('mace', [a, b, c]);
    ok(a.hits.concat(b.hits).some((h) => h.poiseDmg === 30) && !a.hits.concat(b.hits).some((h) => h.poiseDmg === 18) && c.hits.some((h) => h.poiseDmg === 18), 'a boss hit by the blow is not hit again by the ring through another part'); }
  const p2 = [foe(0, 1.6), foe(1.75, 0.4)]; three('pipe', p2);
  ok(!p2.some((f) => f.hits.some((h) => h.poiseDmg === 18)), 'the pipe has no ring');
  // the leap covers its ground
  const l = mk('mace'); l.w.input.move.y = 1; l.w.input.sprint = true; l.step(1); l.w.input.move.y = 0; l.w.input.attackLPressed = true; l.step(DT); const z0 = l.w.pos.z; l.step(0.5);
  ok(l.w.attack?.kind === 'run' && near(l.w.pos.z - z0, 2.6, 0.12), `leap carries 2.6 m (${(l.w.pos.z - z0).toFixed(2)})`);
}

// ---------------------------------------------------------------- 7. damage table (same probe as combat-core: a boss dummy, same investment)
// The dummy has 2400 max HP like the real bosses (1700-2600 in the open world, 2000-3400 in the story): the sickle's bleed pop is a share
// of max HP up to a cap, so the table depends on it. The sickle against a much bigger target is printed below, not asserted.
section('sustained damage per second on a boss (ripen 10, weapon +3)');
{
  const BUILD = { pipe: [20, 12], sickle: [11, 21], harpoon: [15, 17], axe: [20, 12], daggers: [11, 21], greatsword: [20, 12], mace: [20, 12], spear: [13, 19], chain: [13, 19] };
  const nextLight = (w) => { const L = w.weapon.light; return L[(w.attack || w.comboT > 0) ? (w.combo + 1) % L.length : 0]; };
  const F = { light: (w) => (w.stamina >= nextLight(w).stamina ? 'light' : null), heavy: (w) => (w.stamina >= w.weapon.heavy.stamina ? 'heavy' : null), charged: (w) => (w.stamina >= w.weapon.heavy.stamina ? 'charged' : null) };
  const withSkill = (f, hold) => (w) => (w.skillCd <= 0 && w.stamina >= w.skill.stamina ? 'skill' : w.skillCd > hold ? F[f](w) : null);
  const run = (id, policy, pick = 0, hpMax = 2400) => {
    const [str, dex] = BUILD[id], T = 40;
    const d = foe(0, 1.7, { radius: 0.9, defense: 25, isBoss: true, hp: 1e12, hpMax });
    const m = mk(id, { foes: [d], stats: { str, dex, vit: 10, sen: 10 } }), w = m.w;
    m.game.state.gear.weapons[0].lv = 3; m.game.state.skillPick = { [id]: pick };
    let dmg = 0, poise = 0, hold = false;
    m.game.sys.enemies.applyHit = (e, h) => { dmg += h.dmg; poise += h.poiseDmg; return { killed: false, broke: false }; };
    m.step(T, () => {
      const i = w.input, dist = Math.hypot(d.pos.x - w.pos.x, d.pos.z - w.pos.z), reach = w.weapon.light[0].reach + d.radius - 0.3;
      i.move.x = i.move.y = 0; i.attackHHeld = hold;
      if ((w.state === 'idle' || w.state === 'move' || (w.state === 'attack' && w.attack?.phase === 'recovery')) && !w.buffer) {
        const act = dist > reach + 1.5 ? null : policy(w);
        if (act === 'light') i.attackLPressed = true; else if (act === 'skill') i.skillPressed = true; else if (act) { i.attackHPressed = true; hold = act === 'charged'; }
      }
      if (hold && w.attack?.kind === 'heavy' && w.attack.phase !== 'windup') hold = false;
      if ((w.state === 'idle' || w.state === 'move') && dist > reach) { i.camYaw = Math.atan2(d.pos.x - w.pos.x, d.pos.z - w.pos.z); i.move.y = 1; }
      let dy = ((Math.atan2(w.pos.x - d.pos.x, w.pos.z - d.pos.z) - d.yaw + Math.PI) % (Math.PI * 2)) - Math.PI; if (dy < -Math.PI) dy += Math.PI * 2;
      d.yaw += Math.max(-4 * DT, Math.min(4 * DT, dy));
    });
    return { dps: dmg / T, pps: poise / T };
  };
  const best = {}, rows = [];
  for (const id of IDS) {
    const r = { light: run(id, F.light), heavy: run(id, F.heavy), charged: run(id, F.charged) };
    for (const p of [0, 1]) for (const [f, h] of [['light', 0.8], ['heavy', 1.2], ['charged', 2]]) { const x = run(id, withSkill(f, h), p); if (!r['skill' + p] || x.dps > r['skill' + p].dps) r['skill' + p] = x; }
    best[id] = Math.max(...Object.values(r).map((x) => x.dps));
    rows.push(`  ${id.padEnd(11)}` + Object.entries(r).map(([k, x]) => `${k} ${x.dps.toFixed(0).padStart(3)}`).join('  ') + `  best ${best[id].toFixed(1)}  poise/s ${Math.max(...Object.values(r).map((x) => x.pps)).toFixed(1)}`);
  }
  console.log(rows.join('\n'));
  const v = Object.values(best), spread = (Math.max(...v) - Math.min(...v)) / Math.max(...v);
  console.log(`  spread ${(spread * 100).toFixed(1)} %`);
  const big = Math.max(...[0, 1].map((p) => run('sickle', withSkill('light', 0.8), p, 5000).dps));
  console.log(`  sickle on a 5000 HP boss ${big.toFixed(1)}: spread would be ${((1 - Math.min(...v) / Math.max(big, ...v)) * 100).toFixed(1)} %`);
  ok(spread <= 0.15, `best sustained dps of all weapons within 15 % (${(spread * 100).toFixed(1)} %)`);
}

// ---------------------------------------------------------------- 8. sense scales weapon skills, open world only
section('weapon skill x sense');
{
  const dmg = (mode, press, skillMul) => { const f = foe(0, 1.6), m = mk('pipe', { mode, foes: [f], derived: { skillMul, staminaMax: 100, hpMax: 100 } }); m.w.input[press] = true; m.step(1.2); return f.hits.map((h) => h.dmg); };
  const plain = dmg('open', 'skillPressed', 1), open = dmg('open', 'skillPressed', 1.4), story = dmg('story', 'skillPressed', 1.4);
  ok(plain.length === 2 && open.every((x, i) => near(x, plain[i] * 1.4, 1)), `open world: skill damage x skillMul (${plain} -> ${open})`);
  ok(story.join() === plain.join(), `story mode: unchanged (${story})`);
  ok(dmg('open', 'attackLPressed', 1.4).join() === dmg('open', 'attackLPressed', 1).join(), 'ordinary attacks do not scale with it');
  // it is a stat, not a conditional bonus: the bonus cap does not swallow it
  const cap = (k) => { const f = foe(0, 1.6), m = mk('pipe', { foes: [f], derived: { skillMul: k, staminaMax: 100, hpMax: 100 } }); m.game.events.on('combat:modify', (c) => { c.mul = 40; }); m.w.input.skillPressed = true; m.step(1.2); return f.hits[0].dmg; };
  ok(near(cap(1.4) / cap(1), 1.4, 0.02), 'applied outside the cap on conditional bonuses');
}

// ---------------------------------------------------------------- 9. Space opens the glide
section('Space to glide');
for (const mode of ['open', 'story']) {
  const m = mk('pipe', { mode }), { w } = m;
  m.drop(30); m.step(0.1); w.input.dodgePressed = true; m.step(DT);
  ok(w.state === 'glide' && !w.buffer, `${mode}: Space in the air opens the wings and leaves no roll behind`);
  m.step(1); ok(w.state === 'glide' && w.pos.y > 15, `${mode}: it is a real glide`);
  w.wing.pos.y = 0.4; w.wing.vel.y = -2; land(m); m.step(0.1);
  ok(!m.names('player:dodge').length, `${mode}: no roll on landing`);
  const j = mk('pipe', { mode }); j.drop(30); j.step(0.1); j.w.input.jumpPressed = true; j.step(DT); ok(j.w.state === 'glide', `${mode}: the jump key still opens them`);
  const g = mk('pipe', { mode }); g.w.input.dodgePressed = true; g.step(DT); ok(g.w.state === 'dodge', `${mode}: on the ground Space is the roll`);
  const e = mk('pipe', { mode }); e.w.input.jumpPressed = true; e.step(DT); e.step(0.05); e.w.input.dodgePressed = true; e.step(DT); ok(e.w.state === 'air' && e.w.airTime < 0.15, `${mode}: not in the first 0.15 s of a jump`);
  const k = mk('pipe', { mode, contracts: { plunging: true, signed: () => true } }); k.drop(30); k.step(0.1); k.w.input.dodgePressed = true; k.step(DT); ok(k.w.state === 'air' && k.w.buffer?.type === 'dodge', `${mode}: the contract's plunge is not cut short by Space`);
  { const x = mk('pipe', { mode }); x.drop(30); x.step(0.1); x.w.exhaustT = 1; x.w.input.dodgePressed = true; x.step(DT); ok(x.w.state === 'glide' && !x.names('player:nostamina').length, `${mode}: opening the wings costs nothing, so an exhausted player gets no refusal cue`);
    const y = mk('pipe', { mode }); y.w.exhaustT = 1; y.w.input.dodgePressed = true; y.step(DT); ok(y.w.state !== 'dodge' && y.names('player:nostamina').length === 1, `${mode}: a refused roll on the ground still does`); }
  const n = mk('pipe', { mode }); n.w.abilities.cloak = false; n.drop(1); n.step(0.1); n.w.input.dodgePressed = true; n.step(DT); ok(n.w.state === 'air' && n.w.buffer?.type === 'dodge', `${mode}: without the ability it stays a buffered roll`);
}

// ---------------------------------------------------------------- 10. plunge attack
section('plunge');
{
  const plunge = (h, o = {}) => { const m = mk(o.weapon || 'pipe', o); m.drop(h, o.vy || 0); if (o.glide) { m.w.startGlide(); m.w.wing.vel.set(0, -1, 8); } if (o.before) o.before(m); m.w.input[o.key || 'attackLPressed'] = true; m.step(DT); return m; };
  // height gate
  ok(plunge(2.4).w.plunge === null && plunge(2.4).w.state === 'air', 'from 2.4 m it does not trigger');
  ok(!!plunge(2.52).w.plunge && !!plunge(2.52, { key: 'attackHPressed' }).w.plunge, 'from 2.5 m it does (light or heavy key)');
  { const m = plunge(2.4); land(m); m.step(DT * 2); ok(m.w.attack?.kind === 'light' || m.w.buffer?.type === 'light' || !m.names('player:plunge').length, 'a low press is still an ordinary attack'); ok(!m.names('player:plunge').length, 'and no plunge event comes out of it'); }
  { // the height is measured to what is below, not to sea level
    const c = physics.addCollider({ type: 'box', x: 0, y: 5, z: 0, hx: 3, hy: 0.5, hz: 3, rotY: 0, walkable: true, surface: 'stone' });
    const a = plunge(7.8), b = plunge(8.2); ok(!a.w.plunge && !!b.w.plunge, 'height above a roof counts from the roof'); land(b); ok(near(b.w.pos.y, 5.5, 1e-6) && near(b.names('player:plunge')[0].height, 2.7, 0.02), 'and it lands on it');
    physics.removeCollider(c);
  }
  // numbers from 10 m
  const near1 = foe(1.8 + 0.45 - 0.1, 0), out = foe(-(1.8 + 0.45 + 0.15), 0), high = foe(0, 1, { pos: new THREE.Vector3(0, 6, 1) });
  { near1.hp = near1.hpMax = 1e6;
    const m = mk('pipe', { foes: [near1, out, high] }); m.w.lockTarget = null; m.drop(10); m.game.sys.enemies.hittables = () => (m.w.plunge ? [] : [near1, out, high]); // no steering toward them
    const sta = m.w.stamina; m.w.input.attackLPressed = true; m.step(DT);
    ok(near(sta - m.w.stamina, P.stamina), 'costs 24 stamina');
    let fold = 0, vMax = 0; m.step(3, () => { if (m.w.plunge?.phase === 'fold') fold += DT; if (m.w.plunge?.phase === 'drop') vMax = Math.max(vMax, -m.w.vel.y); return m.w.state === 'air'; });
    const e = m.names('player:plunge')[0], h = near1.hits[0], mul = 1.4 + 0.12 * 10;
    ok(near(fold, 0.15, 0.02) && near(vMax, 24), `folds for 0.15 s, falls at 24 m/s (${fold.toFixed(2)} s, ${vMax.toFixed(1)} m/s)`);
    ok(e && near(e.height, 10, 0.02) && e.hits === 1, `event player:plunge { height ${e?.height.toFixed(1)}, hits ${e?.hits} }`);
    ok(h && h.kind === 'plunge' && h.dmg === Math.round(combatSystem.weaponAP() * mul * (h.back ? 1.5 : 1)) && near(h.poiseDmg, 54, 0.1), `x${mul.toFixed(2)} and poise 54 from 10 m (${h?.dmg}, ${h?.poiseDmg})`);
    ok(near1.hits.length === 1 && !out.hits.length && !high.hits.length, 'hits once, inside 1.8 m, on its own level');
    let rec = 0; m.step(1, () => { if (m.w.state !== 'attack') return false; rec += DT; }); ok(near(rec, 0.55, 0.02) && m.w.hp === m.w.hpMax, `recovery 0.55 s (${rec.toFixed(2)}), no fall damage from a plunge that began slow`);
    ok(m.names('player:land').length === 1 && !m.names('player:swing').length, 'one landing, no extra swing');
  }
  { const f = foe(0, 0.6), m = plunge(40, { foes: [f] }); land(m); ok(near(f.hits[0].poiseDmg, 60) && f.hits[0].dmg === Math.round(combatSystem.weaponAP() * 3.2 * (f.hits[0].back ? 1.5 : 1)), 'capped at x3.2 and poise 60'); }
  ok(feelTier({ kind: 'plunge', height: 4, move: {} }) === 'heavy' && feelTier({ kind: 'plunge', height: 12, move: {} }) === 'charged', 'feel tier grows with the height');
  { // region-0 chaff, level 1, start stats and the starting weapon
    const S = newState('t', 'open').stats, hp = scaleStats(ENEMIES.chaff, 0, 0, 1, 1, true).hpMax, ap = weaponAPCalc(WEAPONS.pipe, 0, S.str, S.dex);
    const f = foe(0.5, 1, { hp, hpMax: hp, height: 1.35, radius: 0.42 }), m = plunge(10, { foes: [f], stats: S }); m.game.sys.items.weaponAP = () => ap; land(m);
    ok(f.hits.length === 1 && !f.alive, `from 10 m it kills a region-0 chaff at level 1 (${f.hits[0]?.dmg} of ${hp} HP)`);
  }
  // steering
  { const m = plunge(30); m.step(0.16); const x0 = m.w.pos.x, z0 = m.w.pos.z; m.w.input.move.y = 1; land(m); const d = Math.hypot(m.w.pos.x - x0, m.w.pos.z - z0); ok(d <= 3 + 1e-3 && d > 2.7, `steers 3 m at most (${d.toFixed(2)})`); }
  { const f = foe(0, 3.4), m = plunge(12, { foes: [f] }); land(m); ok(f.hits.length === 1, 'leans toward an enemy below by itself'); }
  { const f = foe(0, 3.4), m = plunge(12, { foes: [f] }); m.w.input.move.y = -1; land(m); ok(!f.hits.length, 'the stick wins over that'); }
  // from a glide
  { const m = plunge(12, { glide: true, foes: [foe(0, 1.6)] }); ok(m.w.state === 'air' && m.w.plunge?.phase === 'fold', 'an attack folds the wings of a glide'); land(m); ok(m.names('player:plunge')[0]?.hits === 1, 'and lands on the pack'); }
  // not a way around fall damage
  { const f = foe(0, 1), m = plunge(20, { vy: 27, foes: [f] }); land(m); ok(m.w.state === 'dead' && !f.hits.length && m.names('player:land')[0].type === 'fatal', 'a lethal fall stays lethal'); }
  { const m = plunge(20, { vy: 20 }); land(m); ok(m.w.state === 'dead', 'a fall that would have ended lethal is lethal with a plunge too (20 m/s, 20 m to go)'); }
  { const m = plunge(6, { vy: 15, foes: [foe(0, 1)] }); land(m); const v = Math.sqrt(15 * 15 + 2 * 22 * 6), want = (v - TUNING.walk.fallDmgV) * TUNING.walk.fallDmgK; ok(near(m.w.hpMax - m.w.hp, want, 1.5) && m.w.state === 'hitstun' && m.names('player:plunge')[0].hits === 1, `a hurtful fall hurts as much as it would have (${(m.w.hpMax - m.w.hp).toFixed(0)} HP, plain fall ${want.toFixed(0)})`); }
  { // reference: the same fall without the plunge
    const m = mk(); m.drop(6, 15); land(m); const plain = m.w.hpMax - m.w.hp; const q = plunge(6, { vy: 15 }); land(q); ok(near(q.w.hpMax - q.w.hp, plain, 2.5), `plain fall ${plain.toFixed(1)} HP = plunge ${(q.w.hpMax - q.w.hp).toFixed(1)} HP`); }
  { // out of a steep dive of the glide: a glide landing never hurts, so the plunge must not make it a death
    const dive = (attack) => { const m = plunge(60, { glide: true, key: 'lockPressed', foes: [foe(0, 1)] }), w = m.w; w.input.move.y = 1; m.step(1.5); w.input.move.y = 0; const vy = -w.vel.y;
      w.wing.pos.set(0, 12, 0); w.pos.copy(w.wing.pos); if (attack) { w.input.attackLPressed = true; m.step(DT); } land(m); return { m, vy }; };
    const a = dive(false), b = dive(true), e = b.m.names('player:plunge')[0];
    ok(b.vy > TUNING.walk.fallDmgV && a.m.w.hp === a.m.w.hpMax && b.m.w.hp === b.m.w.hpMax && b.m.w.state === 'attack' && e && near(e.height, 12, 0.5), `out of a ${b.vy.toFixed(0)} m/s dive it lands unhurt like the glide itself (${b.m.w.hp} HP)`); }
  { // a parried plunge: no hit, but the hurtful fall still hurts (the parry's own stagger must not swallow it)
    const pf = () => foe(0, 1), par = (m) => { m.game.sys.enemies.applyHit = (e, h) => { e.hits.push(h); m.w.stunT = 0.45; m.w.setState('hitstun'); return { killed: false, broke: false, parried: true }; }; };
    const m = plunge(6, { vy: 15, foes: [pf()], before: par }); land(m); const q = plunge(6, { vy: 15 }); land(q);
    ok(near(m.w.hp, q.w.hp, 0.1) && m.w.hp < m.w.hpMax && m.names('player:plunge')[0].hits === 0 && m.names('player:land').length === 1, `a parried plunge out of a hurtful fall still hurts (${(m.w.hpMax - m.w.hp).toFixed(0)} HP)`);
    const s = plunge(8, { foes: [pf()], before: par }); land(s); ok(s.w.state === 'hitstun' && s.w.hp === s.w.hpMax && s.names('player:land').length === 1, 'parried out of a slow fall: the stagger only, and it is still a landing'); }
  // where it must not come out
  const none = (o, msg) => { const m = plunge(12, o); ok(!m.w.plunge && !m.names('player:plungestart').length, msg); return m; };
  { const m = none({ mode: 'story' }, 'story mode: no plunge'); ok(m.w.state === 'air' && m.w.buffer?.type === 'light' && m.w.stamina === 100, 'story mode: an attack in the air waits in the buffer as before'); }
  { const m = none({ mode: 'story', glide: true }, 'story mode: none from a glide'); ok(m.w.state === 'glide', 'story mode: the glide goes on'); }
  none({ before: (m) => { m.w.stamina = 0; m.w.staminaDelay = 0.5; } }, 'no stamina: no plunge'); // (spending always starts the refill delay)
  { const m = plunge(12, { before: (q) => { q.w.exhaustT = 1; } }); ok(!m.w.plunge && m.names('player:nostamina').length === 1, 'exhausted: refused, and the HUD is told once'); }
  none({ contracts: { plunging: true, signed: () => true } }, "none during the contract's own plunge");
  none({ glide: true, contracts: { plunging: false, signed: (g) => g === 'kkoribaram' } }, "the contract's glide plunge keeps the button");
  { const m = plunge(12, { contracts: { plunging: false, signed: () => true } }); ok(!!m.w.plunge, 'with that contract signed it still works out of a plain fall'); }
  none({ glide: true, before: (m) => { m.w._forcedFall = true; } }, 'none in the scripted fall');
  physics.interior = { floor: 0 }; try { none({}, 'none inside'); } finally { physics.interior = null; }
  // nothing is left behind
  { const m = plunge(20); m.w.teleport(3, undefined, 3); ok(m.w.plunge === null, 'a teleport ends it'); }
  { const m = plunge(20); m.w.lock('cutscene'); ok(m.w.plunge === null, 'a cutscene ends it'); }
  { const m = plunge(20); m.w.die({}); m.w.revive(0, undefined, 0, 0); ok(m.w.plunge === null && m.w.state === 'idle', 'death ends it'); }
  { const m = plunge(12); m.step(0.3); const f = foe(0, 1); m.w.receiveHit({ dmg: 5, poiseDmg: 12, attacker: f, dir: new THREE.Vector3(0, 0, -1) }); m.step(DT); ok(m.w.plunge === null && m.w.vel.y > -2, 'a stagger ends it, and its speed does not turn into fall damage'); land(m); }
  { const m = plunge(8); land(m); m.step(0.12); m.w.input.attackLPressed = true; m.step(DT); ok(m.w.attack?.kind === 'plunge', 'an attack pressed on landing waits'); m.step(0.2); ok(m.w.attack?.kind === 'light', 'and comes out half way through the recovery'); }
  // a boss with parts is hit once, through the part that a plunge hurts most
  { const own = { id: 'b' }, part = (id, o) => foe(0, 0.5, { id, owner: own, isBoss: true, ...o }), body = part('b.body', { radius: 3, dmgMul: 0.8 }), hole = part('b.hole', { radius: 1, dmgMul: 1.5, plungeMul: 3 }); const m = plunge(10, { foes: [body, hole] }); land(m); ok(!body.hits.length && hole.hits.length === 1 && m.names('player:plunge')[0].hits === 1, 'a boss is hit once, through its weak spot'); }
}

// ---------------------------------------------------------------- 11. camera
section('camera');
{
  const back = (comfort, plunge) => {
    const m = mk('pipe'), rig = new CameraRig(new THREE.PerspectiveCamera(58, 1.6, 0.1, 500)); m.game.settings.comfort = comfort;
    m.w.pos.set(0, 60, 0); m.w.setState('air'); if (plunge) m.w.plunge = { phase: 'drop', t: 0 };
    rig.snap(m.w); rig.freeYaw = 0;
    for (let i = 0; i < 240; i++) rig.update(1 / 60, m.w, { x: 0, y: 0 });
    return rig.camera.position.distanceTo(new THREE.Vector3(0, 61.55, 0));
  };
  const a = back(false, false), b = back(false, true), c = back(true, true);
  // glide on another heading than the walking view, then plunge: the view must not swing back
  const swing = (mode) => {
    const m = mk('pipe', { mode }), rig = new CameraRig(new THREE.PerspectiveCamera(58, 1.6, 0.1, 500)), w = m.w;
    w.pos.set(0, 200, 0); w.yaw = 0; rig.snap(w); rig.freeYaw = 0; w.setState('air'); w.airTime = 0.3; w.startGlide(); w.wing.yaw = w.yaw = 1.6; w.wing.vel.set(8, -2, 0);
    for (let i = 0; i < 240; i++) { w.step(DT); w.step(DT); rig.update(1 / 60, w, { x: 0, y: 0 }); }
    const y0 = rig.viewYaw(); w.setState('air'); w.vel.set(0, -24, 0); if (mode === 'open') w.plunge = { phase: 'drop', t: 0, y0: 200, vy0: 0, steer: 3, target: null };
    let worst = 0; for (let i = 0; i < 40; i++) { rig.update(1 / 60, w, { x: 0, y: 0 }); worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(rig.viewYaw() - y0), Math.cos(rig.viewYaw() - y0)))); }
    return { worst, turned: Math.abs(y0) };
  };
  const o = swing('open'), st = swing('story');
  ok(o.turned > 0.8 && o.worst < 0.15, `glide into plunge keeps the heading of the view (turned ${o.turned.toFixed(2)}, swings ${o.worst.toFixed(2)} rad; story mode as before ${st.worst.toFixed(2)})`);
  ok(near(b - a, 0.6, 0.05) && near(c, a, 0.02), `pulls back 0.6 m in a plunge, not with comfort on (${a.toFixed(2)} / ${b.toFixed(2)} / ${c.toFixed(2)} m)`);
}

// A giant mushroom as world/nature.js builds it: a stem, and a drum of 0.8 of the drawn cap's radius. The view must never sit inside the drawn cap.
section('camera and mushroom caps');
{
  const S = 1.8, at = 40, UNDER = 9.7 * S, TOP = 12.6 * S, R = 5.4 * S, outline = [[0, TOP], ...capProfile(R, TOP, UNDER).map((v) => [v.x, v.y]), [0, UNDER + (TOP - UNDER) * 0.1]];
  const stem = physics.addCollider({ type: 'cyl', x: at, z: at, r: 1.05 * S, y0: -1, y1: UNDER }), drum = physics.addCollider({ type: 'cyl', x: at, z: at, r: R * 0.8, y0: UNDER, y1: 12.4 * S });
  const inside = (v) => { const r = Math.hypot(v.x - at, v.z - at); let q = false; for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) { const [xi, yi] = outline[i], [xj, yj] = outline[j]; if ((yi > v.y) !== (yj > v.y) && r < (xj - xi) * (v.y - yi) / (yj - yi) + xi) q = !q; } return q; };
  /** Off the cap (or along the ground): frames with the view inside the cap, cuts of the view, and its path. */
  const go = (way, mode, blind = false) => {
    const m = mk('pipe', { mode }), w = m.w, rig = new CameraRig(new THREE.PerspectiveCamera(58, 1.6, 0.1, 500)), path = [], rel = new THREE.Vector3(), last = new THREE.Vector3();
    rig.motionComfort = true; // no random shake on landing
    if (blind) rig._capsNear = () => rig._caps;
    const ground = way === 'ground', r0 = ground ? 3 : R * 0.8 - (way === 'edge' ? 0.3 : 2);
    w.teleport(at + r0, undefined, at, Math.PI / 2); w.pos.y = ground ? 0 : 12.4 * S + 0.02;
    rig.snap(w); let air = 0, bad = 0, cuts = 0, n = 0;
    for (let i = 0; i < 260; i++) {
      w.input.move.y = ground || !air ? 1 : 0; w.input.sprint = way === 'fall'; if (ground && i === 130) w.input.jumpPressed = true;
      if (w.state === 'air') { if (++air === 4 && way === 'plunge') w.input.attackLPressed = true; }
      w.input.camYaw = Math.PI / 2; m.step(1 / 60); w.hp = w.hpMax; rig.update(1 / 60, w, { x: 0, y: 0 });
      const c = rig.camera.position; path.push(c.x, c.y, c.z); rel.copy(c).sub(w.pos);
      if (air || ground) { n++; if (inside(c)) bad++; if (last.lengthSq() && rel.distanceTo(last) > 1.5) cuts++; } last.copy(rel);
    }
    return { bad, cuts, n, air, path: path.map((x) => x.toFixed(4)).join() };
  };
  for (const way of ['fall', 'edge', 'plunge']) {
    const a = go(way, 'open'), b = go(way, 'open', true);
    ok(a.air > 20 && a.bad === 0 && a.cuts <= 1, `${way}: the view is never inside the cap and is cut at most once (${a.bad} frames inside, ${a.cuts} cuts; without knowing the cap ${b.bad} frames)`);
    if (way !== 'plunge') ok(go(way, 'story').path === go(way, 'story', true).path, `${way}: story mode keeps its camera`);
  }
  const wk = go('ground', 'open'); ok(wk.air > 0 && wk.path === go('ground', 'open', true).path, 'walking and jumping on the ground from the stem out past the rim: the camera is the same as without the rule');
  physics.removeCollider(stem); physics.removeCollider(drum);
}

console.log(`\nmoveset: ${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
