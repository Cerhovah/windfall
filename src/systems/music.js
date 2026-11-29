// 음악·앰비언스 지휘 (GDD §24, §5.5). 매 프레임 게임 상태를 읽어 core/audio.js의 생성 음악과 앰비언스를 움직인다.
//
//   title / loading → 먼 화덕 선율(아주 작게) + 드론, 카메라 기준 앰비언스
//   play / cutscene → 지역 드론(경계 1.2 s 히스테리시스), 불씨터 근처면 화덕·흰 등 선율(거리로 페이드),
//                     보스 진행 중이면 보스 음악(페이즈마다 레이어 +1), 가까운 적과 교전 중이면 음악 −6 dB,
//                     핏빛 달 밤이면 드론에 단2도 맥놀이, 실내(깊은목)면 낮고 어두운 드론만(불씨터 선율 없음)
//                     boss:start / boss:phase / boss:dead / boss:reset 이벤트와 bosses.active를 함께 본다
//   paused          → 음악을 먹먹하게
//   몸의 신호(GDD §5.5)는 playerFx가 audio.sfx('heartbeat'|'breath')로 직접 울린다. 여기서는 겹쳐 울리지 않는다.
//   (그 반복을 오디오 쪽에 맡기고 싶으면 audio.setHeartbeat(bpm) — 실제 시간으로 박동과 숨을 반복한다.)
//
// 태운 '노래 후렴' 기억(state.memories['sense.song'] === 'burned')이 있으면 화덕 선율 시드가 그 기억으로 바뀐다.
//
// API (game.sys.music):
//   setOverride(partial|null) — 컷신이 예: {site:'hearth', siteK:1} 또는 {bossPhase:0} 을 강제
//   clearOverride()
//   state  — 마지막으로 보낸 음악 상태(읽기 전용)
//   region — 현재 음악 지역 id, combatK — 0..1 교전 강도, site — 'hearth'|'lamp'|null
import { regionAt, regionWeights, height } from '../world/heightfield.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const realNow = () => (globalThis.performance && performance.now ? performance.now() : Date.now()) / 1000;

const RING = (() => {
  const pts = [];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    pts.push([Math.cos(a) * 50, Math.sin(a) * 50, 1]);
    pts.push([Math.cos(a + 0.39) * 130, Math.sin(a + 0.39) * 130, 0.5]);
  }
  return pts;
})();

/** restSites가 없을 때 쓰는 불씨터 표(GDD §14.3, 야외만). */
export const FALLBACK_SITES = [
  { id: 1, kind: 'lamp', x: -280, z: 345 }, { id: 2, kind: 'lamp', x: -300, z: 300 }, { id: 3, kind: 'lamp', x: -540, z: 580 },
  { id: 4, kind: 'hearth', x: 815, z: 755 }, { id: 5, kind: 'hearth', x: 640, z: 700 }, { id: 6, kind: 'lamp', x: 470, z: 640 },
  { id: 7, kind: 'hearth', x: 530, z: -215 }, { id: 8, kind: 'lamp', x: 740, z: -360 }, { id: 9, kind: 'hearth', x: -520, z: -200 },
  { id: 10, kind: 'lamp', x: -420, z: -260 }, { id: 11, kind: 'hearth', x: -120, z: -640 }, { id: 12, kind: 'hearth', x: 0, z: 200 },
];

const SITE_FAR = 30, SITE_NEAR = 10, FIRE_R = 18;
const ENGAGED = /attack|chase|approach|strafe|circle|windup|recover|alert|aggro|combat|hunt|search|flank/i;

