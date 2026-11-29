// 날씨 (GDD §14.2, §3.3, §16.5). 지역마다 기본 날씨가 있고(낙과 들판 재비 30%, 소금무덤 해안 해무 50%,
// 쇠울음골 돌풍 40%, 젖은 성소 숲 짙은 안개 70%, 재눈 고원 재눈 상시, 깊은목 정적·무풍), 하루를 4시간 구간
// 여섯 개로 나눠 구간마다 시드로 켜고 끈다. 같은 시드·날짜·시간이면 누구에게나 같은 날씨다.
// 지역 경계에서는 지역 가중치로 섞이고, 바뀔 때는 천천히 번진다.
//
// 하는 일:
//   • sky.weatherFogMul — 날씨 자체의 안개 밀도 배수(1 = 하늘 기본 fogMul 2.8 그대로, 클수록 짙다).
//     지역 안개(숲 ×1.6)와 등불 시야는 sky가 따로 곱한다. 옛 sky(weatherFogMul 없음)면 fogMul을 기준값에 상대로 쓴다.
//   • sky.dim, sky.extraFogColor(날씨 색조. 핏빛 달 밤에는 sky의 핏빛을 건드리지 않는다)
//   • physics.globalWind (돌풍 맥동 포함), 오디오 재비 베드(audio.setRain), 돌풍 소리
//   • 카메라 주변 입자: 재비 줄기 / 재눈 송이 / 정적의 재 티끌(한 메시), 낮게 깔린 안개 덩어리, 돌풍 바람 결
//
// 공개: weather.current (WEATHER_TYPES 중 하나), weather.rain 0..1, weather.raining, weather.snowing, weather.gust 0..1,
//   weather.fogK 0..1, weather.windSpeed, weather.windDir, weather.bloodMoon (sky가 기준), weather.bloodMoonMods(),
//   weather.drawDay(day) / forecast(day), weather.force(type|null), weather.set(type|null, holdHours=6),
//   weather.preview(type|null), weather.setBloodMoon(true|false|null), weather.typeName(type)
// 듣는 이벤트: 'weather:clear' {hours?} → set('clear') (첫 숙성에서 비가 그침)
// 이벤트: 'weather' {current, prev, day, region}, 'weather:gust' {strength, dir, duration}
import * as THREE from 'three';
import { mulberry32, hashString } from '../core/noise.js';
import { regionAt, regionWeights } from '../world/heightfield.js';
import { REGIONS } from '../data/regions.js';

export const WEATHER_TYPES = ['clear', 'ashRain', 'seaFog', 'thickFog', 'ashSnow', 'gust', 'still'];
export const WEATHER_NAMES = { clear: '흐림', ashRain: '재비', seaFog: '해무', thickFog: '짙은 안개', ashSnow: '재눈', gust: '돌풍', still: '정적' };
const ALIASES = { seaMist: 'seaFog', mist: 'seaFog', fog: 'thickFog', snow: 'ashSnow', rain: 'ashRain', shower: 'ashRain', calm: 'still', windy: 'gust' };

/** 지역 기본 날씨 (GDD §14.2). data/regions.js의 weather가 있으면 그것을 쓴다. */
export const REGION_DEFAULTS = [
  { type: 'ashRain', chance: 0.3 },
  { type: 'seaFog', chance: 0.5 },
  { type: 'gust', chance: 0.4 },
  { type: 'thickFog', chance: 0.7 },
  { type: 'ashSnow', chance: 1.0 },
  { type: 'still', chance: 1.0 },
];

/**
 * 날씨별 값. fog: 안개 밀도 배수(sky.weatherFogMul), wind: 기본 풍속 m/s, precip: 입자 밀도 0..1,
 * snow: 0 빗줄기 … 1 송이, mist: 낮은 안개 덩어리, rain: 재비 소리, gust: 돌풍 맥동, dim: 직광 감쇠, tint: 안개 색조
 */
