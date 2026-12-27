// 마을 게시판 의뢰 시스템. 표와 생성 규칙은 data/bounties.js. 게시판은 마을마다 이미 서 있는 알림판(villages 시스템의 board)을 쓴다.
// - 게시판 앞에서 E: 의뢰 3개를 보고 받는다. 받은 의뢰만 진행이 센다. 끝내면 그 자리에서 보상을 받는다.
// - 끝낸 의뢰는 쉼터에서 쉬면 새 의뢰로 바뀐다. 받지 않은 의뢰는 게시판을 볼 때 지금 레벨·발견에 맞춰 다시 정해진다. 받은 의뢰는 건드리지 않는다.
// - 처치·정예 의뢰를 받은 동안 그 지역의 길목 무리가 찾는 적으로 바뀌고(wants → systems/roadside.js), 추적 중인 의뢰는 가까운 길목이 표식으로 뜬다.
// - 상태: state.bounties = { seq: {마을: 번호}, list: {마을: [의뢰 3]}, done: 끝낸 수, track: 추적 중인 의뢰 id }
// - 이야기 퀘스트가 추적 중이 아니면 화면 오른쪽 위 추적 칸의 글은 progress._tracker가 주 목표와 함께 쓴다(의뢰 3개까지).
// - 이벤트: bounty:take {id, kind}, bounty:done {id, kind, village}
import * as THREE from 'three';
import { BOARDS, BOARD_BY_VILLAGE, SLOTS, makeBounty } from '../data/bounties.js';
import { POI_BY_ID, POI_RULES } from '../data/pois.js';
import { ENEMIES, SPAWN_ZONES, zoneTable } from '../data/enemies.js';
import { REGIONS } from '../data/regions.js';
import { VILLAGE_DEFS, layoutVillages } from '../data/villages.js';
import { CHARMS, charmRankable, itemName } from '../data/items.js';
import { charmsFrom } from '../data/loot.js';
import { josa } from '../data/npcs.js';
import { height, regionAt } from '../world/heightfield.js';
import { h } from '../ui/ui.js';

function sfx(game, name, opts) { try { game?.audio?.sfx?.(name, opts); } catch (_) { /* optional sound */ } }
/** 따옴표 두른 이름 + 을/를 (이름 끝소리에 맞춘다) */
const quoted = (name) => `"${name || ''}"${josa(name || '', '을', '를').slice((name || '').length)}`;
const HUNT_NEAR = 45; // 사냥터 표식을 치우는 거리(m)
const regionOf = (x, z) => (Math.hypot(x, z) < 215 ? 5 : regionAt(x, z));

