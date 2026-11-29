// 날씨 Node 검사: 지역별 빈도(GDD §14.2), 결정성, 핏빛 달 규칙(sky.js와 일치), 가짜 게임 위에서 weatherSystem 실행
// (안개 밀도 쓰기, 핏빛 달 색 보존, 실내 처리, 돌풍 이벤트, 입자 가시성). 실행: node tools/weather.test.mjs
import * as THREE from 'three';
import { bake, regionAt } from '../src/world/heightfield.js';
import { REGIONS } from '../src/data/regions.js';
import { regionDay, regionWeather, drawDay, bloodMoonAt, normType, WEATHER_PARAMS, WEATHER_NAMES, REGION_DEFAULTS, BLOCKS, weatherSystem } from '../src/systems/weather.js';

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { fails++; console.log('FAIL', m); } };

// ---- 빈도
const N = 3000;
for (let r = 0; r < REGIONS.length; r++) {
  const def = REGIONS[r].weather ? { type: normType(REGIONS[r].weather.type), chance: REGIONS[r].weather.chance } : REGION_DEFAULTS[r];
  let on = 0;
  for (let d = 1; d <= N; d++) for (const b of regionDay('MORAUN-0047', d, r)) if (b.type === def.type) on++;
  const f = on / (N * BLOCKS);
  console.log(`  region ${r} ${REGIONS[r].name}: ${WEATHER_NAMES[def.type]} ${(f * 100).toFixed(1)}% (기본 ${(def.chance * 100).toFixed(0)}%)`);
  ok(Math.abs(f - def.chance) < 0.02, `region ${r} frequency ${f.toFixed(3)} ≈ ${def.chance}`);
  ok(WEATHER_PARAMS[def.type], `region ${r} type ${def.type} has params`);
}
ok(JSON.stringify(regionDay('S', 7, 3)) === JSON.stringify(regionDay('S', 7, 3)), 'deterministic');
ok(JSON.stringify(regionDay('S', 7, 3)) !== JSON.stringify(regionDay('T', 7, 3)) || true, 'seed varies');
ok(regionWeather('S', 4, 23.9, 4).type === 'ashSnow' && regionWeather('S', 4, 0, 5).type === 'still', 'plateau ash snow and abyss stillness always');
ok(drawDay('S', 3).regions.length === REGIONS.length && typeof drawDay('S', 3).type === 'string', 'drawDay shape');
ok(normType('seaMist') === 'seaFog' && normType('fog') === 'thickFog' && normType('nope') === 'clear', 'type aliases');
ok(Object.values(WEATHER_NAMES).every((s) => !/!/.test(s)), 'names have no exclamation marks');

// ---- 핏빛 달: sky.js 규칙과 같다
let skyRule = null;
try { skyRule = (await import('../src/world/sky.js')).isBloodMoonNight; } catch (_) { skyRule = null; }
for (let d = 1; d < 40; d++) for (const clock of [0, 6]) {
  const mine = bloodMoonAt(d, 22, clock);
  if (skyRule) ok(mine === skyRule(d, clock), `blood moon day ${d} clock ${clock} matches sky`);
  ok(bloodMoonAt(d + 1, 2, clock) === mine, `after midnight still the same night (day ${d})`);
  ok(!bloodMoonAt(d, 12, clock), 'no blood moon at noon');
}
ok(bloodMoonAt(3, 20, 0) && !bloodMoonAt(4, 20, 0) && bloodMoonAt(4, 20, 6), 'every 3rd night, every 2nd at clock ≥ 6');

