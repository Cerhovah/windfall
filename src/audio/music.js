// 낙과 생성 음악 엔진 (GDD §24). "기본은 침묵": 지역 드론만 깔리고, 선율은 불씨터와 보스에서만 나온다.
//
//   drone  지역 근음 −2옥타브 사인 + 삼각파(0.03). 지역이 바뀌면 6초 교차. 핏빛 달 밤에는 단2도 맥놀이 성분이 붙는다.
//   hearth 화덕: 해금 흉내(톱니파 → 밴드패스 1.2 kHz + 비브라토 5.5 Hz) 단선율, 58 BPM. 시드로 선율이 정해진다.
//   lamp   흰 등: 유리 FM 벨 아르페지오, +12센트 디튠, 세 바퀴마다 틀린 음 하나.
//   boss   노이즈 킥 55 Hz + 금속 판 + 단2도 충돌 포먼트 합창('아·오'), 페이즈마다 레이어 +1.
//
// set(state): { title, region, night, bloodMoon, interior, muffle,
//               site: 'hearth'|'lamp'|null, siteK 0..1, hearthSeed, bossId, bossPhase 0..4 }
// 노드 예산: 순간 음은 host._track()으로 끝나면 해제. 지속 음원(드론, 해금, 합창)은 섹션마다 몇 개이고,
// 섹션이 4초 넘게 무음이면 멈추고 해제한다.
import {
  darkKey, HearthGen, lampPattern, bossPattern, bossChord, mtof, STEPS, HEARTH_BPM, LAMP_BPM, BOSS_BPM,
} from './darkTheory.js';

const LOOKAHEAD = 0.32;
const DRONE_FADE = 6;
const IDLE_KILL = 4;
const LAMP_DETUNE = Math.pow(2, 12 / 1200);
const FORMANT_A = [820, 1250];
const FORMANT_O = [520, 900];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// ------------------------------------------------------------------ 드론
class Drone {
  constructor(engine, key) {
    const h = engine.host, c = h.ctx;
    this.key = key;
    this.out = c.createGain(); this.out.gain.value = 0;
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 520; this.lp.Q.value = 0.4;
    this.out.connect(this.lp).connect(engine.input);
    const f = mtof(key.drone);
    this.o1 = c.createOscillator(); this.o1.type = 'sine'; this.o1.frequency.value = f;
    this.o2 = c.createOscillator(); this.o2.type = 'triangle'; this.o2.frequency.value = f * 3; // 한 옥타브 + 5도
    this.o3 = c.createOscillator(); this.o3.type = 'sine'; this.o3.frequency.value = f * 2 * Math.pow(2, 1 / 12); // 단2도 (핏빛 달)
    this.g1 = c.createGain(); this.g1.gain.value = 1;
    this.g2 = c.createGain(); this.g2.gain.value = 0.28;
    this.g3 = c.createGain(); this.g3.gain.value = 0;
    this.lfo = c.createOscillator(); this.lfo.frequency.value = 0.07;
    this.lfoG = c.createGain(); this.lfoG.gain.value = 0.08;
    this.lfo.connect(this.lfoG).connect(this.g2.gain);
    this.o1.connect(this.g1).connect(this.out);
    this.o2.connect(this.g2).connect(this.out);
    this.o3.connect(this.g3).connect(this.out);
    for (const o of [this.o1, this.o2, this.o3, this.lfo]) o.start();
    this.dead = false;
    this.dieAt = Infinity;
    this._lvl = -1; this._blood = -1; this._cut = -1;
  }
  level(v, now, tc = 2) { if (Math.abs(v - this._lvl) > 0.0005) { this._lvl = v; this.out.gain.setTargetAtTime(v, now, tc); } }
  blood(v, now) { if (Math.abs(v - this._blood) > 0.01) { this._blood = v; this.g3.gain.setTargetAtTime(v * 0.45, now, 3); } }
  cutoff(f, now) { if (Math.abs(f - this._cut) > 5) { this._cut = f; this.lp.frequency.setTargetAtTime(f, now, 2); } }
  fadeOut(now) { this.level(0, now, DRONE_FADE / 4); this.dieAt = now + DRONE_FADE + 1; }
  destroy() {
    if (this.dead) return;
    this.dead = true;
    for (const o of [this.o1, this.o2, this.o3, this.lfo]) { try { o.stop(); } catch (_) { /* */ } }
    for (const n of [this.o1, this.o2, this.o3, this.lfo, this.lfoG, this.g1, this.g2, this.g3, this.out, this.lp]) { try { n.disconnect(); } catch (_) { /* */ } }
  }
}

