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
console.log(fail ? `FAILED ${fail}` : 'villages layout OK');
process.exit(fail ? 1 : 0);
