// contracts (A5): 죽은 신의 잔해와의 계약(GDD 10.5). 슬롯 2개(Q / R), 1차 빌드 4신.
//   희미 '남은 불씨'   : 12초 무기 화염, 적중마다 화상(초당 4 × 4초), 쓰러진 적의 시체를 즉시 소각
//   돌아봄 '되짚는 걸음': 3초 전 위치·체력으로 복귀(0.1초 간격 링 버퍼), 그 사이 받은 피해 무효
//   이빨문 '삼키는 일격': 다음 강공격·꺾기 피해의 25% 흡혈 + 붕괴 +20
//   꼬리바람 '잿바람 활공': player.abilities.cloak = true, 활공 중 공격 → 내려찍기(높이 비례 1.5~4배)
// 금기 감시(이벤트): rest{kind:'lamp'} → 희미 / player:backstep → 돌아봄 / eat{native} → 이빨문 / 같은 게임일 사망 2회 → 꼬리바람.
// 위반 시 0.3초 붉은 맥동 + 하솔 속삭임, 의지 20 이상이면 1회 유예, 아니면 파기와 영구 저주.
// 계약(ARCHITECTURE §5): sign(godId, slot), use(slot), list(), 금기 감시, Q/R 입력, HUD용 hudData()/cooldowns.
import * as THREE from 'three';
import { GODS, GOD_ORDER, CONTRACT_SLOTS, CONTRACT_SWAP_COST, CURSE_LIFT, WILL_GRACE, WARN_PULSE, REWIND_SEC, REWIND_SAMPLE, NATIVE_FOOD_IDS } from '../data/contracts.js';
import { sysSay, sysLine, whisper, edgeFx, sfx, ensureStyle } from './stats.js';
import { fx, COLORS } from './items.js';
import { h } from '../ui/ui.js';
import { isOpen } from './progress.js';
import { height } from '../world/heightfield.js';

// ------------------------------------------------------------------ 자유 탐험(state.mode 'open')의 규칙
/** 두 번째 계약 칸: 레벨 8부터, 또는 탐험 보상 플래그 'unlock.contract2'. */
export const OPEN_SLOT2_LEVEL = 8;
/** 계약 교체 비용: 은화. */
export const OPEN_SWAP_COIN = 40;
/** 깨진 계약의 저주는 쉼터에서 이만큼 쉬면 풀리고, 그 신과 다시 맺을 수 있다(이야기 모드는 재희의 의식으로만 풀린다). */
export const OPEN_CURSE_RESTS = 2;
/** 사당: 가서 손을 대면 그곳의 신을 알게 되고(계약 후보), 계약 창이 열린다. 좌표는 data/contracts.js의 place. */
export const OPEN_SHRINES = [
  { id: 'drowned', name: '수몰 사당', x: 700, z: 760, gods: ['hime', 'dolabom', 'ippalmun'] },
  { id: 'gate', name: '바람의 잔해', x: 760, z: -380, gods: ['kkoribaram'] },
];

const RB_N = Math.round(REWIND_SEC / REWIND_SAMPLE) + 2; // 32 samples
const _dir = new THREE.Vector3();

