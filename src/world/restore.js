// World state mask (GDD 28.2): one 256×256 RGBA texture over the island (8 m texels).
//   R = 수확 파스텔 0→1  (harvested land turns back into Tailwind Post's bright palette — the horror sign)
//   G = 잿불 복원 0→1    (beacons and native hearths warm the world: amber lift)
//   B = 시듦 0→1         (작황 시계: extra desaturation with a sick violet cast)
//   A = unused (255)
// Each channel = per-region value, overridden locally by paint layers and animated by waves.
// patchRestore(material) applies, per fragment (GDD 28.2):
//   c = mix(c, harvestColor, R)            terrain: colorHarvest attribute, others: pastelize(c)
//   c = mix(c, c*vec3(1.25,.95,.75)+.03, G)
//   c = mix(c, gray(c)*vec3(.95,.92,1.0), B*.6)
// Legacy (Tailwind Post) callers keep working: wave()/setRegion()/setAll() without a channel act on R,
// while `regionValue`, sample() and uRestoreGlobal — which old code used as "restored" — mean the ember G channel.
import * as THREE from 'three';
import { regionAt, HALF, WORLD_SIZE } from './heightfield.js';
import { REGION_COUNT } from '../data/regions.js';

const N = 256;
const PX = WORLD_SIZE / N; // 8 m
const CH = { R: 0, G: 1, B: 2 };
const WAVE_SOFT = 20; // half width (m) of a wave's soft front
const WAVE_BIN = 4; // distance bucket (m) of the per-wave texel lists
const chIndex = (c) => (typeof c === 'number' ? Math.max(0, Math.min(2, c | 0)) : CH[String(c || 'R').toUpperCase()] ?? 0);

export class RestoreMask {
  constructor() {
    this.data = new Uint8Array(N * N * 4);
    this.regionMap = new Uint8Array(N * N);
    this.regionCells = []; // region id → its texels
    // per-channel stable per-region values 0..1 (index REGION_COUNT = spare slot, kept for old code)
    this.region = [0, 1, 2].map(() => new Float32Array(REGION_COUNT + 1));
    // local paint layers: value + coverage per texel and channel
    this.paintV = [0, 1, 2].map(() => new Float32Array(N * N));
    this.paintM = [0, 1, 2].map(() => new Float32Array(N * N));
    this.waves = [];
    this.texture = new THREE.DataTexture(this.data, N, N, THREE.RGBAFormat);
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
    const ember = { value: 0 };
    this.uniforms = {
      uRestoreMask: { value: this.texture },
      uHarvestGlobal: { value: 0 }, // R floor everywhere (harvest ending)
      uEmberGlobal: ember, // G floor everywhere (title screen, 불씨 ending)
      uRestoreGlobal: ember, // legacy alias of uEmberGlobal (same object)
      uBlightGlobal: { value: 0 }, // B floor everywhere (crop clock, driven by the nature system)
      uWorldHalf: { value: HALF },
    };
    this._dirty = false;
  }

  /** Legacy per-region array = the ember (G) channel. */
  get regionValue() { return this.region[1]; }

