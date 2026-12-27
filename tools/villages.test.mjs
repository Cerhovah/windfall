// Node check for the village layout (GDD 14.2, 15.3): counts, spacing, slope, rest-site / arena clearance,
// tag vocabulary, greedy keepsake clues per village clue keys, light ranks for 신뢰 windows.
// Run: node tools/villages.test.mjs
import { bake, normal } from '../src/world/heightfield.js';
import { layoutVillages, greedyClue, VILLAGE_DEFS, OLD_VILLAGE_KEYS, ROOFS, DOORS, YARDS, nearRestSite } from '../src/data/villages.js';
import { ARENAS } from '../src/data/landmarks.js';

let fail = 0;
const ok = (c, msg) => { if (!c) { fail++; console.log('  FAIL', msg); } };

const t0 = performance.now();
bake();
const t1 = performance.now();
const L = layoutVillages();
console.log(`bake ${(t1 - t0) | 0} ms, layout ${(performance.now() - t1) | 0} ms`);

const ids = new Set();
for (const [key, def] of Object.entries(VILLAGE_DEFS)) {
  const V = L.villages[key];
  const hs = L.houses.filter((h) => h.village === key);
  console.log(`[${def.name}] ${hs.length} houses, clue keys ${def.clueKeys.join(',')}`);
  ok(hs.length === def.count, `${key}: expected ${def.count} houses, got ${hs.length}`);
  ok(V.houses.length === hs.length && V.board && V.postbox, `${key}: board/shelf/house ids`);
  let minD = Infinity;
  for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) minD = Math.min(minD, Math.hypot(hs[i].x - hs[j].x, hs[i].z - hs[j].z));
  ok(minD >= (key === 'iki' ? 10 : key === 'bingmak' ? 9 : 12), `${key}: spacing ${minD.toFixed(1)}`);
  const ranks = new Set(hs.map((h) => h.lightRank));
  ok(ranks.size === hs.length && Math.min(...ranks) === 0, `${key}: light ranks`);
  let maxClue = 0;
  for (const h of hs) {
    ok(!ids.has(h.id), 'duplicate id ' + h.id); ids.add(h.id);
    ok(ROOFS.includes(h.tags.roof) && DOORS.includes(h.tags.door) && YARDS.includes(h.tags.yard), 'tag vocab ' + h.id);
    if (!h.platform) {
      ok(normal(h.x, h.z, 1.5).y > 0.93, `${h.id} on a slope`);
      ok(!nearRestSite(h.x, h.z, 4), `${h.id} too close to a rest site`);
    }
    const c = greedyClue(h, hs, 4, def.clueKeys);
    ok(Array.isArray(c), 'no unique clue for ' + h.id);
    if (c) { maxClue = Math.max(maxClue, c.length); ok(!def.trust || !c.includes('light'), `${h.id}: trust village clue uses light`); }
    if (def.noResident) ok(h.noResident, `${h.id} should be empty`);
  }
  console.log(`  min spacing ${minD.toFixed(1)} m, longest clue ${maxClue} tags`);
}
// arena clearance (B4 광장 must stay empty)
const P = ARENAS.soeulPlaza;
ok(!L.houses.some((h) => Math.hypot(h.x - P.x, h.z - P.z) < P.r + 6), '쇠울음 광장 has a house');
// majors
for (const id of ['okbun', 'soemal', 'iryeong', 'seolah']) ok(L.houses.some((h) => h.residentId === id), 'major resident ' + id);
ok(Object.keys(OLD_VILLAGE_KEYS).length === 5 && OLD_VILLAGE_KEYS.mulbi === 'yeommak', 'old key map');
ok(L.special.subwayWreck && L.special.endfireHut && L.special.smithy && !L.special.keeperHut, 'specials');

