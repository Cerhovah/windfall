// Node check for the world reskin (A8): heightfield reshape (깊은목 bowl, 끝불 오두막, craters, arenas,
// rest-site pads), the RGBA restore mask API, the sky clock (low sun, 40 % night, blood moon, reverse spin,
// fog density) and the water API (surge, pools). Usage: node tools/world.check.mjs
import * as THREE from 'three';

const ctx = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

const HF = await import('../src/world/heightfield.js');
const LM = await import('../src/data/landmarks.js');
const { REGIONS } = await import('../src/data/regions.js');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  FAIL', m); } };
const near = (a, b, e) => Math.abs(a - b) <= e;

const t0 = performance.now();
HF.bake();
console.log('bake ms', (performance.now() - t0) | 0);
const { height, normal, regionAt, CRATERS, STAMPS, abyssProfile, stampById } = HF;

// ---- 깊은목 bowl (GDD 14.1)
const A = LM.ABYSS;
ok(near(abyssProfile(0), 120, 0.01) && near(abyssProfile(A.throatR), 120, 0.01), 'throat y120');
ok(near(abyssProfile(A.bowlR), 140, 0.01), 'bowl edge y140 at r45');
ok(near(abyssProfile(A.rimR), 330, 0.01), 'rim y330 at r180');
for (let a = 0; a < 6.28; a += 0.7) {
  ok(near(height(Math.cos(a) * 20, Math.sin(a) * 20), 120, 0.05), 'throat floor flat at angle ' + a.toFixed(1));
  const rim = height(Math.cos(a) * A.rimR, Math.sin(a) * A.rimR);
  if (!LM.keptOut(Math.cos(a) * A.rimR, Math.sin(a) * A.rimR, 0, LM.KEEP_OUT.filter((k) => k.tag === 'hut'))) ok(near(rim, 330, 2.5), `rim height ${rim.toFixed(1)} at angle ${a.toFixed(1)}`);
  const mid = height(Math.cos(a) * 100, Math.sin(a) * 100);
  ok(mid > 150 && mid < 240, 'bowl wall at r100: ' + mid.toFixed(1));
}
ok(regionAt(0, 0) === 5 && regionAt(0, -120) === 5, 'abyss region');
ok(height(15, 20) < 135, 'old keeper hut stamp removed (now inside the bowl)');
ok(!STAMPS.some((S) => S.id === 'keeperHut' || (S.x === 0 && S.z === 0)), 'summit stamp removed');
// 끝불 오두막
const hut = stampById('endfireHut');
ok(hut && hut.y === 318, 'endfire stamp y318');
for (const [dx, dz] of [[0, 0], [6, 0], [-6, 3], [0, -7]]) ok(near(height(dx, 200 + dz), 318, 0.05), 'endfire flat at ' + dx + ',' + dz);

// ---- arenas flat (no detail noise inside r0)
for (const [id, a] of [['sorting', LM.ARENAS.sorting], ['saltFlat', LM.ARENAS.saltFlat]]) {
  const S = stampById(id);
  let mx = 0;
  for (let r = 0; r <= a.r; r += 4) for (let k = 0; k < 12; k++) {
    const x = a.x + Math.cos(k * 0.52) * r, z = a.z + Math.sin(k * 0.52) * r;
    mx = Math.max(mx, Math.abs(height(x, z) - S.y));
  }
  ok(mx < 0.05, `${a.name} flat (max dev ${mx.toFixed(3)})`);
}
ok(height(430, 660) > 0.5, 'salt flat above sea');
const plaza = stampById('soeul');
ok(Math.abs(height(520 + 20, -220) - plaza.y) < 0.05, '쇠울음 광장 flat');

// ---- rest sites: level ground
for (const s of LM.REST_SITES) {
  const ny = normal(s.x, s.z, 2).y;
  ok(ny > 0.93, `rest site ${s.n} ${s.name} slope ny=${ny.toFixed(2)}`);
  ok(height(s.x, s.z) > 0.5, `rest site ${s.n} above water`);
}

// ---- craters
ok(CRATERS.length === 40, 'crater count ' + CRATERS.length);
for (const c of CRATERS) {
  ok(regionAt(c.x, c.z) === 0, c.id + ' not in 낙과 들판');
  ok(c.x < -100 && c.z > 200, c.id + ' not south-west');
  ok(!LM.keptOut(c.x, c.z, c.r), c.id + ' inside a keep-out');
}

// ---- regions
ok(REGIONS.every((R) => R.palette && R.harvestPalette && R.fog), 'region palettes');
ok(REGIONS[0].harvestPalette.low === '#6cc24a' && REGIONS[0].palette.low === '#5d5a4c', 'palette swap');