export const WEATHER_PARAMS = {
  clear: { fog: 1.0, wind: 2.5, precip: 0, snow: 0, mist: 0, rain: 0, gust: 0, dim: 0, tint: null },
  ashRain: { fog: 1.35, wind: 3.5, precip: 0.75, snow: 0, mist: 0.15, rain: 0.8, gust: 0, dim: 0.22, tint: '#6b6660' },
  seaFog: { fog: 1.9, wind: 2.0, precip: 0, snow: 0, mist: 0.9, rain: 0, gust: 0, dim: 0.18, tint: '#8f9696' },
  thickFog: { fog: 2.4, wind: 0.8, precip: 0, snow: 0, mist: 1.0, rain: 0, gust: 0, dim: 0.25, tint: '#5f6a6c' },
  ashSnow: { fog: 1.5, wind: 3.0, precip: 0.6, snow: 1, mist: 0.2, rain: 0, gust: 0, dim: 0.15, tint: '#a6a8ad' },
  gust: { fog: 0.92, wind: 6.0, precip: 0, snow: 0, mist: 0, rain: 0, gust: 1, dim: 0, tint: null },
  still: { fog: 1.15, wind: 0.0, precip: 0.1, snow: 1, mist: 0.25, rain: 0, gust: 0, dim: 0.1, tint: '#3a3640' },
};
const NUM_KEYS = ['fog', 'wind', 'precip', 'snow', 'mist', 'rain', 'gust', 'dim'];

export const BLOCK_HOURS = 4;
export const BLOCKS = 24 / BLOCK_HOURS;

export function normType(t) {
  if (!t) return 'clear';
  const s = String(t);
  return WEATHER_PARAMS[s] ? s : ALIASES[s] || 'clear';
}

function regionDef(r) {
  const w = REGIONS[r]?.weather;
  if (w && w.type) return { type: normType(w.type), chance: Number.isFinite(w.chance) ? w.chance : REGION_DEFAULTS[r]?.chance ?? 0 };
  return REGION_DEFAULTS[r] || { type: 'clear', chance: 0 };
}

/** 순수: 그날 한 지역의 4시간 구간 여섯 개. [{type, k}] — k는 세기 0.55..1 */
export function regionDay(seed, day, region) {
  const def = regionDef(region);
  const rng = mulberry32(hashString(`${seed || 'MORAUN-0047'}#wx#${day}#${region}`));
  const out = [];
  for (let b = 0; b < BLOCKS; b++) {
    const r = rng(), s = rng();
    const on = def.chance >= 1 || r < def.chance;
    out.push(on ? { type: def.type, k: def.chance >= 1 ? 0.75 + 0.25 * s : 0.55 + 0.45 * s } : { type: 'clear', k: 1 });
  }
  return out;
}

/** 순수: 그 시각 한 지역의 날씨 {type, k}. */
export function regionWeather(seed, day, hours, region) {
  const b = Math.max(0, Math.min(BLOCKS - 1, Math.floor((((hours % 24) + 24) % 24) / BLOCK_HOURS)));
  return regionDay(seed, day, region)[b];
}

/** 순수(호환): 그날 예보. type = 낙과 들판 정오 날씨, regions = 지역별 구간. */
export function drawDay(seed, day) {
  const regions = REGIONS.map((_, r) => regionDay(seed, day, r));
  return { day, type: regions[0][3].type, regions };
}

/** 순수: 핏빛 달 (GDD §3.3). 그 밤이 시작된 날이 3의 배수(작황 시계 ≥ 6이면 2의 배수). 19:00–04:36. */
export function bloodMoonAt(day, hours, clock = 0) {
  const h = ((hours % 24) + 24) % 24;
  const night = h >= 19 || h < 4.6;
  if (!night) return false;
  const nd = h < 4.6 ? day - 1 : day;
  const every = clock >= 6 ? 2 : 3;
  return nd > 0 && nd % every === 0;
}

