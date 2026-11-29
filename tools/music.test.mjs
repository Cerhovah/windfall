// 소리 담당 Node 검사: 낙과 음악 이론(darkTheory), 음절 분석, 그리고 가짜 WebAudio 컨텍스트 위에서
// AudioEngine 전체를 돌린다 (NaN·음수 램프, 노드 누수, 섹션 무한 증가, 모든 효과음·목소리 프리셋·덕킹·심장 박동).
// 실행: node tools/music.test.mjs
import {
  DARK_KEYS, darkKey, HearthGen, lampPattern, bossPattern, layersFor, bossChord, heartbeatBpm, chimeSpec,
  MINOR_PENT, STEPS, dbToGain, pent,
} from '../src/audio/darkTheory.js';
import { parseSyllables, randomSyllables } from '../src/audio/syllables.js';

let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.error('  FAIL:', msg); } }
const mod = (a, n) => ((a % n) + n) % n;

// ------------------------------------------------------------------ 이론
console.log('[darkTheory]');
for (const [id, key] of Object.entries(DARK_KEYS)) {
  ok(key.drone === key.root - 24, `key ${id} drone = root − 2 oct`);
  ok(key.drone >= 33 && key.drone <= 43, `key ${id} drone in 55–98 Hz band (${key.drone})`);
  const g1 = new HearthGen(key, 'seed-a'), g2 = new HearthGen(key, 'seed-a'), g3 = new HearthGen(key, 'seed-b');
  let diff = 0;
  const forms = [];
  for (let n = 0; n < 16; n++) {
    const a = g1.next(), b = g2.next(), c = g3.next();
    forms.push(a.form);
    ok(JSON.stringify(a) === JSON.stringify(b), `key ${id} hearth phrase ${n} deterministic`);
    if (JSON.stringify(a.notes) !== JSON.stringify(c.notes)) diff++;
    ok(a.notes.length >= 2 && a.notes.length <= 14, `key ${id} hearth density ${a.notes.length}`);
    let end = 0;
    for (const nt of a.notes) {
      ok(Number.isFinite(nt.midi) && nt.len >= 1 && nt.step >= end, `key ${id} hearth note order/len (${nt.step},${nt.len})`);
      ok(MINOR_PENT.includes(mod(nt.midi - key.root, 12)), `key ${id} hearth in minor pentatonic (${nt.midi})`);
      ok(nt.midi >= key.root && nt.midi <= pent(key.root, 8), `key ${id} hearth range ${nt.midi}`);
      end = nt.step + nt.len;
    }
    ok(end <= STEPS - 2, `key ${id} phrase leaves a breath (${end})`);
    if (a.form === "A'" || a.form === "A''") {
      const last = a.notes[a.notes.length - 1];
      ok(mod(last.midi - key.root, 12) === 0, `key ${id} ${a.form} resolves to tonic`);
    }
  }
  ok(forms.slice(0, 8).join(',') === "A,A',B,A'',A,A',B,A''", `key ${id} song form ${forms.slice(0, 8)}`);
  ok(diff >= 10, `key ${id} seed swap changes the song (${diff}/16)`);
  let wrongs = 0;
  for (let cy = 0; cy < 9; cy++) {
    const pat = lampPattern(key, cy);
    ok(pat.length === STEPS, 'lamp 16 steps');
    for (const nt of pat) if (nt) { if (nt.wrong) wrongs++; else ok([0, 3, 7, 2].includes(mod(nt.midi - key.root, 12)), `lamp tone in i(add9) (${nt.midi})`); }
    ok(JSON.stringify(pat) === JSON.stringify(lampPattern(key, cy)), 'lamp deterministic');
  }
  ok(wrongs === 3, `lamp: one wrong note every third cycle (${wrongs})`);
}
{
  for (let ph = 1; ph <= 4; ph++) {
    const L = layersFor(ph);
    ok(L.length === [3, 4, 6, 7][ph - 1], `boss phase ${ph} layers ${L.join('+')}`);
    const p = bossPattern(ph, 1);
    ok(p.kick.length >= 4 && (ph >= 2) === p.plate.length > 0 && (ph >= 3) === p.toms.length > 0 && (ph >= 4) === p.whine, `boss pattern phase ${ph}`);
  }
  for (let bar = 0; bar < 4; bar++) {
    const c = bossChord(darkKey(2), bar);
    ok(c[1] - c[0] === 1, `boss choir minor-2nd clash bar ${bar}`);
  }
  ok(heartbeatBpm(0.5) === 0 && heartbeatBpm(0.3) === 0, 'heartbeat off at ≥ 30%');
  ok(Math.abs(heartbeatBpm(0.2999) - 70) < 0.1 && Math.abs(heartbeatBpm(0) - 130) < 1e-9 && Math.abs(heartbeatBpm(0.15) - 100) < 1e-9, 'heartbeat 70→130 linear');
  const c1 = chimeSpec(1), c3 = chimeSpec(3);
  ok(c1.f1 === 1320 && c1.f2 === 1980 && c1.dur === 0.25, 'chime s1 = 1320 + 1980 Hz, 0.25 s');
  ok(Math.abs(c3.f1 / c1.f1 - Math.pow(2, -1 / 12)) < 1e-9 && c3.dur > c1.dur && c3.detune > 0, '[수확] chime semitone down, slower, detuned');
  ok(Math.abs(dbToGain(-6) - 0.501) < 0.002, 'dB → gain');
  ok(pent(60, 5) === 72 && pent(60, -1) === 58, 'pentatonic ladder');
}

