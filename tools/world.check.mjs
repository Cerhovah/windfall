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

console.log(fails ? `FAILED ${fails}` : 'world check OK');
process.exit(fails ? 1 : 0);