// ------------------------------------------------------------------ 스텝 섹션 공통
class StepSection {
  constructor(engine, bpm, subdiv) {
    this.engine = engine;
    const c = engine.host.ctx;
    this.out = c.createGain(); this.out.gain.value = 0;
    this.out.connect(engine.input);
    this.stepDur = 60 / bpm / subdiv;
    this.step = 0;
    this.nextT = 0;
    this.running = false;
    this.target = 0;
    this._applied = -1;
    this.silentFor = 0;
  }
  setTarget(v, now, tc = 1.6) {
    this.target = v;
    if (Math.abs(v - this._applied) > 0.004) { this._applied = v; this.out.gain.setTargetAtTime(v, now, tc); }
  }
  tick(now, dt) {
    if (this.target > 0.003) {
      this.silentFor = 0;
      if (!this.running) { this.running = true; this.nextT = now + 0.06; this.step = 0; this.onStart(now); }
    } else if (this.running) {
      this.silentFor += dt;
      if (this.silentFor > IDLE_KILL && this.out.gain.value < 0.01) { this.running = false; this.onStop(now); }
    }
    if (!this.running) return;
    if (this.nextT < now - 0.5) this.nextT = now + 0.05; // 탭이 멈췄다 돌아옴
    let guard = 0;
    while (this.nextT < now + LOOKAHEAD && guard++ < 64) {
      this.play(this.step, this.nextT);
      this.step++;
      this.nextT += this.stepDur;
    }
  }
  onStart() {}
  onStop() {}
  play() {}
  destroy() { this.onStop(0); try { this.out.disconnect(); } catch (_) { /* */ } }
}

// ------------------------------------------------------------------ 화덕: 해금 단선율
class Hearth extends StepSection {
  constructor(engine) {
    super(engine, HEARTH_BPM, 2);
    this.key = darkKey(0);
    this.seed = '';
    this.gen = null;
    this.phrase = null;
    this.rest = 0;
    this.voice = null;
  }
  configure(key, seed) {
    if (key === this.key && seed === this.seed && this.gen) return;
    this.key = key; this.seed = seed;
    this.gen = new HearthGen(key, seed);
    this.phrase = null;
  }
  onStart() { if (!this.gen) this.gen = new HearthGen(this.key, this.seed); this._ensureVoice(); this.rest = 2; }
  onStop() {
    const v = this.voice;
    if (!v) return;
    this.voice = null;
    for (const o of [v.o, v.lfo]) { try { o.stop(); } catch (_) { /* */ } }
    for (const n of [v.o, v.lfo, v.lfoG, v.bp1, v.bp2, v.g2, v.env]) { try { n.disconnect(); } catch (_) { /* */ } }
  }
  _ensureVoice() {
    if (this.voice) return this.voice;
    const c = this.engine.host.ctx;
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(this.key.root);
    const lfo = c.createOscillator(); lfo.frequency.value = 5.5;
    const lfoG = c.createGain(); lfoG.gain.value = 8; // 센트
    lfo.connect(lfoG).connect(o.detune);
    const bp1 = c.createBiquadFilter(); bp1.type = 'bandpass'; bp1.frequency.value = 1200; bp1.Q.value = 1.6;
    const bp2 = c.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 2500; bp2.Q.value = 4;
    const g2 = c.createGain(); g2.gain.value = 0.35;
    const env = c.createGain(); env.gain.value = 0;
    o.connect(bp1).connect(env);
    o.connect(bp2).connect(g2).connect(env);
    env.connect(this.out);
    o.start(); lfo.start();
    this.voice = { o, lfo, lfoG, bp1, bp2, g2, env };
    return this.voice;
  }
  play(step, t) {
    const s = step % STEPS;
    if (s === 0) {
      if (this.rest > 0) { this.rest--; this.phrase = null; }
      else {
        this.phrase = this.gen.next();
        // 네 프레이즈(한 곡)마다 한 프레이즈 쉰다: 침묵이 기본
        if (this.phrase.form === "A''") this.rest = 1;
      }
    }
    if (!this.phrase) return;
    const v = this._ensureVoice();
    for (const nt of this.phrase.notes) {
      if (nt.step !== s) continue;
      const f = mtof(nt.midi);
      const len = nt.len * this.stepDur;
      const peak = 0.11;
      const fp = v.o.frequency;
      if (nt.bend === 1) {
        fp.setTargetAtTime(f * Math.pow(2, -2 / 12), t, 0.008);
        fp.setTargetAtTime(f, t + 0.06, 0.09);
      } else fp.setTargetAtTime(f, t, 0.025);
      if (nt.bend === -1) fp.setTargetAtTime(f * Math.pow(2, -1 / 12), t + len * 0.72, 0.12);
      // 활: 부드러운 어택, 긴 음일수록 비브라토가 깊어진다(농현)
      v.env.gain.setTargetAtTime(peak, t, 0.045);
      v.env.gain.setTargetAtTime(peak * 0.78, t + 0.2, 0.3);
      v.lfoG.gain.setTargetAtTime(6, t, 0.05);
      if (nt.len >= 3) v.lfoG.gain.setTargetAtTime(22, t + 0.35, 0.25);
      const isLast = nt === this.phrase.notes[this.phrase.notes.length - 1];
      v.env.gain.setTargetAtTime(isLast ? 0 : peak * 0.3, t + Math.max(0.08, len - 0.07), isLast ? 0.25 : 0.03);
    }
  }
}

