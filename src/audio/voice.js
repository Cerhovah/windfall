// 포먼트 목소리 (GDD §24). 톱니파 하나가 모음마다 움직이는 밴드패스 포먼트 두 개를 지나고,
// 마찰음 첫소리에는 숨 노이즈가 섞인다. 발화 하나 = 노드 몇 개, 끝나면 전부 해제.
//
// 프리셋:
//   native  원주민   기본 피치 ×0.8, 느릿한 하강
//   fallen  낙과     기본 피치 ×0.95
//   maleum  마름     피치 고정 단조, 모음 하나 '어', 비트크러시 8비트 (speakMaleum)
//   hasol   하솔     목소리 없이 숨소리만 (speakBreath)
//   announce 안내 방송 전화 대역 + 넓은 잔향 (stationAnnounce)
import { FORMANTS } from './syllables.js';

export const VOICE_PRESETS = {
  native: { pitchMul: 0.8, rate: 0.85, decl: 0.14 },
  fallen: { pitchMul: 0.95, rate: 1, decl: 0.09 },
  announce: { pitchMul: 1.05, rate: 0.9, decl: 0.03 },
};

// 한국어 'ㅓ'에 가까운 포먼트 (F1, F2 Hz)
const EO = [600, 1020];

/**
 * @param {import('../core/audio.js').AudioEngine} h
 * @param {Array} syllables parseSyllables()/randomSyllables() 결과
 * @param {{pitch?:number, rate?:number, volume?:number, delay?:number, pan?:number, preset?:string}} opts
 *   pitch: 200 Hz 기준 배수(0.5 낮음 … 2.5 작음), 20보다 크면 절대 Hz.
 * @returns {{duration:number, endTime:number, stop:()=>void}}
 */
