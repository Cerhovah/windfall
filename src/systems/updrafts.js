// 솟는 바람(자유 탐험 전용). 자리는 data/pois.js VENTS(지역마다 둘 + 걸어서 나올 수 없는 골짜기마다 하나(exit). tools/pois.gen.mjs 가 규칙을 검사해 써 넣는다).
// pois 시스템이 품고 돌린다: init → build(scene) → sync(켜짐) → update(dt). systems/index.js 에는 따로 등록하지 않는다.
// - 물리: physics.addUpdraft 로 기둥을 하나씩 넣는다. 켜는 조건(enabled)을 함께 넘겨 이야기 모드와 실내에서는 힘이 없다.
//   활공으로 들어가 왼쪽이나 오른쪽을 누르고 있으면 기둥 안을 돌며 15초 안팎에 꼭대기까지 오른다. 가만히 있으면 앞으로 빠져나간다.
//   땅에서 오르기: 기둥 안에서 뛰면 바람이 밀어 올려 1초쯤 떠 있고(그냥 뛰면 반 초라 활공을 펼 틈이 짧다), 떨어지는 중에 펴도 날개가 수평으로 선다.
// - 바람 둘레에서 시작한 떨어짐(뜀, 발을 헛디딤, 기둥 안에서 날개를 접음)은 바람이 솟는 땅에서부터 잰다(fixed): 그 땅보다 20 m 아래까지는 다치지 않고,
//   더 깊은 벼랑은 거기서부터 떨어진 만큼만 다치며, 이 떨어짐 하나로는 죽지 않는다. 활공을 모르는 채 바람에 올라탄 사람을 위한 규칙이다.
// - 도움 설정(assist)은 바람의 반지름을 1.5배로 늘리는데, 이 기둥은 12 m부터 가운데로 끌어당기는 힘에 붙잡혀 나갈 수 없어서 늘리지 않는다.
// - 그림: 모든 기둥을 InstancedMesh 하나(그리기 1회)로 그린다. 가까운 것이 하나도 없으면 아예 그리지 않는다.
// API: list() → [{id, x, z, y, top, r, region}], get(id), at(pos) → 그 자리를 품은 바람 | null, sync(on), fixed(dt, game), drawCalls()
import * as THREE from 'three';
import { VENTS } from '../data/pois.js';
import { height } from '../world/heightfield.js';
import { TUNING } from '../player/tuning.js';
import { isOpen } from './progress.js';

/** 기둥이 보이는 거리(m). 이 밖에서는 껍질이 완전히 투명하다. */
export const VENT_SHOW_R = 520;
const LAUNCH_V = 11;              // 기둥 안에서 뛸 때의 솟는 속도(m/s): 2.8 m쯤 떠오른다
const HOP_SOFT = 20;              // 바람이 솟는 땅보다 이만큼 아래까지는 떨어져도 다치지 않는다(m). 벼랑은 여전히 벼랑이다
const HOP_PAD = 3;                // 눈에 보이는 고리를 조금 벗어난 자리에서 뛴 것도 바람을 타려던 것으로 친다(m). 솟구치지는 않는다
const HOP_LOW = 15;               // 바람이 비탈에 걸쳐 있으면 고리 아래쪽 땅은 가운데보다 이만큼까지 낮다(m)
const OPEN_PITCH = 0.15;          // 기둥 안에서 날개를 펼 때의 가장 낮은 기수(라디안)
const RIDDEN = 'tip.ventRidden';  // 한 번 타고 올라 봤으면 도움말을 그만 띄운다

