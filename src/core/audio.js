// 절차 생성 오디오 (GDD §24). 효과음·앰비언스·목소리·음악을 전부 WebAudio로 합성한다. 에셋 파일 없음.
//
// 신호 흐름:
//   음악 섹션 → musicIn → musicTone(일시정지 로우패스) → musicDuck(순간 덕킹) → musicCombat(전투 −6 dB) → musicBus ─┐
//   sfxBus → sfxDuck ─────────────────────────────────────────────────────────────────────────────────────────────────┤
//   ambBus → ambDuck ─────────────────────────────────────────────────────────────────────────────────────────────────┼→ master → 컴프레서 → 출력
//   voiceBus / maleumBus(마름 알림·음성, 가장 우선) ──────────────────────────────────────────────────────────────────┘
//   모든 버스 → 공용 ConvolverNode(2.4 s 생성 임펄스) 센드
//
// 믹스 우선순위(GDD §24): 마름 알림 > 피격·튕겨내기 > 적 예비동작 큐 > 음악. 상위 채널이 울리면 priority()가
// 하위 버스를 잠깐 낮춘다. 전투 중에는 setCombat(k)로 음악 −6 dB.
// 모든 재생 시각은 ctx.currentTime 기준이고 update()는 실제 시간을 스스로 잰다 — game.timeScale·히트스톱과 무관.
//
// 공개 API (start() 전에 불러도 안전):
//   start(), setVolumes({master, music, sfx, voice, ambience}), setMood(m), setWind(0..1), update(dt)
//   sfx(name, {volume, pitch, pan, delay, pos, maxDist, ...}) — pos가 있으면 청취자 기준 거리 감쇠·좌우 팬
//   setMusicState({...}), setAmbience({...}), setRain(0..1), setListener(pos, rightVec?)
//   duck(db, sec) (전작 형식 duck(depth0..1, attack, hold, release)도 받음), setCombat(0..1), priority(channel)
//   voice(text, {pitch, rate, volume, interrupt, delay, pan, preset:'native'|'fallen'|'maleum'|'hasol'|'announce'}) → 초
//   maleumVoice(text, opts) → 초, stationAnnounce(text, opts) → 초, stopVoice()
//   maleumChime(stage), stampThud(), swingLight(), swingHeavy(), hitFlesh(), hitMetal(), parry(), guardBlock(),
//   execute(), dodgeCloth(), heartbeat({bpm}), breath(opts), lanternOn(), lanternOff(), fireCrackle(), corpseBurn(),
//   enemyScreech(opts), bossRoar(opts), rewind(opts), glassCrack(), subwayChime()
//   setHeartbeat(bpm) — 0이면 끔. 켜져 있으면 실제 시간으로 박동과 숨소리를 반복한다(GDD §5.5).
//   hasSfx(name), setStage(n) — 마름 문체 단계(띠링 기본값)
import { MusicEngine } from '../audio/music.js';
import { Ambience } from '../audio/ambience.js';
import { playExtended, hasSfx as bankHas } from '../audio/sfxbank.js';
import { speak } from '../audio/voice.js';
import { parseSyllables, randomSyllables } from '../audio/syllables.js';
import { DUCK_RULES, COMBAT_DUCK_DB, dbToGain } from '../audio/darkTheory.js';