  build() {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -HALF + (i + 0.5) * PX, z = -HALF + (j + 0.5) * PX;
      this.regionMap[j * N + i] = regionAt(x, z);
    }
    const lists = Array.from(this.region[0], () => []);
    this.regionMap.forEach((r, idx) => lists[r].push(idx));
    this.regionCells = lists.map((l) => Uint16Array.from(l));
    this.refresh();
  }

  /** Instantly set a region's channel value (channel 'R'|'G'|'B', default 'R'). */
  setRegion(id, v, channel = 'R') {
    this.region[chIndex(channel)][id] = v;
    this.refresh();
  }

  /** Every region of a channel at once (default 'R'). */
  setAll(v, channel = 'R') { this.region[chIndex(channel)].fill(v); this.refresh(); }

  /** Current per-region value of a channel. */
  regionOf(id, channel = 'R') { return this.region[chIndex(channel)][id] ?? 0; }

  /**
   * Animate a channel expanding from (x,z) over `dur` seconds (default channel 'R').
   * regionId: a region id (only its texels, value persists for the region), -1 (every region),
   * or null (local: the disc is painted when the wave finishes).
   * prepared: what prepareWave() gave for the same region, place and radius (anything else is ignored).
   */
  wave(regionId, x, z, r, dur = 6, channel = 'R', value = 1, prepared = null) {
    const P = prepared, known = P && P.id === regionId && P.x === x && P.z === z && P.maxRadius === r;
    this.waves.push({ id: regionId, x, z, maxRadius: r, duration: Math.max(0.01, dur), t: 0, ch: chIndex(channel), value, edge: 0, from: -Infinity, texels: known ? P.texels : null });
  }

  /**
   * Work out ahead of time (on a load) which texels a wave will pass, for wave(..., prepared): the frame that starts it then does not walk the
   * region map. Can be used again and again; the region map never changes.
   */
  prepareWave(regionId, x, z, r) {
    const P = { id: regionId, x, z, maxRadius: r, texels: null };
    P.texels = this._waveTexels(P);
    return P;
  }

  /** Paint a soft disc of channel value v (boss arenas, harvested villages, cleansed spots). */
  paint(x, z, r, channel = 'R', v = 1, edge = 16) {
    const c = chIndex(channel);
    const PV = this.paintV[c], PM = this.paintM[c];
    const R = r + edge;
    const i0 = Math.max(0, Math.floor((x - R + HALF) / PX)), i1 = Math.min(N - 1, Math.floor((x + R + HALF) / PX));
    const j0 = Math.max(0, Math.floor((z - R + HALF) / PX)), j1 = Math.min(N - 1, Math.floor((z + R + HALF) / PX));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const tx = -HALF + (i + 0.5) * PX, tz = -HALF + (j + 0.5) * PX;
      const d = Math.hypot(tx - x, tz - z);
      if (d > R) continue;
      const f = d <= r ? 1 : 1 - (d - r) / edge;
      const k = j * N + i;
      const m = PM[k];
      // new paint dominates where it is stronger than what is there
      PV[k] = m <= 0 ? v : PV[k] + (v - PV[k]) * f;
      PM[k] = Math.max(m, f);
    }
    this.refresh();
  }

  /** Remove local paint (one channel, or all when channel is omitted). */
  clearPaint(channel) {
    const list = channel === undefined ? [0, 1, 2] : [chIndex(channel)];
    for (const c of list) { this.paintV[c].fill(0); this.paintM[c].fill(0); }
    this.refresh();
  }

  /**
   * A new game or a loaded save paints its own state again (bells.js beacons, regression.js blight): forget what the last
   * game of this session left behind, i.e. running waves and every ember (G) and blight (B) value. The harvest (R) paint
   * of 빈울 is laid once at start-up and stays; `harvest` also clears the regions harvested by the story.
   */
  resetRun(harvest = true) {
    this.waves.length = 0;
    for (const c of [1, 2]) { this.region[c].fill(0); this.paintV[c].fill(0); this.paintM[c].fill(0); }
    if (harvest) this.region[0].fill(0);
    this.refresh();
  }

  /** Sample at a world position (CPU side). Default channel 'G' (legacy meaning: "restored"). */
  sample(x, z, channel = 'G') {
    const i = Math.max(0, Math.min(N - 1, Math.floor((x + HALF) / PX)));
    const j = Math.max(0, Math.min(N - 1, Math.floor((z + HALF) / PX)));
    const c = chIndex(channel);
    const g = c === 0 ? this.uniforms.uHarvestGlobal.value : c === 1 ? this.uniforms.uEmberGlobal.value : this.uniforms.uBlightGlobal.value;
    return Math.max(this.data[(j * N + i) * 4 + c] / 255, g);
  }

  /** All three channels at once: out = {r,g,b} (0..1, globals included). */
  sampleRGB(x, z, out = { r: 0, g: 0, b: 0 }) {
    out.r = this.sample(x, z, 0); out.g = this.sample(x, z, 1); out.b = this.sample(x, z, 2);
    return out;
  }

  _base(c, idx) {
    const rv = this.region[c][this.regionMap[idx]];
    const m = this.paintM[c][idx];
    return m > 0 ? rv + (this.paintV[c][idx] - rv) * m : rv;
  }

  /** Advance running waves (game.js calls this every frame). */
  update(dt = 0) {
    if (!this.waves.length) return;
    this._step(dt);
  }

  /** True while any wave of the channel (or any channel) is still expanding. */
  busy(channel) { return channel === undefined ? this.waves.length > 0 : this.waves.some((w) => w.ch === chIndex(channel)); }

  /**
   * The texels a wave can ever touch, bucketed by distance from its centre (WAVE_BIN m per bucket): a step then only
   * visits the ring the front is crossing instead of all 65,536 texels.
   */
  _waveTexels(w) {
    const R = w.maxRadius + WAVE_SOFT;
    const i0 = Math.max(0, Math.floor((w.x - R + HALF) / PX - 0.5)), i1 = Math.min(N - 1, Math.ceil((w.x + R + HALF) / PX));
    const j0 = Math.max(0, Math.floor((w.z - R + HALF) / PX - 0.5)), j1 = Math.min(N - 1, Math.ceil((w.z + R + HALF) / PX));
    const cap = Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1);
    const idxs = new Uint16Array(cap), dist = new Float64Array(cap);
    const start = new Int32Array(Math.floor(R / WAVE_BIN) + 2);
    const local = w.id !== null && w.id !== undefined && w.id !== -1;
    let n = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const idx = j * N + i;
      if (local && w.id !== this.regionMap[idx]) continue;
      const d = Math.hypot(-HALF + (i + 0.5) * PX - w.x, -HALF + (j + 0.5) * PX - w.z);
      if (d > R) continue;
      idxs[n] = idx; dist[n] = d; n++;
      start[Math.floor(d / WAVE_BIN) + 1]++;
    }
    for (let k = 1; k < start.length; k++) start[k] += start[k - 1];
    const at = start.slice(), order = new Uint16Array(n), od = new Float64Array(n);
    for (let k = 0; k < n; k++) { const o = at[Math.floor(dist[k] / WAVE_BIN)]++; order[o] = idxs[k]; od[o] = dist[k]; }
    return { start, idx: order, dist: od };
  }

  /** Channel value of a texel with every running wave of the channel applied. */
  _withWaves(c, idx, list, own = null, ownDist = 0) {
    let v = this._base(c, idx);
    for (let k = 0; k < list.length; k++) {
      const w = list[k];
      let dist = ownDist;
      if (w !== own) {
        if (w.id !== null && w.id !== undefined && w.id !== -1 && w.id !== this.regionMap[idx]) continue;
        dist = Math.hypot(-HALF + ((idx % N) + 0.5) * PX - w.x, -HALF + (((idx / N) | 0) + 0.5) * PX - w.z);
      }
      if (dist > w.edge + WAVE_SOFT) continue;
      const f = Math.max(0, Math.min(1, (w.edge + WAVE_SOFT - dist) / (2 * WAVE_SOFT)));
      v = w.value >= v ? Math.max(v, f * w.value) : v + (w.value - v) * f; // waves can also lower a channel
    }
    return Math.round(Math.max(0, Math.min(1, v)) * 255);
  }

  _step(dt) {
    const d = this.data;
    let finished = false;
    for (const w of this.waves) { w.t += dt; w.edge = w.maxRadius * (1 - Math.pow(1 - Math.min(1, w.t / w.duration), 3)); }
    for (let c = 0; c < 3; c++) {
      const list = this.waves.filter((w) => w.ch === c);
      for (const w of list) {
        const T = w.texels || (w.texels = this._waveTexels(w));
        // a texel changes only while the soft front (± WAVE_SOFT) passes over it; `from` = the front's position at the last write
        const b0 = Math.max(0, Math.floor((w.from - WAVE_SOFT) / WAVE_BIN)), b1 = Math.min(T.start.length - 2, Math.floor((w.edge + WAVE_SOFT) / WAVE_BIN));
        if (b1 >= b0) for (let k = T.start[b0], e = T.start[b1 + 1]; k < e; k++) d[T.idx[k] * 4 + c] = this._withWaves(c, T.idx[k], list, w, T.dist[k]);
        w.from = w.edge;
      }
    }
    this.texture.needsUpdate = true;
    for (const w of this.waves) if (w.t >= w.duration) {
      finished = true;
      if (w.id === -1) this.region[w.ch].fill(w.value);
      else if (w.id === null || w.id === undefined) this._paintSilent(w.x, w.z, w.maxRadius, w.ch, w.value);
      else this.region[w.ch][w.id] = w.value;
    }
    if (finished) {
      const done = this.waves.filter((w) => w.t >= w.duration);
      this.waves = this.waves.filter((w) => w.t < w.duration);
      // the stable values now carry the finished wave: write once more what it changed. The rest of the mask is up to date already.
      for (const w of done) this._settle(w, this.waves.filter((o) => o.ch === w.ch));
    }
  }

  /**
   * Write the texels whose stable value a finished wave has changed: its whole region (also beyond the wave's reach), the disc it painted,
   * or everything for an island-wide wave. Where nothing is painted and no other wave runs, they all have the region's own value.
   */
  _settle(w, list) {
    const c = w.ch, d = this.data, PM = this.paintM[c], local = w.id === null || w.id === undefined;
    const cells = local ? w.texels.idx : w.id === -1 ? null : this.regionCells[w.id] || [];
    const flat = local || list.length ? -1 : Math.round(Math.max(0, Math.min(1, this.region[c][Math.max(0, w.id)])) * 255);
    for (let k = 0, n = cells ? cells.length : N * N; k < n; k++) {
      const idx = cells ? cells[k] : k;
      d[idx * 4 + c] = flat >= 0 && PM[idx] <= 0 ? flat : this._withWaves(c, idx, list);
    }
  }

  _paintSilent(x, z, r, c, v) {
    const keep = this.refresh;
    this.refresh = () => {};
    try { this.paint(x, z, r, c, v); } finally { this.refresh = keep; }
  }

  refresh() {
    const d = this.data;
    for (const w of this.waves) w.from = -Infinity; // the running waves are painted back in full by the next step
    for (let idx = 0; idx < N * N; idx++) {
      d[idx * 4] = Math.round(this._base(0, idx) * 255);
      d[idx * 4 + 1] = Math.round(this._base(1, idx) * 255);
      d[idx * 4 + 2] = Math.round(this._base(2, idx) * 255);
      d[idx * 4 + 3] = 255;
    }
    this.texture.needsUpdate = true;
  }

  /** Plain snapshot for saves/photos: {R:[..],G:[..],B:[..]} per region. */
  serialize() { return { R: Array.from(this.region[0]), G: Array.from(this.region[1]), B: Array.from(this.region[2]) }; }
  deserialize(o) {
    if (!o) return;
    ['R', 'G', 'B'].forEach((k, c) => { if (Array.isArray(o[k])) o[k].forEach((v, i) => { if (i < this.region[c].length) this.region[c][i] = +v || 0; }); });
    this.refresh();
  }
}