const VERT = /* glsl */`
  attribute float aRing;
  attribute vec2 aSize;   // x: 반지름, y: 높이
  uniform float uTime;
  varying vec2 vUv; varying float vRing; varying float vDist; flat varying float vSeed; varying vec2 vSize;
  void main() {
    vec3 p = position;
    vSeed = floor(fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.071) * 97.0);   // 정수 + flat: 보간 오차가 해시를 거치면 점무늬가 된다
    // 위로 갈수록 조금 벌어지고 천천히 일렁인다
    float flare = aRing > 0.5 ? 1.0 : 0.82 + 0.26 * p.y + 0.05 * sin(p.y * 9.0 - uTime * 1.6 + vSeed);
    p.x *= flare; p.z *= flare;
    vUv = uv; vRing = aRing; vSize = aSize;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
    vDist = length(mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */`
  uniform float uTime; uniform float uNight; uniform vec3 uColor;
  varying vec2 vUv; varying float vRing; varying float vDist; flat varying float vSeed; varying vec2 vSize;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  /** 위로 오르는 긴 먼지 가닥. n: 둘레를 나눈 수, len: 가닥 길이(m) */
  float streak(float n, float len, float speed, float s) {
    float lane = vUv.x * n + vUv.y * vSize.y * 0.035;            // 비스듬히 감아 오른다
    float id = floor(lane), h = hash(vec2(mod(id, n), s));
    float y = (vUv.y * vSize.y - uTime * speed * (0.75 + 0.5 * h)) / len + h * 17.0;
    float seg = fract(y), on = step(0.42, hash(vec2(mod(id, n), floor(y) + s * 7.0)));
    float body = smoothstep(0.0, 0.25, seg) * smoothstep(1.0, 0.55, seg);
    float w = abs(fract(lane) - 0.5);
    return on * body * smoothstep(0.3, 0.0, w);
  }
  void main() {
    float a;
    if (vRing > 0.5) {
      // 바닥: 안쪽으로 빨려드는 먼지 고리
      float r = vUv.y;
      float swirl = 0.5 + 0.5 * sin(vUv.x * 6.28318 * 5.0 + r * 9.0 + uTime * 2.2 + vSeed);
      a = smoothstep(0.0, 0.35, r) * smoothstep(1.0, 0.75, r) * (0.18 + 0.4 * swirl);
    } else {
      float fade = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.62, vUv.y);
      a = (0.055 + 0.62 * streak(22.0, 15.0, 13.0, vSeed + 1.0) + 0.4 * streak(13.0, 26.0, 9.0, vSeed + 5.0)) * fade;
      a *= smoothstep(2.0, 14.0, vDist);                         // 기둥 안에 들어가면 화면을 가리지 않는다
    }
    a *= smoothstep(${VENT_SHOW_R.toFixed(1)}, ${(VENT_SHOW_R * 0.6).toFixed(1)}, vDist) * mix(0.85, 0.6, uNight);
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor * mix(1.0, 0.5, uNight), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** 기둥 껍질(열린 원통) + 바닥 고리. 단위 크기(반지름 1, 높이 1)라 인스턴스 행렬로 늘린다. */
function ventGeometry(n = 20) {
  const pos = [], uv = [], ring = [], idx = [];
  const RINGS = 6;
  for (let j = 0; j <= RINGS; j++) for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pos.push(Math.sin(a), j / RINGS, Math.cos(a)); uv.push(i / n, j / RINGS); ring.push(0);
  }
  const W = n + 1;
  for (let j = 0; j < RINGS; j++) for (let i = 0; i < n; i++) { const k = j * W + i; idx.push(k, k + 1, k + W, k + 1, k + W + 1, k + W); }
  const base = pos.length / 3;
  for (let j = 0; j <= 1; j++) for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2, r = j ? 1.12 : 0.25;
    pos.push(Math.sin(a) * r, 0, Math.cos(a) * r); uv.push(i / n, j); ring.push(1);
  }
  for (let i = 0; i < n; i++) { const k = base + i; idx.push(k, k + 1, k + W, k + 1, k + W + 1, k + W); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aRing', new THREE.Float32BufferAttribute(ring, 1));
  g.setIndex(idx);
  return g;
}