// ------------------------------------------------------------------ 음절
console.log('[syllables]');
{
  const s = parseSyllables('안녕하세요!');
  const voiced = s.filter((x) => x.vowel);
  ok(voiced.map((x) => x.vowel).join('') === 'aoaeo', `안녕하세요 vowels ${voiced.map((x) => x.vowel).join('')}`);
  ok(parseSyllables('').length === 0 && parseSyllables('...').length === 0, 'empty → nothing');
  ok(parseSyllables('가'.repeat(200), 28).length === 28, 'syllable cap');
  ok(randomSyllables(6).filter((x) => x.vowel).length === 6, 'random babble count');
}

// ------------------------------------------------------------------ 가짜 WebAudio
console.log('[engine]');
class FakeParam {
  constructor(v = 0) { this.value = v; }
  _chk(v, t, name) { if (!Number.isFinite(v) || !Number.isFinite(t) || t < 0) throw new Error(`${name}(${v}, ${t}) non-finite`); }
  setValueAtTime(v, t) { this._chk(v, t, 'setValueAtTime'); this.value = v; return this; }
  linearRampToValueAtTime(v, t) { this._chk(v, t, 'linearRamp'); this.value = v; return this; }
  exponentialRampToValueAtTime(v, t) { this._chk(v, t, 'expRamp'); if (v <= 0) throw new RangeError('exponential ramp to ' + v); this.value = v; return this; }
  setTargetAtTime(v, t, tc) { this._chk(v, t, 'setTarget'); if (!(tc > 0)) throw new RangeError('time constant ' + tc); this.value = v; return this; }
  cancelScheduledValues(t) { if (!Number.isFinite(t)) throw new Error('cancel'); return this; }
}
class FakeNode {
  constructor(ctx) { this.ctx = ctx; ctx.nodes++; this.outs = 0; for (const k of ['gain', 'frequency', 'Q', 'detune', 'pan', 'threshold', 'ratio', 'knee', 'attack', 'release']) this[k] = new FakeParam(k === 'gain' ? 1 : k === 'frequency' ? 440 : 0); }
  connect(d) { if (!d) throw new Error('connect to nothing'); this.outs++; this.ctx.connections++; return d; }
  disconnect() { this.ctx.connections -= this.outs; this.outs = 0; }
}
class FakeSource extends FakeNode {
  constructor(ctx) { super(ctx); this.started = false; this.stopAt = Infinity; }
  start() { if (this.started) throw new Error('double start'); this.started = true; this.ctx.live.add(this); }
  stop(t = 0) { if (!this.started) throw new Error('stop before start'); this.stopAt = Math.min(this.stopAt, Math.max(t, this.ctx.currentTime)); }
}
class FakeCtx {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.nodes = 0; this.connections = 0; this.live = new Set(); this.destination = new FakeNode(this); }
  createGain() { return new FakeNode(this); }
  createBiquadFilter() { return new FakeNode(this); }
  createStereoPanner() { return new FakeNode(this); }
  createDynamicsCompressor() { return new FakeNode(this); }
  createConvolver() { return new FakeNode(this); }
  createWaveShaper() { const n = new FakeNode(this); n.curve = null; return n; }
  createOscillator() { return new FakeSource(this); }
  createBufferSource() { return new FakeSource(this); }
  createBuffer(ch, len, sr) { const data = Array.from({ length: ch }, () => new Float32Array(len)); return { duration: len / sr, length: len, getChannelData: (i) => data[i] }; }
  suspend() { return Promise.resolve(); }
  resume() { return Promise.resolve(); }
  advance(dt) {
    this.currentTime += dt;
    for (const s of this.live) if (s.stopAt <= this.currentTime) { this.live.delete(s); if (s.onended) s.onended(); }
  }
}
let fakeNow = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => fakeNow * 1000 }, configurable: true, writable: true });
globalThis.window = { AudioContext: FakeCtx };
globalThis.document = { hidden: false, addEventListener() {} };
const { AudioEngine } = await import('../src/core/audio.js');
const { SFX_NAMES } = await import('../src/audio/sfxbank.js');
{
  const a = new AudioEngine();
  a.setMusicState({ title: true });
  a.start();
  const c = a.ctx;
  const persistent = c.live.size;
  let maxLive = 0, maxDrones = 0, err = null;
  const dt = 1 / 30;
  const run = (seconds, fn) => {
    for (let s = 0; s < seconds / dt; s++) {
      try { fn?.(s * dt); a.update(dt); } catch (e) { err = err || e; }
      c.advance(dt); fakeNow = c.currentTime;
      maxLive = Math.max(maxLive, c.live.size);
      maxDrones = Math.max(maxDrones, a.music.drones.length);
    }
  };
  run(20);
  ok(a.music.hearth.running, 'title: distant hearth melody plays');
  // 모든 지역 × (탐험 / 화덕 / 흰 등 / 보스 1~4 / 실내 / 일시정지 / 핏빛 달)
  for (let r = 0; r <= 5; r++) {
    const base = { title: false, region: r, night: r % 2 === 1, bloodMoon: r === 3, interior: false, muffle: false, site: null, siteK: 0, bossPhase: 0 };
    a.setMusicState(base); a.setAmbience({ wind: 0.5, sea: r === 1 ? 0.9 : 0.1, creak: r === 2 ? 1 : 0, drip: r === 3 ? 1 : 0, still: r === 5 ? 1 : 0 });
    run(6);
    a.setMusicState({ ...base, site: 'hearth', siteK: 1, hearthSeed: r === 2 ? 'burned-chorus#정다온' : '' }); a.setAmbience({ fire: 0.8, firePan: 0.3 });
    run(14);
    if (r === 0) ok(a.music.hearth.running && !a.music.lamp.running, 'hearth melody near a hearth');
    a.setMusicState({ ...base, site: 'lamp', siteK: 0.8 }); a.setAmbience({ fire: 0 });
    run(12);
    if (r === 0) ok(a.music.lamp.running, 'lamp arpeggio near a white lamp');
    for (let ph = 1; ph <= 4; ph++) { a.setMusicState({ ...base, bossPhase: ph, bossId: 'scale' }); a.setCombat(1); run(5); }
    ok(a.music.boss.running, `region ${r} boss music runs`);
    a.setMusicState({ ...base, bossPhase: 0 }); a.setCombat(0);
    a.setMusicState({ ...base, interior: true, muffle: r === 4 }); a.setAmbience({ interior: true });
    a.setRain(r === 0 ? 0.8 : 0);
    run(8);
    a.setAmbience({ interior: false });
  }
  ok(!err, 'engine ran without errors' + (err ? `: ${err.stack}` : ''));
  ok(maxDrones <= 3, `drones bounded (${maxDrones})`);
  ok(maxLive < 420, `live sources bounded (${maxLive})`);
  // 모든 효과음, 목소리 프리셋, 덕킹, 위치 효과음
  try {
    for (const n of SFX_NAMES) {
      a.sfx(n, { volume: 0.8, stage: 3, bpm: 110, kind: 'gasp', surface: 'salt', material: 'metal', heavy: true, unparryable: n === 'windup', duration: 1.2, text: '다음 역은 잔향입니다' });
      c.advance(0.05); fakeNow = c.currentTime;
    }
    a.sfx('no-such-sound');
    a.sfx('hitFlesh', { pos: { x: 10, y: 0, z: 0 } });
    a.setListener({ x: 0, y: 0, z: 0 }, { x: 1, z: 0 });
    a.sfx('enemyScreech', { pos: { x: 200, y: 0, z: 0 } }); // 너무 멀어 무음
    for (const m of ['maleumChime', 'stampThud', 'swingLight', 'swingHeavy', 'hitFlesh', 'hitMetal', 'parry', 'guardBlock', 'execute', 'dodgeCloth', 'breath', 'lanternOn', 'lanternOff', 'fireCrackle', 'corpseBurn', 'enemyScreech', 'bossRoar', 'rewind', 'glassCrack', 'subwayChime']) {
      ok(typeof a[m] === 'function', `audio.${m}() exists`);
      a[m]();
    }
    a.heartbeat({ bpm: 120 }); a.heartbeat(90); a.maleumChime(1); a.maleumChime(3);
    const d1 = a.voice('불씨는 아직 꺼지지 않았다.', { preset: 'native' });
    ok(d1 > 0.5 && d1 < 5, `native voice ${d1.toFixed(2)} s`);
    const d2 = a.maleumVoice('처리 대상.');
    ok(d2 > 0.1 && d2 < 2, `maleum voice ${d2.toFixed(2)} s`);
    ok(a.voice('...괜찮아.', { preset: 'hasol' }) > 0, 'hasol breath voice');
    ok(a.voice('어디서 떨어졌어요?', { preset: 'fallen' }) > 0, 'fallen voice');
    ok(a.stationAnnounce('이번 역은 잔향의 방입니다') > 1, 'station announcement');
    ok(a.voice(1.2, 5) > 0 && a.voice(240, '토리') > 0, 'legacy voice forms');
    a.duck(-6, 2); a.duck(0.5, 0.05, 1, 1); a.duck(0.6);
    a.priority('maleum'); a.priority('impact'); a.priority('cue');
    a.stopVoice();
    ok(a.hasSfx('parry') && a.hasSfx('stamp') && !a.hasSfx('no-such-sound'), 'hasSfx');
  } catch (e) { ok(false, 'sfx/voice threw: ' + e.stack); }
  run(1);
  ok(a.musicDuck.gain.value < 0.6, `ducking lowers music (${a.musicDuck.gain.value.toFixed(2)})`);
  a.setCombat(1); run(2);
  ok(Math.abs(a.musicCombat.gain.value - 0.501) < 0.01, `combat duck −6 dB (${a.musicCombat.gain.value.toFixed(3)})`);
  a.setCombat(0);
  // 심장 박동 루프: 120 BPM으로 10초 → 약 20번
  const before = c.nodes;
  let beats = 0;
  const orig = a.sfx.bind(a);
  a.sfx = (n, o) => { if (n === 'heartbeat') beats++; return orig(n, o); };
  a.setHeartbeat(120); run(10); a.setHeartbeat(0); run(3);
  a.sfx = orig;
  ok(beats >= 18 && beats <= 22, `heartbeat loop at 120 BPM (${beats} beats / 10 s)`);
  ok(c.nodes > before, 'heartbeat produced sound');
  // 잠잠해지기: 순간 음원은 모두 해제
  a.setRain(0);
  a.setMusicState({ title: false, region: 0, site: null, siteK: 0, bossPhase: 0, interior: false, muffle: false });
  run(20);
  ok(!a.music.hearth.running && !a.music.lamp.running && !a.music.boss.running, 'melodic sections stop when silent');
  a.music.dispose();
  for (let s = 0; s < 12 / dt; s++) c.advance(dt);
  const leftover = c.live.size - persistent;
  ok(leftover <= 4, `transient sources released after dispose (${leftover} left beyond ${persistent} persistent)`);
  ok(a.active <= 2, `voice counter returns to ~0 (${a.active})`);
  ok(!err, 'no late errors' + (err ? `: ${err.stack}` : ''));
  console.log(`  peak live sources ${maxLive}, peak drones ${maxDrones}, nodes created ${c.nodes}, sfx ${SFX_NAMES.length}`);
}

console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
