// 절차 생성 효과음 뱅크 (GDD §24, §5.2). 모든 소리는 host 헬퍼(_tone/_noise/_fm)나 직접 만든 노드 몇 개로
// 예약되고, 끝나면 스스로 연결을 끊는다. 이름 → 함수 표 하나(SFX)에 모여 있다.
//
// 우선순위 채널(core/audio.js priority): maleum(마름 알림) > impact(피격·튕겨내기) > cue(적 예비동작) > 음악.
import { chimeSpec } from './darkTheory.js';

const BELL_FREQ = [261.63, 293.66, 329.63, 392.0, 440.0];
const BELL_FINAL = 130.81;
const rnd = Math.random;
const rr = (a, b) => a + rnd() * (b - a);

/** FM 종(봉화·흰 등 공용). n = 1..5, 0은 큰 종. */
export function windBell(h, n, t, v = 1, opts = {}) {
  const final = n === 0;
  const f = (final ? BELL_FINAL : BELL_FREQ[Math.max(0, Math.min(4, n - 1))]) * (opts.pitch ?? 1);
  const dur = final ? 8 : 5;
  const partials = [{ m: 1, g: 1, d: 1 }, { m: 2.0, g: 0.38, d: 0.6 }, { m: 3.0, g: 0.16, d: 0.36 }];
  partials.forEach((p, i) => {
    h._fm({ f: f * p.m * (1 + i * 0.0016), ratio: 1.4, index: final ? 2.6 : 2.2, indexEnd: 0.12, t, a: 0.004, d: dur * p.d, peak: 0.11 * v * p.g, wet: 0.5, pan: opts.pan });
  });
  h._noise({ t, a: 0.001, d: 0.05, peak: 0.04 * v, freq: 3000, q: 1.4 });
  h._tone({ freq: f / 2, type: 'sine', t, a: 0.03, d: dur * 0.8, peak: (final ? 0.07 : 0.04) * v, wet: 0.3 });
  h.duck(final ? -12 : -9, final ? 5 : 3);
}

// ------------------------------------------------------------------ 직접 노드를 만드는 소리들
function screech(h, t, v, p, pan, dur = 0.62) {
  const c = h.ctx;
  const o = c.createOscillator(); o.type = 'sawtooth';
  const f0 = 360 * p;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f0 * 1.75, t + dur * 0.3);
  o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + dur);
  const lfo = c.createOscillator(); lfo.frequency.value = 31;
  const lg = c.createGain(); lg.gain.value = 26 * p;
  lfo.connect(lg).connect(o.frequency);
  const b1 = c.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = 1080 * p; b1.Q.value = 5;
  const b2 = c.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = 1680 * p; b2.Q.value = 7;
  const g2 = c.createGain(); g2.gain.value = 0.7;
  const amp = c.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.2 * v, t + 0.04);
  amp.gain.setTargetAtTime(0.12 * v, t + 0.15, 0.1);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(b1).connect(amp);
  o.connect(b2).connect(g2).connect(amp);
  const route = h._route(amp, { pan, wet: 0.25 });
  o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  h._track(o, b1, b2, g2, amp, ...route);
  h._track(lfo, lg);
  h._noise({ t, a: 0.02, d: dur * 0.8, peak: 0.06 * v, freq: 2600 * p, q: 1.5, pan });
}

function roar(h, t, v, p, pan, dur = 2.2) {
  const c = h.ctx;
  const o1 = c.createOscillator(); o1.type = 'sawtooth';
  const o2 = c.createOscillator(); o2.type = 'sawtooth'; o2.detune.value = 17;
  const sub = c.createOscillator(); sub.type = 'sine';
  for (const [o, m] of [[o1, 1], [o2, 1], [sub, 0.5]]) {
    o.frequency.setValueAtTime(74 * p * m, t);
    o.frequency.linearRampToValueAtTime(88 * p * m, t + dur * 0.25);
    o.frequency.exponentialRampToValueAtTime(50 * p * m, t + dur);
  }
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3;
  bp.frequency.setValueAtTime(380, t);
  bp.frequency.linearRampToValueAtTime(720, t + dur * 0.3);
  bp.frequency.linearRampToValueAtTime(330, t + dur);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500;
  const amp = c.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.32 * v, t + 0.25);
  amp.gain.setTargetAtTime(0.2 * v, t + 0.6, 0.4);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const sg = c.createGain(); sg.gain.value = 0.9;
  o1.connect(bp); o2.connect(bp); bp.connect(lp).connect(amp);
  sub.connect(sg).connect(amp);
  const route = h._route(amp, { pan, wet: 0.45 });
  for (const o of [o1, o2, sub]) { o.start(t); o.stop(t + dur + 0.05); }
  h._track(o1, bp, lp, amp, ...route);
  h._track(o2);
  h._track(sub, sg);
  h._noise({ t, a: 0.15, d: dur * 0.9, peak: 0.14 * v, freq: 520, type: 'lowpass', q: 0.7, buf: 'brown', pan, wet: 0.3 });
}

function creak(h, t, v, p, pan, bus) {
  const c = h.ctx;
  const dur = rr(0.5, 1.2);
  const o = c.createOscillator(); o.type = 'sawtooth';
  const f = rr(65, 140) * p;
  o.frequency.setValueAtTime(f, t);
  o.frequency.linearRampToValueAtTime(f * rr(0.7, 1.35), t + dur);
  const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = rr(11, 22);
  const lg = c.createGain(); lg.gain.value = f * 0.35;
  lfo.connect(lg).connect(o.frequency);
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rr(700, 1300); bp.Q.value = 4;
  const amp = c.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.linearRampToValueAtTime(0.05 * v, t + dur * 0.3);
  amp.gain.linearRampToValueAtTime(0.0001, t + dur);
  o.connect(bp).connect(amp);
  const route = h._route(amp, { bus, pan, wet: 0.3 });
  o.start(t); lfo.start(t); o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  h._track(o, bp, amp, ...route);
  h._track(lfo, lg);
}

function rewind(h, t, v, dur) {
  const c = h.ctx;
  const s = c.createBufferSource(); s.buffer = h._noiseBuf; s.loop = true;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(180, t);
  bp.frequency.exponentialRampToValueAtTime(6000, t + dur);
  const o = c.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(55, t);
  o.frequency.exponentialRampToValueAtTime(880, t + dur);
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
  const og = c.createGain(); og.gain.value = 0.22;
  const trem = c.createGain(); trem.gain.value = 0.7;
  const lfo = c.createOscillator(); lfo.frequency.setValueAtTime(5, t); lfo.frequency.linearRampToValueAtTime(14, t + dur);
  const lg = c.createGain(); lg.gain.value = 0.3;
  lfo.connect(lg).connect(trem.gain);
  const amp = c.createGain();
  // 역재생: 소리가 거꾸로 부풀었다가 끝에서 뚝 끊긴다
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(0.26 * v, t + dur);
  amp.gain.linearRampToValueAtTime(0.0001, t + dur + 0.03);
  s.connect(bp).connect(trem);
  o.connect(lp).connect(og).connect(trem);
  trem.connect(amp);
  const route = h._route(amp, { wet: 0.3 });
  const end = t + dur + 0.06;
  s.start(t, rnd()); o.start(t); lfo.start(t);
  s.stop(end); o.stop(end); lfo.stop(end);
  h._track(s, bp, trem, amp, ...route);
  h._track(o, lp, og);
  h._track(lfo, lg);
  h._noise({ t: t + dur, a: 0.001, d: 0.02, peak: 0.25 * v, freq: 3000, q: 0.8 });
}

function caw(h, t, v, p, pan, bus) {
  h._fm({ f: 600 * p, fEnd: 430 * p, ratio: 0.5, index: 4.5, indexEnd: 2.2, t, a: 0.015, d: 0.19, peak: 0.05 * v, pan, bus, wet: 0.25 });
  h._noise({ t, a: 0.01, d: 0.17, peak: 0.035 * v, freq: 1500 * p, q: 2.2, pan, bus });
}

function fireCrackle(h, t, v, n = 8, pan, bus) {
  for (let k = 0; k < n; k++) {
    h._noise({ t: t + rnd() * 0.9, a: 0.001, d: rr(0.006, 0.02), peak: rr(0.04, 0.11) * v, freq: rr(1800, 5200), q: 3, pan, bus });
  }
  h._noise({ t, a: 0.2, d: 0.8, peak: 0.04 * v, freq: 300, type: 'lowpass', q: 0.6, buf: 'brown', pan, bus });
}

