// 원주민 신뢰 (GDD 15.3, 16.5, 21). 염막 0~5, 쇠울음 0~3, 이끼사원 0~3.
// 신뢰는 행동으로만 오른다(시체 소각, 수색·구조, 호위, 유품 전달, 거짓말하지 않기, 아이 앞에서 무기 넣기).
// 깎이는 행동: 원주민이 보는 앞에서 마름 상점·마름 기술 사용, 수확 실적 수령, 당도 구간 진입.
//
// state.trust[village] = 정수 단계 (다른 시스템이 그대로 읽는 계약). 단계 안의 진척은 state.trustLog.pts (100 = 1단계).
// Public API (game.sys.trust):
//   get(v) = level(v), points(v), max(v), addPts(v, pts, reason) (100 = 1단계), addLevel(v, n, reason), set(v, level, reason)
//   add(v, delta, reason): A9 계약(회귀세 고지서·봉화). 정수 |delta| ≤ 5 는 단계, 그 밖의 값은 점수로 받는다(두 모양 모두 허용).
//   has(unlockId), unlocks(v), getPriceMul(v), windowLights(v, houses?), childrenHidden(), nearNatives(pos), villageAt(x, z)
// Events: trust{village, v, prev, delta, reason}, trust:pts{village, pts, delta, reason}, trust:unlock{village, level, id, name},
//         trust:children{hidden}
export const TRUST_VILLAGES = {
  yeommak: { key: 'yeommak', name: '염막', max: 5, x: 640, z: 700, r: 90, region: 1 },
  soeul: { key: 'soeul', name: '쇠울음', max: 3, x: 520, z: -220, r: 85, region: 2 },
  iki: { key: 'iki', name: '이끼사원', max: 3, x: -520, z: -200, r: 85, region: 3 },
};
export const TRUST_KEYS = Object.keys(TRUST_VILLAGES);
export const PTS_PER_LEVEL = 100;
/** Old village keys (전작) still used by some callers. */
const TRUST_ALIAS = { mulbi: 'yeommak', guriul: 'soeul', mossnest: 'iki' };
const keyOf = (v) => (TRUST_VILLAGES[v] ? v : TRUST_ALIAS[v] || v);

/** 단계별 해금 (GDD 15.3, 11, 14.3). id는 flag 'trust.<id>'로도 기록된다. */
export const TRUST_UNLOCKS = {
  yeommak: [
    { level: 1, id: 'yeommak.hearth', name: '염막 공동 화덕' },
    { level: 1, id: 'yeommak.saltSoup', name: '소금국' },
    { level: 2, id: 'yeommak.pulse', name: '맥 짚기' },
    { level: 2, id: 'yeommak.harpoon', name: '장대작살' },
    { level: 3, id: 'yeommak.saltScatter', name: '소금 뿌리기' },
    { level: 3, id: 'yeommak.quilted', name: '염막 잠수복' },
    { level: 4, id: 'yeommak.diveBreath', name: '잠수 숨' },
    { level: 4, id: 'yeommak.beacon', name: '봉화 점화권' },
    { level: 5, id: 'yeommak.commonTable', name: '공동 식탁' },
  ],
  soeul: [
    { level: 1, id: 'soeul.forge', name: '쇠울음 대장간 화덕' },
    { level: 2, id: 'soeul.upgrade3', name: '강화 +3 이상' },
    { level: 2, id: 'soeul.shop', name: '광산촌 상점' },
    { level: 3, id: 'soeul.leather', name: '쇠울음 광부 가죽' },
    { level: 3, id: 'soeul.beacon', name: '봉화 점화권' },
  ],
  iki: [
    { level: 1, id: 'iki.hearth', name: '이끼사원 화덕' },
    { level: 2, id: 'iki.prayer', name: '젖은 기도' },
    { level: 3, id: 'iki.beacon', name: '봉화 점화권' },
  ],
};