export const bountiesSystem = {
  name: 'bounties',
  game: null,
  _hudT: 0, _hudText: null,

  init(game) {
    this.game = game;
    const ev = game.events;
    // 게시판 의뢰는 자유 탐험에서만 돈다(이야기 모드에서는 게시판이 열리지 않고 진행도 세지 않는다)
    ev.on('enemy:dead', (p) => { if (this.enabled()) this._onKill(p); });
    ev.on('poi:clear', (p) => { if (this.enabled()) this._onPoi(p, 'clear'); });
    ev.on('poi:discover', (p) => { if (this.enabled()) this._onPoi(p, 'discover'); });
    ev.on('worldEvent:done', () => { if (this.enabled()) for (const b of this.active()) if (b.kind === 'worldEvent') this._step(b); });
    ev.on('rest', () => { if (this.enabled()) this._rotate(); });
    if (game.addInteractable) {
      const free = () => game.mode === 'play' && !game.physics?.interior && !game.ui?.modalOpen && this.enabled();
      for (const B of BOARDS) {
        game.addInteractable({
          pos: () => this.boardPos(B.village), radius: 3, priority: 0.3,
          enabled: free,
          label: () => { const n = this.board(B.village).filter((b) => b.state === 'open').length; return n ? `게시판을 본다 · 새 의뢰 ${n}개` : '게시판을 본다'; },
          onInteract: () => this.open(B.village),
        });
      }
    }
  },

  enabled() { return this.game?.state?.mode === 'open'; },
  /** 마을 알림판 자리(villages 시스템이 세운 것). 아직 없으면 마을 한가운데. */
  boardPos(village) {
    const c = this._bp || (this._bp = {});
    if (c[village]) return c[village];
    const b = this.game.sys.villages?.villages?.[village]?.board;
    if (b) return (c[village] = new THREE.Vector3(b.x, b.y + 1, b.z));
    let V = null;
    try { V = layoutVillages().villages?.[village] || null; } catch (_) { V = null; }
    const x = V?.board?.x ?? VILLAGE_DEFS[village].center[0], z = V?.board?.z ?? VILLAGE_DEFS[village].center[1];
    return new THREE.Vector3(x, height(x, z) + 1, z);
  },

  // ---------------------------------------------------------------- 상태
  _st(state = this.game.state) {
    let S = state.bounties;
    if (!S || typeof S !== 'object' || Array.isArray(S)) S = state.bounties = {};
    if (!S.seq || typeof S.seq !== 'object') S.seq = {};
    if (!S.list || typeof S.list !== 'object') S.list = {};
    if (typeof S.done !== 'number') S.done = 0;
    return S;
  },
  _ctx(skip, state = this.game.state) {
    const P = this.game.sys.pois, S = this._st(), taken = [], hunted = [];
    for (const list of Object.values(S.list)) for (const b of list || []) if (b && b !== skip && b.state !== 'done') { if (b.poi) taken.push(b.poi); if (b.kind === 'kill') hunted.push(`${b.region}:${b.enemy}`); }
    return {
      cleared: (id) => !!P?.state?.(id)?.c, discovered: (id) => !!P?.state?.(id)?.d,
      armed: (id) => (P?.armed && POI_BY_ID[id] ? P.armed(POI_BY_ID[id]) : true), taken, hunted,
      level: state?.ripen || 1, events: !!this.game.sys.worldEvents && (state?.ripen || 1) >= 3,
    };
  },
  /**
   * 받지 않은 의뢰를 지금 사정(레벨, 찾은 곳, 비어 있는 야영지, 바뀐 처치 표)에 맞춘다. 번호가 같으면 결과도 같으므로 사정이 그대로면 의뢰도 그대로다.
   * 게시판을 볼 때만 부른다. 받은 의뢰와 끝낸 의뢰는 그대로 둔다.
   */
  _refit(village) {
    const S = this._st(), B = BOARD_BY_VILLAGE[village], list = S.list[village] || [];
    // 한 칸이 바뀌면 다른 칸도 바뀔 수 있다(같은 적을 둘이 찾지 않는다): 더 바뀌지 않을 때까지 맞춘다. 게시판에 보이는 것과 받는 것이 같아야 한다
    for (let pass = 0, moved = true; moved && pass < 4; pass++) {
      moved = false;
      for (let slot = 0; slot < SLOTS; slot++) {
        const b = list[slot], seq = b?.state === 'open' ? parseInt(String(b.id).split(':')[2], 10) : NaN;
        if (!(seq >= 0)) continue;
        const n = makeBounty(B, slot, seq, this._ctx(b));
        if (n.kind !== b.kind || n.poi !== b.poi || n.enemy !== b.enemy || n.need !== b.need || n.region !== b.region) { list[slot] = n; moved = true; }
      }
    }
    return list;
  },
  /**
   * 끝낼 수 없게 된 의뢰: 야영지 소탕인데 그 야영지가 이미 비어 있고 아직 적이 다시 모이지 않았다(받기 전에 소탕해 버린 경우).
   * 이런 의뢰는 게시판을 볼 때·받을 때·쉴 때 새 의뢰로 바꾼다.
   */
  _stale(b, state = this.game.state) {
    if (!b || b.kind !== 'camp' || b.state === 'done' || !b.poi || state !== this.game.state) return false;
    const P = this.game.sys.pois, D = POI_BY_ID[b.poi];
    if (!P?.armed || !D) return false;
    return !P.armed(D) && !P.live?.has?.(D.id);
  },
  _fill(state = this.game.state) {
    const S = this._st(state);
    for (const B of BOARDS) {
      const list = Array.isArray(S.list[B.village]) ? S.list[B.village] : (S.list[B.village] = []);
      for (let slot = 0; slot < SLOTS; slot++) {
        const b = list[slot];
        if (b && b.kind && b.reward && (!b.poi || POI_BY_ID[b.poi]) && !this._stale(b, state)) continue;
        if (b && S.track === b.id) S.track = null;
        S.seq[B.village] = (S.seq[B.village] | 0) + 1;
        list[slot] = makeBounty(B, slot, S.seq[B.village], this._ctx(null, state));
      }
      list.length = SLOTS;
    }
    return S;
  },
  onNewGame(state) { state.bounties = {}; this._fill(state); this._hudText = null; this._marker(null); },
  onLoad(state) { this._fill(state); this._hudText = null; this._marker(null); },
  onSave(state) { this._st(state); },

  /** 쉬면: 끝낸 의뢰 자리에 새 의뢰가 붙는다. */
  _rotate() {
    const S = this._fill(); // 끝낼 수 없게 된 의뢰도 여기서 바뀐다
    for (const B of BOARDS) {
      const list = S.list[B.village] || [];
      for (let slot = 0; slot < SLOTS; slot++) {
        if (list[slot]?.state !== 'done') continue;
        S.seq[B.village] = (S.seq[B.village] | 0) + 1;
        list[slot] = makeBounty(B, slot, S.seq[B.village], this._ctx(list[slot]));
      }
    }
  },

  // ---------------------------------------------------------------- 조회
  /** 한 마을 게시판의 의뢰 3개(저장된 객체 그대로). */
  board(village) { this._fill(); return this._refit(village); },
  /** 받아서 진행 중인 의뢰 */
  active() { const out = []; for (const list of Object.values(this._st().list)) for (const b of list || []) if (b && b.state === 'taken') out.push(b); return out; },
  /** 이 지역에서 지금 찾는 적: {enemy} | {elite: true} | null. 길목 무리(roadside)가 묻는다. 추적 중인 의뢰가 먼저다. */
  wants(region) {
    if (!this.enabled()) return null;
    const S = this._st(), act = this.active().filter((b) => b.region === region && (b.kind === 'kill' || b.kind === 'elite'));
    const b = act.find((x) => x.id === S.track) || act[0];
    return !b ? null : b.kind === 'elite' ? { elite: true } : { enemy: b.enemy };
  },
  /**
   * 처치·정예 의뢰의 사냥터, 가까운 것부터 [{id, x, z, d, zone?}]: 아직 비지 않은 길목. 길목이 없으면 그 종류가 사는 구역(정예는 길목만).
   */
  _huntSpots(b) {
    const p = this.game.player, out = [];
    if (!p || (b.kind !== 'kill' && b.kind !== 'elite')) return out;
    const see = (id, x, z, r, zone) => out.push({ id, x, z, zone, d: Math.max(0, Math.hypot(x - p.pos.x, z - p.pos.z) - r) });
    for (const P of this.game.sys.roadside?.huntPoints?.(b.region, b.enemy) || []) see(P.id, P.x, P.z, 0, null);
    if (b.kind === 'kill') {
      const sites = this.game.sys.enemies?.sites || [];
      for (const z of SPAWN_ZONES) {
        if (z.region !== b.region || z.elite || !zoneTable(z, true).some((t) => t[0] === b.enemy)) continue;
        // 이미 비웠거나 다른 종류가 나온 지점은 뺀다(쉬면 다시 찬다)
        const S = sites.filter((s) => s.zone === z.id), left = S.filter((s) => !s.dead && (!s.kind || s.kind === b.enemy));
        if (S.length && !left.length) continue;
        if (z.ring) for (const s of left) see(s.id, s.x, s.z, 0, z.id); else see(z.id, z.x, z.z, z.r * 0.5, z.id);
      }
    }
    return out.sort((u, v) => u.d - v.d);
  },
  /** 화면 표식 하나. 이미 그 자리에 서 있으면(HUNT_NEAR m 안) 치운다. */
  _hunt(b) {
    const q = this._huntSpots(b)[0];
    if (!q || q.d < HUNT_NEAR) return null;
    return { id: `hunt:${q.id}`, x: q.x, z: q.z, name: b.kind === 'elite' ? '정예가 나오는 길목' : `${ENEMIES[b.enemy]?.name || ''} 사냥터` };
  },
  /** 의뢰 제목·설명·보상 글 */
  describe(b) {
    const rn = REGIONS[b.region]?.name || '', P = b.poi ? POI_BY_ID[b.poi] : null;
    let title = '', text = '';
    if (b.kind === 'kill') { const nm = ENEMIES[b.enemy]?.name || b.enemy; title = `${nm} 처치`; text = `${rn}에서 ${nm} ${b.need}마리를 쓰러뜨린다.`; }
    else if (b.kind === 'elite') { title = '정예 처치'; text = `${rn}에서 정예 적 ${b.need}마리를 쓰러뜨린다.`; }
    else if (b.kind === 'worldEvent') { title = '들판의 사건'; text = '들판에서 벌어지는 사건 하나를 끝낸다. 어느 지역이든 좋다.'; }
    else if (b.kind === 'camp') { title = '야영지 소탕'; text = `${rn}의 ${P?.name || '야영지'}에 모인 적을 모두 쓰러뜨린다.`; }
    else if (b.kind === 'vista') { title = '전망 지점 찾기'; text = `${rn}의 전망 지점 ${quoted(P?.name)} 찾아간다.`; }
    else if (b.kind === 'boss') { title = '숨은 우두머리 처치'; text = `${rn}의 숨은 우두머리 ${quoted(P?.boss?.name)} 쓰러뜨린다. 권장 레벨 ${P?.level || '?'}.`; }
    const pay = this._pay(b);
    const parts = [`경험치 ${pay.xp}`, `은화 ${pay.coin}`];
    for (const [id, n] of b.reward.items || []) parts.push(`${itemName(id)} ${n}`);
    const sh = this._shardOf(b);
    if (sh) parts.push(`${CHARMS[sh].name} 조각 1`);
    return { title, text, reward: parts.join(' · '), progress: b.need > 1 ? `${Math.min(b.have, b.need)} / ${b.need}` : '' };
  },
  _pay(b) {
    const k = 1 + POI_RULES.tierMul * ((this.game.sys.progress?.tier?.() || 1) - 1);
    return { xp: Math.round(b.reward.xp * k), coin: Math.round(b.reward.coin * k) };
  },
  _shardOf(b) {
    if (!b.reward.shard || !b.enemy) return null;
    const id = charmsFrom(b.enemy).find((c) => charmRankable(c));
    return id || null;
  },

  // ---------------------------------------------------------------- 받기·진행·완료
  take(village, slot) {
    if (!this.enabled()) return false;
    const b = this.board(village)[slot]; // board()가 끝낼 수 없게 된 의뢰를 새것으로 바꿔 준다(_fill → _stale)
    if (!b || b.state !== 'open') return false;
    b.state = 'taken'; b.have = 0;
    this._st().track = b.id;
    sfx(this.game, 'quest', { volume: 0.5 });
    this.game.events.emit('bounty:take', { id: b.id, kind: b.kind, village });
    // 이미 이뤄진 조건(받기 전에 찾아 둔 전망 지점 등)은 곧바로 끝난다
    if (b.poi) {
      const s = this.game.sys.pois?.state?.(b.poi) || {};
      // 전망 지점은 직접 올라가 둘러본 것(c)만 친다. 다른 전망 지점에서 지도에 드러난 것(d)은 가 본 것이 아니다.
      if ((b.kind === 'vista' && s.c) || (b.kind === 'boss' && s.c)) this._complete(b);
    }
    this._hudT = 0;
    return true;
  },
  _onKill(p) {
    const e = p?.enemy;
    if (!e || p.split || p.summoned) return;
    const act = this.active();
    if (!act.length) return;
    const pos = p.pos || e.pos, reg = pos ? regionOf(pos.x, pos.z) : -1;
    for (const b of act) {
      if (b.region !== reg) continue;
      if (b.kind === 'kill' && (p.kind || e.kind) === b.enemy) this._step(b);
      else if (b.kind === 'elite' && (p.elite || e.isElite)) this._step(b);
    }
  },
  _onPoi(p, how) {
    if (!p?.id) return;
    for (const b of this.active()) {
      if (b.poi !== p.id) continue;
      // 전망 지점 찾기: 직접 찾아간 것만 센다. 다른 전망 지점에서 드러난 발견(p.how === 'vista')은 세지 않는다.
      if (how === 'clear' || (b.kind === 'vista' && p.how !== 'vista')) this._step(b);
    }
  },
  _step(b) {
    b.have = Math.min(b.need, (b.have | 0) + 1);
    this._hudT = 0;
    if (b.have >= b.need) this._complete(b);
  },
  _complete(b) {
    if (b.state === 'done') return;
    const g = this.game, S = this._st(), D = this.describe(b), pay = this._pay(b);
    b.state = 'done'; b.have = b.need;
    S.done++;
    if (S.track === b.id) S.track = this.active()[0]?.id || null;
    g.sys.stats?.addEssence?.(pay.xp, 'bounty');
    g.sys.stats?.addSalt?.(pay.coin, 'bounty');
    g.sys.hud?.loot?.({ tier: b.kind === 'boss' ? 'epic' : 'rare', tag: '의뢰 완료', text: `${BOARD_BY_VILLAGE[b.village]?.name || ''} · ${D.title}`, sub: `경험치 +${pay.xp} · 은화 +${pay.coin}`, big: b.kind === 'boss' });
    for (const [id, n] of b.reward.items || []) {
      try { g.sys.items?.addItem?.(id, n, { src: 'bounty' }); } catch (_) { /* 가득 차면 넘어간다 */ }
      g.sys.hud?.loot?.({ tier: 'rare', tag: '획득', text: `${itemName(id)} +${n}` });
    }
    const sh = this._shardOf(b);
    if (sh) {
      let r = null;
      try { r = g.sys.items?.addCharmShard?.(sh, 1); } catch (_) { r = null; }
      if (r?.ok) g.sys.hud?.loot?.({ tier: 'rare', tag: '부적 조각', text: `${CHARMS[sh].name} 조각 +1` });
      else g.sys.stats?.addSalt?.(10, 'bounty');
    }
    sfx(g, 'quest', { volume: 0.6 });
    g.events.emit('bounty:done', { id: b.id, kind: b.kind, village: b.village });
    this._hudT = 0;
  },

  // ---------------------------------------------------------------- 화면
  open(village) {
    const game = this.game, B = BOARD_BY_VILLAGE[village];
    if (!B || typeof document === 'undefined' || !this.enabled()) return null;
    const ref = {};
    const body = h('div.tw-body');
    const render = () => {
      body.innerHTML = '';
      this.board(village).forEach((b, slot) => {
        const D = this.describe(b);
        const btn = b.state === 'open' ? h('button.btn.sm.accent', { onclick: () => { this.take(village, slot); render(); } }, '받는다')
          : b.state === 'taken' ? h('span.tw-chip', {}, D.progress ? `진행 중 ${D.progress}` : '진행 중')
            : h('span.tw-chip.gray', {}, '끝냄 · 쉬면 새 의뢰가 붙는다');
        body.appendChild(h('div.tw-card.tw-good', {}, h('div.nm', {}, D.title), h('div.tw-sub', {}, D.text),
          h('div.tw-row', {}, h('span.tw-chip', {}, `보상 ${D.reward}`), btn)));
      });
    };
    const el = h('div.panel.tw.tw-shop.ember', {},
      h('div.tw-head', {}, h('div.tw-title', {}, h('h2', {}, B.name), h('div.tw-sub', {}, '의뢰를 받으면 화면 오른쪽 위 목표 칸에 진행이 보인다(3개까지). 끝내면 그 자리에서 보상을 받는다.')),
        h('button.tw-x', { title: '닫기 (Esc)', onclick: () => ref.close && ref.close() }, '×')),
      body);
    render();
    ref.close = game.ui.openModal(el, {});
    game.events.emit('bounty:board', { village });
    return ref.close;
  },

  _marker(P) {
    const hud = this.game.sys?.hud;
    if (!hud?.setMarker) return;
    const id = P ? P.id : null;
    if (this._markId === id) return;
    this._markId = id;
    hud.setMarker('bounty', P ? { x: P.x, z: P.z, icon: '◆', color: '#d98a3a', label: `의뢰 · ${P.name}` } : null);
  },
  update(dt, game) {
    if (game.mode !== 'play') return;
    if (!this.enabled()) { if (!this._off) { this._off = true; this._hudText = null; this._marker(null); } return; }
    this._off = false;
    this._hudT -= dt;
    if (this._hudT > 0) return;
    this._hudT = 0.5;
    const hud = game.sys.hud;
    if (!hud?.setQuest) return;
    const S = this._st(), act = this.active();
    const b = act.find((x) => x.id === S.track) || act[0] || null;
    // 이야기 퀘스트가 추적 중이면 그쪽이 쓴다
    let story = false;
    try { story = !!game.sys.quests?._trackedRt?.(); } catch (_) { story = false; }
    let text = null;
    if (b && !story) { const D = this.describe(b); text = `${D.text}${D.progress ? ` (${D.progress})` : ''}`; }
    // 깊은목 안에서는 바깥 자리를 가리켜도 쓸모가 없다: 표식을 내린다
    this._marker(b && !story && !game.physics?.interior ? (b.poi ? (b.kind !== 'vista' ? POI_BY_ID[b.poi] : null) : this._hunt(b)) : null);
    const empty = hud.questEl ? hud.questEl.childElementCount === 0 : false;
    // 추적 칸의 글은 progress가 주 목표와 함께 쓴다(의뢰 3개까지). progress가 없을 때만 여기서 쓴다.
    if (game.sys.progress?._tracker) { this._hudText = text; return; }
    if (text === this._hudText && !(text && empty)) return;
    if (text) hud.setQuest(`의뢰 · ${this.describe(b).title}`, text);
    else if (this._hudText && !story) hud.setQuest('', '');
    this._hudText = text;
  },
};