// ---- 빈울의 가게와 작업대, 화덕 둘레의 돌바닥: 실제 villages 시스템을 화면 없이 세워서 본다.
{
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }), getElementById: () => null, head: null };
  const THREE = await import('three');
  const { restoreMask } = await import('../src/world/restore.js');
  const { physics } = await import('../src/world/physicsWorld.js');
  const { EventBus } = await import('../src/core/events.js');
  restoreMask.build();
  const { villagesSystem: V } = await import('../src/systems/villages.js');
  const { screensSystem: SC, NATIVE_GOODS } = await import('../src/systems/screens.js');
  const { OPEN_SHOP_EXTRA } = await import('../src/systems/items.js');
  const its = [], flags = {}, state = { mode: 'open', chapter: 1, trust: {}, flags, ledger: { clock: 0 } };
  const game = {
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), renderer: { domElement: { height: 900 } }, physics, restore: restoreMask, events: new EventBus(), mode: 'play', time: 0, cutsceneDepth: 0, state,
    sky: { hours: 12, colors: { hemi: 0.2 } }, player: { pos: new THREE.Vector3(-300, 136, 330) }, ui: { showBanner() {}, modalOpen: false }, audio: { sfx() {} }, flag: (k) => flags[k], setFlag: (k, v = true) => { flags[k] = v; },
    addInteractable: (it) => { its.push(it); return it; }, sys: {},
  };
  V.init(game); game.sys.villages = V;
  SC.game = game; SC._shopIts = null; SC._registerShops();
  const shop = its.find((i) => String(i.label).includes('빈울') && i.pos().distanceTo(V.bakery.counter) < 0.01), bench = its.find((i) => i.pos().distanceTo(V.postOffice.workshop) < 0.01);
  ok(shop && bench, '빈울 has a shop at the bakery counter and a workbench by the post office');
  if (shop && bench) {
    // 걸어서 닿는가: 상호작용 반경 안에 벽에 걸리지 않고 설 자리가 있고, 마을 가운데에서 그쪽으로 걸어올 수 있는 높이다
    const reach = (it) => {
      const P = it.pos(); let n = 0;
      for (let a = 0; a < 24; a++) for (const r of [0.8, 1.3, 1.8, 2.3]) {
        if (r >= it.radius) continue;
        const x = P.x + Math.sin(a / 24 * Math.PI * 2) * r, z = P.z + Math.cos(a / 24 * Math.PI * 2) * r, y = physics.groundAt(x, z, P.y + 1).y, p = new THREE.Vector3(x, y, z);
        physics.resolve(p, 0.45, 1.6);
        if (Math.hypot(p.x - x, p.z - z) < 0.01 && Math.abs(y - P.y) < 1.6 && p.distanceTo(P) < it.radius) n++;
      }
      return n;
    };
    const a = reach(shop), b = reach(bench), gap = shop.pos().distanceTo(bench.pos());
    ok(a >= 6, `the bakery counter can be reached (${a} free spots)`);
    ok(b >= 6, `the workbench can be reached (${b} free spots)`);
    ok(gap > shop.radius + bench.radius, `the two prompts never overlap (${gap.toFixed(1)} m)`);
    ok(!nearRestSite(shop.pos().x, shop.pos().z, shop.radius) && !nearRestSite(bench.pos().x, bench.pos().z, bench.radius), 'neither prompt covers a rest site');
    ok(shop.enabled() && bench.enabled(), 'open mode: both are open from the start');
    state.mode = 'story'; ok(!shop.enabled() && !bench.enabled(), 'story mode: neither exists'); state.chapter = 12; ok(!shop.enabled() && !bench.enabled(), 'story mode: not later either'); state.mode = 'open'; state.chapter = 1;
    console.log(`  빈울: 상점 ${a}자리 · 작업대 ${b}자리 · 둘 사이 ${gap.toFixed(1)} m`);
  }
  ok(['binul', 'bingmak'].every((v) => OPEN_SHOP_EXTRA.some((e) => e.village === v)) && NATIVE_GOODS.every((g) => !String(g.id).startsWith('ow_')), '빈울 and 빙막 have their own open-mode goods');
  // 돌바닥: 자유 탐험에서만 밝고, 이야기 모드로 돌아가면 한 점도 다르지 않다
  const cols = V._plazas.map((P) => P.cluster.mesh.geometry.attributes.color), snap = () => cols.map((c) => Float32Array.from(c.array)), draws = () => { let n = 0; game.scene.traverse((o) => { if (o.isMesh || o.isPoints) n++; }); return n; };
  const raw = snap(), d0 = draws();
  const lum = (arr, P) => { let s = 0; for (let i = P.from * 3; i < P.to * 3; i++) s += arr[i]; return s / ((P.to - P.from) * 3); };
  V._plazaLook(true); const bright = snap();
  V._plazas.forEach((P, i) => {
    ok(lum(bright[i], P) > lum(raw[i], P) * 1.8, `plaza ${i} is brighter in open mode`);
    let other = 0; for (let k = 0; k < raw[i].length; k++) if ((k < P.from * 3 || k >= P.to * 3) && raw[i][k] !== bright[i][k] && !V._plazas.some((Q) => Q.cluster === P.cluster && k >= Q.from * 3 && k < Q.to * 3)) other++;
    ok(other === 0, `plaza ${i}: nothing else in the village changes colour (${other})`);
  });
  ok(V._plazas.length === 2 && draws() === d0, 'two plazas, no extra meshes');
  V._plazaLook(true); V._plazaLook(false); ok(snap().every((a, i) => a.every((v, k) => v === raw[i][k])), 'story mode gets the exact old colours back');
}
console.log(fail ? `FAILED ${fail}` : 'villages layout OK');
process.exit(fail ? 1 : 0);
