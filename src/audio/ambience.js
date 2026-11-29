// 지역 앰비언스 (GDD §24 "기본은 침묵"). 지속 베드 몇 개(바람 핑크 노이즈 로우패스, 파도, 재비)와
// 드문 디테일(녹슨 쇠 삐걱임, 물방울, 먼 파도 부서짐, 화덕 타닥임)만 둔다. 새소리·풀벌레 합창은 없다.
//
// set({ wind, sea, creak, drip, fire, firePan, interior, night, calm, still })
//   wind  0..1  바람 베드 크기 (고원·높은 곳·돌풍)
//   sea   0..1  주변 물의 양
//   creak 0..1  녹슨 쇠 삐걱임 빈도 (쇠울음골, 광산, 마을 처마)
//   drip  0..1  물방울 빈도 (젖은 성소 숲, 동굴, 깊은목 내부)
//   fire  0..1  가까운 화덕 크기 (타닥임)
//   still 0..1  정적(깊은목): 바람을 누르고 아주 낮은 웅웅거림만
// setRain(0..1) — 재비 베드
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class Ambience {
  constructor(h) {
    this.h = h;
    const c = h.ctx;
    this.target = { wind: 0, sea: 0, creak: 0, drip: 0, fire: 0, firePan: 0, interior: false, night: false, calm: 0, still: 0 };
    this.applied = { sea: -1, wind: -1, windF: -1, rain: -1, hum: -1 };
    this.rain = 0;
    this._rainIdle = 0;
    this.rainBed = null;
    this._fireT = 0;

    // --- 파도: 낮은 너울 + 거품 쉿 소리, 느린 LFO 두 개로 불규칙하게
    {
      const src = this._loop(h._pinkBuf, 0.0);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 480; lp.Q.value = 0.4;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1700; hp.Q.value = 0.4;
      const hissG = c.createGain(); hissG.gain.value = 0.16;
      const swell = c.createGain(); swell.gain.value = 0.55;
      const l1 = c.createOscillator(); l1.frequency.value = 0.071;
      const l1g = c.createGain(); l1g.gain.value = 0.34;
      const l2 = c.createOscillator(); l2.frequency.value = 0.113;
      const l2g = c.createGain(); l2g.gain.value = 0.18;
      l1.connect(l1g).connect(swell.gain); l2.connect(l2g).connect(swell.gain);
      l1.start(); l2.start();
      const lvl = c.createGain(); lvl.gain.value = 0;
      src.connect(lp).connect(swell);
      src.connect(hp).connect(hissG).connect(swell);
      swell.connect(lvl).connect(h.ambBus);
      this.sea = { lvl };
    }
    // --- 바람: 핑크 노이즈 로우패스, 필터가 천천히 흔들리는 낮은 바람
    {
      const src = this._loop(h._pinkBuf, 3.1);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380; lp.Q.value = 1.1;
      const fl = c.createOscillator(); fl.frequency.value = 0.05;
      const flg = c.createGain(); flg.gain.value = 140;
      fl.connect(flg).connect(lp.frequency); fl.start();
      const gust = c.createGain(); gust.gain.value = 0.6;
      const gl = c.createOscillator(); gl.frequency.value = 0.037;
      const glg = c.createGain(); glg.gain.value = 0.36;
      gl.connect(glg).connect(gust.gain); gl.start();
      const lvl = c.createGain(); lvl.gain.value = 0;
      src.connect(lp).connect(gust).connect(lvl).connect(h.ambBus);
      this.wind = { lvl, lp };
    }
    // --- 정적 웅웅거림 (깊은목·실내): 아주 낮은 사인 두 개가 맥놀이
    {
      const o1 = c.createOscillator(); o1.type = 'sine'; o1.frequency.value = 41;
      const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = 41.6;
      const lvl = c.createGain(); lvl.gain.value = 0;
      o1.connect(lvl); o2.connect(lvl);
      lvl.connect(h.ambBus);
      o1.start(); o2.start();
      this.hum = { lvl };
    }
  }

  _loop(buf, offset) {
    const s = this.h.ctx.createBufferSource();
    s.buffer = buf; s.loop = true;
    s.start(0, offset % buf.duration);
    return s;
  }

  set(o = {}) {
    for (const k of ['wind', 'sea', 'creak', 'drip', 'fire', 'calm', 'still']) if (o[k] != null && Number.isFinite(o[k])) this.target[k] = clamp01(o[k]);
    if (o.firePan != null && Number.isFinite(o.firePan)) this.target.firePan = Math.max(-1, Math.min(1, o.firePan));
    if (o.night != null) this.target.night = !!o.night;
    if (o.interior != null) this.target.interior = !!o.interior;
  }

  setRain(v) {
    this.rain = clamp01(+v || 0);
    if (this.rain > 0.001 && !this.rainBed) this._buildRain();
  }

  _buildRain() {
    const h = this.h, c = h.ctx;
    const src = this._loop(h._pinkBuf, 0.6);
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900; hp.Q.value = 0.3;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200; lp.Q.value = 0.3;
    const low = c.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 240; low.Q.value = 0.5;
    const lowG = c.createGain(); lowG.gain.value = 0.55;
    const lvl = c.createGain(); lvl.gain.value = 0;
    src.connect(hp).connect(lp).connect(lvl);
    src.connect(low).connect(lowG).connect(lvl);
    lvl.connect(h.ambBus);
    this.rainBed = { lvl, nodes: [src, hp, lp, low, lowG, lvl] };
    this.applied.rain = 0;
  }

  _dropRain() {
    const r = this.rainBed;
    if (!r) return;
    for (const n of r.nodes) { try { if (n.stop) n.stop(); } catch (_) { /* */ } try { n.disconnect(); } catch (_) { /* */ } }
    this.rainBed = null;
    this.applied.rain = -1;
  }

  _glide(param, key, v, tc = 1.2) {
    if (Math.abs(this.applied[key] - v) < 0.004) return;
    this.applied[key] = v;
    param.setTargetAtTime(v, this.h.ctx.currentTime, tc);
  }

  /** dt는 실제 초 (timeScale·히트스톱과 무관). */
  update(dt) {
    const h = this.h, T = this.target;
    const inside = T.interior ? 1 : 0;
    const stillK = Math.max(T.still, inside * 0.7);
    this._glide(this.sea.lvl.gain, 'sea', T.sea * 0.38 * (1 - inside));
    this._glide(this.wind.lvl.gain, 'wind', T.wind * 0.22 * (1 - stillK * 0.85));
    this._glide(this.wind.lp.frequency, 'windF', 300 + T.wind * 420, 2);
    this._glide(this.hum.lvl.gain, 'hum', 0.02 * stillK);
    if (this.rainBed) {
      this._glide(this.rainBed.lvl.gain, 'rain', this.rain * 0.18 * (1 - inside), 1.5);
      if (this.rain < 0.001 || inside) { this._rainIdle += dt; if (this._rainIdle > 6) this._dropRain(); } else this._rainIdle = 0;
    }
    if (h.active > h.maxVoices - 60) return; // 전투음 자리를 남긴다
    const rnd = Math.random;
    const pan = () => (rnd() * 2 - 1) * 0.8;
    // 녹슨 쇠 삐걱임 — 드물게, 가끔 두 번
    if (T.creak > 0.02 && rnd() < T.creak * 0.09 * dt) {
      h.sfx('creak', { volume: 0.5 + rnd() * 0.5, pitch: 0.8 + rnd() * 0.5, pan: pan(), bus: 'amb' });
    }
    // 물방울 — 숲과 동굴에서 불규칙하게
    if (T.drip > 0.02 && rnd() < T.drip * 0.7 * dt) {
      h.sfx('drip', { volume: 0.4 + rnd() * 0.6, pitch: 0.8 + rnd() * 0.5, pan: pan(), bus: 'amb' });
    }
    // 먼 파도 부서짐
    if (T.sea > 0.3 && !inside && rnd() < T.sea * 0.05 * dt) {
      h.sfx('wave', { volume: T.sea, pan: pan() * 0.6 });
    }
    // 재비: 지붕·천에 떨어지는 드문 알갱이
    if (this.rain > 0.05 && !inside && rnd() < this.rain * 8 * dt) {
      const f = 1800 + rnd() * 2600;
      h._tone({ freq: f, slideTo: f * 1.2, type: 'sine', t: h.ctx.currentTime + 0.02, a: 0.001, d: 0.01, peak: 0.008 + rnd() * 0.014 * this.rain, bus: h.ambBus, pan: pan() });
    }
    // 화덕 타닥임 (가까울수록 자주, 방향은 firePan)
    if (T.fire > 0.02) {
      this._fireT -= dt;
      if (this._fireT <= 0) {
        this._fireT = 0.8 + rnd() * 0.6;
        h.sfx('fireCrackle', { volume: 0.35 + T.fire * 0.65, n: 3 + Math.round(T.fire * 6), pan: T.firePan, bus: 'amb' });
      }
    }
  }
}