function chime(h, t, v, stage) {
  const s = chimeSpec(stage);
  const bus = h.maleumBus;
  const f1 = s.f1, f2 = s.f2;
  h._tone({ freq: f1, slideTo: s.slide !== 1 ? f1 * s.slide : null, type: 'sine', t, a: 0.003, d: s.dur, peak: 0.1 * v, bus, wet: 0.15 });
  h._tone({ freq: f2, slideTo: s.slide !== 1 ? f2 * s.slide : null, type: 'sine', t: t + s.gap, a: 0.003, d: s.dur, peak: 0.085 * v, bus, wet: 0.15 });
  if (s.detune) {
    h._tone({ freq: f1, detune: s.detune, slideTo: f1 * s.slide * 0.99, type: 'sine', t: t + 0.01, a: 0.004, d: s.dur * 1.1, peak: 0.06 * v, bus, wet: 0.3 });
    h._tone({ freq: f2, detune: -s.detune * 0.8, slideTo: f2 * s.slide * 0.985, type: 'sine', t: t + s.gap + 0.012, a: 0.004, d: s.dur * 1.2, peak: 0.05 * v, bus, wet: 0.3 });
    h._tone({ freq: 82.4, type: 'sine', t, a: 0.05, d: s.dur * 2.2, peak: 0.06 * v, bus });
  }
  h.priority('maleum');
}

function stampThud(h, t, v) {
  const bus = h.maleumBus;
  h._noise({ t, a: 0.002, d: 0.18, peak: 0.5 * v, freq: 120, type: 'lowpass', q: 0.7, buf: 'brown', bus });
  h._tone({ freq: 60, type: 'sine', t, a: 0.003, d: 0.18, peak: 0.42 * v, bus });
  h._noise({ t, a: 0.001, d: 0.03, peak: 0.05 * v, freq: 1800, q: 1, bus });
  h.priority('maleum');
}

const STEP_SURF = {
  grass: { f: 1000, q: 0.8, d: 0.07, buf: 'pink' },
  ash: { f: 760, q: 0.7, d: 0.08, buf: 'pink' },
  sand: { f: 700, q: 0.7, d: 0.08 },
  salt: { f: 2600, q: 1.3, d: 0.06 },
  stone: { f: 2100, q: 1.4, d: 0.05 },
  rock: { f: 2100, q: 1.4, d: 0.05 },
  snow: { f: 880, q: 0.5, d: 0.12, buf: 'pink' },
  ice: { f: 3200, q: 2, d: 0.04 },
  wood: { f: 520, q: 2.4, d: 0.06, thump: 170 },
  metal: { f: 2900, q: 3, d: 0.05, ring: 1900 },
  water: { f: 1300, q: 0.6, d: 0.16, slide: 600 },
  mud: { f: 420, q: 0.9, d: 0.1, buf: 'brown' },
};