export const restoreMask = new RestoreMask();

// GLSL helpers shared by every patched material (and the water shader).
export const RESTORE_GLSL = `
uniform sampler2D uRestoreMask;
uniform float uHarvestGlobal;
uniform float uEmberGlobal;
uniform float uBlightGlobal;
uniform float uWorldHalf;
vec3 rsSat(vec3 c, float k) { float l = dot(c, vec3(0.299, 0.587, 0.114)); return clamp(mix(vec3(l), c, k), 0.0, 1.0); }
vec3 rsPastel(vec3 c) { return mix(rsSat(c * 1.5, 2.2), vec3(1.0), 0.3); }
vec3 rsMask(vec2 xz) {
  vec4 m = texture2D(uRestoreMask, (xz + uWorldHalf) / (2.0 * uWorldHalf));
  return vec3(max(m.r, uHarvestGlobal), max(m.g, uEmberGlobal), max(m.b, uBlightGlobal));
}
vec3 rsApply(vec3 c, vec3 harvestC, vec3 m, float strength) {
  c = mix(c, harvestC, m.r * strength);
  c = mix(c, c * vec3(1.25, 0.95, 0.75) + 0.03, m.g * strength);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, vec3(l) * vec3(0.95, 0.92, 1.0), m.b * 0.6 * strength);
  return c;
}`;