// 행동별 점수 (100 = 1단계)
export const TRUST_PTS = {
  corpseBurn: 10, rescue: 40, escort: 40, search: 30, keepsake: 35, honest: 10, sheathe: 5,
  maleumShop: -30, maleumSkill: -20, achieve: -12, sugarBand: -40, lie: -15,
};
export const SUGAR_BANDS = [30, 50, 75, 90];

// ------------------------------------------------------------------ pure helpers (Node-checked)
export function levelFromPts(pts, max) { return Math.max(0, Math.min(max, Math.floor((pts + 1e-6) / PTS_PER_LEVEL))); }
/** 원주민 상점 가격 배율: 당도 50 이상 +40%, 신뢰 4 이상 −20% (GDD 21). */
export function priceMul(level, sugar) { return (sugar >= 50 ? 1.4 : 1) * (level >= 4 ? 0.8 : 1); }
/** 밤 창문 불빛 수 = 1 + 신뢰 × 1.5 (반올림), 집 수 상한 (GDD 15.3). */
export function lightsFor(level, houses = 9) { return Math.max(0, Math.min(houses, 1 + Math.round(level * 1.5))); }

const WITNESS_PAD = 40; // m beyond the village radius where natives still see what you do
const SHEATHE_SECS = 8; // calm seconds in a village (no attack/swing, no lock-on) that count as putting the weapon away