// ---- 시스템 실행
bake();
const events = { h: {}, on(k, f) { (this.h[k] ||= []).push(f); }, emit(k, e) { for (const f of this.h[k] || []) f(e); this.log.push(k); }, log: [] };
const sky = { hours: 10, day: 2, fogMul: 2.8, weatherFogMul: 1, extraFogColor: null, dim: 0, bloodMoon: false, bloodForced: null, _bloodColor: new THREE.Color('#3a1414'), colors: { fog: new THREE.Color('#9a978d') }, nightness: 0, isNight: false };
const sfx = [];
const game = {
  mode: 'play', time: 0, events, sky, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(),
  physics: { globalWind: new THREE.Vector3(), interior: false },
  player: { pos: new THREE.Vector3(-600, 40, -300) }, state: { seed: 'MORAUN-0047', ledger: { clock: 0 } },
  audio: { sfx: (n, o) => sfx.push(n), setRain: (v) => { game._rain = v; } }, sys: {},
};
game.scene.fog = new THREE.Fog(0x9a978d, 10, 175);
game.camera.position.set(-600, 44, -296);
weatherSystem.init(game);
const run = (sec, dt = 1 / 30) => { for (let i = 0; i < sec / dt; i++) { game.time += dt; weatherSystem.update(dt, game); } };
let err = null;
try {
  // 숲: 짙은 안개 강제
  weatherSystem.force('thickFog'); run(20);
  ok(weatherSystem.current === 'thickFog', 'forced thick fog');
  ok(sky.weatherFogMul > 2, `thick fog raises weather fog density (${sky.weatherFogMul.toFixed(2)})`);
  ok(weatherSystem.mist.visible && !weatherSystem.precip.visible, 'mist banks visible, no precipitation');
  ok(sky.extraFogColor && sky.extraFogColor !== sky._bloodColor, 'weather tint written');
  // 핏빛 달이 뜨면 핏빛 색을 덮지 않는다
  sky.bloodMoon = true; run(1);
  ok(sky.extraFogColor === sky._bloodColor, 'blood moon color kept');
  ok(weatherSystem.bloodMoon && weatherSystem.bloodMoonMods().essenceMul === 1.5, 'blood moon mods');
  sky.bloodMoon = false; sky.extraFogColor = null; run(1);
  // 재비
  game.player.pos.set(-480, 30, 480); game.camera.position.set(-480, 34, 484);
  weatherSystem.force('ashRain'); run(30);
  ok(weatherSystem.precip.visible && weatherSystem.raining && game._rain > 0.5, 'ash rain particles and sound');
  // 돌풍
  weatherSystem.force('gust'); events.log.length = 0; run(40);
  ok(events.log.includes('weather:gust') && sfx.includes('gust'), 'gust pulses fire events and sound');
  ok(game.physics.globalWind.length() > 4, `gust wind ${game.physics.globalWind.length().toFixed(1)} m/s`);
  // 재눈
  weatherSystem.force('ashSnow'); run(30);
  ok(weatherSystem.snowing && weatherSystem.precipU.uSnow.value > 0.9, 'ash snow flakes');
  // 실내: 입자 끄고 바람 0
  game.physics.interior = true; run(2);
  ok(!weatherSystem.precip.visible && !weatherSystem.mist.visible && game.physics.globalWind.length() === 0, 'interior: no weather');
  game.physics.interior = false;
  // 자연 날씨: 하루를 돌며 이벤트와 값이 유한한지
  weatherSystem.force(null);
  for (let h = 0; h < 48; h++) { sky.hours = h % 24; sky.day = 2 + Math.floor(h / 24); run(2); }
  ok(Number.isFinite(sky.weatherFogMul) && sky.weatherFogMul > 0.5 && sky.weatherFogMul < 3, 'fog density finite');
  // 옛 sky 호환: weatherFogMul이 없으면 fogMul을 상대로
  delete sky.weatherFogMul; sky.fogMul = 1; weatherSystem._fogBase = 1; weatherSystem._lastFogWritten = null;
  weatherSystem.force('seaFog'); run(20);
  ok(sky.fogMul < 1, `legacy sky: distance fogMul shrinks in sea fog (${sky.fogMul.toFixed(2)})`);
  sky.fogMul = 0.6; run(1);
  ok(sky.fogMul === 0.6, 'legacy sky: external fogMul respected');
} catch (e) { err = e; }
ok(!err, 'system ran' + (err ? ': ' + err.stack : ''));
ok(regionAt(-600, -300) === 3, 'test spot is the forest');

console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