// ------------------------------------------------------------------ open-world colour grade (자유 탐험 색 보정)
// A second, separate step after rsApply: a little more saturation, a small tint of the region around the player and a
// lift for near-black albedos. The sky writes the uniforms every frame from data/regions.js `openLook`. Every value is an
// offset, so all zeros = exactly the ungraded colour: that is the story mode, the title screen and the interiors.
// Harvested ground (mask R) is already bright and saturated: no extra saturation, no tint. Map renderers read
// terrainColor() directly and stay ungraded. Materials outside patchRestore are not graded.
//   uGrade     = (tint r, g, b) - 1, saturation - 1
//   uGradeLift = extra gain of a black albedo; fades out towards linear luminance 0.2
export const openGrade = { uGrade: { value: new THREE.Vector4(0, 0, 0, 0) }, uGradeLift: { value: 0 } };
export const GRADE_GLSL = `
uniform vec4 uGrade;
uniform float uGradeLift;
vec3 rsGrade(vec3 c, float harvest, float strength) {
  float l = dot(c, vec3(0.299, 0.587, 0.114)), k = strength * (1.0 - harvest);
  vec3 g = max(c + (c - vec3(l)) * (uGrade.a * k), vec3(0.0));
  return g * (vec3(1.0) + uGrade.rgb * k) * (1.0 + uGradeLift * strength * (1.0 - smoothstep(0.0, 0.2, l)));
}`;