export const trustSystem = {
  name: 'trust',

  init(game) {
    this.game = game;
    this._childHidden = null;
    const ev = game.events;
    ev.on('corpse:burn', (e) => this._onCorpseBurn(e));
    for (const t of ['npc:rescue', 'rescue', 'quest:rescue']) ev.on(t, (e) => this._actAt(e, TRUST_PTS.rescue, 'rescue'));
    for (const t of ['escort:done', 'quest:escort']) ev.on(t, (e) => this._actAt(e, TRUST_PTS.escort, 'escort'));
    for (const t of ['search:done', 'quest:search']) ev.on(t, (e) => this._actAt(e, TRUST_PTS.search, 'search'));
    ev.on('dialog:choice', (e) => this._onChoice(e));
    // Walker has no sheathe state, so update() treats SHEATHE_SECS of calm in a village (no attack/swing, no lock-on,
    // children out) as putting the weapon away. 'player:sheathe' stays accepted in case a later system emits it.
    this._calmT = 0;
    const stir = () => { this._calmT = 0; };
    ev.on('player:attack', stir);
    ev.on('player:swing', stir);
    ev.on('player:sheathe', () => this._onSheathe());
    // items.js is the single emitter of shop:buy; the 400 ms guard stays in case an older screen still announces it too
    const onShop = () => {
      const now = Date.now();
      if (now - (this._shopT || 0) < 400) return;
      this._shopT = now;
      this._witnessed(TRUST_PTS.maleumShop, 'maleumShop');
    };
    for (const t of ['shop:maleum', 'maleum:shop']) ev.on(t, onShop);
    ev.on('shop:buy', (e) => { if (e && (e.shop === 'maleum' || e.kind === 'maleum')) onShop(); });
    for (const t of ['maleum:skill', 'maleumSkill', 'skill:maleum']) ev.on(t, () => this._witnessed(TRUST_PTS.maleumSkill, 'maleumSkill'));
    // 수확 실적 수령: collect(실적 담당)가 'achieve:claim'과 호환용 'achieve:accept'를 함께 낸다. 한 수령에 한 번만 깎는다.
    const onAchieve = (e) => {
      const id = e?.id || '';
      if (id && this._lastAchieve === id) return;
      this._lastAchieve = id;
      for (const k of TRUST_KEYS) if (this.points(k) > 0) this.addPts(k, TRUST_PTS.achieve, 'achieve');
    };
    ev.on('achieve:claim', onAchieve);
    ev.on('achieve:accept', onAchieve);
    ev.on('sugar', (e) => this._onSugar(e));
  },

  // ---------------------------------------------------------------- state
  _st() {
    const st = this.game.state;
    if (!st.trust) st.trust = { yeommak: 0, soeul: 0, iki: 0 };
    if (!st.trustLog) st.trustLog = { pts: {}, bands: {}, sheatheDay: -1, first: false };
    const L = st.trustLog;
    L.pts = L.pts || {}; L.bands = L.bands || {};
    for (const k of TRUST_KEYS) {
      if (typeof st.trust[k] !== 'number') st.trust[k] = 0;
      // a level set directly by another system (quest reward, bill) wins over stale points
      if (typeof L.pts[k] !== 'number' || levelFromPts(L.pts[k], TRUST_VILLAGES[k].max) !== st.trust[k]) L.pts[k] = st.trust[k] * PTS_PER_LEVEL;
    }
    return st;
  },

  onNewGame(state) { this._childHidden = null; this._st(); },
  onLoad(state) {
    this._childHidden = null;
    const st = this._st();
    // bands already crossed by the loaded sugar are not punished again
    const sugar = st.sugar || 0;
    for (const b of SUGAR_BANDS) if (sugar >= b) st.trustLog.bands[b] = true;
  },
  onSave(state) { this._st(); },

  // ---------------------------------------------------------------- API
  max(v) { return TRUST_VILLAGES[keyOf(v)]?.max ?? 0; },
  /** A9/A7 contract: current integer level (0 for unknown villages). */
  get(v) { return this.level(v); },
  level(v) { v = keyOf(v); if (!TRUST_VILLAGES[v]) return 0; return this._st().trust[v] | 0; },
  points(v) { v = keyOf(v); if (!TRUST_VILLAGES[v]) return 0; return this._st().trustLog.pts[v] || 0; },

  /**
   * Contract shape used by bills/beacons: add(village, delta, reason) with a whole-level delta (−1, +1 …).
   * Point-sized values (|delta| > 5 or fractional) are treated as points so older callers keep working.
   */
  add(v, delta, reason = '') {
    if (!delta) return this.level(v);
    if (Number.isInteger(delta) && Math.abs(delta) <= 5) return this.addLevel(v, delta, reason);
    return this.addPts(v, delta, reason);
  },

  /** Add trust points (100 = 1 level). Negative values lower trust. Returns the new level. */
  addPts(v, pts, reason = '') {
    v = keyOf(v);
    const V = TRUST_VILLAGES[v];
    if (!V || !pts) return this.level(v);
    const st = this._st();
    const prevPts = st.trustLog.pts[v] || 0;
    const nextPts = Math.max(0, Math.min(V.max * PTS_PER_LEVEL, prevPts + pts));
    st.trustLog.pts[v] = nextPts;
    this.game.events.emit('trust:pts', { village: v, pts: nextPts, delta: nextPts - prevPts, reason });
    this._applyLevel(v, levelFromPts(nextPts, V.max), reason);
    if (pts > 0) this._firstContact();
    return st.trust[v];
  },

  /** Raise/lower by whole levels (quest rewards, 회귀세 고지서 '원주민 신뢰 −1'). */
  addLevel(v, n = 1, reason = '') {
    v = keyOf(v);
    if (!TRUST_VILLAGES[v]) return 0;
    return this.set(v, this.level(v) + n, reason);
  },

  /** Set an exact level (quest scripts: 'M07 → 염막 신뢰 1'). */
  set(v, level, reason = '') {
    v = keyOf(v);
    const V = TRUST_VILLAGES[v];
    if (!V) return 0;
    const st = this._st();
    const prev = st.trust[v] | 0;
    const lv = Math.max(0, Math.min(V.max, level | 0));
    st.trustLog.pts[v] = lv * PTS_PER_LEVEL;
    this._applyLevel(v, lv, reason);
    if (lv > prev) this._firstContact();
    return lv;
  },

  _firstContact() {
    const st = this.game.state;
    if (st.trustLog.first) return;
    st.trustLog.first = true;
    // the system lies about native contact (GDD 5.4 native.contact)
    this.game.maleum?.say?.('native.contact');
  },

  _applyLevel(v, lv, reason) {
    const st = this.game.state;
    const prev = st.trust[v] | 0;
    if (lv === prev) return;
    st.trust[v] = lv;
    const V = TRUST_VILLAGES[v];
    const g = this.game;
    if (lv > prev) {
      for (const u of TRUST_UNLOCKS[v] || []) {
        if (u.level > prev && u.level <= lv && !g.flag('trust.' + u.id)) {
          g.setFlag('trust.' + u.id, true);
          g.events.emit('trust:unlock', { village: v, level: u.level, id: u.id, name: u.name });
        }
      }
      g.ui?.toast?.(`${V.name} 사람들이 조금 덜 경계한다. 신뢰 ${lv}`, '', 3200);
      g.audio?.sfx?.('fireCrackle', { volume: 0.5 });
    } else {
      g.ui?.toast?.(`${V.name} 사람들이 문을 닫는다. 신뢰 ${lv}`, '', 3200);
    }
    g.events.emit('trust', { village: v, v: lv, prev, delta: lv - prev, reason });
  },

  /** Is a trust unlock currently available (depends on the current level, so it can be lost). */
  has(unlockId) {
    for (const k of TRUST_KEYS) {
      const u = (TRUST_UNLOCKS[k] || []).find((x) => x.id === unlockId);
      if (u) return this.level(k) >= u.level;
    }
    return false;
  },

  unlocks(v) {
    v = keyOf(v);
    const lv = this.level(v);
    return (TRUST_UNLOCKS[v] || []).map((u) => ({ ...u, unlocked: lv >= u.level }));
  },

  /** Native shop price multiplier for a village (defaults to the village the player is in, then 염막). */
  getPriceMul(v) {
    v = keyOf(v);
    const key = TRUST_VILLAGES[v] ? v : (this.villageAt(this.game.player.pos.x, this.game.player.pos.z) || 'yeommak');
    return priceMul(this.level(key), this.game.state.sugar || 0);
  },

  /** How many house windows burn at night in a village (villages system toggles its 'light' tags). */
  windowLights(v, houses = 9) { return lightsFor(this.level(v), houses); },

  /** Children hide indoors at sugar ≥ 50 (GDD 15.2 모래, 16.5). */
  childrenHidden() { return (this.game.state.sugar || 0) >= 50; },

  villageAt(x, z, pad = 0) {
    for (const k of TRUST_KEYS) {
      const V = TRUST_VILLAGES[k];
      const c = this._center(k);
      if (Math.hypot(x - c.x, z - c.z) < V.r + pad) return k;
    }
    return null;
  },

  /** Village whose natives can see a position, or null. */
  nearNatives(pos) {
    const p = pos || this.game.player.pos;
    const v = this.villageAt(p.x, p.z, WITNESS_PAD);
    if (v) return v;
    let npc = null;
    try { npc = this.game.sys.npcs?.nearestNative?.(p, 25) || null; } catch (_) { npc = null; }
    if (npc) return npc.village && TRUST_VILLAGES[keyOf(npc.village)] ? keyOf(npc.village) : this._villageByRegion(this.game.regionAtPlayer?.());
    return null;
  },

  villages() { return TRUST_KEYS.map((k) => ({ ...TRUST_VILLAGES[k], level: this.level(k), pts: this.points(k) })); },

  _center(k) {
    const vs = this.game.sys.villages?.villages;
    const alias = { yeommak: ['yeommak', 'mulbi'], soeul: ['soeul', 'guriul'], iki: ['iki', 'mossnest'] }[k] || [k];
    for (const a of alias) { const c = vs?.[a]?.center; if (c && c.x != null) return c; }
    return TRUST_VILLAGES[k];
  },
  _villageByRegion(r) { for (const k of TRUST_KEYS) if (TRUST_VILLAGES[k].region === r) return k; return null; },

  // ---------------------------------------------------------------- event handlers
  _posOf(e) {
    const p = e?.pos || e?.enemy?.pos || e?.corpse?.pos;
    return p && p.x != null ? p : this.game.player.pos;
  },

  _onCorpseBurn(e) {
    const p = this._posOf(e);
    // a corpse burned anywhere in a native region is noticed by that village (M07: 시체 소각 5)
    const v = this.villageAt(p.x, p.z, 260) || this._villageByRegion(this.game.hf?.regionAt?.(p.x, p.z));
    if (v) this.addPts(v, TRUST_PTS.corpseBurn, 'corpseBurn');
  },

  _actAt(e, pts, reason) {
    const ev = e && keyOf(e.village);
    const v = (ev && TRUST_VILLAGES[ev]) ? ev : this.nearNatives(this._posOf(e)) || this._villageByRegion(this.game.regionAtPlayer?.());
    if (v) this.addPts(v, e?.pts ?? pts, reason);
  },

  _onChoice(e) {
    if (!e) return;
    const ev = keyOf(e.village);
    const v = (TRUST_VILLAGES[ev] && ev) || this.nearNatives();
    if (!v) return;
    if (e.lie === true) this.addPts(v, TRUST_PTS.lie, 'lie');
    else if (e.honest === true) this.addPts(v, TRUST_PTS.honest, 'honest');
  },

  _onSheathe() {
    const st = this._st();
    const day = this.game.sky?.day ?? 0;
    if (st.trustLog.sheatheDay === day) return;
    const p = this.game.player.pos;
    const v = this.villageAt(p.x, p.z);
    if (!v || this.childrenHidden()) return;
    st.trustLog.sheatheDay = day;
    this.addPts(v, TRUST_PTS.sheathe, 'sheathe');
  },

  /** 아이 앞에서 무기 넣기: calm time inside a village with children visible and nothing locked on. */
  _tickSheathe(dt, game) {
    const p = game.player;
    const pos = p?.pos;
    if (!pos || p.lockTarget || p.dead || this.childrenHidden() || !this.villageAt(pos.x, pos.z)) { this._calmT = 0; return; }
    this._calmT = (this._calmT || 0) + (dt || 0);
    if (this._calmT < SHEATHE_SECS) return;
    this._calmT = 0;
    const st = this._st();
    if (st.trustLog.sheatheDay === (game.sky?.day ?? 0)) return; // already counted today
    this._onSheathe();
  },

  _witnessed(pts, reason) {
    const v = this.nearNatives();
    if (v) this.addPts(v, pts, reason);
  },

  _onSugar(e) {
    const v = e?.v ?? this.game.state.sugar ?? 0;
    const st = this._st();
    for (const b of SUGAR_BANDS) {
      if (v >= b && !st.trustLog.bands[b]) {
        st.trustLog.bands[b] = true;
        for (const k of TRUST_KEYS) if (this.points(k) > 0) this.addPts(k, TRUST_PTS.sugarBand, 'sugar' + b);
      }
    }
    const hidden = v >= 50;
    if (hidden !== this._childHidden) {
      const was = this._childHidden;
      this._childHidden = hidden;
      this.game.events.emit('trust:children', { hidden });
      if (hidden && was === false) this.game.ui?.toast?.('염막의 아이들이 집 안으로 숨는다.', '', 3600);
    }
  },

  update(dt, game) {
    // keep the children flag honest even if sugar changed without an event (load, debug)
    if (game.mode !== 'play') return;
    this._tickSheathe(dt, game);
    this._chkT = (this._chkT || 0) - dt;
    if (this._chkT > 0) return;
    this._chkT = 1;
    const hidden = this.childrenHidden();
    if (hidden !== this._childHidden) { this._childHidden = hidden; game.events.emit('trust:children', { hidden }); }
  },
};
