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

// ---- open-world look: colour grade, clearer sky, bosses at night. The story keeps every value of 79f175d.
{
  const { FOG_WALL_NIGHT } = await import('../src/systems/bosses.js');
  const { openGrade, gradedAlbedo, charLight, landLight, BOSS_RIM, RESTORE_GLSL, GRADE_GLSL, patchCharacter } = await import('../src/world/restore.js');
  const { terrainColor } = await import('../src/world/terrain.js');
  const { natureMaterial } = await import('../src/world/vegetation.js');
  const arr = (c) => [c.r, c.g, c.b];
  /** A fresh sky at a place and hour, stepped long enough for the fight blend to settle. */
  const at = (o) => {
    const scene = new THREE.Scene(), s = new SKY.Sky(scene, {});
    s.bindGame({ state: { mode: o.mode, ledger: { clock: 0 } }, mode: o.screen || 'play', player: { lantern: !!o.lamp }, sys: { bosses: { active: o.fight ? {} : null } } });
    s.gray = o.gray ?? 1; s.day = 1; s.dim = o.dim ?? 0; s.weatherFogMul = o.wf ?? 1; s.paused = !o.dt;
    if (o.tint) s.extraFogColor = new THREE.Color(o.tint);
    if (o.interior) s.setInterior(true);
    s.setTime(o.h);
    const f = new THREE.Vector3(o.x ?? -300, 100, o.z ?? 330);
    for (let i = 0; i < (o.n ?? 60); i++) s.update(o.dt ?? 0.1, cam, f);
    return { s, scene };
  };

  // story: one hash per case over fog, lights, sky colours and the character/landmark light, recorded from 79f175d
  const GOLD = '17rxamp 1f9qh0p 1qopeeq 90ja7t rq9kws xoa4o5 n6ee8n 1sbuy6s uzbbel 1c2wmow zt14eo uzelt 1da3f0m 1suaqbj q90z7q l0fcpr yszcc8 1ix806f mhov51 td5gun 1nozrqz ffjvh9 hm51g1 trnc8z 1sqe3hf 2igv4q 9wd8rv 10yfyd4 1yog80r joz6gf 1wq297h 1sjjaso z7tsss 1m702pk ts2x0m 1519lp0'.split(' ');
  const snap = (mode, screen) => {
    const out = [];
    for (const h of [2, 5, 9, 12, 18.4, 23]) for (const [x, z] of [[-300, 330], [-520, -200], [0, 200]]) for (const q of [0, 1]) {
      const { s, scene } = at({ mode, screen, h, x, z, lamp: q, fight: q, gray: q ? 0.2 : 1, dim: q * 0.3, dt: 0.4, n: 2 });
      const U = s.uniforms;
      const v = [scene.fog.near, scene.fog.far, ...arr(scene.fog.color), s.sun.intensity, ...arr(s.sun.color), s.hemi.intensity, ...arr(s.hemi.color), ...arr(s.hemi.groundColor),
        ...arr(U.uTop.value), ...arr(U.uBottom.value), U.uGray.value, U.uNight.value, charLight.uCharFill.value, charLight.uPlantFill.value, ...arr(charLight.uCharRim.value), landLight.uLandFill.value, ...arr(landLight.uLandLift.value)];
      let hash = 0x811c9dc5;
      for (const ch of v.map((n) => n.toPrecision(7)).join()) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
      const G = openGrade.uGrade.value;
      out.push({ name: `${h}h at ${x},${z}${q ? ' (lantern, fight)' : ''}`, hash: hash.toString(36), off: [G.x, G.y, G.z, G.w, openGrade.uGradeLift.value, ...arr(charLight.uBossRim.value), charLight.uBossClear.value].every((n) => n === 0) && charLight.uBossFill.value === charLight.uCharFill.value });
    }
    return out;
  };
  snap('story').forEach((r, i) => { ok(r.hash === GOLD[i], `story sky changed: ${r.name}`); ok(r.off, `story grade is identity, no boss outline: ${r.name}`); });
  snap('open', 'title').forEach((r) => ok(r.off, `title screen is not graded: ${r.name}`));
  ok(snap('open').filter((r, i) => r.hash !== GOLD[i]).length > 20, 'the open world looks different');
  at({ mode: 'open', h: 12, interior: true });
  ok(openGrade.uGrade.value.w === 0 && openGrade.uGradeLift.value === 0 && charLight.uBossRim.value.g === 0, 'interiors are not graded');
  ok(charLight.uBossClear.value === 0, 'interiors keep the plain fog on bosses');

  // identity values change nothing, bit for bit
  const zero = { uGrade: { value: new THREE.Vector4(0, 0, 0, 0) }, uGradeLift: { value: 0 } };
  const c0 = arr(new THREE.Color('#33503a')), h0 = arr(new THREE.Color('#4f8a5a'));
  ok([[0, 0, 0], [0.3, 0.6, 0.2]].every((mk) => gradedAlbedo(c0, h0, mk, zero).every((v, i) => v === gradedAlbedo(c0, h0, mk, null)[i])), 'grade identity');

  // the shader text itself, run one colour channel at a time (js: a GLSL snippet turned into a function): the GLSL and the
  // CPU twin used by the checks below must give the same colour, and all-zero uniforms must return the input bit for bit
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const js = (args, src) => new Function('smoothstep', 'mix', 'clamp', 'max', ...args, src.replace(/\b(float|vec3) (?=\w+ =)/g, 'let ').replace(/vec3\(/g, '('))
    .bind(null, smooth, (a, b, t) => a * (1 - t) + b * t, (v, a, b) => Math.min(b, Math.max(a, v)), Math.max);
  const gradeBody = GRADE_GLSL.match(/vec3 rsGrade\([^)]*\) \{([\s\S]*)\}/)[1].replace(/dot\(c, vec3\(([^)]*)\)\)/, 'dot3([$1])').replace(/uGrade\.rgb/g, 'uGrade[ch]').replace(/uGrade\.a/g, 'uGrade[3]');
  const gradeCh = js(['c', 'harvest', 'strength', 'uGrade', 'uGradeLift', 'ch', 'dot3'], gradeBody);
  const grade = (c, harvest, strength, G) => c.map((v, ch) => gradeCh(v, harvest, strength, G.uGrade.value.toArray(), G.uGradeLift.value, ch, (w) => w[0] * c[0] + w[1] * c[1] + w[2] * c[2]));
  {
    const G = { uGrade: { value: new THREE.Vector4(0.05, -0.03, 0.07, 0.25) }, uGradeLift: { value: 1.8 } };
    let off = 0, moved = 0;
    for (const c of [[0.002, 0.004, 0.003], [0.03, 0.08, 0.04], [0.23, 0.2, 0.07], [0.7, 0.1, 0.05], [0.9, 0.92, 0.95]]) for (const hv of [0, 0.4, 1]) {
      const a = grade(c, hv, 1, G), b = gradedAlbedo(c, c, [hv, 0, 0], G);
      if (!a.every((v, i) => near(v, b[i], 1e-9))) off++;
      if (hv < 1 && !a.every((v, i) => near(v, c[i], 1e-4))) moved++;
      if (!grade(c, hv, 1, zero).every((v, i) => v === c[i])) off++;
      if (!grade(c, hv, 0, G).every((v, i) => v === c[i])) off++;
    }
    ok(!off && moved === 10, `rsGrade GLSL equals its CPU twin, zero uniforms and zero strength change nothing (${off} differ)`);
  }

  // harvested (pastel) ground is already bright: the open grade leaves it alone, in every region
  for (const [x, z] of [[-540, 580], [640, 700], [530, -215], [-520, -200], [-120, -640], [0, 200]]) {
    at({ mode: 'open', h: 12, x, z });
    const past = arr(new THREE.Color('#8fd18a')), a = gradedAlbedo(c0, past, [1, 0, 0], null), b = gradedAlbedo(c0, past, [1, 0, 0]);
    ok(a.every((v, i) => near(v, b[i], 1e-9)), `harvested ground is not pushed further at ${x},${z}`);
  }

  // shader wiring: own uniforms next to RESTORE_GLSL (shared with the sea), new cache keys, order rsApply -> rsGrade
  ok(!/uGrade/.test(RESTORE_GLSL), 'RESTORE_GLSL carries no grade uniform');
  ok(sh.uniforms.uGrade === openGrade.uGrade && sh.uniforms.uGradeLift === openGrade.uGradeLift, 'patched materials share the grade uniforms');
  ok(sh.fragmentShader.indexOf('= rsApply(') > 0 && sh.fragmentShader.indexOf('= rsGrade(') > sh.fragmentShader.indexOf('= rsApply('), 'grade runs after the world-state formula');
  ok(m.customProgramCacheKey().startsWith('restore3-'), 'restore cache key bumped');
  ok(natureMaterial().customProgramCacheKey() === 'nature-v4', 'nature cache key bumped');
  ok(water.uniforms.uGrade === openGrade.uGrade && water.uniforms.uGradeLift === openGrade.uGradeLift && /rsGrade\(mix\(deepC/.test(water.mesh.material.fragmentShader), 'the sea is graded with the same uniforms');

  // the look itself: per region at noon
  const PLACES = [[-300, 330], [640, 700], [600, -300], [-600, -300], [0, -720], [0, 60]];
  const mapBefore = PLACES.map(([x, z]) => terrainColor(x, z, height(x, z), 1, new THREE.Color()).getHexString()).join();
  const looks = PLACES.map(([x, z]) => {
    const { s, scene } = at({ mode: 'open', h: 12, x, z }), g = openGrade.uGrade.value;
    const st = at({ mode: 'story', h: 12, x, z });
    at({ mode: 'open', h: 12, x, z });
    return { g: g.clone(), lift: openGrade.uGradeLift.value, far: scene.fog.far, storyFar: st.scene.fog.far, dome: s.uniforms.uGray.value, gray: s.gray };
  });
  looks.forEach((L, r) => {
    ok(L.g.w >= 0.15 && L.g.w <= 0.25, `region ${r}: saturation +${(L.g.w * 100).toFixed(0)} %`);
    ok([L.g.x, L.g.y, L.g.z].every((t) => Math.abs(t) <= 0.07), `region ${r}: small tint`);
    ok(L.dome === SKY.OPEN_GRAY && L.gray === 1, `region ${r}: clearer dome, sky.gray untouched (physics.calm reads it)`);
    ok(L.far > L.storyFar * 1.1, `region ${r}: clearer day view ${L.far.toFixed(0)} m (story ${L.storyFar.toFixed(0)} m)`);
  });
  ok(new Set(looks.map((L) => [L.g.x, L.g.y, L.g.z].map((t) => t.toFixed(3)).join())).size === 6, 'every region has its own tint');
  ok(PLACES.map(([x, z]) => terrainColor(x, z, height(x, z), 1, new THREE.Color()).getHexString()).join() === mapBefore, 'the map palette is not graded');

  // on-screen model: Lambert light, ACES at exposure 0.92, sRGB, then fog in display space (three.js order)
  const step = smooth;
  const enc = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055), dec = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const shown = (c) => {
    const [r, g, b] = c.map((v) => v * 0.92 / 0.6);
    const q = [0.59719 * r + 0.35458 * g + 0.04823 * b, 0.076 * r + 0.90834 * g + 0.01566 * b, 0.0284 * r + 0.13383 * g + 0.83777 * b].map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081));
    return [1.60475 * q[0] - 0.53108 * q[1] - 0.07367 * q[2], -0.10208 * q[0] + 1.10813 * q[1] - 0.00605 * q[2], -0.00327 * q[0] - 0.07276 * q[1] + 1.07602 * q[2]].map((v) => enc(Math.min(1, Math.max(0, v))));
  };
  const light = (s, up, ndl) => arr(s.hemi.color).map((v, i) => (arr(s.hemi.groundColor)[i] * (1 - up) + v * up) * s.hemi.intensity / Math.PI + arr(s.sun.color)[i] * s.sun.intensity / Math.PI * ndl);
  const lum255 = (d) => (d[0] * 0.2126 + d[1] * 0.7152 + d[2] * 0.0722) * 255;

  // near-black ground at 10:00 (flat, in the shade, up close): the forest, the rim and their dark paving are readable in the open world
  for (const [name, x, z] of [['forest', -520, -200], ['rim', 0, 200]]) for (const paving of [false, true]) {
    const alb = arr(paving ? new THREE.Color('#2e2b33') : terrainColor(x + 14, z, height(x + 14, z), 1, new THREE.Color()));
    const lit = (mode) => { const { s } = at({ mode, h: 10, x, z }), L = light(s, 1, 0); return lum255(shown(gradedAlbedo(alb, alb, [0, 0, 0]).map((v, i) => v * (L[i] + (paving ? landLight.uLandFill.value : 0))))); };
    const a = lit('story'), b = lit('open');
    ok(b >= 28 && b > a * 1.8 && b < 120, `${name} ${paving ? 'paving' : 'ground'} in the shade at 10:00: ${a.toFixed(0)} -> ${b.toFixed(0)}`);
  }
  // a lit beacon (mask G, sky.gray towards 0) is still a clear improvement: warmer, not darker, close to the step in the story (at least 75 %), and a longer view
  REGIONS.forEach((R, r) => {
    const [x, z] = PLACES[r], alb = arr(new THREE.Color(R.palette.low));
    const shot = (mode, lit) => { const { s, scene } = at({ mode, h: 12, x, z, gray: 1 - lit }); const L = light(s, 1, 0.4); return { d: shown(gradedAlbedo(alb, alb, [0, lit, 0]).map((v, i) => v * L[i])), far: scene.fog.far, dome: s.uniforms.uGray.value }; };
    const off = shot('open', 0), on = shot('open', 1), delta = (p, q) => Math.hypot(...p.d.map((v, i) => (v - q.d[i]) * 255));
    const dO = delta(on, off), dS = delta(shot('story', 1), shot('story', 0));
    ok(lum255(on.d) > lum255(off.d) && on.d[0] - off.d[0] > (on.d[2] - off.d[2]) + 0.02 && dO > 12 && dO > dS * 0.75, `region ${r}: beacon warms the ground ${off.d.map((v) => (v * 255) | 0)} -> ${on.d.map((v) => (v * 255) | 0)} (step ${dO.toFixed(0)}, story ${dS.toFixed(0)})`);
    ok(on.far > off.far * 1.1 && on.dome < off.dome, `region ${r}: beacon clears the sky (${off.far.toFixed(0)} -> ${on.far.toFixed(0)} m)`);
  });

  // bosses at night without the lantern: contrast of the body (mean over its round shape) against the fog behind it
  const bossMat = patchCharacter(patchRestore(new THREE.MeshLambertMaterial()), { rim: 1.15, key: 'boss' }), mobMat = patchCharacter(new THREE.MeshLambertMaterial(), { key: 'npc' });
  const comp = (mat) => { const o = { uniforms: {}, vertexShader: '#include <common>\n#include <project_vertex>', fragmentShader: '#include <common>\n#include <color_fragment>\n#include <emissivemap_fragment>\n#include <fog_fragment>' }; mat.onBeforeCompile(o); return o; };
  const bs = comp(bossMat), ms = comp(mobMat);
  ok(bs.uniforms.uCharFill === charLight.uBossFill && bs.uniforms.uBossRim === charLight.uBossRim && bs.uniforms.uBossClear === charLight.uBossClear && bs.fragmentShader.indexOf('+= uBossRim') > bs.fragmentShader.indexOf('#include <fog_fragment>'), 'boss materials: own fill, outline after the fog');
  ok(ms.uniforms.uCharFill === charLight.uCharFill && !/uBossRim|uBossClear/.test(ms.fragmentShader), 'other characters keep the plain patch');
  // the boss block of the shader (fog, clearing, outline) for one channel: px = lit colour, cosv = cos of the view angle
  const bossCh = js(['px', 'fogColor', 'fogFactor', 'cosv', 'dist', 'uBossClear', 'uBossRim'], bs.fragmentShader.match(/\{(\s*vec3 brC[\s\S]*?)\n\}/)[1]
    .replace('#include <fog_fragment>', 'px = mix(px, fogColor, fogFactor);').replace('abs(dot(normalize(normal), normalize(vViewPosition)))', 'cosv').replace(/vViewPosition\.z/g, 'dist').replace(/gl_FragColor\.rgb/g, 'px') + '\nreturn px;');
  ok([0, 0.3, 1].every((q) => bossCh(0.3, 0.7, q, 0.5, 30, 0, 0) === 0.3 * (1 - q) + 0.7 * q), 'boss shader with zero uniforms = plain fog (story)');
  ok(near(bossCh(0.3, 0.7, 1, 1, 30, 0.8, 0), 0.38, 1e-9) && near(bossCh(0.3, 0.7, 1, 1, 130, 0.8, 0.5), 0.7, 1e-9), 'the boss clearing and outline fade out far away');
  const Y = (d) => { const [r, g, b] = d.map((v) => dec(Math.min(1, v))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const RIM_MEAN = 0.225; // mean over a sphere's visible face of f·(0.35 + 0.65 f), f = 1 - cos(view angle)
  // luminance of the arena's fog wall behind a fight at night, measured in the browser at five values of the night dimming (bosses.js FogWall: the wall is not lit): 0.118 undimmed, 0.028 at x0.4
  const wallAt = (dim = 1) => dec(0.056 + 0.32 * dim), WALL = wallAt(); // WALL: undimmed (늘봄, the abyss)
  ok([[1, 0.118], [0.55, 0.044], [0.45, 0.034], [0.4, 0.028], [0.3, 0.02]].every(([dim, y]) => near(wallAt(dim), y, 0.004)), 'wall model matches the browser');
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  // front: a flat face turned to the camera in the moon's shade (no outline to help), else the mean over a round body
  const contrast = (hex, d, o, front = false) => {
    const { s, scene } = at({ h: 23, ...o }), alb = arr(new THREE.Color(hex)), L = light(s, 0.5, front ? 0 : 0.35), F = front ? 0 : RIM_MEAN;
    const body = shown(alb.map((v, i) => v * (L[i] + charLight.uBossFill.value) + arr(charLight.uCharRim.value)[i] * 1.15 * F));
    const fog = arr(scene.fog.color).map(enc), k = step(scene.fog.near, scene.fog.far, d);
    const f = (Math.sqrt(0.1225 + 2.6 * F) - 0.35) / 1.3; // the view angle whose f·(0.35 + 0.65 f) is F
    const px = Y(body.map((v, i) => bossCh(v, fog[i], k, 1 - f, d, charLight.uBossClear.value, arr(charLight.uBossRim.value)[i])));
    return { c: ratio(px, Y(fog)), wall: ratio(px, WALL), y: px, far: scene.fog.far };
  };
  // the two bosses fought in the open by night: mean body luminance against the wall, for the parts that make up the body (저울: paper, 탁민규: jacket, trousers, skin)
  for (const [id, name, parts] of [['scale', '저울', ['#e9e4d8', '#cfc9bb']], ['minkyu', '탁민규', ['#a8873f', '#5a544c', '#9c8a7a']]]) for (const d of [6, 11, 15]) {
    const y = parts.reduce((a, hex) => a + contrast(hex, d, { mode: 'open', fight: true }).y / parts.length, 0), W = wallAt(FOG_WALL_NIGHT[id]);
    ok(ratio(y, W) >= 1.8, `${name} at ${d} m in front of its fog wall at 23:00: contrast ${ratio(y, W).toFixed(2)} (undimmed ${ratio(y, WALL).toFixed(2)})`);
  }
  for (const [id, hex] of [['scale', '#e9e4d8'], ['scale', '#c9c6bb'], ['minkyu', '#a8873f'], ['minkyu', '#9c8a7a']]) for (const d of [15, 30]) {
    const y = contrast(hex, d, { mode: 'open', fight: true }, true).y, W = wallAt(FOG_WALL_NIGHT[id]);
    ok(ratio(y, W) >= 1.2, `${id}: a face ${hex} in the shade at ${d} m against its dark wall: ${ratio(y, W).toFixed(2)}`);
  }
  const FOGS = [['clear', {}], ['forest', { x: -520, z: -200 }], ['dense', { x: -520, z: -200, wf: 2.4, dim: 0.25, tint: '#5f6a6c' }]];
  const row = [];
  for (const [name, f] of FOGS) {
    const F = contrast('#5a625e', 30, { mode: 'open', fight: true, ...f }), D = contrast('#5a625e', 30, { mode: 'open', ...f }), S = contrast('#5a625e', 30, { mode: 'story', fight: true, ...f });
    row.push(`${name} fight ${F.c.toFixed(2)} / dormant ${D.c.toFixed(2)} (story fight ${S.c.toFixed(2)})`);
    ok(F.c >= 1.2, `boss at 30 m in a night fight, ${name} fog: contrast ${F.c.toFixed(2)}`);
    ok(D.c >= 1.1, `dormant boss at 30 m at night, ${name} fog: contrast ${D.c.toFixed(2)}`);
    ok(contrast('#3a3640', 30, { mode: 'open', fight: true, ...f }).c >= 1.1, `ink parts at 30 m, ${name} fog`);
    // in the arena the pale fog wall stands behind the boss (undimmed for 늘봄 and in the abyss): paper, bone and cloth faces must not have its brightness
    for (const hex of ['#e9e4d8', '#c9c6bb', '#5a625e']) for (const d of [15, 30]) {
      const q = contrast(hex, d, { mode: 'open', fight: true, ...f }, true);
      ok(q.c >= 1.2 && q.wall >= 1.2, `boss face ${hex} at ${d} m in a night fight, ${name} fog: ${q.c.toFixed(2)} against the fog, ${q.wall.toFixed(2)} against the fog wall`);
    }
    ok(F.far >= 59 && F.far < 75, `night fight sight ${F.far.toFixed(0)} m, ${name} fog`);
    ok(D.far < 31, `night sight outside a fight stays short: ${D.far.toFixed(0)} m, ${name} fog`);
  }
  console.log('boss contrast at 30 m, 23:00, no lantern: ' + row.join(' · '));
  at({ mode: 'open', h: 23 });
  ok(near(charLight.uBossFill.value, 0.22, 1e-6) && near(charLight.uCharFill.value, 0.13, 1e-6), 'dormant boss fill 0.22 at night, other characters 0.13');
  at({ mode: 'open', h: 12, fight: true });
  ok(charLight.uBossRim.value.g === 0 && charLight.uBossClear.value === 0, 'no after-fog outline and no fog clearing by day');
}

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
  // signposts / waystones stand on dry ground; every village has a board with valid requests
  ok(SIGNPOSTS.length >= 12 && SIGNPOSTS.every((S) => height(S.x, S.z) > 0.5 && S.to && S.road), 'signposts: ' + SIGNPOSTS.length);
  ok(WAYSTONES.length > 80 && WAYSTONES.every(([x, z]) => height(x, z) > 0.3), 'waystones: ' + WAYSTONES.length);
  for (const B of BOARDS) {
    ok(VILLAGE_DEFS[B.village], `board ${B.village} belongs to a village`);
    for (let slot = 0; slot < SLOTS; slot++) for (let seq = 1; seq <= 6; seq++) {
      const b = makeBounty(B, slot, seq, { cleared: () => seq > 3, discovered: () => seq > 4, armed: () => seq % 3 !== 0 });
      ok(b && ['kill', 'elite', 'camp', 'vista', 'boss'].includes(b.kind) && b.reward.xp > 0 && b.reward.coin > 0 && b.need >= 1 && B.regions.includes(b.region), `bounty ${B.village} slot ${slot} seq ${seq}: ${b?.kind}`);
      if (b.kind === 'kill') ok(ENEMIES[b.enemy], 'bounty enemy ' + b.enemy);
    }
    ok(makeBounty(B, 2, 1, {}).kind === 'boss' && makeBounty(B, 2, 1, { cleared: () => true }).kind === 'elite', `board ${B.village}: boss request once, then elite`);
  }
}

