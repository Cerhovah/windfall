// Sky dome, low sun / moon, lights, fog and the day/night clock (GDD 3.3).
// - A day lasts 24 real minutes; night is 40 % of it (19:00–04:36). The sun never climbs above 35°,
//   so shadows stay long and rim light stays low.
// - Fog: `fogMul` is a density multiplier (default 2.8 ≈ three times Tailwind Post; higher = thicker).
//   Daytime sight ≈ 160–175 m, night 25 m with the lantern off and 60 m with it on (`sky.lantern`).
//   Region fog (data/regions.js fogMul, 젖은 성소 숲 ×1.6) and `weatherFogMul` multiply in.
// - 핏빛 달: every 3rd night (every 2nd while the crop clock ≥ 6) sets `bloodMoon`, `extraFogColor = #3a1414`
//   and emits `sky:bloodMoon {on, day}` when bound to a game (bindGame).
// - setTime(h, {reverse:true, duration, turns}) spins the clock backwards (되감김 effect).
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise.js';
import { regionWeights } from './heightfield.js';
import { REGIONS } from '../data/regions.js';
import { charLight, landLight, openGrade } from './restore.js';

export const DAY_MINUTES = 24;
export const DAWN = 4.6; // 04:36
export const DUSK = 19.0; // 19:00
export const SUN_MAX_ELEV = 35 * Math.PI / 180;
export const BLOOD_FOG = '#3a1414';
// Open world only (state.mode 'open'; the story and the title screen keep the values above):
export const OPEN_GRAY = 0.45; // the dome, the day fog tint and the day view treat the ash haze as at most this grey (sky.gray itself is untouched)
export const BOSS_FIGHT_SIGHT = 60; // m: a night boss fight can be read from this far without the lantern, whatever the fog

/** Pure: is the night that starts on `day` a blood-moon night? (GDD 3.3) */
export function isBloodMoonNight(day, clock = 0, everyOverride = 0) {
  const every = everyOverride >= 1 ? Math.round(everyOverride) : clock >= 6 ? 2 : 3;
  return day > 0 && day % every === 0;
}
/** Pure: night check for an hour (19:00–04:36). */
export function isNightHour(h) { return h >= DUSK || h < DAWN; }
/** Pure: the day a given moment's night belongs to (after midnight it is still the previous day's night). */
export function nightDay(hours, day) { return hours < DAWN ? day - 1 : day; }

/** Pure: sun direction for an hour (x east, z south, y up). Writes into out {x,y,z}. */
export function sunDirection(h, out = { x: 0, y: 0, z: 0 }) {
  let a, el;
  if (h >= DAWN && h < DUSK) {
    const t = (h - DAWN) / (DUSK - DAWN);
    a = Math.PI * t; el = Math.sin(Math.PI * t) * SUN_MAX_ELEV;
  } else {
    const hn = h >= DUSK ? h - DUSK : h + 24 - DUSK;
    const t = hn / (24 - (DUSK - DAWN));
    a = Math.PI * (1 + t); el = -Math.sin(Math.PI * t) * 0.55;
  }
  const c = Math.cos(el);
  out.x = Math.cos(a) * c; out.y = Math.sin(el); out.z = Math.sin(a) * c * 0.85 + 0.15 * c;
  const l = Math.hypot(out.x, out.y, out.z);
  out.x /= l; out.y /= l; out.z /= l;
  return out;
}