export function speak(h, syllables, opts = {}) {
  if (opts.preset === 'maleum') return speakMaleum(h, syllables, opts);
  if (opts.preset === 'hasol' || opts.preset === 'breath') return speakBreath(h, syllables, opts);
  const pre = VOICE_PRESETS[opts.preset] || VOICE_PRESETS.fallen;
  const c = h.ctx;
  const t0 = c.currentTime + 0.012 + Math.max(0, opts.delay || 0);
  const pitchOpt = opts.pitch ?? 1;
  const base = (pitchOpt > 20 ? pitchOpt : 200 * Math.max(0.3, pitchOpt)) * (opts.preset ? pre.pitchMul : 1);
  const rate = Math.max(0.4, Math.min(3, (opts.rate ?? 1) * pre.rate));
  const sylDur = 0.085 / rate;
  const vol = Math.max(0, Math.min(1.5, opts.volume ?? 1)) * 0.36;
  const fs = Math.max(0.8, Math.min(1.4, Math.pow(base / 200, 0.3)));
  const phone = opts.preset === 'announce';

  const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = base;
  const bp1 = c.createBiquadFilter(); bp1.type = 'bandpass'; bp1.Q.value = 6.5;
  const bp2 = c.createBiquadFilter(); bp2.type = 'bandpass'; bp2.Q.value = 9;
  const g1 = c.createGain(); g1.gain.value = 1;
  const g2 = c.createGain(); g2.gain.value = 0.58;
  const lp = c.createBiquadFilter();
  if (phone) { lp.type = 'bandpass'; lp.frequency.value = 1300; lp.Q.value = 0.9; }
  else { lp.type = 'lowpass'; lp.frequency.value = 3600; lp.Q.value = 0.3; }
  const amp = c.createGain(); amp.gain.value = 0;
  o.connect(bp1).connect(g1).connect(lp);
  o.connect(bp2).connect(g2).connect(lp);
  lp.connect(amp);
  const route = h._route(amp, { bus: h.voiceBus, pan: opts.pan, wet: phone ? 0.6 : 0.08 });

  const ns = c.createBufferSource(); ns.buffer = h._noiseBuf; ns.loop = true;
  const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3400;
  const fg = c.createGain(); fg.gain.value = 0;
  ns.connect(hp).connect(fg).connect(amp);

  const first = syllables.find((s) => s.vowel);
  const f0 = FORMANTS[first ? first.vowel : 'a'];
  bp1.frequency.value = f0[0] * fs; bp2.frequency.value = f0[1] * fs;

  const voiced = syllables.filter((s) => s.vowel).length || 1;
  let t = t0, k = 0;
  for (const s of syllables) {
    if (!s.vowel) { t += s.pause * sylDur; continue; }
    const jitter = 0.92 + Math.random() * 0.16;
    const dur = sylDur * (s.coda === 'stop' ? 0.8 : s.coda === 'soft' ? 1.15 : 1) * jitter;
    const decl = 1 - pre.decl * (k / voiced);
    const pf = base * decl * (1 + (Math.random() - 0.5) * 0.08) * (s.accent ? 1.1 : 1);
    o.frequency.setTargetAtTime(pf, t, 0.014);
    if (s.rise) o.frequency.setTargetAtTime(pf * 1.22, t + dur * 0.35, 0.05);
    if (s.wave) { o.frequency.setTargetAtTime(pf * 1.08, t + dur * 0.2, 0.03); o.frequency.setTargetAtTime(pf * 0.95, t + dur * 0.6, 0.04); }
    const F = FORMANTS[s.vowel];
    bp1.frequency.setTargetAtTime(F[0] * fs, t, 0.016);
    bp2.frequency.setTargetAtTime(F[1] * fs, t, 0.016);
    let vs = t;
    if (s.fric) {
      fg.gain.setTargetAtTime(0.3, t, 0.004);
      fg.gain.setTargetAtTime(0, t + 0.022, 0.008);
      vs = t + 0.018;
    }
    const peak = vol * (s.accent ? 1.1 : 1);
    amp.gain.setTargetAtTime(peak, vs, 0.009);
    amp.gain.setTargetAtTime(s.coda === 'soft' ? peak * 0.45 : 0.0, vs + dur * 0.62, s.coda === 'stop' ? 0.006 : 0.014);
    t += dur;
    k++;
  }
  amp.gain.setTargetAtTime(0, t, 0.02);
  const end = t + 0.15;
  o.start(t0); o.stop(end);
  ns.start(t0, Math.random()); ns.stop(end);
  h._track(o, bp1, bp2, g1, g2, lp, amp, ...route);
  h._track(ns, hp, fg);
  return handle(c, t0, t, end, amp, [o, ns]);
}

/** 8비트 양자화 곡선. 낮은 입력 이득으로 넣고 키워서 계단이 들리게 한다. */
let _crushCurve = null;
export function crushCurve(bits = 8) {
  if (_crushCurve && _crushCurve.bits === bits) return _crushCurve.curve;
  const n = 4096;
  const curve = new Float32Array(n);
  const levels = Math.pow(2, bits) / 2;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.round(x * levels) / levels;
  }
  _crushCurve = { bits, curve };
  return curve;
}

/**
 * 마름 시스템 음성: 피치 고정(118 Hz), 모음 '어' 하나, 음절마다 기계적으로 열리고 닫히는 게이트,
 * 8비트 비트크러시. 억양·흔들림 없음.
 */