// ------------------------------------------------------------------ 셰이더
const PRECIP_VERT = `
attribute vec3 aOffset;
attribute float aRand;
uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uVel; uniform float uTime;
uniform float uIntensity; uniform float uSnow; uniform float uLen; uniform float uWidth;
varying float vAlpha; varying vec2 vQuad;
void main() {
  float keep = step(aRand, uIntensity);
  vec3 vel = uVel * (0.85 + aRand * 0.3);
  vec3 base = aOffset * uBox + vel * uTime;
  base.x += uSnow * sin(uTime * 0.9 + aRand * 40.0) * 1.2;
  base.z += uSnow * cos(uTime * 0.7 + aRand * 23.0) * 1.2;
  vec3 c = uCam + mod(base - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 axis = normalize(mix(normalize(vel + vec3(0.0, -0.001, 0.0)), vec3(0.0, 1.0, 0.0), uSnow));
  vec3 toCam = normalize(uCam - c + vec3(0.0001));
  vec3 side = normalize(cross(axis, toCam) + vec3(0.00001));
  float len = uLen * (0.7 + aRand * 0.6);
  float w = uWidth * (0.7 + aRand * 0.6);
  vec3 wp = c + side * position.x * w + axis * (position.y * mix(len, w, uSnow));
  vec3 rel = c - uCam;
  float edge = 1.0 - smoothstep(0.3, 0.5, max(abs(rel.x) / uBox.x, abs(rel.z) / uBox.z));
  vAlpha = keep * edge * smoothstep(0.6, 2.5, length(rel));
  vQuad = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  if (keep < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const PRECIP_FRAG = `
uniform float uAlpha; uniform float uSnow; uniform vec3 uColor;
varying float vAlpha; varying vec2 vQuad;
void main() {
  float streak = sin(3.14159 * clamp(vQuad.y, 0.0, 1.0)) * (1.0 - abs(vQuad.x) * 1.6);
  float flake = 1.0 - smoothstep(0.2, 0.5, length(vec2(vQuad.x, vQuad.y - 0.5)));
  float a = mix(streak, flake, uSnow) * vAlpha * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const MIST_VERT = `
attribute vec3 aOffset;
attribute float aRand;
uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uDrift; uniform float uTime; uniform float uGround;
varying vec2 vUv; varying float vFade;
void main() {
  vec3 base = aOffset * uBox + uDrift * uTime * (0.6 + aRand * 0.8);
  vec3 c = uCam + mod(base - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  c.y = uGround + 0.6 + aOffset.y * 3.5;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float s = 14.0 + aRand * 14.0;
  vec3 wp = c + right * position.x * s + up * position.y * s * 0.45;
  vec3 rel = c - uCam;
  float d = length(rel);
  float edge = 1.0 - smoothstep(0.32, 0.5, max(abs(rel.x) / uBox.x, abs(rel.z) / uBox.z));
  vFade = edge * smoothstep(3.0, 12.0, d);
  vUv = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const MIST_FRAG = `
uniform vec3 uColor; uniform float uAlpha;
varying vec2 vUv; varying float vFade;
void main() {
  float r = length(vUv * vec2(1.0, 1.0)) * 2.0;
  float a = (1.0 - smoothstep(0.15, 1.0, r)) * vFade * uAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const STREAK_VERT = `
attribute vec3 aOffset;
attribute float aRand;
uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uDir; uniform float uSpeed; uniform float uTime; uniform float uIntensity;
varying float vAlpha; varying vec2 vQuad;
void main() {
  float keep = step(aRand, uIntensity);
  vec3 base = aOffset * uBox + uDir * uSpeed * uTime * (0.8 + aRand * 0.4);
  vec3 c = uCam + mod(base - uCam + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 axis = normalize(uDir + vec3(0.0, 0.02, 0.0));
  vec3 toCam = normalize(uCam - c + vec3(0.0001));
  vec3 side = normalize(cross(axis, toCam) + vec3(0.00001));
  float len = 4.0 + aRand * 5.0;
  vec3 wp = c + side * position.x * 0.05 + axis * position.y * len;
  float life = fract(uTime * 0.35 + aRand * 7.0);
  vec3 rel = c - uCam;
  float edge = 1.0 - smoothstep(0.3, 0.5, max(abs(rel.x) / uBox.x, abs(rel.z) / uBox.z));
  vAlpha = keep * edge * sin(3.14159 * life) * smoothstep(1.5, 5.0, length(rel));
  vQuad = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  if (keep < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const STREAK_FRAG = `
uniform vec3 uColor; uniform float uAlpha;
varying float vAlpha; varying vec2 vQuad;
void main() {
  float along = sin(3.14159 * clamp(vQuad.y, 0.0, 1.0));
  float across = 1.0 - abs(vQuad.x) * 2.0;
  float a = along * across * vAlpha * uAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const PRECIP_N = 2000;
const MIST_N = 30;
const STREAK_N = 70;

const COL_ASH_RAIN = new THREE.Color('#5d5853');
const COL_ASH_SNOW = new THREE.Color('#aaa69f');
const COL_STILL = new THREE.Color('#4a4440');
const COL_BLOOD = new THREE.Color('#5a2a26');
const COL_STREAK = new THREE.Color('#c9c4bb');
const TINTS = {};
for (const [k, p] of Object.entries(WEATHER_PARAMS)) if (p.tint) TINTS[k] = new THREE.Color(p.tint);

function quadGeo(n, rngSeed, ox = 0, oy = 0) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5 + ox, oy, 0, 0.5 + ox, oy, 0, -0.5 + ox, 1 + oy, 0, 0.5 + ox, 1 + oy, 0]), 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  const off = new Float32Array(n * 3), rnd = new Float32Array(n);
  const rng = mulberry32(rngSeed);
  for (let i = 0; i < n; i++) { off[i * 3] = rng(); off[i * 3 + 1] = rng(); off[i * 3 + 2] = rng(); rnd[i] = rng(); }
  g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(off, 3));
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 1));
  g.instanceCount = n;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