// ------------------------------------------------------------------ 이름 → 소리
// 각 항목: (h, t, v, p, o) — v 볼륨, p 피치 배수, o 원래 옵션(pan, bus, stage, bpm 등)
const SFX = {
  // ---- 마름 (GDD §5.2)
  maleumChime: (h, t, v, p, o) => chime(h, t, v, o.stage ?? h._stage ?? 1),
  chime: (h, t, v, p, o) => chime(h, t, v, o.stage ?? 1),
  notify: (h, t, v, p, o) => chime(h, t, v, o.stage ?? 1),
  alert: (h, t, v, p, o) => chime(h, t, v, o.stage ?? 1),
  stampThud: (h, t, v) => stampThud(h, t, v),
  stamp: (h, t, v) => stampThud(h, t, v),
  judge: (h, t, v) => stampThud(h, t, v),
  ripen: (h, t, v) => {
    chime(h, t, v * 0.8, 1);
    [1320, 1760, 1980, 2640].forEach((f, i) => h._fm({ f: f * 0.5, ratio: 1.41, index: 1.5, indexEnd: 0.1, t: t + 0.35 + i * 0.16, d: 1.6, peak: 0.035 * v, bus: h.maleumBus, wet: 0.5 }));
    h._tone({ freq: 55, type: 'sine', t: t + 0.3, a: 0.6, d: 2.4, peak: 0.08 * v, bus: h.maleumBus });
  },
  levelUp: (h, t, v, p, o) => SFX.ripen(h, t, v, p, o),

  // ---- 전투 (GDD §24)
  swingLight: (h, t, v, p, o) => {
    h._noise({ t, a: 0.01, d: 0.13, peak: 0.16 * v, freq: 700 * p, slideTo: 2600 * p, q: 1.2, buf: 'pink', pan: o.pan });
  },
  swingHeavy: (h, t, v, p, o) => {
    h._noise({ t, a: 0.04, d: 0.28, peak: 0.2 * v, freq: 340 * p, slideTo: 1500 * p, q: 1.0, buf: 'pink', pan: o.pan });
    h._tone({ freq: 92 * p, slideTo: 58 * p, type: 'sine', t: t + 0.04, a: 0.02, d: 0.2, peak: 0.08 * v });
  },
  swing: (h, t, v, p, o) => (o.kind === 'heavy' || o.heavy ? SFX.swingHeavy : SFX.swingLight)(h, t, v, p, o),
  hitFlesh: (h, t, v, p, o) => {
    const k = o.heavy ? 1.3 : 1;
    h._noise({ t, a: 0.002, d: 0.12, peak: 0.3 * v * k, freq: 900 * p, type: 'lowpass', q: 0.7, pan: o.pan });
    h._tone({ freq: 120 * p, slideTo: 55, type: 'sine', t, a: 0.002, d: 0.12, peak: 0.4 * v * k, pan: o.pan });
    h._noise({ t: t + 0.01, a: 0.004, d: 0.18, peak: 0.09 * v, freq: 380 * p, q: 2, buf: 'brown', pan: o.pan });
    h.priority('impact');
  },
  hitMetal: (h, t, v, p, o) => {
    h._fm({ f: 1700 * p, ratio: 2.76, index: 4, indexEnd: 0.3, t, a: 0.001, d: 0.45, peak: 0.08 * v, pan: o.pan, wet: 0.25 });
    h._fm({ f: 2450 * p, ratio: 1.41, index: 2, indexEnd: 0.2, t, a: 0.001, d: 0.3, peak: 0.045 * v, pan: o.pan });
    h._noise({ t, a: 0.001, d: 0.03, peak: 0.2 * v, freq: 4000, type: 'highpass', q: 0.7, pan: o.pan });
    h._tone({ freq: 140 * p, type: 'sine', t, a: 0.002, d: 0.08, peak: 0.15 * v });
    h.priority('impact');
  },
  hitPaper: (h, t, v, p, o) => {
    h._noise({ t, a: 0.002, d: 0.09, peak: 0.18 * v, freq: 3000 * p, q: 0.8, pan: o.pan });
    h._noise({ t: t + 0.05, a: 0.002, d: 0.07, peak: 0.1 * v, freq: 2400 * p, q: 0.9, pan: o.pan });
    h._tone({ freq: 160 * p, slideTo: 80, type: 'sine', t, a: 0.002, d: 0.1, peak: 0.25 * v });
    h.priority('impact');
  },
  hit: (h, t, v, p, o) => {
    const m = o.material || o.mat || o.surface;
    (m === 'metal' ? SFX.hitMetal : m === 'paper' || m === 'maleum' ? SFX.hitPaper : SFX.hitFlesh)(h, t, v, p, o);
  },
  parry: (h, t, v, p, o) => {
    h._tone({ freq: 3200 * p, type: 'sine', t, a: 0.001, d: 0.6, peak: 0.11 * v, wet: 0.35, pan: o.pan });
    h._fm({ f: 3200 * p, ratio: 1.5, index: 1.2, indexEnd: 0.1, t, a: 0.001, d: 0.45, peak: 0.045 * v, pan: o.pan });
    h._tone({ freq: 4800 * p, type: 'sine', t, a: 0.001, d: 0.2, peak: 0.025 * v });
    h._noise({ t, a: 0.0005, d: 0.015, peak: 0.3 * v, freq: 6000, type: 'highpass', q: 0.7 });
    h.priority('impact', 0.4);
  },
  guardBlock: (h, t, v, p, o) => {
    h._tone({ freq: 180 * p, slideTo: 120 * p, type: 'triangle', t, a: 0.002, d: 0.12, peak: 0.25 * v, pan: o.pan });
    h._noise({ t, a: 0.002, d: 0.1, peak: 0.2 * v, freq: 800 * p, q: 1, pan: o.pan });
    h._fm({ f: 1100 * p, ratio: 2.4, index: 2, indexEnd: 0.2, t, a: 0.001, d: 0.15, peak: 0.03 * v });
    h.priority('impact');
  },
  block: (h, t, v, p, o) => SFX.guardBlock(h, t, v, p, o),
  guardBreak: (h, t, v, p, o) => {
    h._noise({ t, a: 0.002, d: 0.3, peak: 0.3 * v, freq: 1500, type: 'lowpass', q: 0.8, buf: 'brown', pan: o.pan });
    h._tone({ freq: 90 * p, slideTo: 40, type: 'square', t, a: 0.003, d: 0.25, peak: 0.08 * v, filter: { freq: 500 } });
    h._fm({ f: 900 * p, ratio: 2.9, index: 3, indexEnd: 0.4, t: t + 0.02, d: 0.35, peak: 0.04 * v });
    h.priority('impact', 0.5);
  },
  execute: (h, t, v, p, o) => {
    h._tone({ freq: 70 * p, slideTo: 32, type: 'sine', t, a: 0.003, d: 0.6, peak: 0.5 * v });
    h._noise({ t, a: 0.002, d: 0.3, peak: 0.35 * v, freq: 1200, slideTo: 300, type: 'lowpass', q: 0.8, buf: 'brown', pan: o.pan });
    h._noise({ t: t + 0.05, a: 0.004, d: 0.2, peak: 0.16 * v, freq: 500, q: 2, pan: o.pan });
    h._tone({ freq: 46, type: 'sine', t: t + 0.08, a: 0.05, d: 1.2, peak: 0.18 * v, wet: 0.35 });
    h.duck(-8, 0.6);
    h.priority('impact');
  },
  stagger: (h, t, v, p, o) => {
    h._noise({ t, a: 0.002, d: 0.15, peak: 0.16 * v, freq: 900 * p, q: 1.5, pan: o.pan });
    h._tone({ freq: 110 * p, slideTo: 70, type: 'square', t, a: 0.003, d: 0.15, peak: 0.05 * v, filter: { freq: 420 } });
  },
  broken: (h, t, v, p, o) => {
    SFX.stagger(h, t, v * 1.3, p * 0.8, o);
    SFX.glassCrack(h, t + 0.03, v * 0.5, p * 0.7, o);
    h.priority('impact');
  },
  poiseBreak: (h, t, v, p, o) => SFX.broken(h, t, v, p, o),
  kill: (h, t, v, p, o) => {
    h._tone({ freq: 90 * p, slideTo: 48, type: 'sine', t, a: 0.004, d: 0.3, peak: 0.3 * v });
    h._noise({ t, a: 0.004, d: 0.25, peak: 0.12 * v, freq: 400, type: 'lowpass', q: 0.6, buf: 'brown', pan: o.pan });
  },
  // ---- 타격감 (docs/FUN_ACTION.md)
  justDodge: (h, t, v, p, o) => { // 완벽 회피: 공기가 빨려 들어갔다가 낮게 울린다
    h._noise({ t, a: 0.06, d: 0.34, peak: 0.16 * v, freq: 2400 * p, slideTo: 420 * p, q: 1.4, buf: 'pink', pan: o.pan });
    h._tone({ freq: 196 * p, slideTo: 98 * p, type: 'sine', t: t + 0.02, a: 0.02, d: 0.55, peak: 0.16 * v, wet: 0.4 });
    h._tone({ freq: 1568 * p, type: 'sine', t: t + 0.03, a: 0.004, d: 0.3, peak: 0.03 * v, wet: 0.5 });
    h.duck(-5, 0.45);
    h.priority('impact', 0.3);
  },
  perfectParry: (h, t, v, p, o) => { // 완벽 방어: 튕겨내기보다 높고 길게, 아래에 묵직한 한 번
    SFX.parry(h, t, v, p * 1.18, o);
    h._fm({ f: 4200 * p, ratio: 1.5, index: 1.6, indexEnd: 0.1, t: t + 0.015, a: 0.001, d: 0.7, peak: 0.05 * v, wet: 0.5, pan: o.pan });
    h._tone({ freq: 82 * p, slideTo: 44, type: 'sine', t, a: 0.002, d: 0.3, peak: 0.34 * v });
    h.duck(-6, 0.35);
  },
  finisher: (h, t, v, p, o) => { // 무리의 마지막 적을 쓰러뜨림
    h._tone({ freq: 74 * p, slideTo: 36, type: 'sine', t, a: 0.003, d: 0.7, peak: 0.42 * v });
    h._noise({ t, a: 0.003, d: 0.4, peak: 0.2 * v, freq: 900, slideTo: 220, type: 'lowpass', q: 0.7, buf: 'brown', pan: o.pan });
    h._tone({ freq: 49, type: 'sine', t: t + 0.1, a: 0.08, d: 1.3, peak: 0.12 * v, wet: 0.4 });
    h.duck(-7, 0.7);
    h.priority('impact');
  },
  chargeReady: (h, t, v, p) => { // 강공격 차지 끝
    h._tone({ freq: 1320 * p, type: 'sine', t, a: 0.002, d: 0.16, peak: 0.035 * v, wet: 0.3 });
    h._noise({ t, a: 0.002, d: 0.05, peak: 0.06 * v, freq: 3200, q: 2 });
  },
  skillStart: (h, t, v, p, o) => { // 무기 기술 시작: 옷자락과 숨
    h._noise({ t, a: 0.03, d: 0.22, peak: 0.12 * v, freq: 420 * p, slideTo: 1500 * p, q: 0.9, buf: 'pink', pan: o.pan });
    h._tone({ freq: 110 * p, slideTo: 150 * p, type: 'triangle', t, a: 0.02, d: 0.2, peak: 0.05 * v, filter: { freq: 600 } });
  },
  groundSlam: (h, t, v, p, o) => { // 땅 찍기
    h._tone({ freq: 64 * p, slideTo: 30, type: 'sine', t, a: 0.002, d: 0.5, peak: 0.5 * v });
    h._noise({ t, a: 0.002, d: 0.35, peak: 0.26 * v, freq: 500, slideTo: 140, type: 'lowpass', q: 0.6, buf: 'brown', pan: o.pan });
    h._noise({ t: t + 0.05, a: 0.02, d: 0.5, peak: 0.07 * v, freq: 1800, slideTo: 700, q: 0.7, buf: 'pink' });
    h.priority('impact');
  },
  staminaEmpty: (h, t, v) => { // 기력 부족: 마른 헛숨
    h._noise({ t, a: 0.01, d: 0.12, peak: 0.07 * v, freq: 900, slideTo: 500, q: 1.2, buf: 'pink' });
    h._tone({ freq: 150, slideTo: 110, type: 'triangle', t, a: 0.004, d: 0.1, peak: 0.04 * v, filter: { freq: 500 } });
  },
  comboTick: (h, t, v, p) => h._tone({ freq: 520 * p, type: 'sine', t, a: 0.002, d: 0.05, peak: 0.02 * v }),
  dodgeCloth: (h, t, v, p, o) => {
    h._noise({ t, a: 0.02, d: 0.2, peak: 0.13 * v, freq: 1300 * p, slideTo: 600 * p, q: 0.9, buf: 'pink', pan: o.pan });
    h._noise({ t: t + 0.12, a: 0.01, d: 0.1, peak: 0.06 * v, freq: 500, type: 'lowpass', q: 0.6, buf: 'brown' });
  },
  dodge: (h, t, v, p, o) => SFX.dodgeCloth(h, t, v, p, o),
  roll: (h, t, v, p, o) => SFX.dodgeCloth(h, t, v, p, o),
  windup: (h, t, v, p, o) => {
    if (o.unparryable) return SFX.unparryable(h, t, v, p, o);
    h._tone({ freq: 2600 * p, type: 'sine', t, a: 0.004, d: 0.12, peak: 0.03 * v, pan: o.pan, wet: 0.2 });
    h._noise({ t, a: 0.004, d: 0.05, peak: 0.03 * v, freq: 6000, type: 'highpass', q: 0.7, pan: o.pan });
    h.priority('cue');
  },
  unparryable: (h, t, v, p, o) => {
    h._tone({ freq: 70 * p, slideTo: 48, type: 'sine', t, a: 0.004, d: 0.5, peak: 0.34 * v, wet: 0.3 });
    h._noise({ t, a: 0.003, d: 0.3, peak: 0.2 * v, freq: 200, type: 'lowpass', q: 0.7, buf: 'brown', wet: 0.3, pan: o.pan });
    h._tone({ freq: 62 * p, slideTo: 44, type: 'sine', t: t + 0.18, a: 0.004, d: 0.4, peak: 0.2 * v });
    h.priority('cue', 0.6);
  },
  enemyScreech: (h, t, v, p, o) => screech(h, t, v, p, o.pan, o.duration),
  screech: (h, t, v, p, o) => screech(h, t, v, p, o.pan, o.duration),
  scream: (h, t, v, p, o) => screech(h, t, v, p * 1.2, o.pan, 0.8),
  bossRoar: (h, t, v, p, o) => { roar(h, t, v, p, o.pan, o.duration); h.duck(-9, 1.5); },
  roar: (h, t, v, p, o) => { roar(h, t, v, p, o.pan, o.duration); h.duck(-9, 1.5); },
  lock: (h, t, v) => {
    h._tone({ freq: 1800, type: 'sine', t, a: 0.002, d: 0.03, peak: 0.035 * v });
    h._tone({ freq: 900, type: 'sine', t: t + 0.03, a: 0.002, d: 0.04, peak: 0.03 * v });
  },
  death: (h, t, v) => {
    h._tone({ freq: 80, slideTo: 30, type: 'sine', t, a: 0.004, d: 1.2, peak: 0.4 * v });
    h._noise({ t, a: 0.01, d: 1.0, peak: 0.12 * v, freq: 900, slideTo: 120, type: 'lowpass', q: 0.6, buf: 'brown' });
    h._tone({ freq: 55, type: 'sine', t: t + 0.4, a: 0.8, d: 2.4, peak: 0.06 * v, wet: 0.5 });
    h.duck(-14, 2.4);
  },
  hurt: (h, t, v, p, o) => {
    SFX.hitFlesh(h, t, v * 0.8, p, o);
    h._noise({ t: t + 0.03, a: 0.01, d: 0.16, peak: 0.06 * v, freq: 1100, q: 1.2, buf: 'pink' });
  },

  // ---- 적 (enemies·bosses가 부르는 이름)
  tellFlash: (h, t, v, p, o) => SFX.windup(h, t, v, p, { ...o, unparryable: false }),
  tellDrum: (h, t, v, p, o) => SFX.unparryable(h, t, v, p, o),
  enemySwing: (h, t, v, p, o) => SFX.swingHeavy(h, t, v * 0.9, p * 0.8, o),
  enemyParry: (h, t, v, p, o) => { SFX.hitMetal(h, t, v, p * 1.15, o); h._noise({ t, a: 0.0005, d: 0.015, peak: 0.2 * v, freq: 5000, type: 'highpass', q: 0.7, pan: o.pan }); },
  enemyDodge: (h, t, v, p, o) => SFX.dodgeCloth(h, t, v * 0.8, p * 0.8, o),
  enemyGrab: (h, t, v, p, o) => {
    h._noise({ t, a: 0.01, d: 0.18, peak: 0.16 * v, freq: 500 * p, slideTo: 1400 * p, q: 0.9, buf: 'pink', pan: o.pan });
    SFX.thud(h, t + 0.12, v * 0.9, p, o);
    h.priority('impact');
  },
  grabEscape: (h, t, v, p, o) => { SFX.dodgeCloth(h, t, v, p * 1.1, o); SFX.thud(h, t + 0.1, v * 0.6, p * 1.2, o); },
  enemyDrink: (h, t, v, p, o) => {
    for (let k = 0; k < 3; k++) h._tone({ freq: 170 - k * 18, slideTo: 110, type: 'sine', t: t + k * 0.2, a: 0.01, d: 0.12, peak: 0.07 * v, filter: { freq: 600 }, pan: o.pan });
  },
  enemyBlind: (h, t, v, p, o) => { screech(h, t, v * 0.7, p * 1.25, o.pan, 0.35); h._noise({ t, a: 0.01, d: 0.4, peak: 0.05 * v, freq: 3500, type: 'highpass', q: 0.6, pan: o.pan }); },
  enemyBurrow: (h, t, v, p, o) => {
    h._noise({ t, a: 0.2, d: 0.6, peak: 0.16 * v, freq: 400 * p, type: 'lowpass', q: 0.7, buf: 'brown', pan: o.pan });
    for (let k = 0; k < 5; k++) h._noise({ t: t + rnd() * 0.6, a: 0.002, d: 0.03, peak: 0.05 * v, freq: rr(1200, 2600), q: 2, pan: o.pan });
  },
  enemyEmerge: (h, t, v, p, o) => {
    h._noise({ t, a: 0.005, d: 0.35, peak: 0.24 * v, freq: 700 * p, slideTo: 250, type: 'lowpass', q: 0.7, buf: 'brown', pan: o.pan });
    screech(h, t + 0.15, v * 0.55, p, o.pan, 0.45);
  },
  enemyDeath: (h, t, v, p, o) => {
    h._tone({ freq: 140 * p, slideTo: 58 * p, type: 'sawtooth', t, a: 0.05, d: 0.8, peak: 0.07 * v, filter: { type: 'bandpass', freq: 520, q: 3 }, pan: o.pan, wet: 0.3 });
    SFX.kill(h, t + 0.5, v * 0.8, p, o);
  },
  seedHatch: (h, t, v, p, o) => {
    for (let k = 0; k < 4; k++) h._noise({ t: t + k * rr(0.04, 0.09), a: 0.002, d: 0.05, peak: 0.08 * v, freq: rr(700, 1300) * p, q: 2.5, pan: o.pan });
    h._noise({ t: t + 0.1, a: 0.02, d: 0.3, peak: 0.08 * v, freq: 380, q: 1.5, buf: 'brown', pan: o.pan });
  },
  shieldHit: (h, t, v, p, o) => { SFX.guardBlock(h, t, v, p * 0.85, o); SFX.hitMetal(h, t, v * 0.5, p * 0.6, o); },
  wolfHowl: (h, t, v, p, o) => {
    h._tone({ freq: 300 * p, slideTo: 520 * p, type: 'sawtooth', t, a: 0.4, d: 0.9, peak: 0.05 * v, filter: { type: 'bandpass', freq: 900, q: 3 }, pan: o.pan, wet: 0.6 });
    h._tone({ freq: 520 * p, slideTo: 360 * p, type: 'sawtooth', t: t + 1.25, a: 0.05, d: 1.1, peak: 0.045 * v, filter: { type: 'bandpass', freq: 800, q: 3 }, pan: o.pan, wet: 0.6 });
  },
  houndGrowl: (h, t, v, p, o) => SFX.growl(h, t, v, p * 0.85, o),
  houndBite: (h, t, v, p, o) => {
    h._noise({ t, a: 0.001, d: 0.05, peak: 0.2 * v, freq: 1800 * p, q: 1.5, pan: o.pan });
    SFX.hitFlesh(h, t + 0.02, v * 0.6, p * 1.2, o);
  },
  deerCrash: (h, t, v, p, o) => {
    SFX.thud(h, t, v * 1.2, p * 0.8, o);
    for (let k = 0; k < 6; k++) h._noise({ t: t + rnd() * 0.5, a: 0.002, d: rr(0.03, 0.08), peak: 0.1 * v, freq: rr(900, 2400), q: 2.5, pan: o.pan });
    h._noise({ t, a: 0.05, d: 0.6, peak: 0.1 * v, freq: 1200, q: 0.8, buf: 'pink', pan: o.pan });
  },
  // 적 기척(enemies CUES, 32 m 안에서 0.6 배로 울린다) — 낮고 짧게, 위치를 알려 주는 정도만
  scrape: (h, t, v, p, o) => { // 쭉정이·뒷걸음: 마른 발을 끄는 소리
    h._noise({ t, a: 0.03, d: 0.32, peak: 0.07 * v, freq: 1500 * p, slideTo: 900 * p, q: 1.4, pan: o.pan });
    h._noise({ t: t + 0.05, a: 0.01, d: 0.12, peak: 0.04 * v, freq: 3200 * p, q: 2.5, pan: o.pan });
  },
  wetDrag: (h, t, v, p, o) => { // 덜 익은 것: 젖은 몸을 끄는 소리
    h._noise({ t, a: 0.05, d: 0.45, peak: 0.08 * v, freq: 520 * p, slideTo: 300 * p, q: 1.1, buf: 'brown', pan: o.pan });
    for (let k = 0; k < 3; k++) h._tone({ freq: rr(140, 220) * p, slideTo: 90 * p, type: 'sine', t: t + 0.08 + k * rr(0.08, 0.14), a: 0.004, d: 0.05, peak: 0.03 * v, filter: { freq: 500 }, pan: o.pan });
  },
  plateCreak: (h, t, v, p, o) => { // 껍데기: 판이 서로 비비는 소리
    creak(h, t, v * 0.7, p * 0.7, o.pan, h.sfxBus);
    h._noise({ t: t + 0.1, a: 0.002, d: 0.04, peak: 0.04 * v, freq: 2400 * p, q: 4, pan: o.pan });
  },
  clickClack: (h, t, v, p, o) => { // 게: 집게 딸깍
    for (let k = 0; k < 4; k++) h._noise({ t: t + k * rr(0.07, 0.12), a: 0.0005, d: 0.012, peak: 0.09 * v, freq: rr(2600, 3600) * p, q: 5, pan: o.pan });
  },
  digging: (h, t, v, p, o) => { // 두더지: 흙을 긁어내는 소리
    for (let k = 0; k < 4; k++) h._noise({ t: t + k * rr(0.12, 0.2), a: 0.01, d: 0.09, peak: 0.07 * v, freq: rr(380, 620) * p, q: 0.9, buf: 'brown', pan: o.pan });
  },
  pilgrimBell: (h, t, v, p, o) => { // 눈 없는 순례자: 작은 금속 방울, 어둡게
    h._fm({ f: 1180 * p, ratio: 2.76, index: 1.4, indexEnd: 0.1, t, a: 0.002, d: 1.1, peak: 0.025 * v, pan: o.pan, wet: 0.5 });
    h._fm({ f: 1180 * p * 1.006, ratio: 2.76, index: 1.1, indexEnd: 0.1, t: t + 0.42, a: 0.002, d: 0.9, peak: 0.018 * v, pan: o.pan, wet: 0.5 });
  },
  pant: (h, t, v, p, o) => { // 늑대: 짧은 헐떡임 두 번
    for (let k = 0; k < 2; k++) h._noise({ t: t + k * 0.22, a: 0.02, d: 0.12, peak: 0.07 * v, freq: 1100 * p, slideTo: 800 * p, q: 1.2, buf: 'pink', pan: o.pan });
  },
  tick: (h, t, v, p, o) => { // 씨벌레: 마른 껍질 똑딱
    for (let k = 0; k < 3; k++) h._noise({ t: t + k * rr(0.05, 0.09), a: 0.0005, d: 0.008, peak: 0.07 * v, freq: 4200 * p, q: 6, pan: o.pan });
  },
  lanternCreak: (h, t, v, p, o) => { // 거둠이: 등을 매단 고리가 삐걱인다
    creak(h, t, v * 0.6, p * 1.3, o.pan, h.sfxBus);
    h._fm({ f: 760 * p, ratio: 3.1, index: 0.9, indexEnd: 0.05, t: t + 0.25, a: 0.002, d: 0.5, peak: 0.015 * v, pan: o.pan, wet: 0.4 });
  },
  crabFlip: (h, t, v, p, o) => { // 게가 뒤집힘
    SFX.thud(h, t, v * 0.9, p * 1.1, o);
    SFX.clickClack(h, t + 0.12, v * 0.8, p * 0.9, o);
    h.priority('impact', 0.5);
  },
  enemyBreak: (h, t, v, p, o) => SFX.broken(h, t, v, p, o), // 적 체간 무너짐
  bandage: (h, t, v, p, o) => {
    h._noise({ t, a: 0.01, d: 0.25, peak: 0.08 * v, freq: 2200 * p, slideTo: 1200 * p, q: 1.2, pan: o.pan });
    h._noise({ t: t + 0.32, a: 0.01, d: 0.18, peak: 0.06 * v, freq: 1900 * p, slideTo: 1400 * p, q: 1.2, pan: o.pan });
  },
  swap: (h, t, v, p, o) => {
    SFX.dodgeCloth(h, t, v * 0.5, p * 1.3, o);
    h._fm({ f: 1500 * p, ratio: 2.76, index: 2.5, indexEnd: 0.3, t: t + 0.12, a: 0.001, d: 0.25, peak: 0.04 * v, pan: o.pan });
  },

  // ---- 몸의 신호 (GDD §5.5)
  heartbeat: (h, t, v, p, o) => {
    const bpm = Math.max(40, Math.min(200, o.bpm || 80));
    const gap = Math.min(0.3, (60 / bpm) * 0.34);
    h._tone({ freq: 58, slideTo: 44, type: 'sine', t, a: 0.006, d: 0.12, peak: 0.36 * v, filter: { freq: 220 } });
    h._noise({ t, a: 0.003, d: 0.07, peak: 0.07 * v, freq: 120, type: 'lowpass', q: 0.6, buf: 'brown' });
    h._tone({ freq: 50, slideTo: 40, type: 'sine', t: t + gap, a: 0.006, d: 0.1, peak: 0.26 * v, filter: { freq: 200 } });
  },
  breath: (h, t, v, p, o) => {
    const kind = o.kind || 'both';
    if (kind === 'gasp') {
      h._noise({ t, a: 0.08, d: 0.25, peak: 0.16 * v, freq: 900 * p, slideTo: 1500 * p, q: 1.1, buf: 'pink' });
      h._noise({ t: t + 0.4, a: 0.1, d: 0.8, peak: 0.07 * v, freq: 900 * p, slideTo: 450, q: 1, buf: 'pink' });
      return;
    }
    if (kind !== 'out') h._noise({ t, a: 0.35, d: 0.35, peak: 0.07 * v, freq: 600 * p, slideTo: 1200 * p, q: 1, buf: 'pink' });
    if (kind !== 'in') h._noise({ t: t + (kind === 'both' ? 0.75 : 0), a: 0.08, d: 0.7, peak: 0.06 * v, freq: 900 * p, slideTo: 500 * p, q: 1, buf: 'pink' });
  },
  whisper: (h, t, v, p, o) => SFX.breath(h, t, v * 0.8, p, o),

  // ---- 등불·불
  lanternOn: (h, t, v) => {
    h._noise({ t, a: 0.001, d: 0.04, peak: 0.2 * v, freq: 3200, type: 'highpass', q: 0.7 });
    h._noise({ t: t + 0.03, a: 0.05, d: 0.35, peak: 0.1 * v, freq: 300, slideTo: 1600, type: 'lowpass', q: 0.8, buf: 'pink' });
    h._fm({ f: 2400, ratio: 3.1, index: 2, indexEnd: 0.2, t: t + 0.32, a: 0.001, d: 0.1, peak: 0.03 * v });
  },
  lanternOff: (h, t, v) => {
    h._fm({ f: 2200, ratio: 3.1, index: 2, indexEnd: 0.2, t, a: 0.001, d: 0.1, peak: 0.03 * v });
    h._noise({ t: t + 0.04, a: 0.01, d: 0.3, peak: 0.08 * v, freq: 900, slideTo: 200, type: 'lowpass', q: 0.6, buf: 'pink' });
  },
  fireCrackle: (h, t, v, p, o) => fireCrackle(h, t, v, o.n ?? 8, o.pan, o.bus ? h._busFor(o.bus) : undefined),
  corpseBurn: (h, t, v, p, o) => {
    h._noise({ t, a: 0.15, d: 0.6, peak: 0.18 * v, freq: 200, slideTo: 1800, q: 0.8, buf: 'pink', pan: o.pan });
    h._noise({ t: t + 0.1, a: 0.3, d: 2.2, peak: 0.12 * v, freq: 400, type: 'lowpass', q: 0.6, buf: 'brown', wet: 0.2, pan: o.pan });
    fireCrackle(h, t + 0.2, v, 10, o.pan);
    fireCrackle(h, t + 1.0, v * 0.7, 8, o.pan);
    h._noise({ t: t + 0.4, a: 0.5, d: 1.5, peak: 0.02 * v, freq: 5000, type: 'highpass', q: 0.5 });
  },
  beacon: (h, t, v, p, o) => {
    SFX.corpseBurn(h, t, v * 1.4, p, o);
    h._tone({ freq: 98, type: 'triangle', t: t + 0.3, a: 0.8, d: 4, peak: 0.07 * v, wet: 0.5 });
    windBell(h, 0, t + 0.6, v * 0.5, o);
  },
  light: (h, t, v, p, o) => SFX.beacon(h, t, v, p, o),
  rest: (h, t, v, p, o) => {
    if (o.kind === 'lamp') {
      h._fm({ f: 1320 * 0.5, ratio: 1.41, index: 1.4, indexEnd: 0.1, t, d: 2.4, peak: 0.04 * v, wet: 0.6 });
      h._fm({ f: 1980 * 0.5, ratio: 1.41, index: 1.4, indexEnd: 0.1, t: t + 0.3, d: 2.2, peak: 0.03 * v, wet: 0.6 });
      return;
    }
    h._tone({ freq: 98, type: 'triangle', t, a: 0.6, d: 2, peak: 0.06 * v, wet: 0.4 });
    fireCrackle(h, t + 0.2, v * 0.8, 8);
  },

  // ---- 되감김·잔향의 방
  rewind: (h, t, v, p, o) => { rewind(h, t, v, Math.max(0.3, o.duration ?? 2.5)); h.duck(-14, (o.duration ?? 2.5) + 0.3); },
  glassCrack: (h, t, v, p, o) => {
    h._noise({ t, a: 0.0005, d: 0.03, peak: 0.25 * v, freq: 5000 * p, type: 'highpass', q: 0.7, pan: o.pan });
    for (const f of [3100, 4700, 6200, 5300, 3900]) {
      h._fm({ f: f * p * rr(0.97, 1.03), ratio: 1.73, index: 2, indexEnd: 0.2, t: t + rnd() * 0.09, a: 0.001, d: rr(0.15, 0.4), peak: 0.025 * v, pan: o.pan, wet: 0.3 });
    }
    for (let k = 0; k < 4; k++) h._noise({ t: t + rnd() * 0.25, a: 0.0005, d: 0.006, peak: 0.08 * v, freq: 6000, type: 'highpass', q: 0.7 });
  },
  crack: (h, t, v, p, o) => SFX.glassCrack(h, t, v, p, o),
  subwayChime: (h, t, v) => {
    [[659.25, 0], [523.25, 0.42], [392, 0.84]].forEach(([f, dt], i) => {
      h._tone({ freq: f, detune: i === 2 ? -9 : 0, type: 'sine', t: t + dt, a: 0.004, d: 1.0, peak: 0.07 * v, wet: 0.45 });
      h._tone({ freq: f * 2, type: 'sine', t: t + dt, a: 0.004, d: 0.4, peak: 0.018 * v });
    });
    h._noise({ t: t + 1.6, a: 0.05, d: 0.9, peak: 0.06 * v, freq: 2500, type: 'highpass', q: 0.5 });
    h._tone({ freq: 90, slideTo: 60, type: 'sine', t: t + 2.45, a: 0.003, d: 0.15, peak: 0.2 * v });
    h._noise({ t: t + 2.45, a: 0.002, d: 0.1, peak: 0.1 * v, freq: 300, type: 'lowpass', q: 0.6, buf: 'brown' });
  },
  stationAnnounce: (h, t, v, p, o) => { h.stationAnnounce(o.text ?? '', { volume: v, delay: o.delay }); },
  dingdong: (h, t, v) => {
    h._fm({ f: 784, ratio: 1.0, index: 0.8, indexEnd: 0.1, t, d: 0.9, peak: 0.06 * v, wet: 0.5 });
    h._fm({ f: 622.25, ratio: 1.0, index: 0.8, indexEnd: 0.1, t: t + 0.4, d: 1.2, peak: 0.06 * v, wet: 0.5 });
  },

  // ---- 아이템·회복
  flask: (h, t, v) => {
    h._fm({ f: 2800, ratio: 1.5, index: 1.5, indexEnd: 0.1, t, a: 0.001, d: 0.15, peak: 0.04 * v });
    for (let k = 0; k < 3; k++) h._tone({ freq: 220 - k * 22, slideTo: 150, type: 'sine', t: t + 0.18 + k * 0.17, a: 0.01, d: 0.1, peak: 0.07 * v, filter: { freq: 700 } });
    h._tone({ freq: 120, type: 'sine', t: t + 0.75, a: 0.02, d: 0.15, peak: 0.1 * v });
  },
  flaskEmpty: (h, t, v) => {
    h._fm({ f: 2400, ratio: 1.5, index: 1.5, indexEnd: 0.1, t, a: 0.001, d: 0.08, peak: 0.035 * v });
    h._tone({ freq: 140, type: 'square', t: t + 0.06, a: 0.004, d: 0.12, peak: 0.04 * v, filter: { freq: 500 } });
  },
  essence: (h, t, v) => {
    h._noise({ t, a: 0.3, d: 0.4, peak: 0.06 * v, freq: 3000, slideTo: 400, q: 1, buf: 'pink' });
    h._tone({ freq: 98, type: 'triangle', t, a: 0.2, d: 0.7, peak: 0.05 * v });
    h._tone({ freq: 660, type: 'sine', t: t + 0.1, a: 0.2, d: 0.8, peak: 0.02 * v, wet: 0.4 });
    h._tone({ freq: 668, type: 'sine', t: t + 0.1, a: 0.2, d: 0.8, peak: 0.018 * v, wet: 0.4 });
  },
  pickup: (h, t, v, p) => {
    h._noise({ t, a: 0.002, d: 0.04, peak: 0.08 * v, freq: 1800 * p, q: 2 });
    h._tone({ freq: 440 * p, type: 'triangle', t, a: 0.004, d: 0.08, peak: 0.03 * v });
    h._tone({ freq: 330 * p, type: 'triangle', t: t + 0.05, a: 0.004, d: 0.12, peak: 0.025 * v });
  },
  eat: (h, t, v) => { h._noise({ t, d: 0.08, peak: 0.1 * v, freq: 1400, q: 2 }); h._noise({ t: t + 0.14, d: 0.08, peak: 0.08 * v, freq: 1200, q: 2 }); },

  // ---- 이동
  step: (h, t, v, p, o) => {
    const s = STEP_SURF[o.surface] || STEP_SURF.grass;
    h._noise({ t, a: 0.002, d: s.d, peak: 0.08 * v, freq: s.f * p * rr(0.9, 1.1), q: s.q, buf: s.buf || 'white', slideTo: s.slide, pan: o.pan });
    h._tone({ freq: s.thump || 90, slideTo: 55, type: 'sine', t, a: 0.002, d: 0.05, peak: 0.03 * v });
    if (s.ring) h._fm({ f: s.ring * p, ratio: 2.7, index: 1.5, indexEnd: 0.2, t, a: 0.001, d: 0.08, peak: 0.012 * v });
  },
  footstep: (h, t, v, p, o) => SFX.step(h, t, v, p, o),
  jump: (h, t, v) => h._noise({ t, d: 0.12, peak: 0.07 * v, freq: 500, slideTo: 1400, q: 0.6, buf: 'pink' }),
  land: (h, t, v, p, o) => {
    const hard = o.type === 'hard' || o.type === 'fatal' || o.hard;
    h._noise({ t, d: hard ? 0.2 : 0.12, peak: (hard ? 0.26 : 0.15) * v, freq: 400, q: 0.6, type: 'lowpass', buf: 'brown' });
    h._tone({ freq: hard ? 75 : 95, slideTo: 45, type: 'sine', t, a: 0.002, d: hard ? 0.2 : 0.1, peak: (hard ? 0.3 : 0.12) * v });
    if (o.surface && STEP_SURF[o.surface]) SFX.step(h, t, v * 0.7, p, o);
  },
  splash: (h, t, v) => h._noise({ t, d: 0.5, peak: 0.22 * v, freq: 1600, slideTo: 380, q: 0.5 }),
  swim: (h, t, v) => h._noise({ t, d: 0.25, peak: 0.06 * v, freq: 800, slideTo: 450, q: 0.8 }),
  glide: (h, t, v, p) => h._noise({ t, a: 0.05, d: 0.35, peak: 0.13 * v, freq: 500 * p, slideTo: 1500 * p, q: 0.7, buf: 'pink' }),
  flap: (h, t, v, p) => {
    h._noise({ t, a: 0.008, d: 0.09, peak: 0.15 * v, freq: 600 * p, slideTo: 1400 * p, q: 0.8, buf: 'pink' });
    h._noise({ t: t + 0.085, a: 0.008, d: 0.1, peak: 0.12 * v, freq: 760 * p, slideTo: 1600 * p, q: 0.8, buf: 'pink' });
    h._tone({ freq: 100, slideTo: 62, type: 'sine', t, a: 0.004, d: 0.13, peak: 0.07 * v });
  },
  grapple: (h, t, v, p) => {
    h._tone({ freq: 700 * p, slideTo: 1600 * p, type: 'sine', t, a: 0.004, d: 0.09, peak: 0.05 * v });
    h._fm({ f: 1400 * p, ratio: 2.71, index: 3, indexEnd: 0.2, t: t + 0.09, a: 0.002, d: 0.45, peak: 0.045 * v, wet: 0.2 });
  },
  release: (h, t, v, p) => h._noise({ t, a: 0.01, d: 0.18, peak: 0.1 * v, freq: 500 * p, slideTo: 2000 * p, q: 0.9, buf: 'pink' }),
  skimSlap: (h, t, v, p) => {
    h._noise({ t, a: 0.001, d: 0.05, peak: 0.18 * v, freq: 1200 * p, q: 1.1 });
    h._tone({ freq: 180 * p, slideTo: 80, type: 'sine', t, a: 0.002, d: 0.09, peak: 0.09 * v });
  },
  featherLand: (h, t, v) => h._noise({ t, a: 0.04, d: 0.38, peak: 0.1 * v, freq: 800, type: 'lowpass', q: 0.4, buf: 'pink' }),
  tumble: (h, t, v) => {
    [0, 0.17, 0.31].forEach((dt, i) => {
      const k = [1, 0.7, 0.45][i];
      h._tone({ freq: 100, slideTo: 50, type: 'sine', t: t + dt, a: 0.003, d: 0.2, peak: 0.24 * v * k });
      h._noise({ t: t + dt, a: 0.002, d: 0.1, peak: 0.12 * v * k, freq: 240, type: 'lowpass', q: 0.6, buf: 'brown' });
    });
  },
  fall: (h, t, v) => h._noise({ t, a: 0.4, d: 1.4, peak: 0.12 * v, freq: 400, slideTo: 1800, q: 0.8, buf: 'pink' }),

  // ---- 자연·날씨
  gust: (h, t, v, p, o) => {
    h._noise({ t, a: 0.6, d: 1.6, peak: 0.14 * v, freq: 300 * p, slideTo: 1100 * p, type: 'lowpass', q: 1.2, buf: 'pink', pan: o.pan, bus: h.ambBus });
    h._noise({ t: t + 0.3, a: 0.5, d: 1.2, peak: 0.018 * v, freq: 2400 * p, q: 6, buf: 'pink', pan: o.pan, bus: h.ambBus });
  },
  drip: (h, t, v, p, o) => {
    const f = rr(900, 1800) * p;
    const bus = o.bus ? h._busFor(o.bus) : h.ambBus;
    h._tone({ freq: f, slideTo: f * 1.6, type: 'sine', t, a: 0.001, d: 0.05, peak: 0.05 * v, pan: o.pan, bus, wet: 0.6 });
    h._tone({ freq: f * 0.5, type: 'sine', t: t + 0.02, a: 0.002, d: 0.12, peak: 0.012 * v, pan: o.pan, bus, wet: 0.6 });
  },
  creak: (h, t, v, p, o) => creak(h, t, v, p, o.pan, o.bus ? h._busFor(o.bus) : h.ambBus),
  crowCaw: (h, t, v, p, o) => {
    const n = o.n ?? (1 + Math.floor(rnd() * 3));
    const bus = o.bus ? h._busFor(o.bus) : h.ambBus;
    for (let k = 0; k < n; k++) caw(h, t + k * rr(0.26, 0.34), v * (1 - k * 0.12), p * rr(0.96, 1.04), o.pan, bus);
  },
  mothFlutter: (h, t, v, p, o) => {
    for (let k = 0; k < 3; k++) h._noise({ t: t + k * 0.05, a: 0.004, d: 0.03, peak: 0.015 * v, freq: 300 * p, q: 1.2, buf: 'pink', pan: o.pan, bus: h.ambBus });
  },
  wave: (h, t, v, p, o) => h._noise({ t, a: 0.6, d: 1.6, peak: 0.05 * v, freq: 480, type: 'lowpass', q: 0.3, buf: 'pink', bus: h.ambBus, pan: o.pan }),
  lightning: (h, t, v, p, o) => {
    [0, 0.05, 0.11].forEach((dt, i) => h._noise({ t: t + dt, a: 0.001, d: 0.04, peak: (0.05 - i * 0.012) * v, freq: 2400, q: 1.2, pan: o.pan }));
    h._noise({ t: t + 0.08, a: 0.2, d: 3.2, peak: 0.26 * v, freq: 160, slideTo: 65, type: 'lowpass', q: 0.5, buf: 'brown', wet: 0.35 });
    h._noise({ t: t + 0.9, a: 0.5, d: 2.4, peak: 0.15 * v, freq: 110, type: 'lowpass', q: 0.4, buf: 'brown', wet: 0.3 });
    h.duck(-4, 1.5);
  },
  thunder: (h, t, v, p, o) => SFX.lightning(h, t, v, p, o),
  rain: (h, t, v, p, o) => {
    const bus = o.bus ? h._busFor(o.bus) : h.ambBus;
    for (let k = 0; k < 10; k++) h._noise({ t: t + rnd() * 1.2, a: 0.001, d: 0.016, peak: rr(0.03, 0.07) * v, freq: 3000 * p, q: 1, bus, pan: o.pan });
  },
  cricket: (h, t, v, p, o) => {
    for (const chirp of [0, 0.28]) for (let k = 0; k < 4; k++) {
      h._tone({ freq: 4300 * p, type: 'sine', t: t + chirp + k * 0.032, a: 0.003, d: 0.016, peak: 0.025 * v, pan: o.pan, bus: o.bus ? h._busFor(o.bus) : h.ambBus });
    }
  },
  gull: (h, t, v, p, o) => {
    [[0, 1.0, 0.26], [0.33, 0.9, 0.22]].forEach(([dt, mul, d]) => {
      h._fm({ f: 1700 * p * mul, fEnd: 1150 * p * mul, ratio: 0.21, index: 1.4, indexEnd: 0.5, t: t + dt, a: 0.02, d, peak: 0.04 * v, pan: o.pan, bus: h.ambBus, wet: 0.2 });
    });
  },
  buzz: (h, t, v, p, o) => {
    const d = o.duration ?? 0.9;
    h._tone({ freq: 210 * p, slideTo: 170 * p, type: 'sawtooth', t, a: 0.08, d, peak: 0.04 * v, filter: { type: 'bandpass', freq: 650, q: 2.5 }, pan: o.pan });
  },
  whaleCall: (h, t, v, p, o) => {
    h._tone({ freq: 62 * p, slideTo: 92 * p, type: 'sine', t, a: 0.8, d: 3.6, peak: 0.16 * v, wet: 0.8, pan: o.pan });
    h._tone({ freq: 124 * p, slideTo: 150 * p, type: 'triangle', t: t + 0.4, a: 0.9, d: 3.2, peak: 0.05 * v, wet: 0.8, filter: { freq: 500 }, pan: o.pan });
    h.duck(-5, 3);
  },
  spout: (h, t, v, p, o) => {
    h._noise({ t, a: 0.25, d: 0.7, peak: 0.18 * v, freq: 300, slideTo: 1200, q: 0.6, buf: 'pink', wet: 0.3, pan: o.pan });
    h._tone({ freq: 58, type: 'sine', t, a: 0.15, d: 0.9, peak: 0.12 * v });
  },

  // ---- 작업·도구
  craft: (h, t, v, p, o) => {
    h._fm({ f: 1250 * p, ratio: 2.76, index: 3.5, indexEnd: 0.3, t, a: 0.001, d: 0.7, peak: 0.07 * v, wet: 0.3 });
    h._tone({ freq: 160, type: 'sine', t, a: 0.002, d: 0.08, peak: 0.18 * v });
    h._noise({ t, a: 0.001, d: 0.03, peak: 0.12 * v, freq: 3500, type: 'highpass', q: 0.7 });
    h._fm({ f: 1250 * p, ratio: 2.76, index: 3, indexEnd: 0.3, t: t + 0.42, a: 0.001, d: 0.5, peak: 0.045 * v, wet: 0.3, pan: o.pan });
  },
  anvil: (h, t, v, p, o) => SFX.craft(h, t, v, p, o),
  chop: (h, t, v) => { h._noise({ t, d: 0.09, peak: 0.22 * v, freq: 600, q: 2 }); h._tone({ freq: 130, type: 'square', t, d: 0.06, peak: 0.05 * v, filter: { freq: 600 } }); },
  mine: (h, t, v, p) => { h._noise({ t, d: 0.06, peak: 0.2 * v, freq: 3000, q: 3 }); h._fm({ f: 820 * p, ratio: 2.7, index: 2, indexEnd: 0.2, t, d: 0.18, peak: 0.04 * v }); },
  build: (h, t, v) => { h._noise({ t, d: 0.1, peak: 0.22 * v, freq: 300, q: 1.5 }); h._tone({ freq: 200, slideTo: 140, type: 'sine', t, d: 0.12, peak: 0.1 * v }); },
  thud: (h, t, v) => { h._tone({ freq: 90, slideTo: 50, type: 'sine', t, a: 0.003, d: 0.18, peak: 0.25 * v }); h._noise({ t, d: 0.1, peak: 0.1 * v, freq: 300, type: 'lowpass', buf: 'brown' }); },
  door: (h, t, v, p, o) => { creak(h, t, v * 1.6, p * 0.8, o.pan, h.sfxBus); SFX.thud(h, t + 0.7, v * 0.8, p, o); },
  paper: (h, t, v) => { h._noise({ t, a: 0.01, d: 0.12, peak: 0.07 * v, freq: 2600, slideTo: 1600, q: 0.8 }); },
  shutter: (h, t, v) => { h._noise({ t, d: 0.04, peak: 0.18 * v, freq: 3800, q: 1 }); h._noise({ t: t + 0.06, d: 0.04, peak: 0.13 * v, freq: 2800, q: 1 }); },

  // ---- UI (차갑고 짧게)
  ui: (h, t, v, p) => h._tone({ freq: 880 * p, type: 'sine', t, a: 0.002, d: 0.04, peak: 0.035 * v }),
  uiTick: (h, t, v) => h._tone({ freq: 1400, type: 'sine', t, a: 0.001, d: 0.02, peak: 0.015 * v }),
  uiMove: (h, t, v) => h._tone({ freq: 1400, type: 'sine', t, a: 0.001, d: 0.02, peak: 0.015 * v }),
  uiHover: (h, t, v) => h._tone({ freq: 1200, type: 'sine', t, a: 0.001, d: 0.018, peak: 0.01 * v }),
  uiConfirm: (h, t, v) => { h._tone({ freq: 660, type: 'triangle', t, a: 0.002, d: 0.06, peak: 0.04 * v }); h._tone({ freq: 990, type: 'sine', t: t + 0.05, a: 0.002, d: 0.09, peak: 0.03 * v }); },
  uiBack: (h, t, v) => h._tone({ freq: 660, slideTo: 440, type: 'triangle', t, a: 0.002, d: 0.08, peak: 0.035 * v }),
  uiOpen: (h, t, v) => { h._noise({ t, a: 0.01, d: 0.12, peak: 0.05 * v, freq: 2500, slideTo: 1500, q: 0.8 }); h._tone({ freq: 220, type: 'sine', t, a: 0.005, d: 0.1, peak: 0.04 * v }); },
  uiClose: (h, t, v) => { h._noise({ t, a: 0.01, d: 0.1, peak: 0.045 * v, freq: 1500, slideTo: 2500, q: 0.8 }); h._tone({ freq: 196, type: 'sine', t, a: 0.005, d: 0.08, peak: 0.035 * v }); },
  error: (h, t, v) => {
    h._tone({ freq: 140, type: 'square', t, a: 0.003, d: 0.14, peak: 0.05 * v, filter: { freq: 600 } });
    h._tone({ freq: 133, type: 'square', t, a: 0.003, d: 0.14, peak: 0.04 * v, filter: { freq: 600 } });
  },
  uiDeny: (h, t, v, p, o) => SFX.error(h, t, v, p, o),
  quest: (h, t, v) => {
    h._fm({ f: 196, ratio: 1.4, index: 1.8, indexEnd: 0.1, t, d: 2.4, peak: 0.08 * v, wet: 0.5 });
    h._fm({ f: 233.08, ratio: 1.4, index: 1.6, indexEnd: 0.1, t: t + 0.25, d: 2, peak: 0.05 * v, wet: 0.5 });
    h.duck(-6, 1.6);
  },
  discover: (h, t, v) => {
    h._tone({ freq: 146.83, type: 'triangle', t, a: 0.3, d: 2, peak: 0.06 * v, wet: 0.5 });
    h._fm({ f: 587.33, ratio: 2.01, index: 1.2, indexEnd: 0.1, t: t + 0.2, d: 1.6, peak: 0.03 * v, wet: 0.5 });
    h._fm({ f: 880, ratio: 2.01, index: 0.8, indexEnd: 0.1, t: t + 0.5, d: 1.4, peak: 0.014 * v, wet: 0.6 });
    h.duck(-6, 1.4);
  },
  befriend: (h, t, v) => {
    h._tone({ freq: 220, type: 'triangle', t, a: 0.2, d: 1, peak: 0.04 * v, wet: 0.4 });
    h._noise({ t: t + 0.1, a: 0.3, d: 0.6, peak: 0.04 * v, freq: 800, q: 1, buf: 'pink' });
  },
  chirp: (h, t, v, p, o) => {
    const base = (o.base || 1100) * p;
    h._tone({ freq: base, type: 'sine', t, d: 0.07, peak: 0.06 * v, slideTo: base * 1.3, pan: o.pan });
    h._tone({ freq: base * 1.1, type: 'sine', t: t + 0.1, d: 0.07, peak: 0.05 * v, slideTo: base * 0.85, pan: o.pan });
  },
  purr: (h, t, v, p) => h._tone({ freq: 80 * p, type: 'sawtooth', t, a: 0.05, d: 0.5, peak: 0.04 * v, filter: { freq: 280 } }),
  growl: (h, t, v, p, o) => h._tone({ freq: 90 * p, slideTo: 70 * p, type: 'sawtooth', t, a: 0.05, d: 0.6, peak: 0.06 * v, filter: { freq: 420 }, pan: o.pan }),
  bark: (h, t, v, p, o) => {
    h._tone({ freq: 340 * p, slideTo: 210 * p, type: 'sawtooth', t, a: 0.005, d: 0.12, peak: 0.07 * v, filter: { type: 'bandpass', freq: 900, q: 2 }, pan: o.pan });
    h._noise({ t, a: 0.004, d: 0.08, peak: 0.05 * v, freq: 1200, q: 1.5, pan: o.pan });
  },

  // ---- 종(봉화 이전 명칭 호환)
  bell: (h, t, v, p, o) => windBell(h, o.n === 'final' ? 0 : (o.n | 0) || 1, t, v, o),
  bellN: (h, t, v, p, o) => windBell(h, o.n === 'final' ? 0 : (o.n | 0) || 1, t, v, o),
  bell1: (h, t, v, p, o) => windBell(h, 1, t, v, o),
  bell2: (h, t, v, p, o) => windBell(h, 2, t, v, o),
  bell3: (h, t, v, p, o) => windBell(h, 3, t, v, o),
  bell4: (h, t, v, p, o) => windBell(h, 4, t, v, o),
  bell5: (h, t, v, p, o) => windBell(h, 5, t, v, o),
  bellFinal: (h, t, v, p, o) => windBell(h, 0, t, v, o),
};

export const SFX_NAMES = Object.freeze(Object.keys(SFX));

/** name이 뱅크에 있으면 재생하고 true. */
export function playExtended(h, name, opts, t) {
  const fn = SFX[name];
  if (!fn) return false;
  const v = opts.volume ?? 1;
  const p = opts.pitch ?? 1;
  fn(h, t, v, p, opts);
  return true;
}

export function hasSfx(name) { return Object.prototype.hasOwnProperty.call(SFX, name); }