// ------------------------------------------------------------------ 흰 등: 유리 FM 아르페지오
class Lamp extends StepSection {
  constructor(engine) {
    super(engine, LAMP_BPM, 2);
    this.key = darkKey(0);
    this.cycle = 0;
    this.pattern = null;
  }
  configure(key) { if (key !== this.key) { this.key = key; this.pattern = null; } }
  onStart() { this.cycle = 0; this.pattern = null; }
  play(step, t) {
    const s = step % STEPS;
    if (s === 0 || !this.pattern) { this.pattern = lampPattern(this.key, this.cycle++); }
    const nt = this.pattern[s];
    if (!nt) return;
    const h = this.engine.host;
    const f = mtof(nt.midi) * LAMP_DETUNE;
    h._fm({ f, ratio: 3.5, index: 1.6, indexEnd: 0.05, t, a: 0.002, d: 2.2, peak: 0.032 * nt.vel, bus: this.out, wet: 0.55 });
    h._fm({ f: f * 2.01, ratio: 1.41, index: 0.6, indexEnd: 0.05, t, a: 0.002, d: 0.9, peak: 0.008 * nt.vel, bus: this.out, wet: 0.5 });
  }
}

// ------------------------------------------------------------------ 보스
class Boss extends StepSection {
  constructor(engine) {
    super(engine, BOSS_BPM, 4);
    this.key = darkKey(0);
    this.phase = 1;
    this.choir = null;
    this.layer = {};
    const c = engine.host.ctx;
    for (const name of ['kick', 'plate', 'toms', 'choir', 'choir3', 'whine']) {
      const g = c.createGain(); g.gain.value = 0; g.connect(this.out);
      this.layer[name] = { g, v: -1 };
    }
  }
  configure(key, phase) {
    this.key = key;
    this.phase = Math.max(1, Math.min(4, phase | 0 || 1));
  }
  _setLayer(name, v, now) {
    const L = this.layer[name];
    if (Math.abs(L.v - v) > 0.004) { L.v = v; L.g.gain.setTargetAtTime(v, now, 0.8); }
  }
  onStart() { this._ensureChoir(); }
  onStop() {
    const ch = this.choir;
    if (!ch) return;
    this.choir = null;
    for (const vc of ch.voices) {
      for (const n of [vc.o]) { try { n.stop(); } catch (_) { /* */ } }
      for (const n of [vc.o, vc.b1, vc.b2, vc.g2, vc.g]) { try { n.disconnect(); } catch (_) { /* */ } }
    }
    for (const n of [ch.lfo, ch.whine]) { try { n.stop(); } catch (_) { /* */ } }
    for (const n of [ch.lfo, ch.lfoG, ch.whine, ch.whineG]) { try { n.disconnect(); } catch (_) { /* */ } }
  }
  _ensureChoir() {
    if (this.choir) return this.choir;
    const c = this.engine.host.ctx;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.23;
    const lfoG = c.createGain(); lfoG.gain.value = 120; // 포먼트가 천천히 아↔오로 움직인다
    lfo.connect(lfoG);
    const chord = bossChord(this.key, 0);
    const voices = chord.map((m, i) => {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = (i - 1) * 7;
      const F = i === 1 ? FORMANT_O : FORMANT_A;
      const b1 = c.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = F[0]; b1.Q.value = 6;
      const b2 = c.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = F[1]; b2.Q.value = 8;
      lfoG.connect(b1.frequency);
      const g2 = c.createGain(); g2.gain.value = 0.6;
      const g = c.createGain(); g.gain.value = 0.05;
      o.connect(b1).connect(g);
      o.connect(b2).connect(g2).connect(g);
      g.connect(i === 2 ? this.layer.choir3.g : this.layer.choir.g);
      o.start();
      return { o, b1, b2, g2, g };
    });
    const whine = c.createOscillator(); whine.type = 'sine'; whine.frequency.value = mtof(this.key.root + 24) * Math.pow(2, 1 / 24);
    const whineG = c.createGain(); whineG.gain.value = 0.012;
    whine.connect(whineG).connect(this.layer.whine.g);
    lfo.start(); whine.start();
    this.choir = { voices, lfo, lfoG, whine, whineG };
    return this.choir;
  }
  tick(now, dt) {
    const on = this.target > 0.003 ? 1 : 0;
    const ph = this.phase;
    this._setLayer('kick', on * 1, now);
    this._setLayer('choir', on * 1, now);
    this._setLayer('plate', on * (ph >= 2 ? 1 : 0), now);
    this._setLayer('choir3', on * (ph >= 3 ? 1 : 0), now);
    this._setLayer('toms', on * (ph >= 3 ? 1 : 0), now);
    this._setLayer('whine', on * (ph >= 4 ? 1 : 0), now);
    super.tick(now, dt);
  }
  play(step, t) {
    const h = this.engine.host;
    const s = step % STEPS;
    const bar = Math.floor(step / STEPS);
    const pat = bossPattern(this.phase, bar);
    if (s === 0) {
      const ch = this._ensureChoir();
      const chord = bossChord(this.key, bar);
      ch.voices.forEach((vc, i) => vc.o.frequency.setTargetAtTime(mtof(chord[i]), t, 0.35));
    }
    if (pat.kick.includes(s)) {
      const L = this.layer.kick.g;
      h._tone({ freq: 110, slideTo: 55, type: 'sine', t, a: 0.002, d: 0.32, peak: 0.42, bus: L });
      h._noise({ t, a: 0.001, d: 0.06, peak: 0.12, freq: 180, type: 'lowpass', q: 0.8, buf: 'brown', bus: L });
    }
    if (pat.plate.includes(s)) {
      const L = this.layer.plate.g;
      h._noise({ t, a: 0.001, d: 0.22, peak: 0.1, freq: 4200 + (s % 3) * 900, q: 8, bus: L, wet: 0.25 });
      h._noise({ t, a: 0.001, d: 0.05, peak: 0.06, freq: 7000, type: 'highpass', q: 0.7, bus: L });
    }
    if (pat.toms.includes(s)) {
      const L = this.layer.toms.g;
      h._tone({ freq: 120 - (s % 4) * 8, slideTo: 78, type: 'sine', t, a: 0.002, d: 0.18, peak: 0.2, bus: L });
    }
  }
  destroy() {
    super.destroy();
    for (const L of Object.values(this.layer)) { try { L.g.disconnect(); } catch (_) { /* */ } }
  }
}