// ---- restore mask (GDD 28.2)
const { restoreMask: RM, patchRestore } = await import('../src/world/restore.js');
RM.build();
ok(RM.uniforms.uRestoreGlobal === RM.uniforms.uEmberGlobal, 'uRestoreGlobal aliases uEmberGlobal');
ok(RM.regionValue === RM.region[1], 'legacy regionValue = G');
RM.setRegion(1, 1, 'G');
ok(RM.sample(640, 700) === 1 && RM.sample(640, 700, 'R') === 0, 'setRegion G / sample default G');
RM.setRegion(1, 0, 'G');
RM.wave(0, -480, 480, 300, 1); // no channel → R
for (let i = 0; i < 30; i++) RM.update(0.05);
ok(RM.region[0][0] === 1 && RM.sample(-480, 480, 'R') === 1, 'wave without channel = R');
RM.setRegion(0, 0);
RM.paint(430, 660, 45, 'B', 1);
ok(RM.sample(430, 660, 'B') === 1 && RM.sample(430, 660, 'R') === 0 && RM.sample(300, 300, 'B') === 0, 'paint B local');
RM.wave(null, 0, 200, 30, 0.5, 'G');
for (let i = 0; i < 20; i++) RM.update(0.05);
ok(RM.sample(0, 200, 'G') > 0.95 && RM.sample(0, 400, 'G') === 0, 'local wave commits as paint');
RM.clearPaint();
ok(RM.sample(0, 200, 'G') === 0, 'clearPaint');
const m = patchRestore(new THREE.MeshLambertMaterial(), { harvestAttr: true });
const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>' };
m.onBeforeCompile(sh);
ok(sh.vertexShader.includes('attribute vec3 colorHarvest') && sh.fragmentShader.includes('rsApply') && sh.uniforms.uBlightGlobal, 'patchRestore injects the RGBA formula');

// ---- sky
const SKY = await import('../src/world/sky.js');
let nightN = 0, maxEl = 0;
const sd = { x: 0, y: 0, z: 0 };
for (let i = 0; i < 2400; i++) { const h = (i / 2400) * 24; if (SKY.isNightHour(h)) nightN++; SKY.sunDirection(h, sd); if (!SKY.isNightHour(h)) maxEl = Math.max(maxEl, Math.asin(sd.y)); }
ok(near(nightN / 2400, 0.4, 0.002), 'night 40% (' + (nightN / 24).toFixed(1) + '%)');
ok(maxEl <= 35 * Math.PI / 180 + 1e-6 && maxEl > 34 * Math.PI / 180, 'sun max 35°: ' + (maxEl * 180 / Math.PI).toFixed(1));
ok(SKY.isBloodMoonNight(3, 0) && !SKY.isBloodMoonNight(4, 0) && SKY.isBloodMoonNight(4, 6) && !SKY.isBloodMoonNight(5, 7), 'blood moon schedule');
ok(SKY.nightDay(2, 5) === 4 && SKY.nightDay(21, 5) === 5, 'night belongs to the evening day');
const scene = new THREE.Scene();
const renderer = { toneMappingExposure: 1.05 };
const sky = new SKY.Sky(scene, renderer);
ok(renderer.toneMappingExposure === 0.92, 'exposure 0.92');
ok(sky.fogMul === 2.8 && sky.secondsPerHour * 24 === 24 * 60, 'fogMul 2.8, 24 min day');
const cam = new THREE.PerspectiveCamera(); const focus = new THREE.Vector3(-300, 135, 330);
const events = []; const g = { events: { emit: (n, e) => events.push([n, e]) }, state: { ledger: { clock: 0 } }, player: { lantern: false } };
sky.bindGame(g);
sky.gray = 1; sky.day = 2; sky.setTime(12); sky.update(0.016, cam, focus);
const dayFar = scene.fog.far;
ok(dayFar > 380 && dayFar < 480, 'day sight ≈430 m: ' + dayFar.toFixed(0));
sky.day = 3; sky.setTime(23); sky.update(0.016, cam, focus);
ok(sky.bloodMoon && sky.extraFogColor && sky.extraFogColor.getHexString() === '3a1414', 'blood moon night 3');
ok(events.some(([n, e]) => n === 'sky:bloodMoon' && e.on), 'blood moon event');
ok(scene.fog.far < 35, 'night sight without lantern: ' + scene.fog.far.toFixed(0));
g.player.lantern = true; sky.update(0.016, cam, focus);
ok(scene.fog.far > 45 && scene.fog.far < 70, 'night sight with lantern: ' + scene.fog.far.toFixed(0));
sky.day = 4; sky.update(0.016, cam, focus);
ok(!sky.bloodMoon && !sky.extraFogColor, 'blood moon ends');
sky.fogMul = 5.6; sky.setTime(12); sky.update(0.016, cam, focus);
ok(scene.fog.far < dayFar * 0.6, 'higher fogMul = thicker fog');
sky.fogMul = 2.8;
// reverse spin
sky.setTime(14); sky.paused = true;
sky.setTime(10, { reverse: true, duration: 1, turns: 1 });
const seen = [];
for (let i = 0; i < 70; i++) { sky.update(1 / 60, cam, focus); seen.push(sky.hours); }
ok(near(sky.hours, 10, 1e-6) && !sky.spinning, 'reverse spin lands on 10:00');
let back = 0; for (let i = 1; i < seen.length; i++) { const d = seen[i] - seen[i - 1]; if (d < 0 || d > 12) back++; }
ok(back > seen.length * 0.8, 'reverse spin runs backwards');
ok(scene.children.filter((o) => o.isMesh && o.name.startsWith('sky.')).length === 2, 'sky: dome + one cloud mesh');