const _tint = new THREE.Color();
const _c = new THREE.Color();

export const weatherSystem = {
  name: 'weather',

  current: 'clear',
  dayType: 'clear',
  rain: 0,
  raining: false,
  snowing: false,
  gust: 0,
  fogK: 0,
  windSpeed: 2.5,
  windDir: new THREE.Vector3(1, 0, 0),
  rainbow: 0, // 호환: 낙과 세계에는 무지개가 없다

  get bloodMoon() {
    const sky = this.game?.sky;
    if (this._bloodForce != null) return this._bloodForce;
    if (sky && typeof sky.bloodMoon === 'boolean' && 'bloodForced' in sky) return sky.bloodMoon;
    return this._bloodOwn || false;
  },

  init(game) {
    this.game = game;
    this._t = 0;
    this._forced = null;
    this._preview = null;
    this._bloodForce = null;
    this._bloodOwn = false;
    this._cur = { fog: 1, wind: 2.5, precip: 0, snow: 0, mist: 0, rain: 0, gust: 0, dim: 0 };
    this._tgt = { ...this._cur };
    this._tintK = 0;
    this._tintCol = new THREE.Color('#77736c');
    this._extra = new THREE.Color();
    this._wroteExtra = false;
    this._fogBase = Number.isFinite(game.sky?.fogMul) ? game.sky.fogMul : 2.8;
    this._lastFogWritten = null;
    this._gustT = 3;
    this._gustAge = 99;
    this._gustDur = 0;
    this._gustAmp = 0;
    this._gustSwing = 0;
    this._dayCache = { day: null, seed: null, regions: [] };
    this._prevType = 'clear';
    this._hold = null;
    this._region = 0;
    this._build(game);
    game.events.on('game:play', () => this._snap());
    game.events.on('game:loaded', () => this._snap());
    // 첫 숙성 장면(A7): 비가 그친다. 컷신이 set('clear')도 부르므로 둘 다 받아도 한 번의 유지로 끝난다.
    game.events.on('weather:clear', (e) => this.set('clear', e?.hours));
    game.events.on('game:new', () => { this._hold = null; this._forced = null; });
  },

  _build(game) {
    const U = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: v }]));
    this.precipU = U({ uCam: new THREE.Vector3(), uBox: new THREE.Vector3(36, 26, 36), uVel: new THREE.Vector3(0, -14, 0), uTime: 0, uIntensity: 0, uSnow: 0, uLen: 0.9, uWidth: 0.022, uAlpha: 0.5, uColor: COL_ASH_RAIN.clone() });
    this.precip = new THREE.Mesh(quadGeo(PRECIP_N, 7171), new THREE.ShaderMaterial({ uniforms: this.precipU, vertexShader: PRECIP_VERT, fragmentShader: PRECIP_FRAG, transparent: true, depthWrite: false }));
    this.mistU = U({ uCam: new THREE.Vector3(), uBox: new THREE.Vector3(90, 6, 90), uDrift: new THREE.Vector3(0.6, 0, 0.2), uTime: 0, uGround: 0, uColor: new THREE.Color('#8f9696'), uAlpha: 0 });
    this.mist = new THREE.Mesh(quadGeo(MIST_N, 9191, 0, -0.5), new THREE.ShaderMaterial({ uniforms: this.mistU, vertexShader: MIST_VERT, fragmentShader: MIST_FRAG, transparent: true, depthWrite: false }));
    this.streakU = U({ uCam: new THREE.Vector3(), uBox: new THREE.Vector3(60, 22, 60), uDir: new THREE.Vector3(1, 0, 0), uSpeed: 14, uTime: 0, uIntensity: 0, uColor: COL_STREAK.clone(), uAlpha: 0.22 });
    this.streaks = new THREE.Mesh(quadGeo(STREAK_N, 5151), new THREE.ShaderMaterial({ uniforms: this.streakU, vertexShader: STREAK_VERT, fragmentShader: STREAK_FRAG, transparent: true, depthWrite: false }));
    for (const [m, ro] of [[this.precip, 8], [this.mist, 6], [this.streaks, 7]]) {
      m.frustumCulled = false; m.renderOrder = ro; m.visible = false; m.matrixAutoUpdate = false;
      game.scene.add(m);
    }
  },

  _snap() { this._snapNext = true; },

  // ------------------------------------------------------------ public helpers
  // Not `name(type)`: a method called `name` replaces the `name: 'weather'` field above, and game.addSystem then
  // registers the system under the function's source text instead of game.sys.weather.
  typeName(type) { return WEATHER_NAMES[normType(type)] || WEATHER_NAMES.clear; },
  drawDay(day) { return drawDay(this.game?.state?.seed, day ?? this.game?.sky?.day ?? 1); },
  forecast(day) {
    const d = this.drawDay(day);
    return d.regions.map((blocks, r) => ({ region: r, name: REGIONS[r]?.name, blocks: blocks.map((b) => b.type) }));
  },
  /** 개발·컷신용: 날씨를 고정한다. null이면 해제. */
  force(type) { this._forced = type ? normType(type) : null; this._hold = null; },
  /**
   * 이야기용: 지금 날씨를 type으로 바꾸고 holdHours(게임 시간, 기본 6) 동안 유지한 뒤 지역 날씨로 돌아간다.
   * set(null)이면 즉시 해제. force()와 달리 저절로 풀린다.
   */
  set(type, holdHours = 6) {
    if (!type) { this._hold = null; return; }
    const sky = this.game?.sky;
    const nowH = (sky?.day ?? 1) * 24 + (sky?.hours ?? 12);
    this._hold = { type: normType(type), until: nowH + Math.max(0.1, Number.isFinite(holdHours) ? holdHours : 6) };
  },
  /** 사진 보기용: 즉시 적용(부드러운 전환 없음). null이면 해제. */
  preview(type) { this._preview = type ? normType(type) : null; if (type) this._snapNext = true; },
  /** 컷신용 핏빛 달 강제: true/false/null. sky가 있으면 sky.bloodForced로 넘긴다. */
  setBloodMoon(v) {
    const sky = this.game?.sky;
    if (sky && 'bloodForced' in sky) sky.bloodForced = v == null ? null : !!v;
    else this._bloodForce = v == null ? null : !!v;
  },
  /** 핏빛 달 밤 보정 (GDD §3.3): 거둠이 2배, 진액 ×1.5 */
  bloodMoonMods() { return this.bloodMoon ? { reaperMul: 2, essenceMul: 1.5 } : { reaperMul: 1, essenceMul: 1 }; },

  _regionNow(seed, day, hours, r) {
    const dc = this._dayCache;
    if (dc.day !== day || dc.seed !== seed) { dc.day = day; dc.seed = seed; dc.regions = []; }
    let blocks = dc.regions[r];
    if (!blocks) blocks = dc.regions[r] = regionDay(seed, day, r);
    return blocks[Math.max(0, Math.min(BLOCKS - 1, Math.floor(hours / BLOCK_HOURS)))];
  },

  // ------------------------------------------------------------ frame
  update(dt, game) {
    if (game.mode === 'loading' || !this.precip) return;
    const sky = game.sky, cam = game.camera;
    if (!sky || !cam) return;
    const title = game.mode === 'title';
    const focus = title || !game.player ? cam.position : game.player.pos;
    const interior = !!(game.physics?.interior || game.interior);
    this._t += dt;
    const day = sky.day ?? 1, hours = ((sky.hours ?? 12) % 24 + 24) % 24;
    const seed = game.state?.seed || 'MORAUN-0047';
    const clock = game.state?.ledger?.clock ?? 0;
    this._bloodOwn = bloodMoonAt(day, hours, clock);

    // ---- 목표값: 지역 가중치로 섞기
    const T = this._tgt;
    for (const k of NUM_KEYS) T[k] = 0;
    let tintW = 0;
    _tint.setRGB(0, 0, 0);
    let rid = 0;
    try { rid = regionAt(focus.x, focus.z); } catch (_) { rid = 0; }
    if (this._hold && day * 24 + hours >= this._hold.until) this._hold = null;
    const fixed = this._preview || this._forced || this._hold?.type || null;
    let type;
    if (interior) {
      type = 'still';
      Object.assign(T, WEATHER_PARAMS.still, { precip: 0, mist: 0, fog: 1, wind: 0, dim: 0 });
    } else if (fixed) {
      type = fixed;
      const P = WEATHER_PARAMS[fixed];
      for (const k of NUM_KEYS) T[k] = P[k];
      if (TINTS[fixed]) { _tint.copy(TINTS[fixed]); tintW = 1; }
    } else {
      let w;
      try { w = regionWeights(focus.x, focus.z); } catch (_) { w = [1, 0, 0, 0, 0, 0]; }
      let wsum = 0;
      const C = WEATHER_PARAMS.clear;
      for (let r = 0; r < w.length && r < REGIONS.length; r++) {
        const wr = w[r];
        if (!(wr > 0.02)) continue;
        const rw = this._regionNow(seed, day, hours, r);
        const P = WEATHER_PARAMS[rw.type] || C;
        for (const k of NUM_KEYS) T[k] += (C[k] + (P[k] - C[k]) * rw.k) * wr;
        if (TINTS[rw.type]) { _c.copy(TINTS[rw.type]); _tint.r += _c.r * wr * rw.k; _tint.g += _c.g * wr * rw.k; _tint.b += _c.b * wr * rw.k; tintW += wr * rw.k; }
        wsum += wr;
      }
      if (wsum > 0) for (const k of NUM_KEYS) T[k] /= wsum;
      else for (const k of NUM_KEYS) T[k] = C[k];
      if (tintW > 0) { _tint.r /= tintW; _tint.g /= tintW; _tint.b /= tintW; tintW = Math.min(1, tintW / Math.max(1e-3, wsum)); }
      const here = this._regionNow(seed, day, hours, rid);
      type = here.k > 0.3 ? here.type : 'clear';
    }

    // ---- 부드럽게 (게임 시간 ~8초)
    const snap = this._snapNext || this._preview;
    this._snapNext = false;
    const a = snap ? 1 : Math.min(1, dt / 8);
    const S = this._cur;
    for (const k of NUM_KEYS) S[k] += (T[k] - S[k]) * a;
    this._tintK += (tintW - this._tintK) * a;
    if (tintW > 0) this._tintCol.lerp(_tint, snap ? 1 : Math.min(1, dt / 4));

    // ---- 공개 상태와 이벤트
    if (type !== this.current) {
      const prev = this.current;
      this.current = type;
      this.dayType = type;
      this._region = rid;
      game.events.emit('weather', { current: type, prev, day, region: rid, name: WEATHER_NAMES[type] });
    }
    this.rain = S.rain;
    this.raining = S.rain > 0.3;
    this.snowing = S.precip > 0.2 && S.snow > 0.5;
    this.fogK = Math.max(0, Math.min(1, (S.fog - 1) / 1.4));

    // ---- 바람과 돌풍
    if (this._angDay !== day || this._angSeed !== seed) {
      this._angDay = day; this._angSeed = seed;
      this._baseAng = mulberry32(hashString(`${seed}#wind#${day}`))() * Math.PI * 2;
    }
    const ang = this._baseAng + Math.sin(this._t * 0.013) * 0.6 + this._gustSwing;
    this.windDir.set(Math.cos(ang), 0, Math.sin(ang));
    let gustNow = 0;
    if (S.gust > 0.05 && !interior) {
      this._gustT -= dt;
      if (this._gustT <= 0) {
        this._gustDur = 1.5 + Math.random() * 1.5;
        this._gustAmp = S.gust * (8 + Math.random() * 6);
        this._gustAge = 0;
        this._gustSwing = (Math.random() - 0.5) * 0.9;
        this._gustT = 4 + Math.random() * 5 + this._gustDur;
        game.events.emit('weather:gust', { strength: this._gustAmp, dir: this.windDir.clone(), duration: this._gustDur });
        if (!title) game.audio?.sfx?.('gust', { volume: Math.min(1, 0.4 + this._gustAmp / 14), pan: (Math.random() - 0.5) * 1.2 });
      }
    }
    if (this._gustAge < this._gustDur) {
      this._gustAge += dt;
      const k = Math.min(1, this._gustAge / Math.max(0.01, this._gustDur));
      gustNow = this._gustAmp * Math.sin(Math.PI * k);
    } else this._gustSwing *= Math.max(0, 1 - dt * 0.3);
    this.gust = Math.max(0, Math.min(1, gustNow / 14));
    this.windSpeed = interior ? 0 : S.wind + gustNow;
    const gw = game.physics?.globalWind;
    if (gw) gw.set(this.windDir.x * this.windSpeed, 0, this.windDir.z * this.windSpeed);

    // ---- 하늘: 안개 밀도, 감광, 색조
    if (!interior) this._writeFog(sky, S.fog);
    if ('dim' in sky) sky.dim = interior ? 0 : S.dim;
    this._writeTint(sky, interior);

    // ---- 소리
    if (!title) game.audio?.setRain?.(interior ? 0 : S.rain);

    // ---- 입자
    this._particles(game, cam, focus, interior, S);
  },

  _writeFog(sky, k) {
    if ('weatherFogMul' in sky) { sky.weatherFogMul = k; return; }
    // 옛 sky: fogMul을 기준값에 상대로. 컷신 등이 fogMul을 바꾸면 그 값을 존중하고 손대지 않는다.
    if (this._lastFogWritten != null && Math.abs(sky.fogMul - this._lastFogWritten) > 1e-6) {
      if (Math.abs(sky.fogMul - this._fogBase) > 1e-6) return;
    }
    const v = this._fogBase >= 2 ? this._fogBase * k : this._fogBase / k;
    sky.fogMul = v;
    this._lastFogWritten = v;
  },

  _writeTint(sky, interior) {
    const blood = sky._bloodColor;
    const cur = sky.extraFogColor;
    const mine = cur === this._extra || cur == null;
    if (!mine) { this._wroteExtra = false; return; } // 컷신·핏빛 달이 쓰는 중
    if (interior || this.bloodMoon || this._tintK < 0.03) {
      if (cur === this._extra) sky.extraFogColor = this.bloodMoon && blood ? blood : null;
      this._wroteExtra = false;
      return;
    }
    // sky는 extraFogColor 쪽으로 0.5 섞는다 → 기준 안개색에서 날씨 색조까지 세기만큼 당긴다
    const base = sky.colors?.fog || this._tintCol;
    this._extra.copy(base).lerp(this._tintCol, Math.min(1, this._tintK * 1.6));
    sky.extraFogColor = this._extra;
    this._wroteExtra = true;
  },

  _particles(game, cam, focus, interior, S) {
    const cp = cam.position;
    const t = this._t;
    const bloodK = this.bloodMoon ? 1 : 0;
    // 내리는 것: 재비(줄기) / 재눈(송이) / 정적(재 티끌)
    const pr = this.precipU;
    const intensity = interior ? 0 : S.precip;
    this.precip.visible = intensity > 0.01;
    if (this.precip.visible) {
      pr.uCam.value.copy(cp);
      pr.uTime.value = t;
      pr.uIntensity.value = intensity;
      pr.uSnow.value = S.snow;
      const still = this.current === 'still' ? 1 : 0;
      const fall = S.snow > 0.5 ? (still ? 0.25 : 1.5) : 12;
      pr.uVel.value.set(this.windDir.x * this.windSpeed * (S.snow > 0.5 ? 0.35 : 0.45), -fall, this.windDir.z * this.windSpeed * (S.snow > 0.5 ? 0.35 : 0.45));
      pr.uLen.value = 0.85;
      pr.uWidth.value = S.snow > 0.5 ? (still ? 0.05 : 0.075) : 0.02;
      pr.uAlpha.value = S.snow > 0.5 ? 0.6 : 0.42;
      const col = pr.uColor.value;
      if (still) col.copy(COL_STILL); else col.copy(COL_ASH_RAIN).lerp(COL_ASH_SNOW, S.snow);
      if (bloodK) col.lerp(COL_BLOOD, 0.45);
      const night = game.sky?.nightness ?? (game.sky?.isNight ? 1 : 0);
      col.multiplyScalar(1 - 0.55 * night);
    }
    // 낮게 깔린 안개 덩어리
    const mu = this.mistU;
    const mist = interior ? 0 : S.mist;
    this.mist.visible = mist > 0.02;
    if (this.mist.visible) {
      mu.uCam.value.copy(cp);
      mu.uTime.value = t;
      mu.uGround.value = focus.y;
      mu.uDrift.value.set(this.windDir.x * (0.4 + this.windSpeed * 0.3), 0, this.windDir.z * (0.4 + this.windSpeed * 0.3));
      const fogCol = game.scene?.fog?.color;
      if (fogCol) mu.uColor.value.copy(fogCol);
      mu.uAlpha.value = 0.16 * mist;
    }
    // 돌풍 바람 결
    const su = this.streakU;
    const streak = interior ? 0 : Math.max(S.gust * 0.25, this.gust);
    this.streaks.visible = streak > 0.02;
    if (this.streaks.visible) {
      su.uCam.value.copy(cp);
      su.uTime.value = t;
      su.uDir.value.copy(this.windDir);
      su.uSpeed.value = 8 + this.windSpeed * 1.4;
      su.uIntensity.value = Math.min(1, streak);
      const night = game.sky?.nightness ?? 0;
      su.uAlpha.value = 0.22 * (1 - 0.6 * night);
    }
  },
};