export const contractsSystem = {
  name: 'contracts',
  game: null,
  cd: {},                 // godId → 남은 재사용 시간
  fireT: 0,               // 남은 불씨 지속
  devourT: 0,             // 삼키는 일격 대기
  plunging: false,        // 내려찍기 중(stats.derived.fallDmgMul = 0)
  _plunge: { y0: 0, armed: false },
  _burns: new Map(),      // enemy → { t, tick }
  _rb: new Float32Array(RB_N * 5), _rbHead: 0, _rbCount: 0, _rbT: 0,
  _pending: [],           // { god, t } 위반 판정 대기(0.3초 경고 뒤)
  _devourStamp: -1,
  _hud: [null, null],
  _wantPlunge: false,

  init(game) {
    this.game = game;
    for (let i = 0; i < CONTRACT_SLOTS; i++) this._hud[i] = { slot: i, key: i === 0 ? 'Q' : 'R', god: null, name: '', skill: '', cd: 0, cdMax: 0, active: 0, activeMax: 0, armed: false, passive: false, ready: false, open: false };
    const ev = game.events;
    // ---- 금기 감시
    ev.on('rest', (p) => {
      this._healRest(); // 이번 휴식으로 깨지는 계약(0.3초 뒤)은 세지 않는다
      if ((p?.kind || 'lamp') === 'lamp') this._violate('hime');
    });
    ev.on('player:backstep', () => this._violate('dolabom'));
    ev.on('eat', (p) => { if (p && (p.native === true || (p.native !== false && NATIVE_FOOD_IDS.includes(p.id)))) this._violate('ippalmun'); });
    ev.on('player:death', () => this._onDeath());
    // ---- 전투 훅
    ev.on('combat:hit', (p) => this._onHit(p));
    ev.on('combat:execute', (p) => this._onExecute(p));
    ev.on('enemy:dead', (p) => this._onEnemyDead(p));
    ev.on('player:land', (p) => this._onLand(p));
    ev.on('player:revive', () => { this._rbCount = 0; this._cancelPlunge(); });
    ev.on('rewind:done', () => { this._rbCount = 0; });
    // 자유 탐험: 사당에서 직접 계약한다(이야기 모드는 퀘스트가 계약을 맺어 준다)
    if (typeof game.addInteractable === 'function') for (const S of OPEN_SHRINES) {
      let pos = null;
      game.addInteractable({
        pos: () => { if (!pos) { let y = 0; try { y = game.physics?.groundAt?.(S.x, S.z, 400)?.y; } catch (_) { y = NaN; } if (!Number.isFinite(y) || y < -1000) y = Math.max(0, height(S.x, S.z)); pos = new THREE.Vector3(S.x, y + 1, S.z); } return pos; },
        radius: 6, priority: 0.2,
        label: () => `${S.name} — 계약을 살핀다`,
        enabled: () => isOpen(game) && !game.interior && game.mode === 'play',
        onInteract: () => this.visitShrine(S.id),
      });
    }
  },
  /** 자유 탐험: 사당의 신을 알게 되고 계약 창을 연다. */
  visitShrine(id) {
    const g = this.game, S = OPEN_SHRINES.find((x) => x.id === id);
    if (!S || !isOpen(g)) return false;
    let fresh = 0;
    for (const god of S.gods) if (!g.flag('god.' + god + '.met')) { g.setFlag('god.' + god + '.met', true); fresh++; }
    if (fresh) g.sys.hud?.loot?.({ tier: 'rare', tag: '사당', text: S.name, sub: `계약할 수 있는 신 ${S.gods.length}` });
    this._syncOpenSlots();
    return this.openSwap();
  },
  /** 자유 탐험: 레벨이나 보상 플래그로 두 번째 칸을 연다. */
  _syncOpenSlots() {
    const g = this.game, C = g.state?.contracts;
    if (!C || !isOpen(g) || C.open >= 2) return;
    if ((g.state.ripen || 1) >= OPEN_SLOT2_LEVEL || g.flag('unlock.contract2') || g.flag('contract.slot2')) {
      C.open = 2;
      g.events.emit('contract:slot', { open: 2 });
      g.sys.hud?.loot?.({ tier: 'rare', tag: '계약', text: '두 번째 계약 칸이 열렸다', sub: g.keyLabel?.('skill2') || 'R' });
    }
  },
  /** 두 번째 칸을 쓸 수 있는가. */
  _slot2Ok(god, opts = {}) {
    const g = this.game;
    if (isOpen(g)) return (g.state.ripen || 1) >= OPEN_SLOT2_LEVEL || !!g.flag('unlock.contract2') || !!g.flag('contract.slot2') || !!opts.open;
    return god === 'kkoribaram' || (g.state.chapter || 1) >= 5 || !!opts.open;
  },

  onNewGame(state) { this._ensure(state); this._reset(); this._applyAbilities(); },
  onLoad(state) { this._ensure(state); this._reset(); this._applyAbilities(); },

  _ensure(st) {
    st.contracts = st.contracts || {};
    const C = st.contracts;
    if (!Array.isArray(C.slots)) C.slots = [null, null];
    while (C.slots.length < CONTRACT_SLOTS) C.slots.push(null);
    C.slots = C.slots.map((g) => (g && GODS[g] && !GODS[g].second ? g : null));
    if (typeof C.open !== 'number') C.open = C.slots[1] ? 2 : 1;
    C.broken = C.broken || {};
    if (!Array.isArray(C.curses)) C.curses = [];
    C.mastery = C.mastery || {};
    C.grace = C.grace || {};
    C.signedDay = C.signedDay || {};
    if (typeof C.violations !== 'number') C.violations = 0;
    C.deathDay = C.deathDay || { day: -1, n: 0 };
    // 저주가 풀리기까지 남은 휴식 수(자유 탐험). 전에 저장해 둔 깨진 계약도 여기서부터 센다.
    if (!C.heal || typeof C.heal !== 'object' || Array.isArray(C.heal)) C.heal = {};
    if (st.mode === 'open') for (const id of GOD_ORDER) if ((C.broken[id] || C.curses.includes(id)) && !(C.heal[id] > 0)) C.heal[id] = OPEN_CURSE_RESTS;
  },
  _reset() {
    this.cd = {}; this.fireT = 0; this.devourT = 0; this._burns.clear(); this._pending.length = 0; this._rbCount = 0;
    this._cancelPlunge();
    this.game.player && (this.game.player.weaponFire = false);
  },
  _applyAbilities() {
    const g = this.game, p = g.player;
    if (!p) return;
    // M11 이야기 보상(ability.cloak)으로 받은 망토는 계약과 무관하게 유지한다
    const has = this.signed('kkoribaram') || !!g.flag('ability.cloak') || !!g.flag('cloak.owned');
    p.abilities.cloak = has;
  },

  // ---------------------------------------------------------------- 조회
  state() { return this.game.state.contracts; },
  signed(god) { const C = this.game?.state?.contracts; return !!C && C.slots.includes(god); },
  slotOf(god) { return this.game.state.contracts.slots.indexOf(god); },
  /** 꼬리바람처럼 '며칠 유지' 판정용 */
  heldDays(god) {
    const C = this.game.state.contracts;
    if (!this.signed(god) || C.signedDay[god] == null) return 0;
    return (this.game.sky?.day ?? 1) - C.signedDay[god];
  },
  list() {
    const C = this.game.state.contracts;
    return GOD_ORDER.map((id) => {
      const G = GODS[id];
      return {
        id, name: G.name, title: G.title, place: G.place, skill: G.skill.name, skillText: G.skill.text, cdMax: G.skill.cd,
        taboo: G.taboo.text, judge: G.taboo.judge, curse: G.curse.text, slot: C.slots.indexOf(id), signed: C.slots.includes(id),
        broken: !!C.broken[id], cursed: C.curses.includes(id), graceUsed: !!C.grace[id], second: !!G.second, healRests: C.heal?.[id] | 0,
        available: !G.second && !C.broken[id], cd: this.cd[id] || 0,
      };
    });
  },
  /** 저주 효과 합(stats.derived가 읽는다) */
  curseFx() {
    const out = this._curse || (this._curse = {});
    for (const k in out) out[k] = 0;
    const C = this.game?.state?.contracts;
    if (C) for (const id of C.curses) { const f = GODS[id]?.curse?.fx; if (f) for (const k in f) out[k] = (out[k] || 0) + f[k]; }
    return out;
  },
  /** 행동이 금기에 걸리는지 미리 본다(불씨터 메뉴 등에서 확인용). action: 'restLamp'|'backstep'|'eatNative'|'death' */
  wouldViolate(action) {
    const map = { restLamp: 'hime', backstep: 'dolabom', eatNative: 'ippalmun', death: 'kkoribaram' };
    const god = map[action];
    if (!god || !this.signed(god)) return null;
    if (action === 'death') { const C = this.game.state.contracts; return C.deathDay.day === (this.game.sky?.day ?? 1) && C.deathDay.n >= 1 ? god : null; }
    return god;
  },
  /** 경고 연출만(입력 직전 경고) */
  warn(god) {
    edgeFx('pulse');
    whisper(this.game, GODS[god]?.whisper || '…그건 안 돼.', 2.4);
    sfx(this.game, 'heartbeat', { bpm: 120 });
  },

  // ---------------------------------------------------------------- 계약 체결·교체
  /**
   * 계약. slot 생략 시 빈 칸. 이미 다른 신이 있는 칸이면 교체(흰 등, 진액 200, opts.free면 무료).
   * 두 번째 칸은 5화부터 또는 꼬리바람과 계약하면서 열린다. 2차 빌드 신·파기된 신은 불가.
   */
  sign(god, slot, opts = {}) {
    const g = this.game, C = g.state.contracts, G = GODS[god];
    if (!G || G.second || C.broken[god]) return false;
    if (C.slots.includes(god)) return slot == null || C.slots[slot] === god; // 이미 계약 중이면 성공으로 본다(이야기 재호출)
    if (slot == null) slot = C.slots.findIndex((s, i) => !s && i < C.open);
    if (slot == null || slot < 0) {
      if (C.open < 2 && this._slot2Ok(god)) slot = 1;
      else return false;
    }
    if (slot >= CONTRACT_SLOTS) return false;
    if (slot >= C.open) {
      if (slot === 1 && this._slot2Ok(god, opts)) C.open = 2;
      else return false;
    }
    const prev = C.slots[slot];
    if (prev) {
      if (!opts.free && isOpen(g)) { if (!g.sys.stats?.spendSalt?.(OPEN_SWAP_COIN)) { g.ui?.toast?.(`은화가 모자라다. 계약을 바꾸는 데 ${OPEN_SWAP_COIN}이 든다.`); return false; } }
      else if (!opts.free && !g.sys.stats?.spendEssence?.(CONTRACT_SWAP_COST)) { sysLine(g, ['[안내] 진액 부족. 교체 비용 200.', '[통지] 교체 불가. 200 필요.', '[수확] 값을 치러라.']); return false; }
      this._clearGodEffects(prev);
      g.events.emit('contract:release', { god: prev, slot });
    }
    C.slots[slot] = god;
    C.signedDay[god] = g.sky?.day ?? 1;
    this.cd[god] = 0;
    this._applyAbilities();
    sysLine(g, [`[안내] 계약 체결: ${G.name}. 금기: ${G.taboo.text}.`, `[통지] 계약 ${G.name}. 금기 준수.`, `[수확] ${G.name}의 껍질이군.`]);
    if (G.sign) g.ui?.subtitle?.(G.sign, 3.5);
    if (isOpen(g)) g.sys.hud?.loot?.({ tier: 'rare', tag: '계약', text: `${G.name} — ${G.skill.name}`, sub: `금기: ${G.taboo.text}` });
    sfx(g, 'stampThud');
    g.events.emit('contract:sign', { god, slot, replaced: prev || null });
    return true;
  },
  /** 한 번이라도 계약했던 신(흰 등 교체 후보) */
  known() {
    const g = this.game, C = g.state.contracts;
    return GOD_ORDER.filter((id) => !GODS[id].second && !C.broken[id] && (C.slots.includes(id) || C.signedDay[id] != null || g.flag('god.' + id + '.met') || g.flag('contract.' + id)));
  },

  /** 흰 등 '계약' 메뉴(restSites가 부른다): 알고 있는 신을 칸에 넣거나 바꾼다. 교체는 진액 200. */
  openSwap(opts = {}) {
    const g = this.game, C = g.state.contracts;
    const keyOf = (i) => g.keyLabel?.(i === 0 ? 'skill1' : 'skill2') || (i === 0 ? 'Q' : 'R'); // 바꾼 키를 따른다
    if (typeof document === 'undefined' || !g.ui?.openModal) return false;
    ensureStyle();
    const root = h('div.wf-sys.wf-contract');
    let close = null;
    const render = () => {
      root.innerHTML = '';
      const open = isOpen(g);
      const purse = open ? (g.state.salt || 0) : (g.state.essence || 0), swapCost = open ? OPEN_SWAP_COIN : CONTRACT_SWAP_COST;
      root.appendChild(h('h3', {}, open ? '계약' : '[안내] 계약'));
      root.appendChild(h('div.wf-line.wf-dim', {}, open
        ? `빈 칸에 맺는 것은 값이 없다. 바꾸는 데는 은화 ${OPEN_SWAP_COIN}이 든다. 가진 은화 ${Math.round(purse).toLocaleString()}.${C.open < 2 ? ` 두 번째 칸은 레벨 ${OPEN_SLOT2_LEVEL}에 열린다.` : ''}`
        : `교체 비용: 진액 ${CONTRACT_SWAP_COST}. 보유 진액 ${(g.state.essence || 0).toLocaleString()}.`));
      root.appendChild(h('div.wf-rule'));
      for (let i = 0; i < CONTRACT_SLOTS; i++) {
        const id = C.slots[i], G = id ? GODS[id] : null;
        root.appendChild(h('div.wf-line', {}, `${keyOf(i)} · ${i >= C.open ? '잠김' : G ? `${G.name} — ${G.skill.name} · 금기: ${G.taboo.text}` : '빈 칸'}`));
      }
      root.appendChild(h('div.wf-rule'));
      const known = this.known();
      // 깨진 계약: 저주와 풀릴 때까지 남은 휴식
      if (open) for (const id of GOD_ORDER) if (C.broken[id]) root.appendChild(h('div.wf-line.wf-dim', {}, `${GODS[id].name} — 저주: ${GODS[id].curse.text}. ${C.heal[id] | 0}번 더 쉬면 풀리고 다시 맺을 수 있다.`));
      if (!known.length && !(open && GOD_ORDER.some((id) => C.broken[id]))) root.appendChild(h('div.wf-line.wf-dim', {}, open ? '아직 아는 신이 없다. 소금무덤 해안의 수몰 사당이나 쇠울음골 장부의 문 위를 찾아간다.' : '[안내] 계약 가능한 잔해가 없습니다. 사당을 찾으십시오.'));
      for (const id of known) {
        const G = GODS[id], cur = C.slots.indexOf(id);
        const row = h('div.wf-row', {}, h('span', {}, `${G.name}`), h('span.wf-dim', {}, G.skill.name), h('span.wf-sp'));
        for (let i = 0; i < CONTRACT_SLOTS; i++) {
          const label = keyOf(i);
          const occupied = C.slots[i];
          const dis = cur === i || i >= C.open || (occupied && purse < swapCost);
          row.appendChild(h('button.wf-btn', { disabled: !!dis, onclick: () => {
            const day0 = C.signedDay[id];
            if (cur >= 0) { C.slots[cur] = null; this._clearGodEffects(id); }
            const ok = this.sign(id, i);
            if (!ok && cur >= 0) C.slots[cur] = id; // 실패하면 되돌린다
            if (ok && cur >= 0 && day0 != null) C.signedDay[id] = day0; // 칸만 옮긴 것은 유지 일수를 지키게 둔다
            this._applyAbilities();
            render();
          } }, cur === i ? `${label} 계약 중` : `${label}${occupied ? ' 교체' : ''}`));
        }
        root.appendChild(row);
        // 맺기 전에 읽어야 할 것: 무엇을 하는 스킬인지, 무엇을 하면 깨지는지, 깨지면 무엇을 잃는지
        root.appendChild(h('div.wf-line.wf-dim.wf-god', {}, G.skill.text));
        root.appendChild(h('div.wf-line.wf-dim.wf-god', {}, h('span.wf-warn', {}, `금기: ${G.taboo.text}`), ` · 어기면 ${G.curse.text}`));
      }
      root.appendChild(h('div.wf-rule'));
      root.appendChild(h('div.wf-row', {}, h('span.wf-sp'), h('button.wf-btn.main', { onclick: () => close?.() }, '닫기')));
    };
    render();
    close = g.ui.openModal(root, { keys: true, onClose: () => opts?.onClose?.() });
    return true;
  },

  openSecondSlot() { const C = this.game.state.contracts; if (C.open >= 2) return false; C.open = 2; this.game.events.emit('contract:slot', { open: 2 }); return true; },

  /** 재희의 저주 풀이: 진액 600 + (기억 1조각 | 최대 체력 −4). pay: {type:'memory', id} | {type:'hp'} */
  liftCurse(god, pay = { type: 'hp' }) {
    const g = this.game, C = g.state.contracts, S = g.sys.stats;
    const i = C.curses.indexOf(god);
    if (i < 0 || !S) return false;
    if (g.state.essence < CURSE_LIFT.essence) return false;
    if (pay.type === 'memory') { if (!pay.id || S.memoryStatus?.(pay.id) === 'burned') return false; }
    if (!S.spendEssence(CURSE_LIFT.essence)) return false;
    if (pay.type === 'memory') S.burnMemory(pay.id); else S.penalizeMaxHp(CURSE_LIFT.hp, 'curse');
    C.curses.splice(i, 1);
    g.events.emit('contract:lift', { god });
    return true;
  },

  /** 자유 탐험: 쉴 때마다 깨진 계약의 회복을 한 번 센다. 다 세면 저주가 풀리고 그 신과 다시 맺을 수 있다(liftCurse는 이야기의 의식이라 쓰지 않는다). */
  _healRest() {
    const g = this.game, C = g.state?.contracts;
    if (!C?.heal || !isOpen(g)) return;
    for (const god of Object.keys(C.heal)) {
      if (!GODS[god] || --C.heal[god] > 0) continue;
      delete C.heal[god];
      delete C.broken[god];
      const i = C.curses.indexOf(god);
      if (i >= 0) C.curses.splice(i, 1);
      g.sys.hud?.loot?.({ tier: 'rare', tag: '계약', text: `${GODS[god].name}의 저주가 풀렸다`, sub: '다시 계약할 수 있다' });
      g.events.emit('contract:heal', { god });
    }
  },

  // ---------------------------------------------------------------- 사용
  /** Q(0) / R(1). 성공 시 true. */
  use(slot) {
    const g = this.game, C = g.state.contracts, p = g.player;
    const god = C.slots[slot];
    if (!god || !p) return false;
    const G = GODS[god], S = G.skill;
    if (p.state === 'dead' || p.state === 'locked') return false;
    if (S.passive) return this._useGlideKey();
    if ((this.cd[god] || 0) > 0) { sfx(g, 'uiDeny'); return false; }
    let ok = false;
    switch (S.id) {
      case 'ember': ok = this._ember(); break;
      case 'retrace': ok = this._retrace(); break;
      case 'devour': ok = this._devour(); break;
      default: ok = false;
    }
    if (!ok) return false;
    this.cd[god] = S.cd;
    g.sys.stats?.addMastery?.('c:' + god);
    C.mastery[god] = (C.mastery[god] || 0) + 1;
    g.events.emit('contract:skill', { god, skill: S.id, slot });
    return true;
  },
  _power(god) { return this.game.sys.stats?.masteryPower?.('c:' + god) ?? 1; },

  _ember() {
    const g = this.game, p = g.player, S = GODS.hime.skill;
    this.fireT = S.dur;
    p.weaponFire = true;
    sfx(g, 'fireCrackle');
    fx.emit(p.pos.x, p.pos.y + 1.2, p.pos.z, 18, COLORS.ember, { speed: 2, up: 1.4, life: 0.5, size: 0.14, grav: 1 });
    g.events.emit('contract:fire', { on: true, dur: S.dur });
    return true;
  },

  _retrace() {
    const g = this.game, p = g.player;
    if (this._rbCount < 3) return false;
    const want = Math.round(REWIND_SEC / REWIND_SAMPLE);
    const back = Math.min(this._rbCount - 1, want);
    const idx = ((this._rbHead - 1 - back) % RB_N + RB_N) % RB_N;
    const o = idx * 5, rb = this._rb;
    const x = rb[o], y = rb[o + 1], z = rb[o + 2], yaw = rb[o + 3], hp = rb[o + 4];
    fx.emit(p.pos.x, p.pos.y + 1, p.pos.z, 20, COLORS.bone, { speed: 1, up: 0.5, life: 0.6, size: 0.12, grav: 0 });
    const keepGlide = p.state === 'glide';
    p.teleport(x, y, z, yaw);
    if (keepGlide) p.setState('air');
    p.hp = Math.min(p.hpMax, Math.max(p.hp, hp));
    p.iframe = Math.max(p.iframe, 0.4);
    this._rbCount = 0;
    edgeFx('grey');
    g.rig?.shake?.(0.08, 0.15);
    sfx(g, 'rewind');
    fx.emit(x, y + 1, z, 20, COLORS.bone, { speed: 1.4, up: 0.8, life: 0.5, size: 0.12, grav: 0 });
    return true;
  },

  _devour() {
    const g = this.game, p = g.player;
    this.devourT = GODS.ippalmun.skill.armT;
    p.devourArmed = true;
    fx.emit(p.pos.x, p.pos.y + 1, p.pos.z, 12, COLORS.blood, { speed: 1.2, up: 0.5, life: 0.5, size: 0.14, grav: -1 });
    sfx(g, 'enemyScreech', { pitch: 0.5, volume: 0.4 });
    return true;
  },

  /** 꼬리바람 칸의 키: 공중이면 망토를 펼치고, 활공 중이면 내려찍는다. */
  _useGlideKey() {
    const p = this.game.player;
    if (p.state === 'glide') { this._wantPlunge = true; return true; }
    if (p.state === 'air' && p.abilities.cloak) return p.startGlide();
    return false;
  },

  // ---------------------------------------------------------------- 전투 이벤트
  _isPlayer(src) { const p = this.game.player; return src === p || src === 'player' || src?.isWalker === true; },

  _onHit(h) {
    if (!h || !this._isPlayer(h.src) || !h.dst) return;
    const e = h.dst;
    if (this.fireT > 0 && h.kind !== 'burn' && h.kind !== 'devour') {
      let b = this._burns.get(e);
      if (!b) { b = { t: 0, tick: 0.5 }; this._burns.set(e, b); }
      b.t = GODS.hime.skill.burnDur;
    }
    if (this.devourT > 0 && (h.kind === 'heavy' || h.kind === 'execute' || h.kind === 'plunge')) this._devourBite(e, h.dmg || 0);
  },
  _onExecute(p) {
    if (this.devourT > 0 && p?.target && this.game.time - this._devourStamp > 0.5) this._pendingExecute = { target: p.target, t: 0.6, dmg: p.dmg || 0 };
  },
  _devourBite(e, dmg) {
    const g = this.game, p = g.player, S = GODS.ippalmun.skill;
    this.devourT = 0; p.devourArmed = false; this._pendingExecute = null;
    this._devourStamp = g.time;
    const pw = this._power('ippalmun');
    const heal = dmg * S.lifesteal * pw;
    if (heal > 0) p.heal(heal);
    if (e && e.alive !== false) g.sys.enemies?.applyHit?.(e, { dmg: 0, poiseDmg: S.poise * pw, kind: 'devour', dir: _dir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)).clone(), source: 'contract', bossReduced: false });
    const ep = e?.pos || p.pos;
    fx.emit(ep.x, ep.y + 1.1, ep.z, 16, COLORS.blood, { speed: 2.2, up: 0.6, life: 0.5, size: 0.14, grav: -6 });
    fx.emit(p.pos.x, p.pos.y + 1.0, p.pos.z, 10, COLORS.amber, { speed: 0.6, up: 0.8, life: 0.6, size: 0.1, grav: 0.5 });
    g.events.emit('contract:devour', { target: e, heal });
  },
  _onEnemyDead(p) {
    const e = p?.enemy;
    if (!e) return;
    const burning = this._burns.has(e);
    this._burns.delete(e);
    if (this.fireT > 0 || burning) this._burnCorpse(e);
  },
  _burnCorpse(e) {
    const E = this.game.sys.enemies;
    if (E?.burnCorpse) E.burnCorpse(e, { by: 'hime' });
    else this.game.events.emit('corpse:burn', { enemy: e, by: 'hime' });
    const ep = e.pos;
    if (ep) fx.emit(ep.x, ep.y + 0.5, ep.z, 26, COLORS.ember, { speed: 1.5, up: 2.2, life: 0.9, size: 0.2, grav: 1.5 });
  },

  // ---------------------------------------------------------------- 꼬리바람 내려찍기
  _startPlunge() {
    const p = this.game.player;
    if (p.state !== 'glide') return;
    this._plunge.y0 = p.pos.y;
    this.plunging = true;
    p.setState('air');
    p.airTime = 1;
    p.vel.x *= 0.3; p.vel.z *= 0.3; p.vel.y = -24;
    sfx(this.game, 'swingHeavy');
    this.game.events.emit('contract:plunge', { y0: p.pos.y });
  },
  _cancelPlunge() { this.plunging = false; },
  _onLand() {
    if (!this.plunging) return;
    this.plunging = false;
    const g = this.game, p = g.player, S = GODS.kkoribaram.skill;
    const hgt = Math.max(0, this._plunge.y0 - p.pos.y);
    const mul = Math.min(S.plungeMax, Math.max(S.plungeMin, S.plungeMin + (S.plungeMax - S.plungeMin) * (hgt - 3) / 27));
    const ap = g.sys.items?.weaponAP?.() ?? 26;
    const dmg = (g.sys.stats?.skillDamage?.(ap * mul, 'c:kkoribaram') ?? ap * mul);
    const E = g.sys.enemies;
    const list = E?.nearby?.(p.pos, S.plungeRadius) || [];
    let hit = 0;
    for (const e of list) {
      if (!e || e.alive === false) continue;
      const d = new THREE.Vector3(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
      if (d.lengthSq() > 1e-6) d.normalize();
      E.applyHit?.(e, { dmg, poiseDmg: 14 * mul, kind: 'plunge', dir: d, back: false, source: 'contract', bossReduced: false });
      g.events.emit('skill:hit', { src: p, dst: e, dmg, skill: 'plunge' });
      hit++;
    }
    g.sys.stats?.addMastery?.('c:kkoribaram');
    fx.emit(p.pos.x, p.pos.y + 0.2, p.pos.z, 34, COLORS.ash, { speed: 5, up: 1.2, life: 0.7, size: 0.22, grav: -3 });
    g.rig?.shake?.(0.18 + 0.04 * mul, 0.3);
    if (hit) g.hitstop?.(90);
    sfx(g, 'execute', { volume: 0.7 });
    g.events.emit('contract:plungeLand', { height: hgt, mul, hit });
  },

  // ---------------------------------------------------------------- 금기
  _onDeath() {
    const g = this.game, C = g.state.contracts;
    const day = g.sky?.day ?? 1;
    if (C.deathDay.day === day) C.deathDay.n++; else { C.deathDay.day = day; C.deathDay.n = 1; }
    this.fireT = 0; this.devourT = 0; this._burns.clear(); this.plunging = false;
    if (g.player) { g.player.weaponFire = false; g.player.devourArmed = false; }
    if (C.deathDay.n >= 2) this._violate('kkoribaram');
  },
  _violate(god) {
    if (!this.signed(god)) return;
    if (this._pending.some((x) => x.god === god)) return;
    this.warn(god);
    this.game.state.contracts.violations++;
    this._pending.push({ god, t: WARN_PULSE });
  },
  _resolve(god) {
    const g = this.game, C = g.state.contracts, d = g.sys.stats?.derived;
    if (!this.signed(god)) return;
    if ((d?.wil ?? 10) >= WILL_GRACE && !C.grace[god]) {
      C.grace[god] = true;
      sysLine(g, ['[경고] 계약 위반 유예 1회. 다음은 없습니다.', '[경고] 유예 1회 소진.', '[수확] 한 번은 봐준다더군.']);
      g.events.emit('contract:grace', { god });
      return;
    }
    this.breakContract(god);
  },
  /** 파기: 칸을 비우고 저주를 남긴다. 이야기 모드의 저주는 영구, 자유 탐험은 두 번 쉬면 풀린다. */
  breakContract(god) {
    const g = this.game, C = g.state.contracts;
    const slot = C.slots.indexOf(god);
    if (slot < 0) return false;
    C.slots[slot] = null;
    C.broken[god] = true;
    if (!C.curses.includes(god)) C.curses.push(god);
    this._clearGodEffects(god);
    this._applyAbilities();
    sysSay(g, 'forbid.break');
    if (isOpen(g)) {
      C.heal[god] = OPEN_CURSE_RESTS;
      g.sys.hud?.loot?.({ tier: 'rare', tag: '계약 파기', text: `${GODS[god].name} — ${GODS[god].curse.text}`, sub: `쉼터에서 ${OPEN_CURSE_RESTS}번 쉬면 풀린다` });
    } else sysLine(g, [`[경고] 잔여 저주: ${GODS[god].curse.text}.`, `[경고] 저주 부과: ${GODS[god].curse.text}.`, `[수확] ${GODS[god].curse.text}. 영구.`]);
    sfx(g, 'glassCrack');
    g.rig?.shake?.(0.1, 0.25);
    g.events.emit('contract:break', { god, slot, curse: GODS[god].curse.text });
    return true;
  },
  _clearGodEffects(god) {
    const p = this.game.player;
    if (god === 'hime') { this.fireT = 0; this._burns.clear(); if (p) p.weaponFire = false; }
    if (god === 'ippalmun') { this.devourT = 0; if (p) p.devourArmed = false; }
    if (god === 'kkoribaram') this.plunging = false;
    this.cd[god] = 0;
  },

  // ---------------------------------------------------------------- 갱신
  update(dt, game) {
    const st = game.state;
    if (!st?.contracts) return;
    const p = game.player;
    // 입력
    if (game.mode === 'play' && !game.ui.modalOpen && game.input.enabled !== false && p) {
      if (game.input.pressed('skill1')) this.use(0);
      if (game.input.pressed('skill2')) this.use(1);
      if (p.state === 'glide' && this.signed('kkoribaram') && (game.input.pressed('attackL') || game.input.pressed('attackH'))) this._wantPlunge = true;
    }
    if (dt <= 0) return;
    for (const id in this.cd) if (this.cd[id] > 0) this.cd[id] = Math.max(0, this.cd[id] - dt);
    // 금기 판정(경고 0.3초 뒤)
    for (let i = this._pending.length - 1; i >= 0; i--) {
      const x = this._pending[i];
      x.t -= dt;
      if (x.t <= 0) { this._pending.splice(i, 1); this._resolve(x.god); }
    }
    if (!p) return;
    // 남은 불씨
    if (this.fireT > 0) {
      this.fireT -= dt;
      const tip = p.weaponSeg?.tip;
      if (tip && Math.random() < dt * 30) {
        const b = p.weaponSeg.base;
        const s = Math.random();
        const x = b.x + (tip.x - b.x) * (0.4 + 0.6 * s), y = b.y + (tip.y - b.y) * (0.4 + 0.6 * s), z = b.z + (tip.z - b.z) * (0.4 + 0.6 * s);
        fx.emit(x, y, z, 1, Math.random() < 0.8 ? COLORS.ember : COLORS.emberDim, { speed: 0.3, up: 0.9, life: 0.4, size: 0.12, grav: 1.5, spread: 0.08 });
      }
      if (this.fireT <= 0) { this.fireT = 0; p.weaponFire = false; game.events.emit('contract:fire', { on: false }); }
    }
    // 화상 DoT
    if (this._burns.size) {
      const E = game.sys.enemies, S = GODS.hime.skill;
      const tickDmg = (game.sys.stats?.skillDamage?.(S.burnDps * 0.5, 'c:hime') ?? S.burnDps * 0.5);
      for (const [e, b] of this._burns) {
        if (!e || e.alive === false) { this._burns.delete(e); continue; }
        b.t -= dt; b.tick -= dt;
        if (Math.random() < dt * 8 && e.pos) fx.emit(e.pos.x, e.pos.y + (e.height || 1.6) * 0.6, e.pos.z, 1, COLORS.ember, { speed: 0.4, up: 1.2, life: 0.5, size: 0.16, grav: 1, spread: (e.radius || 0.5) });
        if (b.tick <= 0) {
          b.tick = 0.5;
          const r = E?.applyHit?.(e, { dmg: tickDmg, poiseDmg: 0, kind: 'burn', dir: new THREE.Vector3(), source: 'contract', dot: true, bossReduced: false });
          if (r?.killed) { this._burns.delete(e); this._burnCorpse(e); continue; }
        }
        if (b.t <= 0) this._burns.delete(e);
      }
    }
    // 삼키는 일격
    if (this.devourT > 0) {
      this.devourT -= dt;
      if (this._pendingExecute) {
        this._pendingExecute.t -= dt;
        if (this._pendingExecute.t <= 0) { const pe = this._pendingExecute; this._pendingExecute = null; if (this.devourT > 0) this._devourBite(pe.target, pe.dmg || (game.sys.items?.weaponAP?.() ?? 26) * 3); }
      }
      if (this.devourT <= 0) { this.devourT = 0; p.devourArmed = false; }
    }
    // 되짚는 걸음 링 버퍼(0.1초 간격, 살아 있고 조작 가능할 때만)
    if (this.signed('dolabom') && p.state !== 'dead' && p.state !== 'locked') {
      this._rbT -= dt;
      if (this._rbT <= 0) {
        this._rbT += REWIND_SAMPLE;
        if (this._rbT < 0) this._rbT = REWIND_SAMPLE;
        const o = this._rbHead * 5, rb = this._rb;
        rb[o] = p.pos.x; rb[o + 1] = p.pos.y; rb[o + 2] = p.pos.z; rb[o + 3] = p.yaw; rb[o + 4] = p.hp;
        this._rbHead = (this._rbHead + 1) % RB_N;
        this._rbCount = Math.min(RB_N, this._rbCount + 1);
      }
    }
    if (this._wantPlunge) { this._wantPlunge = false; this._startPlunge(); }
    if (this.plunging && p.state !== 'air' && ['dead', 'locked', 'swim', 'glide'].includes(p.state)) this.plunging = false;
    // 꼬리바람 계약 유지 플래그(망토 능력)는 로드 시 game이 abilities를 끄므로 다시 켠다
    if (!p.abilities.cloak && (this.signed('kkoribaram') || game.flag('ability.cloak'))) p.abilities.cloak = true;
    if (isOpen(game)) { this._slotT = (this._slotT || 0) - dt; if (this._slotT <= 0) { this._slotT = 1; this._syncOpenSlots(); } }
  },

  /** 고정 스텝: 내려찍기 하강 속도 유지, 착지 직전 감속(낙하 피해·경직 없이 착지) */
  fixed(dt, game) {
    if (!this.plunging) return;
    const p = game.player;
    if (p.state !== 'air') return;
    p.vel.y = -24;
    const gy = game.physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 0.3, 0.6).y;
    if (p.pos.y - gy < 0.5) p.vel.y = -7;
    if (Math.random() < 0.5) fx.emit(p.pos.x, p.pos.y + 1.0, p.pos.z, 1, COLORS.ash, { speed: 0.2, up: 2, life: 0.35, size: 0.14, grav: 4 });
  },

  // ---------------------------------------------------------------- HUD
  /** HUD(A6)가 읽는 계약 칸 2개. 같은 배열·객체를 재사용한다. */
  hudData() {
    const C = this.game.state.contracts;
    for (let i = 0; i < CONTRACT_SLOTS; i++) {
      const H = this._hud[i], god = C.slots[i], G = god ? GODS[god] : null;
      H.open = i < C.open; H.god = god; H.name = G?.name || ''; H.skill = G?.skill.name || '';
      H.passive = !!G?.skill.passive; H.cdMax = G?.skill.cd || 0; H.cd = god ? (this.cd[god] || 0) : 0;
      H.active = god === 'hime' ? this.fireT : god === 'ippalmun' ? this.devourT : 0;
      H.activeMax = god === 'hime' ? G.skill.dur : god === 'ippalmun' ? G.skill.armT : 0;
      H.armed = god === 'ippalmun' && this.devourT > 0;
      H.ready = !!god && (H.passive || H.cd <= 0);
      H.taboo = G?.taboo.text || '';
    }
    return this._hud;
  },
  /** godId → 남은 재사용 시간 */
  cooldowns() { return this.cd; },
};