// ------------------------------------------------------------------ 엔진
export class MusicEngine {
  constructor(host) {
    this.host = host;
    const c = host.ctx;
    this.input = c.createGain(); this.input.gain.value = 1;
    this.input.connect(host.musicIn);
    this.state = { title: true, region: 0, night: false, bloodMoon: false, interior: false, muffle: false, site: null, siteK: 0, hearthSeed: '', bossId: null, bossPhase: 0 };
    this.drones = [];
    this.drone = null;
    this.hearth = new Hearth(this);
    this.lamp = new Lamp(this);
    this.boss = new Boss(this);
    this._last = c.currentTime;
    this._muffle = -1;
    this.disposed = false;
  }

  /** 하위 호환: 섹션 목록(테스트·디버그용). */
  get sections() { return this.drones; }
  get current() { return this.drone ? { id: this._droneId } : null; }

  set(partial) { Object.assign(this.state, partial); }

  /** 전작 호환: 반짝임 레이어는 없다. */
  sparkle() {}

  _droneKey() {
    const s = this.state;
    if (s.title) return darkKey('title');
    if (s.interior) return darkKey(5);
    return darkKey(s.region);
  }

  tick() {
    if (this.disposed) return;
    const c = this.host.ctx;
    const now = c.currentTime;
    const dt = Math.max(0, Math.min(0.25, now - this._last));
    this._last = now;
    const s = this.state;

    // 드론: 지역이 바뀌면 교차
    const key = this._droneKey();
    const id = `${key.id}`;
    if (!this.drone || this._droneId !== id) {
      if (this.drone) this.drone.fadeOut(now);
      this.drone = new Drone(this, key);
      this._droneId = id;
      this.drones.push(this.drone);
    }
    const bossOn = s.bossPhase > 0 && !s.title;
    const site = !bossOn ? s.site : null;
    const siteK = clamp01(s.siteK || 0);
    let dl = 0.03 * (s.night ? 0.85 : 1) * (s.title ? 0.8 : 1);
    if (bossOn) dl *= 0.6;
    this.drone.level(dl, now);
    this.drone.blood(s.bloodMoon && !s.title ? 1 : 0, now);
    this.drone.cutoff(s.interior ? 260 : s.night ? 380 : 520, now);
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const d = this.drones[i];
      if (d !== this.drone && now > d.dieAt) { d.destroy(); this.drones.splice(i, 1); }
    }