const MOODS = new Set(['day', 'dusk', 'night', 'wonder']);
const MAX_VOICES = 260;
const now = () => (globalThis.performance && performance.now ? performance.now() : Date.now());

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.musicVolume = 0.55;
    this.sfxVolume = 0.8;
    this.masterVolume = 0.9;
    this.voiceVolume = null;
    this.ambVolume = null;
    this.mood = 'day';
    this.active = 0;
    this.maxVoices = MAX_VOICES;
    this._windGain = null;
    this._musicState = { title: true, region: 0, night: false, muffle: false };
    this._musicDriven = false;
    this._ambience = { wind: 0, sea: 0 };
    this._rain = 0;
    this._rainExplicit = false;
    this._voice = null;
    this._maleumVoice = null;
    this._ducks = [];           // {bus:'music'|'sfx'|'amb', g, until}
    this._duckApplied = { music: 1, sfx: 1, amb: 1 };
    this._combat = 0;
    this._combatApplied = -1;
    this._stage = 1;
    this._hbBpm = 0;
    this._hbT = 0;
    this._breathT = 1.6;
    this._lastUpdate = 0;
    this.listener = { x: 0, y: 0, z: 0, rx: 1, rz: 0 };
    this._warned = new Set();
  }

  start() {
    if (this.started) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch (_) { this.ctx = new AC(); }
    this.started = true;
    const c = this.ctx;

    this.master = c.createGain();
    this.master.gain.value = this.masterVolume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3.5; comp.knee.value = 6;
    comp.attack.value = 0.006; comp.release.value = 0.22;
    this.comp = comp;
    this.master.connect(comp).connect(c.destination);

    // 버스
    const sv = this.sfxVolume;
    this.musicBus = c.createGain(); this.musicBus.gain.value = this.musicVolume;
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = sv;
    this.ambBus = c.createGain(); this.ambBus.gain.value = this.ambVolume ?? sv * 0.75;
    this.voiceBus = c.createGain(); this.voiceBus.gain.value = this.voiceVolume ?? sv * 0.875;
    this.maleumBus = c.createGain(); this.maleumBus.gain.value = sv * 0.95;
    this.uiBus = this.sfxBus;
    this.musicIn = c.createGain(); this.musicIn.gain.value = 1;
    this.musicTone = c.createBiquadFilter(); this.musicTone.type = 'lowpass'; this.musicTone.frequency.value = 9000; this.musicTone.Q.value = 0.5;
    this.musicDuck = c.createGain(); this.musicDuck.gain.value = 1;
    this.musicCombat = c.createGain(); this.musicCombat.gain.value = 1;
    this.musicIn.connect(this.musicTone).connect(this.musicDuck).connect(this.musicCombat).connect(this.musicBus);
    this.sfxDuck = c.createGain(); this.sfxDuck.gain.value = 1;
    this.ambDuck = c.createGain(); this.ambDuck.gain.value = 1;

    // 공용 잔향
    this.reverb = this._makeReverb(2.4);
    this.reverbOut = c.createGain(); this.reverbOut.gain.value = 0.9;
    this.reverb.connect(this.reverbOut).connect(this.master);
    this.wetIn = c.createGain(); this.wetIn.gain.value = 1;
    this.wetIn.connect(this.reverb);
    const send = (bus, k) => { const g = c.createGain(); g.gain.value = k; bus.connect(g).connect(this.reverb); };
    this.musicBus.connect(this.master); send(this.musicBus, 0.45);
    this.sfxBus.connect(this.sfxDuck).connect(this.master); send(this.sfxBus, 0.14);
    this.ambBus.connect(this.ambDuck).connect(this.master); send(this.ambBus, 0.12);
    this.voiceBus.connect(this.master); send(this.voiceBus, 0.1);
    this.maleumBus.connect(this.master); send(this.maleumBus, 0.12);

    this._noiseBuf = this._makeNoise(2);
    this._pinkBuf = this._makeColoredNoise(5, 'pink');
    this._brownBuf = this._makeColoredNoise(4, 'brown');
    this._startWind();

    this.music = new MusicEngine(this);
    this.music.set(this._musicState);
    this.ambience = new Ambience(this);
    this.ambience.set(this._ambience);
    if (this._rain > 0) this.ambience.setRain(this._rain);
    this._lastUpdate = now();

    // 탭이 숨으면 함께 멈춘다 (게임 루프도 멈춤)
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend().catch(() => {});
      else this.ctx.resume().catch(() => {});
    });
  }

  setVolumes({ master, music, sfx, voice, ambience } = {}) {
    if (master != null) this.masterVolume = master;
    if (music != null) this.musicVolume = music;
    if (sfx != null) this.sfxVolume = sfx;
    if (voice != null) this.voiceVolume = voice;
    if (ambience != null) this.ambVolume = ambience;
    if (!this.started) return;
    const t = this.ctx.currentTime, sv = this.sfxVolume;
    this.master.gain.setTargetAtTime(this.masterVolume, t, 0.03);
    this.musicBus.gain.setTargetAtTime(this.musicVolume, t, 0.03);
    this.sfxBus.gain.setTargetAtTime(sv, t, 0.03);
    this.ambBus.gain.setTargetAtTime(this.ambVolume ?? sv * 0.75, t, 0.03);
    this.voiceBus.gain.setTargetAtTime(this.voiceVolume ?? sv * 0.875, t, 0.03);
    this.maleumBus.gain.setTargetAtTime(sv * 0.95, t, 0.03);
  }

  /** 전작 호환: 'night'만 의미가 있다. */
  setMood(m) {
    if (!MOODS.has(m)) return;
    this.mood = m;
    if (!this._musicDriven) this._musicState.night = m === 'night';
  }

  setStage(n) { this._stage = Math.max(1, Math.min(3, n | 0 || 1)); }

  // ------------------------------------------------------------------ 음악 / 앰비언스
  setMusicState(partial = {}) {
    this._musicDriven = true;
    Object.assign(this._musicState, partial);
    if (this.music) this.music.set(this._musicState);
  }

  musicSparkle() {}

  setAmbience(o = {}) {
    Object.assign(this._ambience, o);
    if (this.ambience) this.ambience.set(o);
  }

  setRain(v) { this._rainExplicit = true; this._setRain(v); }
  _setRain(v) {
    this._rain = Math.max(0, Math.min(1, +v || 0));
    if (this.ambience) this.ambience.setRain(this._rain);
  }

  /** 청취자(카메라) 위치와 오른쪽 방향. 위치 있는 효과음의 거리 감쇠·팬에 쓴다. */
  setListener(pos, right) {
    const L = this.listener;
    if (pos) { L.x = pos.x; L.y = pos.y; L.z = pos.z; }
    if (right) {
      const l = Math.hypot(right.x, right.z) || 1;
      L.rx = right.x / l; L.rz = right.z / l;
    }
  }

  // ------------------------------------------------------------------ 덕킹
  /**
   * 음악을 잠깐 낮춘다. duck(db, sec): db ≤ 0 (예: −6), sec 유지 시간.
   * 전작 형식 duck(depth, attack, hold, release)도 받는다 (depth는 0..1 선형 이득).
   * 더 깊은 덕킹이 이미 걸려 있으면 얕게 덮어쓰지 않는다.
   */
  duck(a = -6, b = 1, hold, release) {
    let g, sec;
    if (a > 0 && a <= 1) { g = a; sec = hold != null ? (b || 0) + hold + (release ?? 1) * 0.5 : b; }
    else if (a > 1) { g = dbToGain(-a); sec = b; }
    else { g = dbToGain(Math.min(0, a)); sec = b; }
    this._pushDuck('music', g, sec);
  }

  _pushDuck(bus, g, sec) {
    if (!this.started) return;
    const until = this.ctx.currentTime + Math.max(0.05, sec || 0);
    for (const d of this._ducks) if (d.bus === bus && Math.abs(d.g - g) < 0.02) { d.until = Math.max(d.until, until); return; }
    if (this._ducks.length > 24) this._ducks.shift();
    this._ducks.push({ bus, g, until });
  }

  /** 우선순위 채널이 울렸음을 알린다: 'maleum' | 'impact' | 'cue'. */
  priority(channel, holdMul = 1) {
    const r = DUCK_RULES[channel];
    if (!r) return;
    const hold = r.hold * holdMul;
    if (r.music) this._pushDuck('music', dbToGain(r.music), hold);
    if (r.sfx) this._pushDuck('sfx', dbToGain(r.sfx), hold);
    if (r.amb) this._pushDuck('amb', dbToGain(r.amb), hold);
  }

  /** 전투 강도 0..1 → 음악 0..−6 dB 지속 덕킹. */
  setCombat(k) { this._combat = Math.max(0, Math.min(1, +k || 0)); }

  _applyDucks() {
    const t = this.ctx.currentTime;
    const m = { music: 1, sfx: 1, amb: 1 };
    for (let i = this._ducks.length - 1; i >= 0; i--) {
      const d = this._ducks[i];
      if (d.until <= t) { this._ducks.splice(i, 1); continue; }
      if (d.g < m[d.bus]) m[d.bus] = d.g;
    }
    const nodes = { music: this.musicDuck, sfx: this.sfxDuck, amb: this.ambDuck };
    for (const k of ['music', 'sfx', 'amb']) {
      if (Math.abs(m[k] - this._duckApplied[k]) < 0.005) continue;
      const down = m[k] < this._duckApplied[k];
      this._duckApplied[k] = m[k];
      nodes[k].gain.setTargetAtTime(m[k], t, down ? 0.02 : 0.28);
    }
    const cg = dbToGain(COMBAT_DUCK_DB * this._combat);
    if (Math.abs(cg - this._combatApplied) > 0.005) {
      this._combatApplied = cg;
      this.musicCombat.gain.setTargetAtTime(cg, t, 0.6);
    }
  }

  // ------------------------------------------------------------------ 목소리
  /**
   * 포먼트 목소리. voice(text, opts) 또는 전작 형식 voice(pitch, syllables:number|string). 길이(초)를 돌려준다.
   * opts.preset: 'native'(×0.8) | 'fallen'(×0.95) | 'maleum'(고정 피치 '어' + 8비트) | 'hasol'(숨소리만) | 'announce'
   */
  voice(a, b = {}) {
    let text, opts;
    if (typeof a === 'number') {
      opts = { pitch: a, ...(b && typeof b === 'object' && !Array.isArray(b) ? b : {}) };
      text = typeof b === 'string' || typeof b === 'number' ? b : '';
    } else { text = a; opts = b || {}; }
    if (!this.started) return 0;
    const max = opts.max ?? 28;
    const syl = typeof text === 'number' ? randomSyllables(Math.max(1, Math.min(max, text | 0))) : parseSyllables(text, max);
    if (!syl.length) return 0;
    const isMaleum = opts.preset === 'maleum';
    const slot = isMaleum ? '_maleumVoice' : '_voice';
    if (opts.interrupt !== false && this[slot]) this[slot].stop();
    const u = speak(this, syl, opts);
    if (opts.interrupt !== false) this[slot] = u;
    if (isMaleum) this.priority('maleum', Math.min(6, u.duration / 0.5));
    else if (opts.duck !== false) this._pushDuck('music', 0.82, Math.min(4, u.duration));
    return u.duration;
  }

  maleumVoice(text, opts = {}) { return this.voice(text, { ...opts, preset: 'maleum' }); }

  /** 잔향의 방 안내 방송: 딩동 뒤 전화 대역 포먼트 음성. 길이(초). */
  stationAnnounce(text = '', opts = {}) {
    if (!this.started) return 0;
    const t = this.ctx.currentTime + (opts.delay || 0);
    playExtended(this, 'dingdong', { volume: opts.volume ?? 1 }, t);
    const d = this.voice(text || 16, { preset: 'announce', pitch: 1.05, delay: (opts.delay || 0) + 0.95, interrupt: false, volume: opts.volume ?? 0.9, max: 40 });
    this._pushDuck('music', dbToGain(-8), d + 1.2);
    return d + 0.95;
  }

  stopVoice() {
    if (this._voice) { this._voice.stop(); this._voice = null; }
    if (this._maleumVoice) { this._maleumVoice.stop(); this._maleumVoice = null; }
  }

  // ------------------------------------------------------------------ 몸의 신호
  /** 심장 박동 BPM(0 = 끔). 숨소리도 함께. 실제 시간으로 반복된다. */
  setHeartbeat(bpm) {
    const b = Math.max(0, Math.min(200, +bpm || 0));
    if (b > 0 && this._hbBpm <= 0) this._hbT = 0.05;
    this._hbBpm = b;
  }

  // ------------------------------------------------------------------ 버퍼
  _makeNoise(seconds) {
    const c = this.ctx;
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _makeColoredNoise(seconds, kind) {
    const c = this.ctx;
    const n = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(1, n, c.sampleRate);
    const d = buf.getChannelData(0);
    if (kind === 'pink') {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    } else {
      let last = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    // 루프 이음매를 교차해 딸깍 소리가 나지 않게
    const fade = Math.min(2048, n >> 3);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      d[i] = d[i] * k + d[n - fade + i] * (1 - k);
    }
    const out = c.createBuffer(1, n - fade, c.sampleRate);
    out.getChannelData(0).set(d.subarray(0, n - fade));
    return out;
  }

  _makeReverb(seconds) {
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * seconds);
    const buf = c.createBuffer(2, len, c.sampleRate);
    const pre = Math.floor(c.sampleRate * 0.018);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        if (i < pre) { d[i] = 0; continue; }
        const tt = (i - pre) / c.sampleRate;
        const w = Math.random() * 2 - 1;
        const a = 0.4 + 0.56 * (i / len); // 꼬리로 갈수록 어둡게
        lp = lp * a + w * (1 - a);
        d[i] = lp * Math.exp(-6.9 * tt / seconds) * 1.6;
      }
    }
    const conv = c.createConvolver();
    conv.buffer = buf;
    return conv;
  }

  _startWind() {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this._pinkBuf; src.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 400; f.Q.value = 0.7;
    const g = c.createGain(); g.gain.value = 0.0;
    src.connect(f).connect(g).connect(this.sfxBus);
    src.start();
    this._windGain = g; this._windFilter = f;
  }

  /** 이동 바람 (활공·낙하): intensity 0..1 = 속도/50. */
  setWind(intensity) {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const k = Math.max(0, Math.min(1, intensity || 0));
    if (Math.abs(k - (this._windK ?? -1)) < 0.01) return;
    this._windK = k;
    this._windGain.gain.setTargetAtTime(k * 0.3, t, 0.25);
    this._windFilter.frequency.setTargetAtTime(200 + 1250 * k, t, 0.3);
  }

  // ------------------------------------------------------------------ 노드 헬퍼
  /** src가 끝나면 src와 체인을 해제하고 활성 음원 수를 맞춘다. */
  _track(src, ...nodes) {
    this.active++;
    src.onended = () => {
      this.active--;
      try { src.disconnect(); } catch (_) { /* */ }
      for (const n of nodes) { if (n) { try { n.disconnect(); } catch (_) { /* */ } } }
    };
  }

  _busFor(name) {
    if (!name) return this.sfxBus;
    if (typeof name !== 'string') return name;
    return name === 'amb' ? this.ambBus : name === 'music' ? this.musicIn : name === 'voice' ? this.voiceBus : name === 'maleum' ? this.maleumBus : this.sfxBus;
  }

  /** node → (패너) → 버스, 선택적 잔향 센드. 만든 노드를 돌려준다. */
  _route(node, { bus, pan, wet } = {}) {
    const c = this.ctx;
    const made = [];
    let out = node;
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
      node.connect(p); out = p; made.push(p);
    }
    out.connect(this._busFor(bus));
    if (wet) {
      const w = c.createGain(); w.gain.value = wet;
      node.connect(w).connect(this.wetIn); made.push(w);
    }
    return made;
  }

  _env(gainNode, t, a, peak, d, sustain = 0) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    g.exponentialRampToValueAtTime(Math.max(0.0001, sustain || 0.0001), t + a + d);
  }

  _tone({ freq = 440, type = 'sine', t = null, a = 0.005, d = 0.3, peak = 0.3, bus = null, detune = 0, slideTo = null, filter = null, pan = 0, wet = 0 }) {
    if (this.active > this.maxVoices || !(peak > 0)) return null;
    const c = this.ctx;
    t = t ?? c.currentTime;
    const o = c.createOscillator();
    o.type = type; o.frequency.setValueAtTime(Math.max(1, freq), t); o.detune.value = detune;
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t + a + d);
    const g = c.createGain();
    let f = null;
    if (filter) {
      f = c.createBiquadFilter(); f.type = filter.type || 'lowpass'; f.frequency.value = filter.freq || 2000; f.Q.value = filter.q || 0.7;
      o.connect(f).connect(g);
    } else o.connect(g);
    const made = this._route(g, { bus, pan, wet });
    this._env(g, t, a, peak, d);
    o.start(t); o.stop(t + a + d + 0.05);
    this._track(o, f, g, ...made);
    return { o, g };
  }

  _noise({ t = null, a = 0.002, d = 0.15, peak = 0.3, freq = 1200, q = 1, type = 'bandpass', bus = null, slideTo = null, buf = 'white', pan = 0, wet = 0 }) {
    if (this.active > this.maxVoices || !(peak > 0)) return null;
    const c = this.ctx;
    t = t ?? c.currentTime;
    const s = c.createBufferSource();
    s.buffer = buf === 'pink' ? this._pinkBuf : buf === 'brown' ? this._brownBuf : this._noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(Math.max(10, freq), t); f.Q.value = q;
    if (slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(10, slideTo), t + a + d);
    const g = c.createGain();
    s.connect(f).connect(g);
    const made = this._route(g, { bus, pan, wet });
    this._env(g, t, a, peak, d);
    const maxOff = Math.max(0, s.buffer.duration - (a + d + 0.1));
    s.start(t, Math.random() * maxOff); s.stop(t + a + d + 0.05);
    this._track(s, f, g, ...made);
    return { s, f, g };
  }

  /** 2-오퍼레이터 FM: 캐리어 f(→fEnd), 모듈레이터 f·ratio, 지수 감쇠 인덱스. */
  _fm({ f = 440, fEnd = null, ratio = 1.4, index = 2, indexEnd = 0.1, t = null, a = 0.004, d = 1, peak = 0.1, bus = null, pan = 0, wet = 0 }) {
    if (this.active > this.maxVoices || !(peak > 0)) return null;
    const c = this.ctx;
    t = t ?? c.currentTime;
    const car = c.createOscillator(); car.type = 'sine';
    const mod = c.createOscillator(); mod.type = 'sine';
    car.frequency.setValueAtTime(f, t);
    mod.frequency.setValueAtTime(f * ratio, t);
    if (fEnd) {
      car.frequency.exponentialRampToValueAtTime(fEnd, t + a + d);
      mod.frequency.exponentialRampToValueAtTime(fEnd * ratio, t + a + d);
    }
    const mg = c.createGain();
    mg.gain.setValueAtTime(f * ratio * index, t);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.01, f * ratio * indexEnd), t + a + d * 0.6);
    mod.connect(mg).connect(car.frequency);
    const g = c.createGain();
    car.connect(g);
    const made = this._route(g, { bus, pan, wet });
    this._env(g, t, a, peak, d);
    const end = t + a + d + 0.06;
    car.start(t); mod.start(t); car.stop(end); mod.stop(end);
    this._track(car, g, ...made);
    this._track(mod, mg);
    return { car, mod, g };
  }

  // ------------------------------------------------------------------ 효과음
  /** 그 이름의 효과음이 뱅크에 있나. start() 전에도 정확하다. */
  hasSfx(name) { return typeof name === 'string' && bankHas(name); }

  /**
   * 효과음 재생. opts: volume, pitch, pan, delay, bus, pos {x,y,z}(청취자 기준 감쇠·팬), maxDist(기본 45 m)
   * 그 밖에 소리별 옵션: stage, bpm, kind, surface, material, heavy, unparryable, duration, n, text …
   */
  sfx(name, opts = {}) {
    if (!this.started || !name) return;
    let o = opts;
    if (opts.pos) {
      const L = this.listener;
      const dx = opts.pos.x - L.x, dy = (opts.pos.y ?? L.y) - L.y, dz = opts.pos.z - L.z;
      const dist = Math.hypot(dx, dy, dz);
      const maxD = opts.maxDist ?? 45;
      const k = Math.max(0, 1 - dist / maxD);
      const att = k * k * (3 - 2 * k);
      if (att < 0.02) return;
      const hd = Math.hypot(dx, dz) || 1;
      const pan = ((dx * L.rx + dz * L.rz) / hd) * Math.min(1, hd / 3) * 0.85;
      o = { ...opts, volume: (opts.volume ?? 1) * att, pan: opts.pan ?? pan };
    }
    const t = this.ctx.currentTime + (o.delay || 0);
    if (playExtended(this, name, o, t)) return;
    // 모르는 이름은 조용히 넘긴다(한 번만 경고). 삑 소리로 대신하지 않는다 — 호출 측은 hasSfx(name)로 확인 가능.
    if (!this._warned.has(name)) { this._warned.add(name); console.warn('[audio] 알 수 없는 효과음', name); }
  }

  maleumChime(stage) { this.sfx('maleumChime', { stage: stage ?? this._stage }); }
  stampThud(o) { this.sfx('stampThud', o); }
  swingLight(o) { this.sfx('swingLight', o); }
  swingHeavy(o) { this.sfx('swingHeavy', o); }
  hitFlesh(o) { this.sfx('hitFlesh', o); }
  hitMetal(o) { this.sfx('hitMetal', o); }
  parry(o) { this.sfx('parry', o); }
  guardBlock(o) { this.sfx('guardBlock', o); }
  execute(o) { this.sfx('execute', o); }
  dodgeCloth(o) { this.sfx('dodgeCloth', o); }
  heartbeat(o = {}) { this.sfx('heartbeat', typeof o === 'number' ? { bpm: o } : o); }
  breath(o) { this.sfx('breath', o); }
  lanternOn(o) { this.sfx('lanternOn', o); }
  lanternOff(o) { this.sfx('lanternOff', o); }
  fireCrackle(o) { this.sfx('fireCrackle', o); }
  corpseBurn(o) { this.sfx('corpseBurn', o); }
  enemyScreech(o) { this.sfx('enemyScreech', o); }
  bossRoar(o) { this.sfx('bossRoar', o); }
  rewind(o) { this.sfx('rewind', o); }
  glassCrack(o) { this.sfx('glassCrack', o); }
  subwayChime(o) { this.sfx('subwayChime', o); }

  // ------------------------------------------------------------------ 매 프레임
  /** 매 프레임 호출. 넘겨받은 dt는 무시하고 실제 경과 시간을 쓴다(히트스톱·슬로모와 무관). */
  update() {
    if (!this.started) return;
    const tNow = now();
    const rdt = Math.min(0.25, Math.max(0, (tNow - this._lastUpdate) / 1000));
    this._lastUpdate = tNow;
    if (this.ctx.state !== 'running') return;
    try { this._applyDucks(); } catch (e) { if (!this._duckErr) { this._duckErr = true; console.error('[audio duck]', e); } }
    if (!this._musicDriven) { this._musicState.title = false; this.music.set(this._musicState); }
    try { this.music.tick(); } catch (e) { if (!this._musicErr) { this._musicErr = true; console.error('[music]', e); } }
    try { this.ambience.update(rdt); } catch (e) { if (!this._ambErr) { this._ambErr = true; console.error('[ambience]', e); } }
    if (this._hbBpm > 0) {
      this._hbT -= rdt;
      if (this._hbT <= 0) {
        const k = Math.min(1, (this._hbBpm - 70) / 60);
        this.sfx('heartbeat', { bpm: this._hbBpm, volume: 0.6 + 0.4 * Math.max(0, k) });
        this._hbT += 60 / this._hbBpm;
        if (this._hbT < 0) this._hbT = 60 / this._hbBpm;
      }
      this._breathT -= rdt;
      if (this._breathT <= 0) {
        this.sfx('breath', { volume: 0.5 + 0.5 * Math.min(1, (this._hbBpm - 70) / 60) });
        this._breathT = 3.4 - Math.min(1.4, (this._hbBpm - 70) / 45);
      }
    }
  }
}

export const audio = new AudioEngine();