export const updrafts = {
  game: null, mesh: null, on: false,
  _vents: null,      // [{...VENTS, y(실제 지면), top, u: 물리에 넣은 기둥 | null}]
  _tipT: null, _seeT: 0,
  _hopY: null,       // 바람 둘레에서 떨어지기 시작했으면 그 바람이 솟는 땅의 높이(더 낮은 데서 뛰었으면 그 높이). 날개를 펴거나 내려설 때까지(없으면 null)
  _air: false,       // 앞 걸음에 공중이었나(떨어지기 시작한 때를 안다)

  init(game) {
    this.game = game; this.mesh = null; this.on = false; this._hopY = null; this._air = false;
    this._tipT = [0, 0]; this._seeT = 0;
    this._vents = VENTS.map((V) => { const y = height(V.x, V.z); return { ...V, y, top: y + V.h, u: null }; });
  },
  /** 기둥 안에서 뛰고 펴는 것을 돕는다. pois 가 events 를 넘겨 한 번만 건다. */
  listen(ev) {
    const here = () => { const p = this.on && !this.game.interior && this.game.player; return p && this.at(p.pos) ? p : null; };
    ev.on('player:jump', () => {
      const p = here(); if (p?.vel) p.vel.y = Math.max(p.vel.y, LAUNCH_V);
      this._hopY = this._hopFrom(this.game.player); this._air = true;
    });
    ev.on('player:glideOpen', () => { const p = here(); if (p?.wing && p.wing.pitch < OPEN_PITCH) p.wing.pitch = OPEN_PITCH; });
  },
  build(scene) {
    if (!scene || this.mesh) return;
    const g = ventGeometry();
    g.setAttribute('aSize', new THREE.InstancedBufferAttribute(new Float32Array(this._vents.flatMap((V) => [V.r, V.h])), 2));
    this.uniforms = { uTime: { value: 0 }, uNight: { value: 0 }, uColor: { value: new THREE.Color('#efe6d2') } };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const m = this.mesh = new THREE.InstancedMesh(g, mat, this._vents.length);
    const M = new THREE.Matrix4();
    this._vents.forEach((V, i) => m.setMatrixAt(i, M.makeScale(V.r, V.h, V.r).setPosition(V.x, V.y + 0.35, V.z)));
    m.name = 'poi-vents'; m.frustumCulled = false; m.renderOrder = 2; m.castShadow = false; m.receiveShadow = false; m.visible = false;
    scene.add(m);
  },
  /** 자유 탐험이면 기둥을 넣고, 아니면 뺀다. */
  sync(on) {
    const ph = this.game?.physics;
    if (on === this.on) return;
    this.on = on;
    for (const V of this._vents || []) {
      if (on && !V.u) V.u = ph?.addUpdraft?.({ x: V.x, z: V.z, y0: V.y, height: V.h, get radius() { return V.r / Math.max(1, ph.updraftRadiusMul || 1); }, strength: V.s, enabled: () => isOpen(this.game) && !this.game.interior, tag: 'vent' }) || null;
      else if (!on && V.u) { ph?.removeUpdraft?.(V.u); V.u = null; }
    }
    if (!on && this.mesh) this.mesh.visible = false;
    this._seeT = 0; this._hopY = null; this._air = false;
  },
  /** 새 놀이·불러오기: 도움말 간격과 뜀을 처음으로 되돌린다. */
  reset() { this._tipT[0] = this._tipT[1] = 0; this._seeT = 0; this._hopY = null; this._air = false; },
  setVisible(on) { if (this.mesh && !on) this.mesh.visible = false; this._seeT = 0; },
  drawCalls() { return this.mesh ? 1 : 0; },

  list() { return (this._vents || []).map((V) => ({ id: V.id, x: V.x, z: V.z, y: V.y, top: V.top, r: V.r, region: V.region })); },
  get(id) { return (this._vents || []).find((V) => V.id === id) || null; },
  at(p, pad = 0) {
    for (const V of this._vents || []) if (Math.hypot(V.x - p.x, V.z - p.z) <= V.r + pad && p.y >= V.y - 5 && p.y <= V.top) return V;
    return null;
  },

  /** 지금 자리에서 떨어지기 시작하면 어느 높이부터 재는가. 바람 둘레가 아니면 null */
  _hopFrom(p) {
    if (!this.on || !p?.pos || this.game.interior) return null;
    for (const V of this._vents || []) if (Math.hypot(V.x - p.pos.x, V.z - p.pos.z) <= V.r + HOP_PAD && p.pos.y >= V.y - HOP_LOW && p.pos.y <= V.top + 10) return Math.min(V.y, p.pos.y);
    return null;
  },
  /**
   * 바람 둘레에서 떨어지기 시작했고 날개는 펴지 않았다. 피해는 walker 가 내려서는 속도로 재므로 그 속도를 묶는다:
   * HOP_SOFT m 아래까지는 다칠 만큼 빨라지지 않고, 그 아래로는 빨라지되 남은 체력을 다 앗을 만큼은 아니다.
   */
  fixed(dt, game) {
    const p = game.player, air = p?.state === 'air';
    if (air && !this._air) this._hopY = this._hopFrom(p);
    this._air = air;
    if (this._hopY === null) return;
    if (!this.on || !air || game.sys?.contracts?.plunging) { this._hopY = null; return; }
    const W = TUNING.walk;
    if (p.plunge) { if (p.plunge.fall0 > W.fallDmgV) p.plunge.fall0 = W.fallDmgV; this._hopY = null; return; } // 내리찍기는 제 속도로 떨어지고, 활공에서 내리찍은 것처럼 다치지 않는다
    let v = W.fallDmgV - 0.5;
    if (p.pos.y < this._hopY - HOP_SOFT) {
      const left = Math.max(0, p.hp - 1) / (W.fallDmgK * Math.max(0.01, p.derived?.fallDmgMul ?? 1)); // 이만큼 더 빨라지면 체력 1이 남는다
      v = Math.max(v, Math.min(W.fallDeathV, W.fallDmgV + left) - W.gravity * dt - 0.2);               // 다음 걸음에 붙을 속도까지 뺀다
    }
    if (p.vel.y < -v) p.vel.y = -v;
  },
  update(dt, game) {
    if (!this.on || !game.player) return;
    const pos = game.player.pos;
    if (this.mesh) {
      this._seeT -= dt;
      if (this._seeT <= 0) {
        this._seeT = 0.5;
        const cam = game.camera?.position || pos;
        this.mesh.visible = !game.interior && this._vents.some((V) => Math.hypot(V.x - cam.x, V.z - cam.z) < VENT_SHOW_R);
      }
      if (this.mesh.visible) { this.uniforms.uTime.value += dt; this.uniforms.uNight.value = game.sky?.uniforms?.uNight?.value ?? 0; }
    }
    this._tip(dt, game, pos);
  },
  /** 처음 만난 바람 앞에서 타는 법을 알려 준다(한 번 40 m를 오르고 나면 그만). */
  _tip(dt, game, pos) {
    const T = this._tipT;
    T[0] -= dt; T[1] -= dt;
    if (game.interior || game.flag?.(RIDDEN)) return;
    const V = this.at(pos, 5), gliding = game.player.state === 'glide';
    if (V && gliding && pos.y - V.y > 40) { game.setFlag?.(RIDDEN, 1); return; }
    const k = gliding ? 1 : 0;
    if (!V || T[k] > 0) return;
    T[k] = 25;
    game.sys?.hud?.cue?.(gliding ? '바람 안에서 왼쪽이나 오른쪽으로 계속 돌면 꼭대기까지 떠오른다' : '솟는 바람 · 뛰어오른 뒤 공중에서 한 번 더 뛰면 활공해 떠오른다', { key: gliding ? 'vent2' : 'vent1', sec: 6 });
  },
};
