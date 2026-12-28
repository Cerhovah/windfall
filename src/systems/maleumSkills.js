// maleumSkills (A5): 마름 스킬 4종(GDD 10.4). G 슬롯 1개. 흰 등 숙성 3·6·10·14에서 하나씩 '하사'(받거나 거절, 거절은 거부 누적).
//   수확 베기  : 전방 150° 호, AP × 2.4, 처치마다 최대 체력 8% 흡수, 당도 +2, 재사용 12초
//   선별의 눈  : 8초 약점 표시, 약점 적중 ×1.4, 당도 +1, 재사용 30초
//   강제 회피  : 4초 동안 피격 직전 자동 회피, 그 순간 조작권 0.5초 상실, 당도 +2, 재사용 25초
//   강제 숙성  : 15초 공격력 +30%, 끝나면 경직 1.5초와 기력 0, 당도 +3, 재사용 60초
// 계약(ARCHITECTURE §5): grant(id), G 입력. 추가: offer(level), equip(id), use(), apMul(), outgoingMul(target), hudData().
import * as THREE from 'three';
import { SKILL_OFFER_LEVELS } from '../data/memories.js';
import { sysLine, whisper, ensureStyle, edgeFx, sfx } from './stats.js';
import { fx, COLORS } from './items.js';
import { h } from '../ui/ui.js';

const D2R = Math.PI / 180;
export const MALEUM_SKILLS = {
  harvest: { id: 'harvest', name: '수확 베기', level: 3, cd: 12, sugar: 2, mul: 2.4, arc: 150, range: 3.2, absorb: 0.08, text: '전방 150° 호를 벤다. 피해 2.4배, 처치마다 최대 체력 8% 흡수.' },
  eye: { id: 'eye', name: '선별의 눈', level: 6, cd: 30, sugar: 1, dur: 8, mul: 1.4, text: '8초 동안 약점이 보인다. 약점 적중 피해 ×1.4.' },
  dodge: { id: 'dodge', name: '강제 회피', level: 10, cd: 25, sugar: 2, dur: 4, lose: 0.5, text: '4초 동안 피격 직전에 몸이 저절로 피한다. 그 순간 0.5초 동안 몸이 내 것이 아니다.' },
  ripen: { id: 'ripen', name: '강제 숙성', level: 14, cd: 60, sugar: 3, dur: 15, ap: 0.3, stun: 1.5, text: '15초 동안 공격력 +30%. 끝나면 1.5초 경직, 기력 0.' },
};
export const MALEUM_SKILL_ORDER = ['harvest', 'eye', 'dodge', 'ripen'];
const OFFER_BY_LEVEL = Object.fromEntries(MALEUM_SKILL_ORDER.map((id) => [MALEUM_SKILLS[id].level, id]));
const LOCKS = new Set(['idle', 'move', 'guard']);

const _tmp = new THREE.Vector3(), _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1);