    // 화덕 / 흰 등 / 보스
    if (s.title) {
      this.hearth.configure(darkKey('title'), 'windfall-unharvested');
      this.hearth.setTarget(0.32, now, 2.5);
    } else {
      const hk = darkKey(s.interior ? 5 : s.region);
      this.hearth.configure(hk, s.hearthSeed || hk.seed);
      this.hearth.setTarget(site === 'hearth' ? 0.9 * siteK : 0, now);
    }
    this.lamp.configure(darkKey(s.interior ? 5 : s.region));
    this.lamp.setTarget(!s.title && site === 'lamp' ? 0.85 * siteK : 0, now);
    this.boss.configure(darkKey(s.interior ? 5 : s.region), s.bossPhase);
    this.boss.setTarget(bossOn ? 1 : 0, now, bossOn ? 1.2 : 2.5);
    this.hearth.tick(now, dt);
    this.lamp.tick(now, dt);
    this.boss.tick(now, dt);

    // 일시정지 아래로 먹먹하게
    const m = s.muffle ? 1 : 0;
    if (m !== this._muffle) {
      this._muffle = m;
      this.host.musicTone.frequency.setTargetAtTime(m ? 650 : 9000, now, 0.25);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const d of this.drones) d.destroy();
    this.drones.length = 0;
    this.drone = null;
    this.hearth.destroy(); this.lamp.destroy(); this.boss.destroy();
    try { this.input.disconnect(); } catch (_) { /* */ }
  }
}