/**
 * CPU twin of the two GLSL steps above (tools/world.check.mjs): the albedo a patched material ends up with.
 * c, harvestC: linear [r,g,b]; m: [R,G,B] mask; grade: openGrade-like uniforms (null = rsApply only).
 */
export function gradedAlbedo(c, harvestC, m, grade = openGrade) {
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), lum = (q) => q[0] * 0.299 + q[1] * 0.587 + q[2] * 0.114;
  let o = mix(c, harvestC, m[0]);
  o = mix(o, [o[0] * 1.25 + 0.03, o[1] * 0.95 + 0.03, o[2] * 0.75 + 0.03], m[1]);
  let l = lum(o);
  o = mix(o, [l * 0.95, l * 0.92, l], m[2] * 0.6);
  if (!grade) return o;
  const g = grade.uGrade.value, t = [g.x, g.y, g.z], k = grade.uGradeLift.value;
  l = lum(o);
  const u = Math.min(1, l / 0.2), dark = 1 - u * u * (3 - 2 * u);
  return o.map((v, i) => Math.max(0, v + (v - l) * g.w * (1 - m[0])) * (1 + t[i] * (1 - m[0])) * (1 + k * dark));
}

/**
 * Patch a built-in material (Lambert/Standard/Phong/Basic) with the RGBA world-state formula and the open-world grade.
 * opts.strength (0..1) scales the effect (sky elements, glass use less).
 * opts.harvestAttr: the geometry carries a `colorHarvest` vertex attribute (terrain) used as the R target
 * instead of pastelize(c).
 */