// Key colors over the day (hour -> colors). Desaturated ash/earth sky; dusk is rust, never candy orange.
const KEYS = [
  { h: 0, top: '#07080c', bottom: '#12141a', fog: '#111318', sun: '#8a9cc4', sunI: 0.3, hemi: 0.24 },
  { h: 4.0, top: '#090a0f', bottom: '#16181f', fog: '#14161b', sun: '#8a9cc4', sunI: 0.3, hemi: 0.24 },
  { h: 4.6, top: '#22252d', bottom: '#4e4642', fog: '#45403c', sun: '#a07a62', sunI: 0.32, hemi: 0.28 },
  { h: 6.0, top: '#4d535c', bottom: '#8f8a82', fog: '#827e77', sun: '#cdbca4', sunI: 0.7, hemi: 0.42 },
  { h: 11.8, top: '#626a74', bottom: '#a9a69e', fog: '#9a978d', sun: '#e3dacb', sunI: 0.85, hemi: 0.52 },
  { h: 16.0, top: '#5c636c', bottom: '#a29c91', fog: '#938d83', sun: '#ddcab0', sunI: 0.8, hemi: 0.48 },
  { h: 17.8, top: '#46434d', bottom: '#7e5a4c', fog: '#6a5850', sun: '#b67456', sunI: 0.55, hemi: 0.36 },
  { h: 19.0, top: '#1d1e26', bottom: '#382c2c', fog: '#2a2628', sun: '#5a6478', sunI: 0.2, hemi: 0.24 },
  { h: 20.2, top: '#0a0b10', bottom: '#15171e', fog: '#13151a', sun: '#8a9cc4', sunI: 0.3, hemi: 0.24 },
  { h: 24, top: '#07080c', bottom: '#12141a', fog: '#111318', sun: '#8a9cc4', sunI: 0.3, hemi: 0.24 },
];
const KC = KEYS.map((k) => ({ ...k, top: new THREE.Color(k.top), bottom: new THREE.Color(k.bottom), fog: new THREE.Color(k.fog), sun: new THREE.Color(k.sun) }));