// ---- water
const { Water } = await import('../src/world/water.js');
const water = new Water(scene);
water.setSurge(430, 660, 40, 4);
ok(near(water.levelAt(430, 660) - water.waveAt(430, 660) * (1 + 4 * 0.15), 4, 1e-6), 'surge peak');
ok(Math.abs(water.levelAt(700, 900) - water.waveAt(700, 900)) < 0.01, 'surge local');
water.setSurge(430, 660, 40, 0, { ease: 1 });
for (let i = 0; i < 300; i++) water.update(1 / 60, cam, sky);
ok(Math.abs(water._surge.h) < 0.05, 'surge eases out');
const pool = water.addPool(0, 330, -200, 2.5);
ok(pool && pool.userData.pool && pool.parent === scene, 'addPool returns a mesh');
pool.userData.pool.setReveal(1); pool.userData.pool.ripple(1);
water.setVisible(false); ok(!water.mesh.visible && !pool.visible, 'water hides for interiors');
water.setVisible(true);
water.removePool(pool); ok(!water.pools.length, 'removePool');
ok(water.uniforms.uDeep.value.getHexString() === '1d2126' && water.uniforms.uRefl.value === 0.25, 'black sea #1d2126, reflection 0.25');

// ---- open world: roads, reachability, POI table (docs/OPEN_WORLD_CONTENT.md)
{
  const { POIS, POI_TYPES, POI_PAD, SIGNPOSTS, WAYSTONES, poiPayout } = await import('../src/data/pois.js');
  const { BOARDS, makeBounty, SLOTS } = await import('../src/data/bounties.js');
  const { WEAPONS, WEAPON_ORDER } = await import('../src/data/weapons.js');
  const { ARMOR, CHARMS, ITEMS, CONSUMABLES, MATERIALS } = await import('../src/data/items.js');
  const { ENEMIES, AFFIXES } = await import('../src/data/enemies.js');
  const { VILLAGE_DEFS } = await import('../src/data/villages.js');
  const roads = HF.owRoads();
  ok(roads.length >= 6 && roads.length <= 8, 'open-world roads 6-8: ' + roads.length);
  // slope along every road centreline (walker rule is 40 deg; roads stay under 30)
  for (const S of roads) {
    let mx = 0, len = 0;
    const p = S.path;
    for (let i = 0; i < p.length - 1; i++) {
      const L = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
      len += L;
      for (let k = 0, n = Math.max(1, Math.ceil(L / 2)); k < n; k++) {
        const t = k / n, x = p[i][0] + (p[i + 1][0] - p[i][0]) * t, z = p[i][1] + (p[i + 1][1] - p[i][1]) * t;
        mx = Math.max(mx, Math.acos(normal(x, z, 1.5).y) * 180 / Math.PI);
      }
    }
    ok(mx <= 30, `${S.name} (${S.id}) ${len | 0} m: max slope ${mx.toFixed(1)} deg`);
  }
  // on-foot flood fill from the first rest site with the walker's rule (uphill blocked above 40 deg, downhill free)
  const STEP = 4, N = 513, cos40 = Math.cos(40 * Math.PI / 180);
  const Hh = new Float32Array(N * N), Ny = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = -1024 + i * STEP, z = -1024 + j * STEP; Hh[j * N + i] = height(x, z); Ny[j * N + i] = normal(x, z, 1.5).y; }
  const cellOf = (x, z) => Math.round((z + 1024) / STEP) * N + Math.round((x + 1024) / STEP);
  const reach = new Uint8Array(N * N), q = [cellOf(LM.REST_SITES[0].x, LM.REST_SITES[0].z)];
  reach[q[0]] = 1;
  while (q.length) {
    const c = q.pop(), ci = c % N, cj = (c / N) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ni = ci + di, nj = cj + dj;
      if ((!di && !dj) || ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const n = nj * N + ni;
      if (reach[n] || Hh[n] < -0.6 || (Hh[n] > Hh[c] + 0.02 && Ny[n] < cos40)) continue;
      reach[n] = 1; q.push(n);
    }
  }
  let land = 0, rl = 0;
  for (let k = 0; k < N * N; k++) if (Hh[k] > 0.5) { land++; if (reach[k]) rl++; }
  console.log(`on-foot reachable land ${(rl / land * 100).toFixed(1)} %`);
  ok(rl / land > 0.8, 'on-foot reachable land > 80 %');
  for (const v of Object.values(VILLAGE_DEFS)) ok(reach[cellOf(v.center[0], v.center[1])], `village ${v.name} reachable on foot`);
  for (const s of LM.REST_SITES) if (s.id !== 'firekeeperLight') ok(reach[cellOf(s.x, s.z)], `rest site ${s.name} reachable on foot`);
  // POI table
  ok(POIS.length >= 50 && POIS.length <= 60, 'POI count 50-60: ' + POIS.length);
  ok(new Set(POIS.map((P) => P.id)).size === POIS.length, 'POI ids unique');
  const known = (id) => id === 'salt' || ITEMS[id] || CONSUMABLES[id] || MATERIALS[id] || id === 'flaskShard';
  let glideN = 0;
  for (const P of POIS) {
    ok(POI_TYPES[P.type] && typeof P.name === 'string' && P.name && !/[!?]/.test(P.name), `${P.id} type/name`);
    ok(P.region === (Math.hypot(P.x, P.z) < 215 ? 5 : regionAt(P.x, P.z)), `${P.id} region ${P.region}`);
    ok(P.level >= 1 && P.reward && P.reward.xp > 0, `${P.id} level/reward`);
    const hh = height(P.x, P.z);
    ok(hh > 1.5 && Math.abs(hh - P.y) < 0.6, `${P.id} ${P.name} sits on the ground (table y ${P.y}, terrain ${hh.toFixed(1)})`);
    if (POI_PAD[P.type] >= 8) ok(normal(P.x, P.z, 3).y > 0.985 && Math.abs(height(P.x + POI_PAD[P.type] - 2, P.z) - hh) < 0.3, `${P.id} pad is level`);
    if (P.glide) { glideN++; ok(!reach[cellOf(P.x, P.z)] && Array.isArray(P.from) && reach[cellOf(P.from[0], P.from[1])] && height(P.from[0], P.from[1]) > hh + 3, `${P.id} ${P.name}: glide-only, with a higher jump-off point reachable on foot`); }
    else ok(reach[cellOf(P.x, P.z)], `${P.id} ${P.name} reachable on foot`);
    for (const [k] of [...(P.foes || []), ...(P.guard || []), ...(P.boss?.adds || []), ...(P.trial?.waves || []).flat()]) ok(ENEMIES[k], `${P.id} enemy kind ${k}`);
    if (P.elite) ok(ENEMIES[P.elite[0]] && P.elite[1].every((a) => AFFIXES[a]), `${P.id} elite`);
    if (P.type === 'camp') { const n = P.foes.reduce((a, f) => a + f[1], 0); ok(n >= 3 && n <= 6 && P.elite, `${P.id} camp has 3-6 foes + an elite (${n})`); }
    if (P.type === 'boss') ok(ENEMIES[P.boss.kind] && P.boss.affixes.length === 2 && P.boss.affixes.every((a) => AFFIXES[a]) && P.boss.name && (P.reward.weapon || P.reward.armor || P.reward.charm), `${P.id} boss: kind, 2 affixes, name, unique drop`);
    if (P.type === 'ruin') ok(P.reward.weapon || P.reward.armor || P.reward.charm, `${P.id} ruin has a guaranteed gear reward`);
    if (P.type === 'shrine') ok(['waves', 'nohit'].includes(P.trial.mode) && P.trial.waves.length >= 2 && (P.trial.mode === 'nohit' || P.trial.time >= 60), `${P.id} trial`);
    if (P.reward.weapon) ok(WEAPONS[P.reward.weapon], `${P.id} weapon ${P.reward.weapon}`);
    if (P.reward.armor) ok(ARMOR[P.reward.armor], `${P.id} armor ${P.reward.armor}`);
    if (P.reward.charm) ok(CHARMS[P.reward.charm], `${P.id} charm ${P.reward.charm}`);
    for (const [id, n] of P.reward.items || []) ok(known(id) && n > 0, `${P.id} item ${id}`);
  }
  for (let r = 0; r < 6; r++) {
    const inR = POIS.filter((P) => P.region === r);
    ok(inR.filter((P) => P.type === 'boss').length === 1, `region ${r}: exactly one hidden boss`);
    ok(inR.length >= 5, `region ${r}: ${inR.length} POIs`);
  }
  for (const t of Object.keys(POI_TYPES)) ok(POIS.some((P) => P.type === t), 'type used: ' + t);
  // every weapon is obtainable in the world (no story quest needed); the starting pipe aside
  const worldWeapons = new Set(POIS.map((P) => P.reward.weapon).filter(Boolean));
  ok(WEAPON_ORDER.length >= 8 && WEAPON_ORDER.every((id) => id === 'pipe' || worldWeapons.has(id)), `weapons obtainable from POIs: ${[...worldWeapons].join(', ')}`);
  ok(poiPayout(POIS[0], 6).xp > poiPayout(POIS[0], 1).xp && poiPayout(POIS[0], 1, false).xp < poiPayout(POIS[0], 1).xp, 'payout scales with tier, repeats pay less');
  // coverage: land farther than 150 m from any authored place
  const { CACHES } = await import('../src/data/loot.js');
  const pts = [...LM.LANDMARKS, ...LM.REST_SITES, ...LM.BEACONS, ...CACHES, ...POIS];
  let L2 = 0, far = 0;
  for (let z = -1020; z <= 1020; z += 8) for (let x = -1020; x <= 1020; x += 8) {
    if (Hh[cellOf(x, z)] < 0.5) continue;
    L2++;
    let hit = false;
    for (const p of pts) if ((p.x - x) ** 2 + (p.z - z) ** 2 < 22500) { hit = true; break; }
    if (!hit) far++;
  }
  console.log(`land with no authored place within 150 m: ${(far / L2 * 100).toFixed(1)} % (${POIS.length} POIs, glide-only ${glideN})`);
  ok(far / L2 <= 0.25, 'coverage: at most 25 % of land is farther than 150 m from an authored place');
  // signposts / waystones / boards stand on dry ground; boards stay out of arenas and rest sites
  ok(SIGNPOSTS.length >= 12 && SIGNPOSTS.every((S) => height(S.x, S.z) > 0.5 && S.to && S.road), 'signposts: ' + SIGNPOSTS.length);
  ok(WAYSTONES.length > 80 && WAYSTONES.every(([x, z]) => height(x, z) > 0.3), 'waystones: ' + WAYSTONES.length);
  for (const B of BOARDS) {
    ok(VILLAGE_DEFS[B.village] && Math.hypot(B.x - VILLAGE_DEFS[B.village].center[0], B.z - VILLAGE_DEFS[B.village].center[1]) < VILLAGE_DEFS[B.village].radius, `board ${B.village} inside its village`);
    ok(!Object.values(LM.ARENAS).some((a) => Math.hypot(B.x - a.x, B.z - a.z) < a.r + 3) && !LM.REST_SITES.some((s) => Math.hypot(B.x - s.x, B.z - s.z) < LM.REST_CLEAR_R + 1), `board ${B.village} clear of arenas and rest sites`);
    for (let slot = 0; slot < SLOTS; slot++) for (let seq = 1; seq <= 6; seq++) {
      const b = makeBounty(B, slot, seq, { cleared: () => seq > 3, discovered: () => seq > 4, armed: () => seq % 3 !== 0 });
      ok(b && ['kill', 'elite', 'camp', 'vista', 'boss'].includes(b.kind) && b.reward.xp > 0 && b.reward.coin > 0 && b.need >= 1 && B.regions.includes(b.region), `bounty ${B.village} slot ${slot} seq ${seq}: ${b?.kind}`);
      if (b.kind === 'kill') ok(ENEMIES[b.enemy], 'bounty enemy ' + b.enemy);
    }
    ok(makeBounty(B, 2, 1, {}).kind === 'boss' && makeBounty(B, 2, 1, { cleared: () => true }).kind === 'elite', `board ${B.village}: boss request once, then elite`);
  }
}

console.log(fails ? `FAILED ${fails}` : 'world check OK');
process.exit(fails ? 1 : 0);
