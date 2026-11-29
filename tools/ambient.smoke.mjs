// 소리·생물 연기 검사: 가짜 게임 위에서 musicSystem + creaturesSystem 을 돌려 상태·이벤트·도감을 찍는다. 실행: node tools/ambient.smoke.mjs
import * as THREE from 'three';
const R = '../src/';
const { bake } = await import(R + 'world/heightfield.js');
const { musicSystem } = await import(R + 'systems/music.js');
const { creaturesSystem } = await import(R + 'systems/creatures.js');
bake();
const events = { h: {}, on(k, f) { (this.h[k] ||= []).push(f); }, emit(k, e) { for (const f of this.h[k] || []) f(e); this.log.push(k); }, log: [] };
const calls = {};
const audio = new Proxy({ listener: { x: 0, y: 0, z: 0, rx: 1, rz: 0 } }, { get(t, k) { if (k in t) return t[k]; return (...a) => { calls[k] = (calls[k] || 0) + 1; if (k === 'sfx') calls['sfx:' + a[0]] = (calls['sfx:' + a[0]] || 0) + 1; }; } });
const cam = new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000);
const game = { mode: 'title', time: 0, events, audio, camera: cam, scene: new THREE.Scene(), renderer: null,
  sky: { hours: 22, day: 3, isNight: true, nightness: 1 }, physics: { interior: false },
  player: { pos: new THREE.Vector3(-645, 21, 653), yaw: 0, hp: 20, hpMax: 100, state: 'idle', lantern: true, noise: 0 },
  state: { memories: { 'sense.song': 'burned' }, origin: { name: '정다온' }, sys: { stage: 2 }, collect: { dex: { crow: { rare: true } } } },
  sys: { weather: { bloodMoon: true, fogK: 0.2, gust: 0 }, enemies: { nearby: () => [{ alive: true, state: 'chase' }] }, bosses: { active: null },
    restSites: { sites: [{ id: 3, kind: 'hearth', pos: { x: -640, y: 21, z: 655 } }] } },
  regionAtPlayer: () => 0,
};
game.scene.fog = new THREE.Fog(0, 10, 60);
cam.position.set(-645, 25, 660); cam.lookAt(-645, 21, 653); cam.updateMatrixWorld();
musicSystem.init(game); creaturesSystem.init(game);
const step = (n, dt = 1 / 60) => { for (let i = 0; i < n; i++) { game.time += dt; musicSystem.update(dt, game); creaturesSystem.update(dt, game); } };
step(30);
game.mode = 'play'; step(600);
console.log('music state', JSON.stringify(musicSystem.state), 'combatK', musicSystem.combatK.toFixed(2));
events.emit('enemy:dead', { enemy: { pos: { x: -600, z: 640 } } });
game.player.pos.set(-500, 30, 500); step(1200);
const P0 = creaturesSystem.flocks[0].perch;
game.player.pos.set(P0.x + 25, P0.y, P0.z); step(600);
cam.position.set(P0.x + 18, P0.y + 4, P0.z); cam.lookAt(P0.x, P0.y, P0.z); cam.updateMatrixWorld();
const vis = creaturesSystem.visibleCreatures(cam);
console.log('visible', vis.length, [...new Set(vis.map((v) => v.kind))], 'moths', creaturesSystem.moths.filter((m) => m.active).length);
console.log('flocks', creaturesSystem.flocks.map((f) => f.state).join(','));
console.log('dex', JSON.stringify(creaturesSystem.dexList()));
console.log('calls', JSON.stringify(calls));
console.log('events', [...new Set(events.log)].join(','));
game.physics.interior = true; game.interior = {}; step(120);
console.log('interior state', musicSystem.state.interior, 'crow visible', creaturesSystem.crowFly.visible);
