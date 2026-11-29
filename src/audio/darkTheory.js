// 낙과 음악 이론 (GDD §24). WebAudio 없음 — Node에서 tools/music.test.mjs 로 검사한다.
//
// 기본은 침묵이다. 선율은 불씨터(화덕·흰 등)와 보스에서만 나온다.
//   • 드론: 지역 조성 근음 −2옥타브, 사인+삼각파, 진폭 0.03
//   • 화덕: 해금 흉내 단선율, 지역 조성 단조 펜타토닉, 58 BPM, A·A'·B·A'' 형식
//   • 흰 등: 유리 FM 벨 아르페지오, +12센트 디튠, 세 바퀴에 한 번 반음 틀린 음
//   • 보스: 노이즈 킥 55 Hz + 금속 판, 단2도 충돌 포먼트 합창, 페이즈마다 레이어 +1
import { makeRng, hashString, mtof } from './theory.js';

export { mtof, makeRng, hashString };

export const MINOR_PENT = [0, 3, 5, 7, 10];
export const HEARTH_BPM = 58;
export const LAMP_BPM = 66;
export const BOSS_BPM = 92;
export const STEPS = 16; // 한 프레이즈 = 8분음표 16칸(2마디)

/** 지역 조성. root = 선율 으뜸음(MIDI), drone = root − 24. 지역 id는 data/regions.js 순서. */
export const DARK_KEYS = {
  0: { id: 0, name: 'D', root: 62, seed: 'field-of-the-fallen' },
  1: { id: 1, name: 'C', root: 60, seed: 'salt-grave-shore' },
  2: { id: 2, name: 'E', root: 64, seed: 'iron-cry-gorge' },
  3: { id: 3, name: 'B', root: 59, seed: 'wet-sanctum' },
  4: { id: 4, name: 'F#', root: 66, seed: 'ash-snow-plateau' },
  5: { id: 5, name: 'C#', root: 61, seed: 'deep-throat' },
  title: { id: 'title', name: 'D', root: 62, seed: 'windfall-unharvested' },
};
for (const k of Object.values(DARK_KEYS)) k.drone = k.root - 24;

export function darkKey(region) {
  if (region === 'title') return DARK_KEYS.title;
  return DARK_KEYS[region] || DARK_KEYS[0];
}

const mod = (a, n) => ((a % n) + n) % n;

/** 단조 펜타토닉 사다리 i번째 음 (base 위). */
export function pent(base, i) {
  return base + MINOR_PENT[mod(i, 5)] + 12 * Math.floor(i / 5);
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];
function weighted(rng, items) {
  let sum = 0;
  for (const [, w] of items) sum += w;
  let r = rng() * sum;
  for (const [v, w] of items) { r -= w; if (r <= 0) return v; }
  return items[items.length - 1][0];
}

// ------------------------------------------------------------------ 화덕 선율
const HEARTH_LO = 0;  // 사다리 인덱스 하한 (으뜸음)
const HEARTH_HI = 8;  // 상한 (한 옥타브 + 단3도)
const FORM = ['A', "A'", 'B', "A''"];

/**
 * 해금 단선율 생성기. 같은 key+seed → 같은 노래.
 * next() → { form, notes:[{step, len, midi, i, bend:-1|0|1}], steps:16 }
 *   bend: 긴 음의 농현(아래에서 밀어 올림 1, 위에서 흘려 내림 −1)
 */
export class HearthGen {
  constructor(key, seed = '') {
    this.key = key;
    this.seed = String(seed || key.seed);
    this.rng = makeRng(hashString('hearth#' + this.seed + '#' + key.id));
    this.n = 0;
    this.motifA = null;
  }

  _phrase(rng, startI, endKind) {
    const notes = [];
    let step = 0, i = startI, dir = rng() < 0.5 ? 1 : -1;
    const budget = STEPS - 2; // 끝 두 칸은 숨 쉬는 쉼
    while (step < budget) {
      const remain = budget - step;
      let len = weighted(rng, [[1, 1], [2, 4], [3, 3], [4, 2], [6, 1]]);
      if (len > remain) len = remain;
      const last = remain - len < 2;
      if (last) len = remain;
      let ni = i;
      if (notes.length) {
        const mv = weighted(rng, [['step', 7], ['leap', 2], ['hold', 1]]);
        if (mv === 'step') ni = i + dir;
        else if (mv === 'leap') ni = i + dir * 2;
        if (ni > HEARTH_HI) { ni = HEARTH_HI - 1; dir = -1; }
        if (ni < HEARTH_LO) { ni = HEARTH_LO + 1; dir = 1; }
        if (rng() < 0.28) dir = -dir;
      }
      if (last) {
        // 질문(A, B)은 5도, 대답(A', A'')은 으뜸음에 내려앉는다
        const target = endKind === 'answer' ? (ni >= 4 ? 5 : 0) : 3;
        ni = target;
      }
      const bend = len >= 3 ? (rng() < 0.55 ? 1 : rng() < 0.3 ? -1 : 0) : 0;
      notes.push({ step, len, i: ni, midi: pent(this.key.root, ni), bend });
      i = ni;
      step += len;
    }
    return notes;
  }