// ---- beacons: the ember colour after a reload equals the colour after lighting (systems/bells.js, world/restore.js)
{
  const { bellsSystem: BL } = await import('../src/systems/bells.js');
  const { EventBus } = await import('../src/core/events.js');
  const { newState } = await import('../src/core/save.js');
  RM.build();
  const g = { scene: new THREE.Scene(), events: new EventBus(), restore: RM, sys: {}, mode: 'play', state: null, camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), renderer: { domElement: { height: 900 } }, settings: {}, time: 0,
    sky: { hours: 12, day: 1 }, player: { pos: new THREE.Vector3() }, ui: { subtitle() {} }, physics: { addCollider: (c) => c }, addInteractable: (it) => it, flag(k) { return this.state.flags[k]; }, setFlag(k, v = true) { this.state.flags[k] = v; } };
  BL.init(g);
  // what the game does on a load: nature.js clears the last game's mask, then bells paints its own
  const load = (st) => { g.state = st; RM.resetRun(true); BL.onLoad(); };
  const ember = () => Uint8Array.from({ length: 256 * 256 }, (_, k) => RM.data[k * 4 + 1]);
  const light = async (n) => {
    let steps = 0, cells = 0, last = 0, jump = 0, prev = ember(), done = false, busy = 0, wrote = 0;
    const write = RM._withWaves; RM._withWaves = function (...a) { wrote++; return write.apply(this, a); };
    BL.light(n).then(() => { done = true; });
    for (let i = 0; i < 60 * 60 && !(done && !RM.waves.length); i++) {
      BL.timeline.update(1 / 60); await null; await null; await null;
      wrote = 0; const n0 = RM.waves.length; RM.update(1 / 60); steps++;
      if (RM.waves.length < n0) last = wrote; else cells = Math.max(cells, wrote);
      if (i % 6 === 0 || !RM.waves.length !== !busy) { const now = ember(); let d = 0; for (let k = 0; k < now.length; k++) if (Math.abs(now[k] - prev[k]) > 128) d++; jump = Math.max(jump, d); prev = now; }
      busy = RM.waves.length;
    }
    delete RM._withWaves;
    return { sec: steps / 60, cells, last, jump };
  };
  for (const mode of ['open', 'story']) for (const n of mode === 'open' ? [1, 2, 3, 4, 5] : [1]) {
    const st = newState('', mode); st.chapter = 12; for (const v of ['yeommak', 'soeul', 'iki']) if (st.trust) st.trust[v] = 5;
    load(st);
    ok(ember().every((v) => v === 0), `${mode} beacon ${n}: cold before`);
    if (mode === 'story') { st.flags['beacon.open.' + n] = true; st.flags['beacon.' + n + '.companion'] = true; }
    // the frame that starts the wave must not walk the 65,536 cells of the region map: how far the wave goes and which cells it passes are worked out on the load
    let scans = 0, built = 0; g.restore = Object.create(RM, { regionMap: { get() { scans++; return RM.regionMap; } } });
    RM._waveTexels = function (w) { built++; return Object.getPrototypeOf(RM)._waveTexels.call(this, w); };
    const W = await light(n), after = ember(), T = BL.tower(n);
    ok(scans === 0 && (mode === 'story' || built === 0), `${mode} beacon ${n}: the region map is not walked while it is lit (${scans} + ${built})`); g.restore = RM; delete RM._waveTexels;
    ok(g.flag('beacon.' + n) && [...after].every((v, k) => v === (RM.regionMap[k] === T.region ? 255 : 0)), `${mode} beacon ${n}: once the wave is over its whole region is warm and nothing else`);
    load(JSON.parse(JSON.stringify(st)));
    const again = ember(); let differ = 0; for (let k = 0; k < again.length; k++) if (again[k] !== after[k]) differ++;
    if (mode === 'open') {
      ok(differ === 0, `open beacon ${n}: the same after a reload (${differ} of 65536 cells differ)`);
      ok(W.jump < 600, `open beacon ${n}: the colour travels to the edge of the region, no large area changes within a tenth of a second (${W.jump} cells)`);
      // the cost of a step is the number of cells it writes (0.05 ms per thousand in the browser): counted, because a clock measures the load of the machine too
      ok(W.cells < 4000 && W.last <= 65536 + 4000 && W.sec < 30, `open beacon ${n}: a wave step writes ${W.cells} cells at most, the last one ${W.last}; ${W.sec.toFixed(0)} s`);
    } else {
      const tx = (k) => Math.hypot(-1024 + ((k % 256) + 0.5) * 8 - T.center.x, -1024 + (((k / 256) | 0) + 0.5) * 8 - T.center.z);
      ok([...again].every((v, k) => (tx(k) <= 239 ? v === 255 : tx(k) >= 257 ? v === 0 : true)), 'story: after a reload the 240 m around the tower, as before');
    }
  }
  RM.resetRun(true);
}

console.log(fails ? `FAILED ${fails}` : 'world check OK');
process.exit(fails ? 1 : 0);