export function speakMaleum(h, syllables, opts = {}) {
  const c = h.ctx;
  const t0 = c.currentTime + 0.012 + Math.max(0, opts.delay || 0);
  const pitchOpt = opts.pitch ?? 0.59;
  const base = pitchOpt > 20 ? pitchOpt : 200 * Math.max(0.3, pitchOpt);
  const sylDur = 0.092 / Math.max(0.5, Math.min(2, opts.rate ?? 1));
  const vol = Math.max(0, Math.min(1.5, opts.volume ?? 1)) * 0.3;

  const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = base;
  const bp1 = c.createBiquadFilter(); bp1.type = 'bandpass'; bp1.frequency.value = EO[0]; bp1.Q.value = 7;
  const bp2 = c.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = EO[1]; bp2.Q.value = 10;
  const g2 = c.createGain(); g2.gain.value = 0.7;
  const gate = c.createGain(); gate.gain.value = 0;
  const pre = c.createGain(); pre.gain.value = 0.06; // 양자화 계단이 들리도록 작은 신호로 넣는다
  const crush = c.createWaveShaper ? c.createWaveShaper() : null;
  const post = c.createGain(); post.gain.value = 1 / 0.06;
  const tone = c.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 3800; tone.Q.value = 0.4;
  const amp = c.createGain(); amp.gain.value = vol;
  o.connect(bp1).connect(gate);
  o.connect(bp2).connect(g2).connect(gate);
  gate.connect(pre);
  if (crush) { crush.curve = crushCurve(8); crush.oversample = 'none'; pre.connect(crush).connect(post); }
  else pre.connect(post);
  post.connect(tone).connect(amp);
  const route = h._route(amp, { bus: h.maleumBus || h.voiceBus, pan: 0, wet: 0.12 });

  let t = t0;
  for (const s of syllables) {
    if (!s.vowel) { t += s.pause * sylDur; continue; }
    // 사각형 게이트: 2 ms에 열고 음절 70%에서 닫는다
    gate.gain.setValueAtTime(0, t);
    gate.gain.linearRampToValueAtTime(1, t + 0.002);
    gate.gain.setValueAtTime(1, t + sylDur * 0.7);
    gate.gain.linearRampToValueAtTime(0, t + sylDur * 0.7 + 0.004);
    t += sylDur;
  }
  const end = t + 0.08;
  o.start(t0); o.stop(end);
  h._track(o, bp1, bp2, g2, gate, pre, crush, post, tone, amp, ...route);
  return handle(c, t0, t, end, amp, [o]);
}

/** 하솔: 목소리 없이 숨소리. 음절 수만큼 낮은 밴드패스 숨결이 부풀었다 가라앉는다. */
export function speakBreath(h, syllables, opts = {}) {
  const c = h.ctx;
  const t0 = c.currentTime + 0.012 + Math.max(0, opts.delay || 0);
  const vol = Math.max(0, Math.min(1.5, opts.volume ?? 1)) * 0.16;
  const voiced = Math.max(1, syllables.filter((s) => s.vowel).length);
  const groups = Math.max(1, Math.min(6, Math.round(voiced / 4)));
  const dur = Math.min(6, 0.5 + voiced * 0.11);
  const s = c.createBufferSource(); s.buffer = h._pinkBuf || h._noiseBuf; s.loop = true;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 1.1;
  const amp = c.createGain(); amp.gain.value = 0;
  s.connect(bp).connect(amp);
  const route = h._route(amp, { bus: h.voiceBus, pan: opts.pan ?? -0.35, wet: 0.15 });
  const seg = dur / groups;
  for (let g = 0; g < groups; g++) {
    const ts = t0 + g * seg;
    amp.gain.setValueAtTime(0.0001, ts);
    amp.gain.linearRampToValueAtTime(vol * (0.7 + Math.random() * 0.3), ts + seg * 0.4);
    amp.gain.linearRampToValueAtTime(0.0001, ts + seg * 0.95);
    bp.frequency.setValueAtTime(700 + Math.random() * 200, ts);
    bp.frequency.linearRampToValueAtTime(1100 + Math.random() * 300, ts + seg * 0.4);
    bp.frequency.linearRampToValueAtTime(600, ts + seg * 0.95);
  }
  const end = t0 + dur + 0.05;
  s.start(t0, Math.random()); s.stop(end);
  h._track(s, bp, amp, ...route);
  return handle(c, t0, t0 + dur, end, amp, [s]);
}

function handle(c, t0, t, end, amp, sources) {
  let stopped = false;
  return {
    duration: t - t0,
    endTime: end,
    stop() {
      if (stopped) return;
      stopped = true;
      const now = c.currentTime;
      if (now >= end) return;
      try {
        amp.gain.cancelScheduledValues(now);
        amp.gain.setTargetAtTime(0, now, 0.012);
        for (const s of sources) s.stop(now + 0.08);
      } catch (_) { /* 이미 멈춤 */ }
    },
  };
}