  next() {
    const form = FORM[this.n % 4];
    const rng = this.rng;
    let notes;
    if (form === 'A' || !this.motifA) {
      notes = this._phrase(rng, this.n === 0 ? 0 : pick(rng, [0, 3, 5]), 'question');
      if (form === 'A') this.motifA = notes;
    } else if (form === 'B') {
      notes = this._phrase(rng, pick(rng, [5, 6, 7]), 'question');
    } else {
      // A' / A'': 앞 동기의 첫 절반을 되풀이하고 끝을 대답으로 바꾼다
      const keep = this.motifA.filter((nt) => nt.step < 8).map((nt) => ({ ...nt }));
      const tail = this._phrase(rng, keep.length ? keep[keep.length - 1].i : 0, 'answer')
        .map((nt) => ({ ...nt, step: nt.step + 8 }))
        .filter((nt) => nt.step < STEPS - 2);
      const lastKeep = keep[keep.length - 1];
      if (lastKeep && lastKeep.step + lastKeep.len > 8) lastKeep.len = 8 - lastKeep.step;
      notes = keep.concat(tail);
      const last = notes[notes.length - 1];
      last.len = Math.max(1, STEPS - 2 - last.step);
      last.i = 0; last.midi = pent(this.key.root, 0);
      if (form === "A''") last.bend = -1;
    }
    this.n++;
    return { form, notes, steps: STEPS };
  }
}

// ------------------------------------------------------------------ 흰 등 아르페지오
// i(add9) 화음 사다리: 으뜸, 단3, 5, 9(=14), 옥타브(12), 단3+12 ...
const LAMP_TONES = [0, 3, 7, 14, 12, 15, 19, 26];

/**
 * 흰 등 아르페지오 한 바퀴(16칸). cycle%3===2 이면 한 음을 반음 올려 '틀리게' 만든다.
 * → [{midi, vel, wrong}] 16개 (null은 쉼)
 */
export function lampPattern(key, cycle, seed = '') {
  const rng = makeRng(hashString('lamp#' + (seed || key.seed) + '#' + cycle));
  const base = key.root + 12;
  const up = [0, 1, 2, 3, 4, 5, 6, 7];
  const order = up.concat(up.slice(1, 7).reverse()).concat([0, 2]);
  const wrongAt = cycle % 3 === 2 ? 3 + Math.floor(rng() * 10) : -1;
  const out = [];
  for (let s = 0; s < STEPS; s++) {
    if (s === 15 && rng() < 0.5) { out.push(null); continue; }
    const tone = LAMP_TONES[order[s]];
    const wrong = s === wrongAt;
    out.push({ midi: base + tone + (wrong ? 1 : 0), vel: s % 4 === 0 ? 1 : 0.62 + rng() * 0.2, wrong });
  }
  return out;
}

// ------------------------------------------------------------------ 보스
/** 보스 한 마디(16칸, 16분음표) 패턴. phase 1..4 — 페이즈마다 레이어가 하나씩 는다. */
export function bossPattern(phase = 1, bar = 0) {
  const ph = Math.max(1, Math.min(4, phase | 0));
  const kick = [0, 3, 8, 10];
  if (bar % 4 === 3) kick.push(14);
  const plate = ph >= 2 ? [4, 12] : [];
  if (ph >= 2 && bar % 2 === 1) plate.push(15);
  const toms = ph >= 3 ? (bar % 2 === 1 ? [11, 13, 14, 15] : [6, 7]) : [];
  const whine = ph >= 4;
  return { kick, plate, toms, whine, layers: layersFor(ph) };
}

/** 페이즈별 활성 레이어 이름. 1: 킥+합창 둘, 2: +금속 판, 3: +합창 셋째·북 연타, 4: +높은 유리 울음 */
export function layersFor(phase) {
  const L = ['drone', 'kick', 'choir'];
  if (phase >= 2) L.push('plate');
  if (phase >= 3) L.push('choir3', 'toms');
  if (phase >= 4) L.push('whine');
  return L;
}

/** 합창 화음(마디마다). 근음·단2도 충돌·5도. 상대 반음. */
export const BOSS_CHORDS = [[0, 1, 7], [-2, -1, 5], [3, 4, 10], [-4, -3, 3]];
export function bossChord(key, bar) {
  const c = BOSS_CHORDS[mod(bar, BOSS_CHORDS.length)];
  const base = key.root - 12;
  return c.map((s) => base + s);
}

// ------------------------------------------------------------------ 몸의 신호 (GDD §5.5)
/** 실제 체력 비율 → 심장 박동 BPM. 30% 이상이면 0(꺼짐). 30%→70 BPM, 0%→130 BPM 선형. */
export function heartbeatBpm(hpFrac) {
  if (!(hpFrac < 0.3)) return 0;
  const k = 1 - Math.max(0, hpFrac) / 0.3;
  return 70 + 60 * k;
}

// ------------------------------------------------------------------ 믹스 우선순위 (GDD §24)
/** 높을수록 우선. 상위 채널이 울리면 하위 채널을 잠깐 낮춘다. */
export const MIX_PRIORITY = { maleum: 4, impact: 3, cue: 2, music: 1 };
/** 우선순위 채널별 음악 덕킹 깊이(dB)와 유지 시간(초). */
export const DUCK_RULES = {
  maleum: { music: -9, sfx: -3, amb: -4, hold: 0.5 },
  impact: { music: -5, hold: 0.25 },
  cue: { music: -3, hold: 0.35 },
};
export const COMBAT_DUCK_DB = -6;

/** dB → 선형 이득 */
export const dbToGain = (db) => Math.pow(10, db / 20);

/** 마름 띠링 주파수(GDD §5.2): s1·s2 = 1320·1980 Hz, [수확] = 반음 낮게 느리게. */
export function chimeSpec(stage = 1) {
  const harvest = stage >= 3;
  const semi = harvest ? Math.pow(2, -1 / 12) : 1;
  return {
    f1: 1320 * semi, f2: 1980 * semi,
    dur: harvest ? 0.46 : 0.25,
    gap: harvest ? 0.11 : 0.06,
    detune: harvest ? 22 : 0,
    slide: harvest ? 0.965 : 1,
  };
}