function siteKind(s) {
  const k = String(s?.kind ?? s?.type ?? s?.site?.kind ?? s?.site?.type ?? '').toLowerCase();
  if (k.includes('lamp') || k.includes('white') || k.includes('흰')) return 'lamp';
  if (k.includes('hearth') || k.includes('fire') || k.includes('화덕')) return 'hearth';
  return null;
}
function sitePos(s) {
  const p = s?.pos ?? s?.position ?? s?.site?.pos ?? s?.site?.position;
  if (p && Number.isFinite(p.x)) return p;
  if (Array.isArray(p) && p.length >= 3) return { x: p[0], y: p[1], z: p[2] };
  if (Array.isArray(p) && p.length === 2) return { x: p[0], z: p[1] };
  if (Number.isFinite(s?.x) && Number.isFinite(s?.z)) return s;
  return null;
}

export const musicSystem = {
  name: 'music',
  state: null,
  region: null,
  override: null,
  combatK: 0,
  site: null,

  init(game) {
    this.game = game;
    this.region = null;
    this._cand = null;
    this._candT = 0;
    this._ambT = 0;
    this._last = realNow();
    this._lastHit = -99;
    this._bossPhase = 0;
    this._siteK = 0;
    this._amb = { wind: 0, sea: 0, creak: 0, drip: 0, fire: 0, firePan: 0, interior: false, night: false, still: 0 };
    this.state = { title: true, region: 0, night: false, bloodMoon: false, interior: false, muffle: false, site: null, siteK: 0, hearthSeed: '', bossId: null, bossPhase: 0 };
    const ev = game.events;
    const snap = () => { this.region = null; this._cand = null; this._ambT = 0; this.combatK = 0; this._bossPhase = 0; };
    ev.on('game:new', snap);
    ev.on('game:loaded', snap);
    ev.on('game:play', snap);
    const hit = () => { this._lastHit = realNow(); };
    ev.on('combat:hit', hit);
    ev.on('combat:parry', hit);
    ev.on('enemy:aggro', hit);
    ev.on('enemy:windup', (d) => { if (!d?.feint) hit(d); });
    ev.on('player:hurt', hit);
    ev.on('boss:start', () => { this._bossPhase = 1; });
    ev.on('boss:phase', (e) => { if (e && Number.isFinite(e.phase)) this._bossPhase = Math.max(1, e.phase | 0); });
    ev.on('boss:dead', () => { this._bossPhase = 0; });
    ev.on('boss:reset', () => { this._bossPhase = 0; }); // 재도전·이탈: 보스 음악을 내린다(bosses.active도 null이 된다)
    const stage = (e) => game.audio?.setStage?.(e?.stage ?? e);
    ev.on('systemUI:stage', stage);
    ev.on('maleum:stage', stage);
  },

  setOverride(o) { this.override = o ? { ...o } : null; },
  clearOverride() { this.override = null; },

  update(_dt, game) {
    const a = game.audio;
    if (!a || !a.setMusicState) return;
    const t = realNow();
    const dt = Math.min(0.25, Math.max(0, t - this._last)); // 히트스톱·슬로모와 무관한 실제 시간
    this._last = t;
    const st = this.state;
    const mode = game.mode;
    const cam = game.camera;
    if (cam && a.setListener) {
      const e = cam.matrixWorld?.elements;
      a.setListener(cam.position, e ? { x: e[0], z: e[2] } : null);
    }

    if (mode === 'loading' || mode === 'title' || !game.player) {
      st.title = true; st.muffle = false; st.site = null; st.siteK = 0; st.bossPhase = 0; st.night = false; st.bloodMoon = false; st.interior = false;
      if (this.override) Object.assign(st, this.override);
      a.setMusicState(st);
      a.setCombat?.(0);
      this._ambT -= dt;
      if (cam && this._ambT <= 0) {
        this._ambT = 0.25;
        this._ambience(game, cam.position.x, cam.position.y, cam.position.z, false, false);
        a.setWind?.(0);
      }
      return;
    }

    const p = game.player;
    const x = p.pos.x, z = p.pos.z;
    const interior = !!(game.physics?.interior || game.interior);

    // 지역 (경계에서 흔들려도 교차가 반복되지 않게 히스테리시스)
    let rid;
    try { rid = game.regionAtPlayer ? game.regionAtPlayer() : regionAt(x, z); } catch (_) { rid = 0; }
    if (this.region == null) { this.region = rid; this._cand = null; }
    else if (rid !== this.region) {
      if (this._cand !== rid) { this._cand = rid; this._candT = 0; }
      this._candT += dt;
      if (this._candT > 1.2) { this.region = rid; this._cand = null; }
    } else this._cand = null;

    // 불씨터
    const site = this._nearSite(game, p);
    const kTarget = site ? 1 - smooth(SITE_NEAR, SITE_FAR, site.dist) : 0;
    if (site) this.site = site.kind;
    this._siteK += (kTarget - this._siteK) * Math.min(1, dt * 1.5);
    if (this._siteK < 0.01 && !site) this.site = null;

    // 보스
    const boss = game.sys.bosses?.active;
    let bossPhase = 0, bossId = null;
    if (boss && boss.alive !== false && !boss.dead) {
      bossId = boss.bossId ?? boss.id ?? boss.kind ?? 'boss';
      const ph = boss.phase ?? (Number.isFinite(boss.phaseIndex) ? boss.phaseIndex + 1 : null) ?? this._bossPhase;
      bossPhase = Math.max(1, Math.min(4, (ph | 0) || this._bossPhase || 1));
    }

    // 교전 (반경 20 m 안에서 경계·추격·공격 중인 적, 또는 최근 4초의 타격)
    let engaged = 0;
    try {
      const list = game.sys.enemies?.nearby?.(p.pos, 20);
      if (list && list.length) {
        for (const e of list) {
          if (!e || e.alive === false) continue;
          const s = e.state ?? e.ai?.state ?? e.mode;
          if (e.aggro || e.alerted || e.target || e.attack || (typeof s === 'string' && ENGAGED.test(s)) || s == null) engaged++;
        }
      }
    } catch (_) { engaged = 0; }
    const combatOn = engaged > 0 || bossPhase > 0 || t - this._lastHit < 4;
    this.combatK += ((combatOn ? 1 : 0) - this.combatK) * Math.min(1, dt * (combatOn ? 2.5 : 0.35));
    a.setCombat?.(this.combatK);

    // 핏빛 달 · 밤
    const hours = game.sky?.hours ?? 12;
    const night = game.sky?.isNight ?? (hours >= 19 || hours < 4.6);
    const blood = !!(game.sys.weather?.bloodMoon ?? game.sky?.bloodMoon);

    // 태운 노래 후렴 → 화덕 선율 시드 교체
    const mem = game.state?.memories;
    let seed = '';
    if (mem && (mem['sense.song'] === 'burned' || mem['sense.song']?.burned)) {
      seed = 'burned-chorus#' + (mem['sense.song.seed'] ?? game.state.origin?.name ?? game.state.name ?? 'nameless');
    }

    st.title = false;
    st.region = this.region;
    st.night = !!night;
    st.bloodMoon = blood && !!night;
    st.interior = interior;
    st.muffle = mode === 'paused';
    // 실내(깊은목)에서는 드론만 (A9 요청): 화덕·흰 등 선율은 끈다. 보스 음악은 그대로.
    st.site = interior ? null : this.site;
    st.siteK = interior ? 0 : this._siteK;
    st.hearthSeed = seed;
    st.bossId = bossId;
    st.bossPhase = bossPhase;
    if (this.override) Object.assign(st, this.override);
    a.setMusicState(st);
    a.setStage?.(game.state?.sys?.stage ?? 1);

    this._ambT -= dt;
    if (this._ambT <= 0) {
      this._ambT = 0.2;
      this._ambience(game, x, p.pos.y, z, !!night, interior, p.onWater);
    }
  },

  _nearSite(game, p) {
    const rs = game.sys.restSites;
    let best = null;
    if (typeof rs?.nearSite === 'function') {
      try {
        // restSites가 있으면 그것을 믿는다 (잠긴 곳, 깊은목 B1~B3 입구 포함)
        const s = rs.nearSite(p.pos, SITE_FAR);
        if (!s) return null;
        const kind = siteKind(s);
        const pos = sitePos(s) || sitePos(s.site);
        const dist = Number.isFinite(s.dist) ? s.dist : Number.isFinite(s.distance) ? s.distance : pos ? Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z) : SITE_NEAR;
        return kind && dist < SITE_FAR ? { kind, pos, dist } : null;
      } catch (_) { /* 아래 목록으로 */ }
    }
    let list = rs?.sites;
    if (list && !Array.isArray(list)) list = Object.values(list);
    if (!list || !list.length) list = game.interior ? [] : FALLBACK_SITES;
    let bd = SITE_FAR;
    for (const s of list) {
      const pos = sitePos(s);
      const kind = siteKind(s);
      if (!pos || !kind) continue;
      const d = Math.hypot(pos.x - p.pos.x, pos.z - p.pos.z);
      if (d < bd) { bd = d; best = { kind, pos, dist: d }; }
    }
    return best;
  },

  _ambience(game, x, y, z, night, interior, onWater = false) {
    const amb = this._amb;
    if (interior) {
      amb.wind = 0.05; amb.sea = 0; amb.creak = 0.35; amb.drip = 0.85; amb.still = 1;
    } else {
      // 물: 중심 + 고리 두 개에 물이 얼마나 있나, 고도가 높을수록 줄어든다
      let wsum = 2, water = 0;
      try {
        if (height(x, z) < 0.05) water += 2;
        for (const [dx, dz, w] of RING) { wsum += w; if (height(x + dx, z + dz) < 0.05) water += w; }
      } catch (_) { /* 지형이 아직 굽히지 않음 */ }
      const altK = Math.max(0.2, clamp01(1 - (y - 8) / 160));
      let sea = (water / wsum) * altK;
      if (onWater) sea = Math.max(sea, 0.9);
      let w;
      try { w = regionWeights(x, z); } catch (_) { w = [1, 0, 0, 0, 0, 0]; }
      let gh = 0;
      try { gh = Math.max(0, height(x, z)); } catch (_) { gh = 0; }
      const agl = y - gh;
      const wx = game.sys.weather;
      const gust = clamp01(wx?.gust ?? 0);
      const still = clamp01((w[5] || 0) * 1.2);
      amb.sea = sea;
      amb.wind = clamp01(0.14 + 0.5 * (w[4] || 0) + 0.25 * (w[2] || 0) + 0.12 * (w[0] || 0) + 0.3 * clamp01(agl / 120) + 0.5 * gust) * (1 - still * 0.8);
      amb.creak = clamp01(0.7 * (w[2] || 0) + 0.12 * (w[0] || 0) + 0.15 * (w[1] || 0));
      amb.drip = clamp01(0.75 * (w[3] || 0) + 0.15 * (w[5] || 0) + 0.3 * clamp01(wx?.rain ?? 0));
      amb.still = still;
    }
    // 화덕 타닥임
    const s = this._nearSite(game, game.player || { pos: { x, y, z } });
    let fire = 0, firePan = 0;
    if (s && s.kind === 'hearth' && s.dist < FIRE_R) {
      fire = 1 - s.dist / FIRE_R;
      const L = game.audio.listener;
      if (s.pos && L) {
        const dx = s.pos.x - L.x, dz = s.pos.z - L.z, hd = Math.hypot(dx, dz) || 1;
        firePan = ((dx * L.rx + dz * L.rz) / hd) * 0.7;
      }
    }
    amb.fire = game.mode === 'title' ? 0 : fire;
    amb.firePan = firePan;
    amb.night = night;
    amb.interior = interior;
    game.audio.setAmbience?.(amb);
  },
};