function sampleKeys(hour, out) {
  let a = KC[0], b = KC[1];
  for (let i = 0; i < KC.length - 1; i++) if (hour >= KC[i].h && hour <= KC[i + 1].h) { a = KC[i]; b = KC[i + 1]; break; }
  const t = (hour - a.h) / Math.max(1e-3, b.h - a.h);
  out.top.copy(a.top).lerp(b.top, t); out.bottom.copy(a.bottom).lerp(b.bottom, t); out.fog.copy(a.fog).lerp(b.fog, t);
  out.sun.copy(a.sun).lerp(b.sun, t); out.sunI = lerp(a.sunI, b.sunI, t); out.hemi = lerp(a.hemi, b.hemi, t);
  return out;
}

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(position, 1.0)).xyz, 1.0);
  gl_Position = p.xyww;
}`;
const SKY_FRAG = `
uniform vec3 uTop; uniform vec3 uBottom; uniform vec3 uSunDir; uniform vec3 uSunColor;
uniform float uNight; uniform float uTime; uniform float uGray; uniform float uBlood;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = mix(uBottom, uTop, pow(smoothstep(0.45, 1.0, h), 0.8));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 1400.0) * 1.6 + pow(sd, 10.0) * 0.12) * (1.0 - uNight * 0.85);
  // moon opposite the sun; on a blood-moon night it is red and stains the low sky
  vec3 moonC = mix(vec3(0.62, 0.66, 0.74), vec3(0.62, 0.16, 0.12), uBlood);
  float md = max(dot(d, -uSunDir), 0.0);
  col += moonC * (smoothstep(0.9992, 0.9995, md) * 1.1 + pow(md, 24.0) * (0.05 + 0.12 * uBlood)) * uNight;
  col = mix(col, col + vec3(0.09, 0.012, 0.01) * (1.0 - h) * 2.0, uBlood * uNight);
  // few, faint stars through the ash haze
  if (uNight > 0.01 && d.y > 0.0) {
    vec3 sp = floor(d * 300.0);
    float s = hash(sp);
    float tw = 0.6 + 0.4 * sin(uTime * 1.3 + s * 40.0);
    col += vec3(step(0.9988, s) * tw * uNight * 0.45 * smoothstep(0.05, 0.4, d.y)) * (1.0 - uBlood * 0.7);
  }
  float lum = dot(col, vec3(0.299,0.587,0.114));
  col = mix(col, vec3(lum) * vec3(0.96, 0.97, 1.0), uGray * 0.35);
  gl_FragColor = vec4(col, 1.0);
  // same output path as the fogged scene (tone mapping + sRGB): without it the sky is far darker than the fog
  // and distant hills float brighter than the sky behind them.
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// One draw call for every cloud: camera-facing quads expanded in the vertex shader.
const CLOUD_VERT = `
attribute vec3 aCenter; attribute vec2 aCorner; attribute vec2 aSize; attribute float aShade;
uniform vec2 uOffset;
varying vec2 vUv; varying float vShade; varying float vDist;
void main() {
  vec3 c = aCenter;
  c.xz = mod(c.xz + uOffset + 1600.0, 3200.0) - 1600.0;
  vec4 mv = modelViewMatrix * vec4(c, 1.0);
  mv.xy += aCorner * aSize;
  vUv = aCorner + 0.5;
  vShade = aShade;
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const CLOUD_FRAG = `
uniform sampler2D uTex; uniform vec3 uColor; uniform vec3 uFar; uniform float uOpacity;
varying vec2 vUv; varying float vShade; varying float vDist;
void main() {
  float a = texture2D(uTex, vUv).a * uOpacity;
  if (a < 0.01) discard;
  vec3 c = mix(uColor * vShade, uFar, smoothstep(500.0, 2600.0, vDist));
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const _tmpC = new THREE.Color();
const _sd = { x: 0, y: 0, z: 0 };

const LIGHT_GAIN = Math.PI; // 조명 보정
const DAY_VIEW = 430;        // 낮 기본 가시거리(m). 밤과 숲은 따로 짙다
const EXPOSURE = 0.92;       // 노출(ACES). 그대로 둔다(GDD 3.3)
// 반구광 색: 해를 등진 면이 검게 죽지 않도록 하늘·땅 반사를 밝게 잡는다(세기 상수는 그대로).
const HEMI_DAY = ['#b9c0c9', '#8f887b'], HEMI_NIGHT = ['#7f8cab', '#474a58'];
// 인물 보조광(restore.js patchCharacter): 낮 / 밤 / 등불
const CHAR_FILL = [0.30, 0.13, 0.20];
const CHAR_FILL_FIGHT = 0.32; // night fill during an active boss fight (day is 0.30)
const OPEN_NIGHT_CUT = 0.5; // share of the open-world dark lift that is dropped at night (night stays darker than day)
const OPEN_NIGHT_HEMI = 0.7; // the same for the extra sky light (the forest and the rim keep a little, they are the darkest places)
const BOSS_FILL_NIGHT = 0.22; // open world: a dormant boss at night (other characters 0.13)
// open world, after-fog outline of a boss at night (restore.js charLight.uBossRim, display-space colour): dormant, fighting,
// and the extra per fog brightness while fighting (weather mist makes the night fog paler than a lit body: the outline must win)
const BOSS_RIM_C = new THREE.Color().setRGB(0.62, 0.74, 1.0), BOSS_RIM_K = [0.15, 0.1, 0.85];
const BOSS_CLEAR = 0.8; // open world: share of the fog taken off a boss body during a night fight (restore.js uBossClear)
// 건물·유적 보조광(restore.js patchLandmark): 낮 / 밤. 밤에는 자기 색의 일부를 스스로 내고 달빛 색을 조금 얹어 검은 실루엣이 되지 않게 한다.
const LAND_FILL = [0.06, 0.34], LAND_LIFT = new THREE.Color(0.0045, 0.0055, 0.0085);
// 실내(깊은목): 시각과 상관없이 같은 조명. 해는 위에서 비추는 약한 찬 빛으로만 쓴다(인물 그림자가 바닥에 붙는다).
const INTERIOR = { sun: 0.2, sunColor: new THREE.Color('#9aa3bd'), fill: 0.34, rim: new THREE.Color('#aab4d6'), rimLamp: new THREE.Color('#ffb070'), rimK: 0.3 };
const RIM_DAY = new THREE.Color('#d9d2c0'), RIM_NIGHT = new THREE.Color('#7f93c9'), RIM_LAMP = new THREE.Color('#ffb070');
export class Sky {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    if (renderer) renderer.toneMappingExposure = EXPOSURE;
    this.hours = 8; // 0..24
    this.day = 1;
    this.secondsPerHour = (DAY_MINUTES * 60) / 24; // 60 s: 24 min per day
    this.paused = false;
    this.gray = 0.7; // desaturation from the ember mask near the player (game.js)
    this.fogMul = 2.8; // density multiplier (higher = thicker)
    this.weatherFogMul = 1; // weather's own density multiplier
    this.extraFogColor = null; // THREE.Color tint (weather, cutscenes, blood moon)
    this.fogTint = new THREE.Color('#77736c');
    this.lantern = false; // player lantern: night sight 25 m → 60 m
    this.dim = 0; // 0..1 extra dimming of the direct light (weather)
    this.cropClock = 0; // 작황 시계 (pushed by the nature system or read from the bound game)
    this.bloodMoon = false;
    this.bloodForced = null; // dev/cutscene override: true/false/null
    this.game = null;
    this._bloodColor = new THREE.Color(BLOOD_FOG);
    this._spin = null;
    this._interior = false;
    this._look = { hemi: 0, land: 0 }; // open-world day light on top of the key colours (_openLook)

    this.uniforms = {
      uTop: { value: new THREE.Color() }, uBottom: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() },
      uNight: { value: 0 }, uTime: { value: 0 }, uGray: { value: 0 }, uBlood: { value: 0 },
    };
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(4000, 32, 16),
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false }),
    );
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    dome.name = 'sky.dome';
    this.dome = dome;
    scene.add(dome);

    this.hemi = new THREE.HemisphereLight(0x7d8590, 0x2b2622, 0.5);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 0.85);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 700; // 120 m box (GDD 25)
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun);
    scene.add(this.sun.target);

    scene.fog = new THREE.Fog(0x9a978d, 18, 175);
    this.fogNear = 18; // last computed (read-only for others)
    this.fogFar = 175;
    this.sunDir = new THREE.Vector3();
    this.colors = { top: new THREE.Color(), bottom: new THREE.Color(), fog: new THREE.Color(), sun: new THREE.Color(), sunI: 0.85, hemi: 0.5 };
    sampleKeys(8, this.colors);
    this._hemiSky = new THREE.Color(HEMI_DAY[0]);
    this._hemiGround = new THREE.Color(HEMI_DAY[1]);
    this._hemiSkyN = new THREE.Color(HEMI_NIGHT[0]);
    this._hemiGroundN = new THREE.Color(HEMI_NIGHT[1]);
    this._regionFog = new THREE.Color();
    this._fogC = new THREE.Color();

    this._buildClouds();
  }

  _buildClouds() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    for (let i = 0; i < 22; i++) {
      const x = 20 + Math.random() * 88, y = 52 + Math.random() * 24, r = 14 + Math.random() * 22;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, 'rgba(255,255,255,0.85)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const n = 90;
    const center = new Float32Array(n * 4 * 3), corner = new Float32Array(n * 4 * 2), size = new Float32Array(n * 4 * 2), shade = new Float32Array(n * 4);
    const index = [];
    const C = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = 150 + Math.random() * 1400;
      const cx = Math.cos(a) * r, cy = 360 + Math.random() * 240, cz = Math.sin(a) * r;
      const s = 160 + Math.random() * 220;
      const sh = 0.75 + Math.random() * 0.35;
      for (let k = 0; k < 4; k++) {
        const v = i * 4 + k;
        center.set([cx, cy, cz], v * 3);
        corner.set(C[k], v * 2);
        size.set([s * 2.4, s * 0.8], v * 2); // stretched, stratus-like
        shade[v] = sh;
      }
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(center.slice(), 3));
    geo.setAttribute('aCenter', new THREE.BufferAttribute(center, 3));
    geo.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 2));
    geo.setAttribute('aShade', new THREE.BufferAttribute(shade, 1));
    geo.setIndex(index);
    this.cloudU = {
      uTex: { value: tex }, uColor: { value: new THREE.Color('#6f7378') }, uFar: { value: new THREE.Color() },
      uOpacity: { value: 0.7 }, uOffset: { value: new THREE.Vector2() },
    };
    // `cloudMat` keeps the old name: weather.js lerps cloudMat.color / opacity
    this.cloudMat = new THREE.ShaderMaterial({ uniforms: this.cloudU, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false, fog: false });
    Object.defineProperty(this.cloudMat, 'color', { get: () => this.cloudU.uColor.value, configurable: true });
    Object.defineProperty(this.cloudMat, 'opacity', { get: () => this.cloudU.uOpacity.value, set: (v) => { this.cloudU.uOpacity.value = v; }, configurable: true });
    this.clouds = new THREE.Mesh(geo, this.cloudMat);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -5;
    this.clouds.name = 'sky.clouds';
    this.scene.add(this.clouds);
  }

  /** Lets the sky read the crop clock, the lantern and interior state, and emit blood-moon events. */
  bindGame(game) { this.game = game; }

  get isNight() { return isNightHour(this.hours); }
  get isDusk() { return this.hours >= 17.3 && this.hours < DUSK + 0.6; }
  /** 0 noon … 1 deep night (smooth). */
  get nightness() { return this.uniforms.uNight.value; }
  /** True while the clock is spinning from setTime(h, {reverse|duration}). */
  get spinning() { return !!this._spin; }

  /**
   * Set the clock. setTime(h) jumps. setTime(h, {reverse:true, duration=1.6, turns=1}) spins the clock
   * backwards to h (되감김); {duration} without reverse spins forward. opts.day sets the day when done.
   */
  setTime(h, opts = null) {
    const target = ((h % 24) + 24) % 24;
    if (!opts || (!opts.reverse && !opts.duration)) {
      this.hours = target; this._spin = null;
      if (opts && opts.day !== undefined) this.day = opts.day;
      return;
    }
    const dir = opts.reverse ? -1 : 1;
    let delta = dir > 0 ? (target - this.hours + 24) % 24 : -((this.hours - target + 24) % 24);
    delta += dir * 24 * Math.max(0, opts.turns ?? (opts.reverse ? 1 : 0));
    this._spin = { from: this.hours, delta, t: 0, dur: Math.max(0.05, opts.duration ?? 1.6), day: opts.day, dir, onDone: opts.onDone || null };
  }

  _clock() {
    const g = this.game;
    const r = g?.sys?.regression?.clock;
    if (Number.isFinite(r)) return r;
    const v = g?.state?.ledger?.clock;
    return Number.isFinite(v) ? v : this.cropClock;
  }

  /** Blood-moon period from the regression system (GDD 3.3), 0 = use the clock rule. */
  _bloodEvery() {
    try { const n = this.game?.sys?.regression?.bloodMoonEvery?.(); return Number.isFinite(n) ? n : 0; } catch (_) { return 0; }
  }

  _updateBlood() {
    const night = this.isNight;
    const want = this.bloodForced !== null ? !!this.bloodForced && night : night && isBloodMoonNight(nightDay(this.hours, this.day), this._clock(), this._bloodEvery());
    if (want === this.bloodMoon) return;
    this.bloodMoon = want;
    if (want) { if (!this.extraFogColor) this.extraFogColor = this._bloodColor; } else if (this.extraFogColor === this._bloodColor) this.extraFogColor = null;
    this.game?.events?.emit?.('sky:bloodMoon', { on: want, day: nightDay(this.hours, this.day) });
  }

  /**
   * Open-world look (data/regions.js openLook), blended by the region weights around the focus: albedo grade uniforms
   * (restore.js openGrade) and the extra day light in this._look. All zero when `on` is false.
   */
  _openLook(on, w, night) {
    const L = this._look, g = openGrade.uGrade.value;
    L.hemi = 0; L.land = 0;
    let r = 0, gg = 0, b = 0, sat = 0, lift = 0;
    if (on) for (let k = 0; k < w.length; k++) {
      const o = REGIONS[k].openLook, wk = w[k];
      if (!o || wk < 0.005) continue;
      r += (o.tint[0] - 1) * wk; gg += (o.tint[1] - 1) * wk; b += (o.tint[2] - 1) * wk;
      sat += o.sat * wk; lift += o.lift * wk; L.hemi += o.hemi * wk; L.land += o.land * wk;
    }
    g.set(r, gg, b, sat);
    openGrade.uGradeLift.value = lift * (1 - OPEN_NIGHT_CUT * night);
    L.hemi *= 1 - OPEN_NIGHT_HEMI * night; L.land *= 1 - night;
  }

  /** Hide sky meshes while inside an interior (깊은목 floors). Lights stay for the interior. */
  setInterior(on) {
    this._interior = !!on;
    this.dome.visible = !on;
    this.clouds.visible = !on;
  }

  update(dt, camera, focus, windDir) {
    if (this._spin) {
      const S = this._spin;
      S.t += Math.max(dt, 1 / 240);
      const k = Math.min(1, S.t / S.dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.hours = (((S.from + S.delta * e) % 24) + 24) % 24;
      if (k >= 1) {
        this._spin = null;
        if (S.day !== undefined) this.day = S.day;
        if (S.onDone) try { S.onDone(); } catch (_) { /* ignore */ }
      }
    } else if (!this.paused) {
      this.hours += dt / this.secondsPerHour;
      if (this.hours >= 24) { this.hours -= 24; this.day++; }
    }
    const h = this.hours;
    const c = sampleKeys(h, this.colors);
    sunDirection(h, _sd);
    this.sunDir.set(_sd.x, _sd.y, _sd.z);
    const night = clamp(1 - smoothstep(-0.1, 0.12, this.sunDir.y), 0, 1);
    this._updateBlood();
    const blood = this.bloodMoon ? 1 : 0;

    // region fog color + density at the focus (region blending matches the terrain)
    const open = this.game?.state?.mode === 'open' && this.game.mode !== 'title';
    const gray = open ? Math.min(this.gray, OPEN_GRAY) : this.gray;
    const w = regionWeights(focus.x, focus.z);
    this._regionFog.setRGB(0, 0, 0);
    let rMul = 0;
    for (let k = 0; k < w.length; k++) {
      if (w[k] < 0.005) continue;
      _tmpC.set(REGIONS[k].fog);
      this._regionFog.r += _tmpC.r * w[k]; this._regionFog.g += _tmpC.g * w[k]; this._regionFog.b += _tmpC.b * w[k];
      rMul += (REGIONS[k].fogMul || 1) * w[k];
    }
    const daylight = 1 - night;
    const inside = this._interior || !!this.game?.interior;
    this._openLook(open && !inside, w, night); // 자유 탐험 밝기·색 보정(이야기·제목·실내에서는 0)
    const fogC = this._fogC.copy(c.fog).lerp(this._regionFog, 0.55 * daylight).lerp(this.fogTint, lerp(gray, this.gray, night) * 0.15 * (0.2 + 0.8 * daylight));
    if (this.extraFogColor) fogC.lerp(this.extraFogColor, this.extraFogColor === this._bloodColor ? 0.55 : 0.5);

    // 밤에는 먼 산이 안개 색으로 녹는다. 하늘 위쪽이 그보다 어두우면 산이 하늘보다 밝게 뜨므로 하늘을 안개 색 쪽으로 맞춘다.
    this.uniforms.uTop.value.copy(c.top).lerp(fogC, 0.6 * night);
    this.uniforms.uBottom.value.copy(fogC); // horizon melts into the fog
    this.uniforms.uSunDir.value.copy(this.sunDir);
    this.uniforms.uSunColor.value.copy(c.sun);
    this.uniforms.uNight.value = night;
    this.uniforms.uTime.value += dt;
    this.uniforms.uGray.value = gray;
    this.uniforms.uBlood.value += (blood - this.uniforms.uBlood.value) * Math.min(1, dt * 0.6);
    this.dome.position.copy(camera.position);

    this.sun.color.copy(c.sun);
    if (night > 0.5) this.sun.color.lerp(_tmpC.set('#8a9cc4'), 0.6);
    // three r155+ uses physical light units (diffuse ×1/π): without this gain the ground renders near black at noon.
    this.sun.intensity = c.sunI * (1 - this.dim) * LIGHT_GAIN;
    this.hemi.intensity = c.hemi * LIGHT_GAIN * (1 + this._look.hemi);
    this.hemi.color.copy(this._hemiSky).lerp(this._hemiSkyN, night).lerp(c.top, 0.12);
    this.hemi.groundColor.copy(this._hemiGround).lerp(this._hemiGroundN, night);
    // 인물 보조광: 낮에는 옅은 따뜻한 테두리, 밤에는 달빛 테두리, 등불을 켜면 불빛 쪽으로
    {
      const lampOn = (this.lantern || !!this.game?.player?.lantern) ? night : 0;
      const fill = lerp(lerp(CHAR_FILL[0], CHAR_FILL[1], night), CHAR_FILL[2], lampOn);
      // 밤의 보스전: 등불 없이는 플레이어와 보스가 땅과 한 덩어리로 보였다. 싸우는 동안에는 인물 보조광과 테두리를 낮 수준까지 올린다(풀은 그대로).
      const fighting = this.game?.sys?.bosses?.active ? 1 : 0;
      this._fightK = (this._fightK || 0) + (fighting - (this._fightK || 0)) * Math.min(1, dt * 1.5);
      const lift = night * this._fightK;
      charLight.uPlantFill.value = fill;
      charLight.uCharFill.value = lerp(fill, Math.max(fill, CHAR_FILL_FIGHT), lift);
      const rim = charLight.uCharRim.value.copy(RIM_DAY).lerp(c.sun, 0.35).lerp(RIM_NIGHT, night).lerp(RIM_LAMP, lampOn * 0.5);
      rim.multiplyScalar(lerp(lerp(0.30, 0.20, night), 0.36, lift) * (1 - 0.4 * this.dim));
    }
    landLight.uLandFill.value = lerp(Math.max(LAND_FILL[0], this._look.land), LAND_FILL[1], night);
    landLight.uLandLift.value.copy(LAND_LIFT).multiplyScalar(night);
    {
      // 보스 몸: 밤에는 등불 없이도 형체가 읽혀야 한다. 잠든 보스는 보조광만 조금 더, 싸움 중에는 안개 위에 얹는 달빛 테두리까지.
      const fogV = Math.pow(Math.max(0, fogC.r * 0.2126 + fogC.g * 0.7152 + fogC.b * 0.0722), 1 / 2.4); // ≈ display value of the fog
      const fightRim = Math.max(BOSS_RIM_K[0], BOSS_RIM_K[1] + BOSS_RIM_K[2] * fogV);
      charLight.uBossFill.value = open ? Math.max(charLight.uCharFill.value, lerp(CHAR_FILL[0], BOSS_FILL_NIGHT, night)) : charLight.uCharFill.value;
      charLight.uBossRim.value.copy(BOSS_RIM_C).multiplyScalar(open && !inside ? night * lerp(BOSS_RIM_K[0], fightRim, night * this._fightK) : 0);
      charLight.uBossClear.value = open && !inside ? BOSS_CLEAR * night * this._fightK : 0;
    }
    if (inside) {
      // 깊은목 안: 바깥 시계의 해·반구광이 새어 들어와 밤에는 층 전체가 검게 죽던 것을 막는다. 주변광은 abyss.js 의 반구광이 맡는다.
      this.sun.color.copy(INTERIOR.sunColor);
      this.sun.intensity = INTERIOR.sun * LIGHT_GAIN;
      this.hemi.intensity = 0;
      const lamp = this.game?.player?.lantern ? 1 : 0;
      charLight.uCharFill.value = INTERIOR.fill;
      charLight.uPlantFill.value = INTERIOR.fill;
      charLight.uBossFill.value = INTERIOR.fill;
      charLight.uCharRim.value.copy(INTERIOR.rim).lerp(INTERIOR.rimLamp, lamp * 0.5).multiplyScalar(INTERIOR.rimK);
    }
    const lightDir = inside ? _tmpV.set(0.24, 0.95, 0.18).normalize() : this.sunDir.y > -0.03 ? this.sunDir : _tmpV.copy(this.sunDir).negate(); // moon light at night
    const ly = Math.max(0.18, Math.abs(lightDir.y));
    this.sun.position.set(focus.x + lightDir.x * 300, focus.y + ly * 300 + 20, focus.z + lightDir.z * 300);
    this.sun.target.position.copy(focus);

    // fog distances (only for the outdoor linear fog; interiors install their own FogExp2)
    const fog = this.scene.fog;
    const interior = this._interior || !!this.game?.interior || !!this.game?.physics?.interior;
    if (fog && fog.isFog && !interior) {
      const dens = Math.max(0.2, this.fogMul) * Math.max(0.05, this.weatherFogMul) * Math.max(0.4, rMul) / 2.8;
      const lanternOn = this.lantern || !!this.game?.player?.lantern;
      const farDay = (DAY_VIEW * (1.35 - 0.35 * gray)) / dens; // 낮에는 멀리 보여야 '저기 가 보고 싶다'가 생긴다
      // 밤 시야 (trait '야간 근무자의 눈' etc.): stats.derived.nightVision widens night sight (0.15 → +15 %)
      const nv = Math.max(0, Math.min(1, +(this.game?.sys?.stats?.derived?.nightVision) || 0));
      const farNight = ((lanternOn ? 60 : 25) * (1 + nv)) / Math.sqrt(dens);
      let far = lerp(farDay, farNight, Math.pow(night, 0.8));
      if (this.bloodMoon) far *= 0.85;
      // 보스전: 안개 밀도와 핏빛 달을 모두 곱한 뒤에 바닥값을 건다(짙은 숲 안개에서도 같은 거리).
      if (open && night > 0) far = Math.max(far, BOSS_FIGHT_SIGHT * this._fightK);
      fog.color.copy(fogC);
      fog.far = Math.max(12, far);
      fog.near = Math.max(1, far * 0.08);
      this.fogNear = fog.near; this.fogFar = fog.far;
    }

    // grey clouds drifting with the wind (backwards while the clock rewinds)
    const cu = this.cloudU;
    cu.uColor.value.set('#6f7378').lerp(c.bottom, 0.35).multiplyScalar(1 - night * 0.75);
    if (this.extraFogColor) cu.uColor.value.lerp(this.extraFogColor, 0.25);
    cu.uFar.value.copy(fogC);
    cu.uOpacity.value = 0.62 - night * 0.25;
    let wx = windDir ? windDir.x : 1, wz = windDir ? windDir.z : 0;
    const wl = Math.hypot(wx, wz); if (wl > 1e-3) { const k = Math.min(wl, 4) / wl; wx *= k; wz *= k; }
    const sgn = this._spin && this._spin.dir < 0 ? -40 : 2.2;
    cu.uOffset.value.x = (cu.uOffset.value.x + wx * sgn * dt) % 3200;
    cu.uOffset.value.y = (cu.uOffset.value.y + wz * sgn * dt) % 3200;
  }

  serialize() { return { hours: this.hours, day: this.day }; }
  deserialize(o) { if (!o) return; this.hours = o.hours ?? 8; this.day = o.day ?? 1; }
}

const _tmpV = new THREE.Vector3();