export function patchRestore(material, opts = {}) {
  const strength = opts.strength ?? 1;
  const harvestAttr = !!opts.harvestAttr;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    for (const k of ['uRestoreMask', 'uHarvestGlobal', 'uEmberGlobal', 'uBlightGlobal', 'uWorldHalf']) shader.uniforms[k] = restoreMask.uniforms[k];
    shader.uniforms.uRestoreStrength = { value: strength };
    shader.uniforms.uGrade = openGrade.uGrade; shader.uniforms.uGradeLift = openGrade.uGradeLift;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
      varying vec2 vRestoreXZ;
      ${harvestAttr ? 'attribute vec3 colorHarvest;\n      varying vec3 vHarvestColor;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
      {
        vec4 rwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          rwp = instanceMatrix * rwp;
        #endif
        rwp = modelMatrix * rwp;
        vRestoreXZ = rwp.xz;
        ${harvestAttr ? 'vHarvestColor = colorHarvest;' : ''}
      }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
      varying vec2 vRestoreXZ;
      ${harvestAttr ? 'varying vec3 vHarvestColor;' : ''}
      uniform float uRestoreStrength;
      ${RESTORE_GLSL}
      ${GRADE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 rsM = rsMask(vRestoreXZ);
        vec3 rsH = ${harvestAttr ? 'vHarvestColor' : 'rsPastel(diffuseColor.rgb)'};
        diffuseColor.rgb = rsApply(diffuseColor.rgb, rsH, rsM, uRestoreStrength);
        diffuseColor.rgb = rsGrade(diffuseColor.rgb, rsM.r, uRestoreStrength);
      }`);
  };
  material.customProgramCacheKey = () => 'restore3-' + strength + (harvestAttr ? 'H' : '') + (material.type || '');
  material.needsUpdate = true;
  return material;
}

// ------------------------------------------------------------------ character readability (one shared patch)
// Characters (player, NPCs, enemies, bosses) are small dark shapes on dark ground: they get a little fill light
// proportional to their own colour and a view-dependent rim. Both live in the fragment shader of the material
// they already use, so there are no extra draw calls. The sky drives the two uniforms from the clock:
//   uCharFill  = fraction of the albedo added as self light (day 0.30, night 0.13, lantern lifts it)
//   uCharRim   = rim colour x strength (day: pale warm, night: moon blue, lantern: ember)
// uPlantFill: the same clock-driven fill for thin upright plants (vegetation.js). It does not take the boss-fight lift.
// Boss bodies (opts.key 'boss') read their own fill (uBossFill: at night brighter than uCharFill in the open world, equal to
// it in the story) and get uBossRim: an outline added AFTER the fog, in display space, so the shape survives the night fog
// that swallows the lit colour completely. uBossClear = share of the fog taken off the body during a night fight: behind it
// stands the pale fog wall of the arena, and a half-fogged pale body has exactly the wall's brightness.
// The sky keeps both at 0 by day, indoors and in the story.
export const charLight = {
  uCharFill: { value: 0.3 }, uCharRim: { value: new THREE.Color(0.2, 0.19, 0.17) }, uPlantFill: { value: 0.3 },
  uBossFill: { value: 0.3 }, uBossRim: { value: new THREE.Color(0, 0, 0) }, uBossClear: { value: 0 },
};
export const BOSS_RIM = { base: 0.2, near: 70, far: 120 }; // share of the outline on faces turned to the camera; outline and clearing fade out over near..far m

/**
 * Add the character fill + rim to a Lambert material. Composes with an earlier onBeforeCompile (enemy fx, restore).
 * opts.rim (default 1) scales the rim, opts.fill (default 1) the fill, opts.key = extra cache key ('boss' also adds the
 * after-fog outline, see charLight.uBossRim).
 * opts.eliteExpr: GLSL float expression (0..1) that switches the rim to the elite accent colour (enemies).
 * opts.occlude: also fade the parts that hide the player from the camera (patchOccluder; large bosses).
 */
export function patchCharacter(material, opts = {}) {
  const rim = opts.rim ?? 1, fill = opts.fill ?? 1, elite = opts.eliteExpr || '', boss = opts.key === 'boss';
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uCharFill = boss ? charLight.uBossFill : charLight.uCharFill;
    shader.uniforms.uCharRim = charLight.uCharRim;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uCharFill;\nuniform vec3 uCharRim;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float chF = 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
  float chRim = chF * chF * (0.35 + 0.65 * chF);
  vec3 chCol = uCharRim * ${rim.toFixed(2)};
  ${elite ? `chCol = mix(chCol, vec3(0.95, 0.62, 0.20) * (0.55 + 2.0 * uCharFill), ${elite});
  chRim = mix(chRim, max(chRim, 0.10 + 0.55 * chF), ${elite});` : ''}
  totalEmissiveRadiance += diffuseColor.rgb * (uCharFill * ${fill.toFixed(2)}) + chCol * chRim;
}`);
    if (!boss) return;
    shader.uniforms.uBossRim = charLight.uBossRim; shader.uniforms.uBossClear = charLight.uBossClear;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uBossRim;\nuniform float uBossClear;')
      .replace('#include <fog_fragment>', `{
  vec3 brC = gl_FragColor.rgb;
#include <fog_fragment>
  float brF = 1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
  float brK = ${BOSS_RIM.base.toFixed(2)} + ${(1 - BOSS_RIM.base).toFixed(2)} * brF * (0.35 + 0.65 * brF);
  float brD = 1.0 - smoothstep(${BOSS_RIM.near.toFixed(1)}, ${BOSS_RIM.far.toFixed(1)}, vViewPosition.z);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, brC, uBossClear * brD);
  gl_FragColor.rgb += uBossRim * (brK * brD);
}`);
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey.call(material) : '') + `|char${rim}:${fill}:${elite ? 'E' : ''}:${opts.key || ''}`;
  material.needsUpdate = true;
  return opts.occlude ? patchOccluder(material) : material;
}