export const maleumSkillsSystem = {
  name: 'maleumSkills',
  game: null,
  cd: {},
  activeT: { eye: 0, dodge: 0, ripen: 0 },
  _cast: null,        // 수확 베기 시전 { t, yaw }
  _dodgeQ: [],        // { t, enemy }
  _forced: null,      // { t, dur, dx, dz, dist, moved }
  _hud: { id: null, name: '', key: 'G', cd: 0, cdMax: 0, active: 0, activeMax: 0, ready: false, locked: false, sugar: 0 },
  _arc: null, _arcT: 0,
  _marks: null,

  init(game) {
    this.game = game;
    ensureStyle();
    this._buildFx(game);
    const ev = game.events;
    ev.on('enemy:windup', (p) => { if (!p?.feint) this._onWindup(p); });
    // 선별의 눈 ×1.4: combat:modify(ctx.mul)로 곱한다. combat:modify가 한 번도 오지 않는 빌드에서만 combat:hit 뒤 추가 피해로 대신한다.
    ev.on('combat:modify', (ctx) => this._onModify(ctx));
    ev.on('combat:hit', (p) => this._onHit(p));
    ev.on('player:death', () => this._stopAll(false));
  },
  onNewGame(state) { this._ensure(state); this._stopAll(false); },
  onLoad(state) { this._ensure(state); this._stopAll(false); },
  _ensure(st) {
    st.skills = st.skills || {};
    if (!Array.isArray(st.skills.maleum)) st.skills.maleum = [];
    st.skills.maleum = st.skills.maleum.filter((id) => MALEUM_SKILLS[id]);
    if (st.skills.maleumEquip && !st.skills.maleum.includes(st.skills.maleumEquip)) st.skills.maleumEquip = null;
    if (!st.skills.maleumEquip && st.skills.maleum.length) st.skills.maleumEquip = st.skills.maleum[0];
    st.skills.offered = st.skills.offered || {};
    st.skills.uses = st.skills.uses || {};
  },

  _buildFx(game) {
    // 수확 베기 호(청백, 바닥 위 얇은 판). 평소에는 숨김.
    const ag = new THREE.RingGeometry(0.6, MALEUM_SKILLS.harvest.range, 28, 1, -MALEUM_SKILLS.harvest.arc / 2 * D2R, MALEUM_SKILLS.harvest.arc * D2R);
    ag.rotateX(-Math.PI / 2);
    ag.rotateY(Math.PI / 2); // 호의 중심을 +z(전방)로
    const am = new THREE.MeshBasicMaterial({ color: 0xcfe3ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this._arc = new THREE.Mesh(ag, am);
    this._arc.visible = false; this._arc.frustumCulled = false; this._arc.renderOrder = 4;
    game.scene.add(this._arc);
    // 선별의 눈 표식(병든 보라 마름모 8개, InstancedMesh 1)
    const mg = new THREE.OctahedronGeometry(0.16, 0);
    mg.scale(1, 1.6, 1);
    const mm = new THREE.MeshBasicMaterial({ color: 0x8a5cff, transparent: true, opacity: 0.85, depthWrite: false });
    this._marks = new THREE.InstancedMesh(mg, mm, 8);
    this._marks.count = 0; this._marks.visible = false; this._marks.frustumCulled = false;
    game.scene.add(this._marks);
  },

  // ---------------------------------------------------------------- 하사·장착
  owned() { return this.game.state.skills.maleum.slice(); },
  equipped() { return this.game.state.skills.maleumEquip || null; },
  list() {
    const st = this.game.state;
    return MALEUM_SKILL_ORDER.map((id) => ({ ...MALEUM_SKILLS[id], owned: st.skills.maleum.includes(id), equipped: st.skills.maleumEquip === id, offered: st.skills.offered[MALEUM_SKILLS[id].level] || null, cdLeft: this.cd[id] || 0, mastery: this.game.sys.stats?.masteryLevel?.('m:' + id) || 0 }));
  },
  grant(id, opts = {}) {
    const g = this.game, st = g.state;
    if (!MALEUM_SKILLS[id] || st.skills.maleum.includes(id)) return false;
    st.skills.maleum.push(id);
    st.skills.offered[MALEUM_SKILLS[id].level] = 'accepted';
    if (!st.skills.maleumEquip) st.skills.maleumEquip = id;
    if (!opts.silent) sysLine(g, [`[안내] 마름 스킬 '${MALEUM_SKILLS[id].name}' 하사가 완료되었습니다.`, `[통지] '${MALEUM_SKILLS[id].name}' 지급.`, `[수확] '${MALEUM_SKILLS[id].name}'. 써라. 더 익는다.`]);
    g.events.emit('maleum:grant', { id });
    return true;
  },
  equip(id) {
    const st = this.game.state;
    if (!st.skills.maleum.includes(id)) return false;
    st.skills.maleumEquip = id;
    this.game.events.emit('maleum:equip', { id });
    return true;
  },
  /** 숙성 단계 L에서 하사 제안. 수령하면 grant, 거절하면 거부 누적 +1. 모달로 묻는다. */
  offer(level) {
    const g = this.game, st = g.state;
    const id = OFFER_BY_LEVEL[level];
    if (!id || st.skills.offered[level] || st.skills.maleum.includes(id)) return false;
    if (st.flags['husk.job']) return false;
    const S = MALEUM_SKILLS[id];
    if (typeof document === 'undefined' || !g.ui?.openModal) { this.grant(id); return true; }
    sysLine(g, [`[안내] 마름 스킬 하사 대상입니다: '${S.name}'.`, `[통지] 마름 스킬 하사: '${S.name}'.`, `[수확] 받아라. '${S.name}'.`]);
    let close = null;
    let answered = false;
    const root = h('div.wf-sys', {},
      h('h3', {}, '[안내] 마름 스킬 하사'),
      h('div.wf-line', {}, `'${S.name}'`),
      h('div.wf-line.wf-dim', {}, S.text),
      h('div.wf-line.wf-dim', {}, `사용 대가: 당도 +${S.sugar} · 재사용 ${S.cd}초 · G`),
      h('div.wf-line.wf-dim', {}, '[안내] 수령 시 귀하의 숙성이 촉진됩니다. 이 정보는 정확합니다.'),
      h('div.wf-rule'),
      h('div.wf-row', {},
        h('button.wf-btn.main', { onclick: () => { answered = true; this.grant(id); close?.(); } }, '수령'),
        h('button.wf-btn', { onclick: () => { answered = true; this.refuse(level); close?.(); } }, '거절')));
    close = g.ui.openModal(root, { escClose: false, keys: true, onClose: () => { if (!answered && !g._quitting) this.refuse(level); } });
    return true;
  },
  refuse(level) {
    const g = this.game, st = g.state;
    const id = OFFER_BY_LEVEL[level];
    if (!id || st.skills.offered[level]) return false;
    st.skills.offered[level] = 'refused';
    st.sys.refusals = (st.sys.refusals || 0) + 1;
    st.sys.skillRefusals = (st.sys.skillRefusals || 0) + 1;
    sysLine(g, ['[안내] 하사를 보류하였습니다.', `[통지] 하사 거부 ${st.sys.skillRefusals}회째.`, '[수확] 거절해도 이미 익었다.']);
    g.events.emit('maleum:refuse', { id, level, total: st.sys.refusals });
    g.events.emit('refusal', { kind: 'skill', total: st.sys.refusals });
    return true;
  },
  /** 아직 묻지 않은 하사 단계를 지금 묻는다(불씨터 메뉴에서 놓친 경우). */
  pendingOffer() { const st = this.game.state; for (const L of SKILL_OFFER_LEVELS) if (st.ripen >= L && !st.skills.offered[L] && !st.skills.maleum.includes(OFFER_BY_LEVEL[L])) return L; return null; },

  // ---------------------------------------------------------------- 사용
  _cdOf(id) { return MALEUM_SKILLS[id].cd * (this.game.sys.stats?.derived?.maleumCdMul ?? 1); },
  _recoil() { const w = this.game.sys.stats?.derived?.wil ?? 10; return Math.max(0.5, 1 - 0.02 * (w - 10)); },
  use() {
    const g = this.game, st = g.state, p = g.player;
    const id = st.skills.maleumEquip;
    if (!id || !p) return false;
    if (st.flags['husk.job']) { sysLine(g, ['[안내] 사용 권한이 없습니다.', '[통지] 권한 없음.', '[수확] 껍질은 쓸 수 없다.']); return false; }
    if ((this.cd[id] || 0) > 0 || p.state === 'dead' || p.state === 'locked') return false;
    let ok = false;
    switch (id) {
      case 'harvest': ok = LOCKS.has(p.state) && !this._cast && this._startHarvest(); break;
      case 'eye': this.activeT.eye = MALEUM_SKILLS.eye.dur; ok = true; sfx(g, 'maleumChime', { stage: st.sys.stage }); break;
      case 'dodge': this.activeT.dodge = MALEUM_SKILLS.dodge.dur; ok = true; sfx(g, 'maleumChime', { stage: st.sys.stage }); break;
      case 'ripen':
        if (this.activeT.ripen > 0) return false;
        this.activeT.ripen = MALEUM_SKILLS.ripen.dur; ok = true; edgeFx('violet', true); sfx(g, 'stampThud');
        fx.emit(p.pos.x, p.pos.y + 1, p.pos.z, 24, COLORS.violet, { speed: 1.6, up: 1, life: 0.7, size: 0.14, grav: 0.6 });
        break;
    }
    if (!ok) return false;
    const S = MALEUM_SKILLS[id];
    this.cd[id] = this._cdOf(id);
    st.skills.uses[id] = (st.skills.uses[id] || 0) + 1;
    g.sys.stats?.addSugar?.(S.sugar, 'maleumSkill');
    g.sys.stats?.addMastery?.('m:' + id);
    g.events.emit('maleum:skill', { id, pos: p.pos.clone() });
    return true;
  },
  /** 강제 숙성 중 공격력 배율(items.weaponAP가 곱한다) */
  apMul() { return this.activeT.ripen > 0 ? 1 + MALEUM_SKILLS.ripen.ap : 1; },
  /** 선별의 눈: 약점 배율. combat이 직접 곱하면 combat.usesSkillMods = true로 두면 이벤트 보정은 꺼진다. */
  outgoingMul() { return this.activeT.eye > 0 ? MALEUM_SKILLS.eye.mul : 1; },

  // 수확 베기 --------------------------------------------------------
  _startHarvest() {
    const g = this.game, p = g.player;
    const t = p.lockTarget;
    if (t && t.alive !== false) p.yaw = Math.atan2(t.pos.x - p.pos.x, t.pos.z - p.pos.z);
    p.vel.x = 0; p.vel.z = 0;
    p.attack = null; p.weaponSeg.active = false;
    this._cast = { t: 0.14, yaw: p.yaw };
    sfx(g, 'swingHeavy', { pitch: 0.8 });
    return true;
  },
  _releaseHarvest() {
    const g = this.game, p = g.player, S = MALEUM_SKILLS.harvest, E = g.sys.enemies;
    const yaw = this._cast.yaw;
    this._cast = null;
    const fxX = Math.sin(yaw), fzZ = Math.cos(yaw);
    // 연출: 호
    const arc = this._arc;
    arc.position.set(p.pos.x, p.pos.y + 0.9, p.pos.z);
    arc.rotation.set(0, yaw, 0);
    arc.material.opacity = 0.55; arc.visible = true; this._arcT = 0.28;
    const ap = g.sys.items?.weaponAP?.() ?? 26;
    const dmg = g.sys.stats?.skillDamage?.(ap * S.mul, 'm:harvest') ?? ap * S.mul;
    const list = E?.nearby?.(p.pos, S.range + 1.5) || [];
    let hits = 0, kills = 0;
    const half = S.arc / 2 * D2R;
    for (const e of list) {
      if (!e || e.alive === false || !e.pos) continue;
      const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, dist = Math.hypot(dx, dz);
      if (dist > S.range + (e.radius || 0.5)) continue;
      const cos = dist > 1e-3 ? (dx * fxX + dz * fzZ) / dist : 1;
      if (Math.acos(Math.max(-1, Math.min(1, cos))) > half) continue;
      const dir = new THREE.Vector3(dx, 0, dz).normalize();
      const r = E.applyHit?.(e, { dmg, poiseDmg: 30, kind: 'skill', dir, back: false, source: 'maleum', bossReduced: false });
      g.events.emit('skill:hit', { src: p, dst: e, dmg, skill: 'harvest' });
      hits++;
      if (r?.killed || e.alive === false) kills++;
      fx.emit(e.pos.x, e.pos.y + 1.1, e.pos.z, 10, COLORS.salt, { speed: 2.6, up: 0.8, life: 0.45, size: 0.1, grav: -5, dx: fxX * 2, dz: fzZ * 2 });
      fx.emit(e.pos.x, e.pos.y + 1.0, e.pos.z, 8, COLORS.sap, { speed: 2, up: 0.5, life: 0.5, size: 0.14, grav: -8 });
    }
    if (kills) { p.heal(p.hpMax * S.absorb * kills); fx.emit(p.pos.x, p.pos.y + 1.2, p.pos.z, 10 * kills, COLORS.maleum, { speed: 0.8, up: 1.2, life: 0.6, size: 0.1, grav: 1 }); }
    if (hits) { g.hitstop?.(90); g.rig?.shake?.(0.12, 0.18); }
  },

  // 강제 회피 --------------------------------------------------------
  _onWindup(ev) {
    if (this.activeT.dodge <= 0 || !ev?.enemy) return;
    const p = this.game.player, e = ev.enemy;
    if (!e.pos || e.pos.distanceTo(p.pos) > 7) return;
    const dur = ev.duration ?? ev.attack?.windup ?? 0.5;
    this._dodgeQ.push({ t: Math.max(0.02, dur - 0.1), enemy: e });
  },
  _forceDodge(e) {
    const g = this.game, p = g.player;
    if (!p || p.state === 'dead' || (p.state === 'locked' && p.lockReason !== 'maleumDodge') || this._forced) return;
    let dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z;
    const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    // 공격 방향의 옆으로 비껴 나간다(몸이 스스로 고른 방향)
    const side = Math.random() < 0.5 ? 1 : -1;
    const sx = dx * 0.55 + -dz * side * 0.85, sz = dz * 0.55 + dx * side * 0.85;
    const n = Math.hypot(sx, sz) || 1;
    const lose = MALEUM_SKILLS.dodge.lose * this._recoil();
    this._forced = { t: 0, dur: lose, dx: sx / n, dz: sz / n, dist: 2.8, moved: 0, slide: 0.3 };
    p.attack = null; p.weaponSeg.active = false; p.dodge = null;
    p.lock('maleumDodge');
    p.iframe = Math.max(p.iframe, lose + 0.05);
    p.yaw = Math.atan2(-dx, -dz);
    fx.emit(p.pos.x, p.pos.y + 1, p.pos.z, 14, COLORS.maleum, { speed: 1.2, up: 0.4, life: 0.4, size: 0.1, grav: 0 });
    sfx(g, 'dodgeCloth');
    g.events.emit('player:dodge', { back: false, forced: true, dir: new THREE.Vector3(this._forced.dx, 0, this._forced.dz) });
    g.events.emit('maleum:forcedDodge', { enemy: e });
  },

  // 선별의 눈: 이벤트 보정 -------------------------------------------
  _onModify(ctx) {
    this._modSeen = true;
    if (!ctx || ctx.incoming || this.activeT.eye <= 0) return;
    const p = this.game.player;
    if (!(ctx.src === p || ctx.src === 'player' || ctx.src?.isWalker)) return;
    ctx.mul = (ctx.mul ?? 1) * MALEUM_SKILLS.eye.mul;
    ctx.weak = true;
    const ep = ctx.dst?.pos;
    if (ep) fx.emit(ep.x, ep.y + (ctx.dst.height || 1.6) * 0.7, ep.z, 6, COLORS.violet, { speed: 1.4, up: 0.4, life: 0.35, size: 0.1, grav: 0 });
  },
  _onHit(h) {
    if (this.activeT.eye <= 0 || !h || !h.dst) return;
    const g = this.game;
    if (this._modSeen || g.sys.combat?.usesSkillMods) return;
    const p = g.player;
    if (!(h.src === p || h.src === 'player' || h.src?.isWalker)) return;
    if (h.kind === 'weak' || h.kind === 'burn' || !(h.dmg > 0) || h.dst.alive === false) return;
    const bonus = h.dmg * (MALEUM_SKILLS.eye.mul - 1);
    g.sys.enemies?.applyHit?.(h.dst, { dmg: bonus, poiseDmg: 0, kind: 'weak', dir: new THREE.Vector3(), source: 'maleum', dot: true, bossReduced: true });
    const ep = h.dst.pos;
    if (ep) fx.emit(ep.x, ep.y + (h.dst.height || 1.6) * 0.7, ep.z, 6, COLORS.violet, { speed: 1.4, up: 0.4, life: 0.35, size: 0.1, grav: 0 });
  },

  _stopAll(keepCd = true) {
    this.activeT.eye = 0; this.activeT.dodge = 0;
    if (this.activeT.ripen > 0) edgeFx('violet', false);
    this.activeT.ripen = 0;
    this._dodgeQ.length = 0; this._cast = null;
    if (this._forced) { this._forced = null; const p = this.game.player; if (p?.lockReason === 'maleumDodge') p.unlock(); }
    if (!keepCd) this.cd = {};
    if (this._marks) { this._marks.count = 0; this._marks.visible = false; }
  },

  // ---------------------------------------------------------------- 갱신
  update(dt, game) {
    const st = game.state, p = game.player;
    if (!st?.skills || !p) return;
    if (game.mode === 'play' && !game.ui.modalOpen && game.input.enabled !== false && game.input.pressed('skillM')) this.use();
    for (const id in this.cd) if (this.cd[id] > 0) this.cd[id] = Math.max(0, this.cd[id] - dt);
    // 수확 베기 시전
    if (this._cast) {
      this._cast.t -= dt;
      if (p.state === 'dead' || p.state === 'locked' || p.state === 'hitstun' || p.state === 'knockdown') this._cast = null;
      else { p.yaw = this._cast.yaw; p.vel.x *= 0.5; p.vel.z *= 0.5; if (this._cast.t <= 0) this._releaseHarvest(); }
    }
    if (this._arcT > 0) {
      this._arcT -= dt;
      this._arc.material.opacity = Math.max(0, this._arcT / 0.28) * 0.55;
      this._arc.scale.setScalar(1 + (0.28 - Math.max(0, this._arcT)) * 0.6);
      if (this._arcT <= 0) this._arc.visible = false;
    }
    // 선별의 눈
    if (this.activeT.eye > 0) {
      this.activeT.eye -= dt;
      this._updateMarks(game);
      if (this.activeT.eye <= 0) { this.activeT.eye = 0; this._marks.count = 0; this._marks.visible = false; }
    }
    // 강제 회피
    if (this.activeT.dodge > 0) this.activeT.dodge = Math.max(0, this.activeT.dodge - dt);
    for (let i = this._dodgeQ.length - 1; i >= 0; i--) {
      const q = this._dodgeQ[i];
      q.t -= dt;
      if (q.t <= 0) { this._dodgeQ.splice(i, 1); if (q.enemy && q.enemy.alive !== false) this._forceDodge(q.enemy); }
    }
    if (this.activeT.dodge <= 0 && !this._forced) this._dodgeQ.length = 0;
    // 강제 숙성
    if (this.activeT.ripen > 0) {
      this.activeT.ripen -= dt;
      if (Math.random() < dt * 6) fx.emit(p.pos.x, p.pos.y + 0.8 + Math.random(), p.pos.z, 1, COLORS.violet, { speed: 0.3, up: 0.6, life: 0.5, size: 0.08, grav: 0.4, spread: 0.6 });
      if (this.activeT.ripen <= 0) this._endRipen(game);
    }
  },

  _endRipen(game) {
    const p = game.player, S = MALEUM_SKILLS.ripen;
    this.activeT.ripen = 0;
    edgeFx('violet', false);
    if (!p || p.state === 'dead') return;
    p.stamina = 0;
    p.staminaDelay = Math.max(p.staminaDelay || 0, 0.6);
    if (['idle', 'move', 'guard', 'attack', 'dodge', 'flask'].includes(p.state)) {
      p.attack = null; p.weaponSeg.active = false; p.dodge = null;
      p.stunT = S.stun * this._recoil();
      p.setState('hitstun');
    }
    game.events.emit('maleum:ripenEnd', {});
    whisper(game, '…숨 쉬어. 그건 네 힘이 아니야.', 2.6);
  },

  _updateMarks(game) {
    const E = game.sys.enemies, p = game.player, M = this._marks;
    const list = E?.hittables?.() || [];
    let n = 0;
    const t = game.time;
    for (const e of list) {
      if (n >= 8) break;
      if (!e || e.alive === false || !e.pos) continue;
      if (e.pos.distanceToSquared(p.pos) > 24 * 24) continue;
      _tmp.set(e.pos.x, e.pos.y + (e.height || 1.7) + 0.45 + Math.sin(t * 3 + n) * 0.06, e.pos.z);
      _q.setFromAxisAngle(_s.set(0, 1, 0), t * 2 + n);
      _s.set(1, 1, 1);
      _m4.compose(_tmp, _q, _s);
      M.setMatrixAt(n++, _m4);
    }
    M.count = n;
    M.visible = n > 0;
    M.instanceMatrix.needsUpdate = true;
  },

  /** 고정 스텝: 강제 회피 이동과 조작권 반환 */
  fixed(dt, game) {
    const F = this._forced;
    if (!F) return;
    const p = game.player;
    F.t += dt;
    if (F.t <= F.slide && p.lockReason === 'maleumDodge') {
      const step = (F.dist / F.slide) * dt * 1.4 * Math.max(0, 1 - F.t / F.slide);
      const nx = p.pos.x + F.dx * step, nz = p.pos.z + F.dz * step;
      const g = game.physics.groundAt(nx, nz, p.pos.y + 0.6, 0.6);
      if (Math.abs(g.y - p.pos.y) < 0.6) { p.pos.x = nx; p.pos.z = nz; p.pos.y = g.y; game.physics.resolve?.(p.pos, 0.4, 1.7, 0.45); }
    }
    if (F.t >= F.dur) {
      this._forced = null;
      if (p.lockReason === 'maleumDodge') p.unlock();
    }
  },

  // ---------------------------------------------------------------- HUD
  hudData() {
    const st = this.game.state, H = this._hud;
    const id = st.skills?.maleumEquip || null, S = id ? MALEUM_SKILLS[id] : null;
    H.id = id; H.name = S?.name || ''; H.cdMax = S ? this._cdOf(id) : 0; H.cd = id ? (this.cd[id] || 0) : 0;
    H.active = id && id !== 'harvest' ? this.activeT[id] || 0 : 0; H.activeMax = S?.dur || 0;
    H.locked = !!st.flags?.['husk.job']; H.ready = !!id && H.cd <= 0 && !H.locked; H.sugar = S?.sugar || 0;
    return H;
  },
};