// ------------------------------------------------------------------ landmark readability (buildings, ruins, shrines)
// Static stonework is dark by palette; at night the moon side is the only lit face and the rest is a black cut-out.
// Same idea as the character fill, with no rim: a fraction of the albedo is emitted (uLandFill, sky: day 0.06, night 0.34)
// plus a faint moon-blue lift (uLandLift, night only). Fragment-shader only: no extra draw calls.
export const landLight = { uLandFill: { value: 0.06 }, uLandLift: { value: new THREE.Color(0, 0, 0) } };

/** Add the landmark fill to a Lambert material. opts.fill / opts.lift (default 1) scale the two terms. */
export function patchLandmark(material, opts = {}) {
  const fill = opts.fill ?? 1, lift = opts.lift ?? 1;
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uLandFill = landLight.uLandFill;
    shader.uniforms.uLandLift = landLight.uLandLift;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLandFill;\nuniform vec3 uLandLift;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float lmL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  totalEmissiveRadiance += diffuseColor.rgb * (uLandFill * ${fill.toFixed(2)}) + uLandLift * (${lift.toFixed(2)} * (0.4 + 2.4 * lmL));
}`);
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey.call(material) : '') + `|land${fill}:${lift}`;
  material.needsUpdate = true;
  return material;
}

// ------------------------------------------------------------------ occluder fade (large bosses)
// A boss body between the camera and the player hides the player (늘봄 fills the screen at melee range).
// Patched materials screen-door away the fragments that lie in front of the player's depth inside a cone around the
// camera->player line. The camera rig writes the player's view-space position every frame (uOccPos.z = distance in
// front of the camera; 0 = off). Depth/shadow passes are untouched.
export const occlude = { uOccPos: { value: new THREE.Vector3(0, 0, 0) } };

export function patchOccluder(material) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uOccPos = occlude.uOccPos;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uOccPos;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (uOccPos.z > 0.0 && vViewPosition.z > 0.05) {
  float ocFront = smoothstep(uOccPos.z - 0.35, uOccPos.z - 1.1, vViewPosition.z);
  vec2 ocLat = vViewPosition.xy * (uOccPos.z / vViewPosition.z) - uOccPos.xy;
  float ocK = ocFront * (1.0 - smoothstep(2.4, 4.2, length(ocLat * vec2(1.0, 0.8)))) * 0.86;
  float ocB = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))); // interleaved gradient noise
  if (ocK > ocB) discard;
}`);
  };
  material.customProgramCacheKey = () => (prevKey ? prevKey.call(material) : '') + '|occ';
  material.needsUpdate = true;
  return material;
}
