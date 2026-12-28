// 전투 HUD (GDD §23, §5.1, §5.5). 이름은 'hud' 그대로이고 전작 호환 API를 유지한다:
//   setQuest(title, text), setMarker(id, {x, z, icon, color, label}) / setMarker(id, null), markers(Map), bottomRight2(DOM)
// 전리품 알림: loot({tier:'common'|'rare'|'epic'|'legend', tag, text, sub, big, quiet}) — 오른쪽 가운데에 등급 색으로 쌓인다.
// 새 API: setBoss(name, hp, max, extra?) / setBoss(null), setCracked(bool), flash(kind)
// 버프 줄(좌상단, 당도 아래): items.buffs() + stats.buffs() — 이름 + 남은 시간 막대 / 쌓인 점. 무기 기술 재사용 대기(좌하단 고리, player.skillCd / skillCdMax).
// 한 줄 신호: cue(text, {pos, tone, sec}) — 나침반 아래 가운데. 'enemy:call'(지원을 부른다) · 'director:ambush' / 'director:reinforce'(적이 더 온다)에 방향을 붙여 띄운다.
// 좌상단: 이름·체력(마름 표시값, 진짜 값 실선 옵션)·기력·당도(보라). 좌하단: 무기·계약 Q/R·마름 G·병·퀵아이템.
// 우하단: 등불 기름. 하단 중앙: 보스. 상단: 나침반 띠. 비네트 0.35 상시, 실제 체력 30% 미만 붉은 결.
import * as THREE from 'three';
import { h } from './ui.js';
import { burnedName } from '../data/maleum.js';
import { plain } from '../data/strings.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const RING_R = 21, RING_C = 2 * Math.PI * RING_R;
const WEAPON_ICON = {
  pipe: '<path d="M10 40 L38 8" stroke="#b9b3a8" stroke-width="5" stroke-linecap="round"/><path d="M33 7 L40 14" stroke="#7d776d" stroke-width="7" stroke-linecap="round"/>',
  sickle: '<path d="M14 42 L24 22" stroke="#8a7458" stroke-width="4" stroke-linecap="round"/><path d="M24 22 C 20 8, 34 4, 42 12 C 34 10, 28 14, 26 22 Z" fill="#b9b3a8"/>',
  harpoon: '<path d="M8 44 L40 8" stroke="#8a7458" stroke-width="3.5" stroke-linecap="round"/><path d="M40 8 L33 10 L38 15 Z M36 12 L44 6" stroke="#c9c3b8" stroke-width="2.5" fill="#c9c3b8"/>',
  axe: '<path d="M14 44 L32 12" stroke="#8a7458" stroke-width="4.5" stroke-linecap="round"/><path d="M28 8 C 40 6, 46 16, 40 24 L 30 16 Z" fill="#a7a197"/>',
  // 엇갈린 짧은 칼 두 자루
  daggers: '<path d="M11 41 L17 34 M37 41 L31 34" stroke="#8a7458" stroke-width="4.5" stroke-linecap="round"/><path d="M12 31 L21 37 M36 31 L27 37" stroke="#7d776d" stroke-width="3" stroke-linecap="round"/><path d="M15 34 L36 6 L20 38 Z" fill="#b9b3a8"/><path d="M33 34 L12 6 L28 38 Z" fill="#c9c3b8"/>',
  // 넓고 긴 날, 짧은 자루
  greatsword: '<path d="M7 43 L14 35" stroke="#8a7458" stroke-width="5" stroke-linecap="round"/><path d="M9 29 L20 40" stroke="#7d776d" stroke-width="4" stroke-linecap="round"/><path d="M12 32 L34 8 L43 5 L40 14 L17 37 Z" fill="#b9b3a8"/><path d="M17 33 L38 10" stroke="#7d776d" stroke-width="1.6"/>',
  // 쇠자루 끝에 단 등불 틀
  mace: '<path d="M8 43 L26 24" stroke="#8a7458" stroke-width="4.5" stroke-linecap="round"/><path d="M22 20 L30 28" stroke="#7d776d" stroke-width="4" stroke-linecap="round"/><path d="M26 17 L33 7 L42 9 L43 18 L33 25 Z" fill="#a7a197"/><path d="M31 18 L36 11 M34 21 L40 14" stroke="#5f5a52" stroke-width="2"/>',
  // 가는 자루, 잎사귀 모양 날(작살의 미늘은 없다)
  spear: '<path d="M6 44 L31 16" stroke="#8a7458" stroke-width="3.5" stroke-linecap="round"/><path d="M27 14 L34 21" stroke="#7d776d" stroke-width="3" stroke-linecap="round"/><path d="M29 19 L31 9 L43 4 L39 16 Z" fill="#c9c3b8"/>',
  // 짧은 손잡이에서 휘어 나간 사슬, 끝의 추
  chain: '<path d="M8 42 L16 33" stroke="#8a7458" stroke-width="5" stroke-linecap="round"/><path d="M17 32 C 32 34, 38 28, 30 21 C 23 15, 28 8, 37 9" stroke="#b9b3a8" stroke-width="4.5" fill="none" stroke-linecap="round" stroke-dasharray="3.2 6"/><path d="M17 32 C 32 34, 38 28, 30 21 C 23 15, 28 8, 37 9" stroke="#7d776d" stroke-width="1.4" fill="none"/><circle cx="40" cy="10" r="4.5" fill="#a7a197"/>',
};
export const WEAPON_ICONS = Object.keys(WEAPON_ICON);
const WEAPON_NAME = { pipe: '쇠파이프', sickle: '굽은 낫', harpoon: '장대작살', axe: '장작패기 도끼', daggers: '쌍단검', greatsword: '대검', mace: '철퇴', spear: '창', chain: '채찍사슬' };
/** 나침반과 지도에서 제 모양을 갖는 표식: 들판의 사건은 떨어뜨린 경험치(✦)와 색만 달라 헷갈렸다. */
export const MARK_ICON = { worldEvent: '❖' };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function ring(label, key) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 50 50');
  svg.innerHTML = `<circle cx="25" cy="25" r="${RING_R}" class="rg-bg"/><circle cx="25" cy="25" r="${RING_R}" class="rg-fg" stroke-dasharray="${RING_C}" stroke-dashoffset="0" transform="rotate(-90 25 25)"/>`;
  const el = h('div.hud-skill', {}, svg, h('div.sk-nm', {}, label), h('div.sk-key', {}, key));
  return { el, fg: svg.querySelector('.rg-fg'), nm: el.querySelector('.sk-nm'), key: el.querySelector('.sk-key'), last: -1, lastName: null };
}

/** 쿨다운 값 하나를 0(사용 가능)..1(막 사용) 비율로 정규화. 여러 모양을 받는다. */
export function cdFrac(v) {
  if (v == null) return 0;
  if (typeof v === 'number') return clamp(v, 0, 1);
  const left = v.remain ?? v.left ?? v.t ?? v.cd ?? 0;
  const max = v.max ?? v.total ?? v.duration ?? v.cdMax ?? 0;
  if (v.frac != null) return clamp(v.frac, 0, 1);
  return max > 0 ? clamp(left / max, 0, 1) : 0;
}

export const hudSystem = {
  name: 'hud',
  markers: new Map(),
  _boss: null,
  _cracked: false,
  _dmg: [],
  init(game) {
    this.game = game;
    const root = h('div.hud');
    this.root = root;
    this.vignette = h('div.hud-vignette');
    this.hurtEdge = h('div.hud-hurt');
    this.flashEl = h('div.hud-flash');

    // ---- 좌상단
    this.nameEl = h('div.hud-name');
    this.hpTrue = h('i.true');
    this.hpFill = h('i.fill'); this.hpLag = h('i.lag');
    this.hpBar = h('div.hud-bar.hp', {}, this.hpLag, this.hpFill, this.hpTrue);
    this.hpNum = h('span.hud-num');
    this.stFill = h('i.fill');
    this.stBar = h('div.hud-bar.st', {}, this.stFill);
    this.sgFill = h('i.fill');
    this.sgBar = h('div.hud-bar.sg', {}, this.sgFill, h('i.mk', { style: { left: '30%' } }), h('i.mk', { style: { left: '50%' } }), h('i.mk', { style: { left: '75%' } }), h('i.mk', { style: { left: '90%' } }));
    this.sgNum = h('span.hud-num.sg');
    this.buffEl = h('div.hud-buffs');
    this._buffs = new Map(); // id → {el, nm, bar, pips, sig}
    this._buffT = 0;
    this.tl = h('div.hud-tl', {}, this.nameEl,
      h('div.hud-row', {}, this.hpBar, this.hpNum),
      h('div.hud-row', {}, this.stBar),
      h('div.hud-row.sugar', {}, h('span.lbl', {}, '당도'), this.sgBar, this.sgNum),
      this.buffEl);

    // ---- 좌하단
    this.weaponIc = h('div.hud-weapon');
    this.weaponNm = h('div.hud-weapon-nm');
    this.sk = [ring('', 'Q'), ring('', 'R'), ring('', 'G')];
    this.sk[2].el.classList.add('maleum');
    // 무기 기술 재사용 대기(player.skillCd / skillCdMax가 있을 때만 보인다)
    this.wsk = ring('기술', 'Z');
    this.wsk.el.classList.add('weapon');
    this.wsk.el.style.display = 'none';
    this.flaskEl = h('div.hud-flask', {}, h('span.ic'), h('span.n'));
    this.quickKey = h('span.key', {}, 'V');
    this.quickEl = h('div.hud-quick', {}, h('span.nm'), h('span.n'), this.quickKey);
    this.bl = h('div.hud-bl2', {},
      h('div.hud-wslot', {}, this.weaponIc, this.weaponNm),
      h('div.hud-skills', {}, this.wsk.el, this.sk[0].el, this.sk[1].el, this.sk[2].el),
      h('div.hud-items', {}, this.flaskEl, this.quickEl));

    // ---- 우하단 등불
    this.oilFill = h('i.fill');
    this.oilKey = h('span.key', {}, 'L');
    // 키 칩은 지금 묶인 키를 보여 준다(설정에서 바꾸면 따라간다)
    this.keyChips = { skill1: this.sk[0].key, skill2: this.sk[1].key, skillM: this.sk[2].key, weaponSkill: this.wsk.key, useItem: this.quickKey, lantern: this.oilKey };
    this._keyT = 0;
    this.oilEl = h('div.hud-oil', {}, h('div.lbl', {}, h('span.flame'), '등불', this.oilKey), h('div.hud-bar.oil', {}, this.oilFill));
    this.bottomRight2 = h('div.hud-br2');

    // ---- 보스
    this.bossNameT = h('span.n'); this.bossLabel = h('span.lb');
    this.bossName = h('div.nm', {}, this.bossNameT, this.bossLabel); this.bossSub = h('div.sub');
    this.bossFill = h('i.fill'); this.bossLag = h('i.lag');
    this.bossPoise = h('i.fill');
    this.bossPoiseBar = h('div.hud-bar.bpoise', {}, this.bossPoise);
    this.bossSub2Name = h('div.nm2'); this.bossSub2Fill = h('i.fill');
    this.bossSub2 = h('div.hud-boss-sub', {}, this.bossSub2Name, h('div.hud-bar.boss2', {}, this.bossSub2Fill));
    this.bossEl = h('div.hud-boss', {}, this.bossName, h('div.hud-bar.boss', {}, this.bossLag, this.bossFill), this.bossPoiseBar, this.bossSub, this.bossSub2);

    // ---- 나침반 / 의뢰 / 락온
    this.questEl = h('div.hud-quest');
    this.quotaEl = h('div.hud-quota');
    // 나침반: 위 줄은 방위와 표식, 아래 줄은 가운데에 걸린 표식의 이름과 거리
    this.navNote = h('div.note');
    this.compass = h('div.hud-compass', {}, h('div.strip'), h('div.center'), this.navNote);
    this.strip = this.compass.querySelector('.strip');
    this._navEls = new Map(); // 지도 쪽 표식(직접 찍은 표식 · 쉼터 · 근처의 '?') id → {el, tf, op}
    this._navList = null; this._noteT = 0;
    this.reticle = h('div.hud-lock', {}, h('i'), h('i'), h('i'), h('i'));
    this.dmgLayer = h('div.hud-dmg');
    this.lootEl = h('div.hud-loot');
    this._loot = [];
    // 한 줄 신호(나침반 아래): 화살표 + 글
    this.cueArrow = h('span.ar', {}, '▲');
    this.cueText = h('span.tx');
    this.cueEl = h('div.hud-cue', {}, this.cueArrow, this.cueText);
    this._cue = { t: 0, pos: null, last: {} };
    for (let i = 0; i < 12; i++) { const el = h('div.dn'); this.dmgLayer.appendChild(el); this._dmg.push({ el, t: 99, pos: new THREE.Vector3(), v: 0 }); }

    root.append(this.vignette, this.hurtEdge, this.flashEl, this.compass, h('div.hud-tr', {}, this.questEl, this.quotaEl), this.tl, this.bl, this.oilEl, this.bottomRight2, this.bossEl, this.reticle, this.dmgLayer, this.lootEl, this.cueEl);
    game.ui.hudLayer.appendChild(root);

    const dirs = [['북', 0], ['북동', 45], ['동', 90], ['남동', 135], ['남', 180], ['남서', 225], ['서', 270], ['북서', 315]];
    this.ticks = dirs.map(([t, deg]) => { const el = h('div.tick' + (deg % 90 ? '.minor' : ''), {}, t); this.strip.appendChild(el); return { el, deg }; });
    this.markerEls = new Map();
    this._v = new THREE.Vector3();
    this._c = {};

    game.events.on('combat:hit', (p) => this._damageNumber(p));
    game.events.on('player:flaskEmpty', () => this.flash('empty'));
    game.events.on('boss:dead', () => setTimeout(() => this.setBoss(null), 2400));
    // 적의 움직임을 한 줄로 알린다(같은 신호는 4초에 한 번)
    game.events.on('enemy:call', (p) => this.cue('지원을 부른다', { pos: p?.pos || p?.enemy?.pos, key: 'call', tone: 'warn' }));
    game.events.on('director:ambush', (p) => this.cue('적이 더 온다', { pos: p?.pos, key: 'more', tone: 'warn' }));
    game.events.on('director:reinforce', (p) => this.cue('적이 더 온다', { pos: p?.pos, key: 'more', tone: 'warn' }));
    // 지역 이름 띠의 주인은 collect 하나다(처음이면 '발견: ○○', 아니면 이름만). 여기서는 다른 띠를 고쳐 쓰지 않는다.
  },
  /** 지도 쪽 표식 목록이 바뀌면 나침반의 DOM을 맞춘다(0.5초에 한 번쯤). */
  _syncNav(list) {
    const M = this._navEls, seen = new Set();
    for (const m of list) {
      seen.add(m.id);
      let r = M.get(m.id);
      if (!r) { r = { el: h('div.mark.nav'), tf: '', op: '', sig: '' }; this.strip.appendChild(r.el); M.set(m.id, r); }
      const sig = `${m.icon}|${m.color}|${m.cls}`;
      if (r.sig !== sig) { r.sig = sig; r.el.textContent = m.icon; r.el.style.color = m.color || ''; r.el.className = 'mark nav ' + (m.cls || ''); }
    }
    for (const [id, r] of M) if (!seen.has(id)) { r.el.remove(); M.delete(id); }
  },
  onNewGame() { this.setBoss(null); this.setCracked(false); this._clearLoot(); this._clearCue(); },
  onLoad() { this.setBoss(null); this.setCracked(false); this._clearLoot(); this._clearCue(); },

  // ------------------------------------------------------------------ compat API
  setQuest(title, text) {
    if (!title && !text) { this.questEl.innerHTML = ''; return; }
    // 이야기 시스템은 text에 작은 HTML(보조 줄)을 넣는다(전작 호환)
    this.questEl.innerHTML = '';
    const tx = h('div'); tx.innerHTML = text || '';
    // '다음: …' 줄: 토막 사이의 가운뎃점은 CSS가 그린다. 줄이 바뀌는 자리의 점은 보이지 않는다(줄 끝이나 줄 앞에 점만 남지 않는다).
    const nx = tx.querySelector?.('.ow-next');
    if (nx && nx.children.length) { nx.classList.add('parts'); nx.replaceChildren(h('span', {}, nx.firstChild.textContent.replace(/ · $/, '')), ...nx.children); }
    this.questEl.append(h('div.qt', {}, title || ''), tx);
  },
  /** 필수 할당 한 줄(daily). null이면 숨긴다. */
  setQuota(line) {
    if (this._quotaLine === line) return;
    this._quotaLine = line;
    this.quotaEl.textContent = line ? `[안내] ${line}` : '';
  },
  /** marker: {x, z, icon, color?, label?} ; null로 지운다. 밝은 색은 다크 톤으로 눌러 쓴다. */
  setMarker(id, m) {
    if (!m) {
      this.markers.delete(id);
      const el = this.markerEls.get(id); if (el) { el.remove(); this.markerEls.delete(id); }
      return;
    }
    if (MARK_ICON[id]) m = { ...m, icon: MARK_ICON[id] };
    this.markers.set(id, m);
    if (!this.markerEls.has(id)) { const el = h('div.mark'); this.strip.appendChild(el); this.markerEls.set(id, el); }
    const el = this.markerEls.get(id);
    el.textContent = m.icon || '◆';
    el.style.color = m.color ? `color-mix(in srgb, ${m.color} 55%, #8c8578)` : '';
    el.title = m.label || '';
  },
  /**
   * 보스 체력바. extra: 문자열(부제) 또는
   * {phase, label, mode:'harvest'(보라 바, hp=진행도 0..max, '수확 진행률'), poise, poiseMax, broken, sub:{name,hp,max} | 문자열}
   * 구형 {harvest:true}는 남은 체력을 거꾸로(1−비율) 진행률로 보여 준다.
   */
  setBoss(name, hp, max, extra) {
    if (!name) { this._boss = null; this.bossEl.classList.remove('on', 'harvest', 'broken'); return; }
    const ex = typeof extra === 'string' ? { sub: extra } : (extra || {});
    const first = !this._boss || this._boss.name !== name;
    const progress = ex.mode === 'harvest';
    const invert = !progress && ex.harvest === true;
    const purple = progress || invert;
    this._boss = { name, hp: hp ?? 1, max: max || 1, ...ex, _shown: null, _invert: invert };
    this.bossEl.classList.add('on');
    this.bossEl.classList.toggle('harvest', purple);
    this.bossEl.classList.toggle('broken', !!ex.broken);
    if (this.bossNameT.textContent !== name) this.bossNameT.textContent = name;
    const lbl = purple ? (ex.label || '수확 진행률') : (ex.label || '');
    if (this.bossLabel.textContent !== lbl) this.bossLabel.textContent = lbl;
    const frac = clamp(this._boss.hp / this._boss.max, 0, 1);
    const shown = invert ? 1 - frac : frac;
    this._boss._shown = shown;
    this.bossFill.style.width = `${shown * 100}%`;
    if (first) this.bossLag.style.width = `${shown * 100}%`;
    // 체간(붕괴 게이지)
    const pm = +ex.poiseMax || 0;
    if (pm > 0 && !purple) {
      this.bossPoiseBar.style.display = '';
      const pf = ex.broken ? 1 : clamp(1 - (+ex.poise || 0) / pm, 0, 1);
      this.bossPoise.style.width = `${pf * 100}%`;
    } else this.bossPoiseBar.style.display = 'none';
    // 부제 한 줄
    const subText = typeof ex.sub === 'string' ? ex.sub : '';
    this.bossSub.textContent = purple ? `${lbl} ${Math.round(shown * 100)}%` : (subText || (ex.phase > 1 && !ex.label ? `${ex.phase}단계` : ''));
    // 두 번째 체력바(함께 싸우는 개체)
    const sub = ex.sub && typeof ex.sub === 'object' ? ex.sub : null;
    this.bossSub2.style.display = sub ? '' : 'none';
    if (sub) {
      if (this.bossSub2Name.textContent !== (sub.name || '')) this.bossSub2Name.textContent = sub.name || '';
      this.bossSub2Fill.style.width = `${clamp((sub.hp ?? 0) / Math.max(1, sub.max || 1), 0, 1) * 100}%`;
    }
  },
  setCracked(on) { this._cracked = !!on; this.root.classList.toggle('cracked', this._cracked); },
  flash(kind = 'hit') { const el = this.flashEl; el.className = 'hud-flash ' + kind; void el.offsetWidth; el.classList.add('on'); },

  // ------------------------------------------------------------------ 전리품 알림(등급 색 한 줄, 최대 6줄)
  /** e: {tier, tag(등급 이름이나 '첫 처치 보상' 같은 꼬리표), text, sub, big(영웅 이상 강조), quiet(작게)} */
  loot(e) {
    if (!e || !this.lootEl) return;
    const tier = ['common', 'rare', 'epic', 'legend'].includes(e.tier) ? e.tier : 'common';
    const el = h('div.ll.t-' + tier + (e.big ? '.big' : '') + (e.quiet ? '.quiet' : ''), {},
      h('span.tg', {}, plain(this.game, e.tag || '')), h('span.tx', {}, plain(this.game, e.text || '')), e.sub ? h('span.sb', {}, plain(this.game, e.sub)) : null);
    this.lootEl.appendChild(el);
    this._loot.push({ el, t: e.quiet ? 2.6 : tier === 'legend' ? 8 : tier === 'epic' ? 6.5 : e.sub ? 5 : 3.6 });
    while (this._loot.length > 6) this._loot.shift().el.remove();
  },
  _clearLoot() { for (const l of this._loot || []) l.el.remove(); if (this._loot) this._loot.length = 0; },
  _tickLoot(dt) {
    const L = this._loot;
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i];
      l.t -= dt;
      if (l.t <= 0) { l.el.remove(); L.splice(i, 1); } else if (l.t < 0.5 && !l.out) { l.out = true; l.el.classList.add('out'); }
    }
  },

  // ------------------------------------------------------------------ 한 줄 신호(방향 화살표 + 글)
  /** o: {pos(월드 좌표: 그쪽을 가리키는 화살표와 방향 말이 붙는다), tone:'warn'|'', sec(기본 3.2), key(같은 key는 4초에 한 번)} */
  cue(text, o = {}) {
    if (!text || !this.cueEl) return;
    const C = this._cue, now = this.game?.time ?? 0, key = o.key || text;
    if (C.last[key] != null && now - C.last[key] < 4 && now >= C.last[key]) return;
    C.last[key] = now;
    C.t = o.sec || 3.2; C.pos = o.pos && Number.isFinite(+o.pos.x) && Number.isFinite(+o.pos.z) ? { x: +o.pos.x, z: +o.pos.z } : null;
    C.text = plain(this.game, text); C.shown = null; // 자유 탐험: 다른 알림과 같은 말로
    this.cueEl.className = 'hud-cue on' + (o.tone === 'warn' ? ' warn' : '') + (C.pos ? '' : ' nodir');
    C.dx = 0; C.y = null; C.placeT = 0;
    this._tickCue(0);
  },
  /**
   * 한 줄 신호의 자리: 다른 글(경험치·은화 줄, 목표 칸, 버프, 알림, 전리품, 지역 이름, 첫 조작 안내)을 덮으면 그 아래로 내린다. 글자 크기와 창 크기에 따라 자리가 달라 실제로 재서 정한다.
   * 주인공이 선 가운데(위에서 45 %)까지는 내려가지 않는다. 자리가 모자라면 목표 칸의 왼쪽으로 비키고, 그래도 모자라면 곧 사라질 지역 이름과 조작 안내 위에 놓고 그쪽을 흐리게 한다(cue-over).
   * 떠 있는 동안에는 위로 올라가지 않는다(C.y: 놓인 높이): 밑의 글이 하나씩 사라질 때마다 위아래로 뛰었다.
   */
  _placeCue() {
    const C = this._cue, el = this.cueEl, root = this.game?.ui?.root;
    if (typeof el.getBoundingClientRect !== 'function' || typeof root?.querySelectorAll !== 'function') return;
    el.style.translate = '';
    const r = el.getBoundingClientRect();
    if (!(r.height > 0)) return;
    const boxes = (sel) => [...root.querySelectorAll(sel)].map((q) => q.getBoundingClientRect()).filter((q) => q.width > 0 && q.height > 0);
    const stay = boxes('.ow-row, .hud-quest, .hud-buffs .bf'), pass = boxes('.toast, .hud-loot .ll'), soft = boxes('#banner.show > div, .ow-hint.on');
    const hits = (q, dx, dy) => r.left + dx < q.right + 4 && r.right + dx > q.left - 4 && r.top + dy < q.bottom + 4 && r.bottom + dy > q.top - 2;
    const low = (globalThis.innerHeight || 720) * 0.45, from = C.y == null ? 0 : Math.max(0, C.y - r.top);
    const below = (others, dx) => { // others를 모두 비킨 가장 위의 자리. 없으면 null
      let dy = from;
      for (let i = 0; i < 12; i++) { const q = others.find((o) => hits(o, dx, dy)); if (!q) return r.bottom + dy <= low ? dy : null; dy = Math.ceil(q.bottom + 8 - r.top); }
      return null;
    };
    const quest = root.querySelector('.hud-quest')?.getBoundingClientRect(), side = quest?.width > 0 ? Math.floor(quest.left - 10 - r.right) : 0, dxs = [C.dx || 0];
    if (side < 0 && r.left + side >= 8 && !dxs.includes(side)) dxs.push(side);
    if (!dxs.includes(0)) dxs.push(0);
    let at = null;
    for (const others of [[...stay, ...pass, ...soft], [...stay, ...pass], stay]) { for (const dx of dxs) { const dy = below(others, dx); if (dy != null) { at = [dx, dy]; break; } } if (at) break; }
    const [dx, dy] = at || [C.dx || 0, from];
    C.dx = dx; C.y = r.top + dy;
    el.style.translate = dx || dy ? `${dx}px ${dy}px` : ''; // margin으로 옮기면 남는 너비가 달라져 줄이 다시 접힌다
    root.classList.toggle('cue-over', soft.some((q) => hits(q, dx, dy)));
  },
  _clearCue() { if (!this.cueEl) return; this._cue.t = 0; this._cue.last = {}; this.cueEl.className = 'hud-cue'; this.game?.ui?.root?.classList?.remove('cue-over'); },
  /** 카메라가 보는 쪽 기준 방향 말: 앞 / 오른쪽 / 뒤 / 왼쪽 (+ 화살표 회전) */
  _tickCue(dt) {
    const C = this._cue;
    if (!(C.t > 0)) return;
    C.t -= dt;
    if (C.t <= 0) { this.cueEl.classList.remove('on'); this.game?.ui?.root?.classList?.remove('cue-over'); return; }
    // the system-line stack ([안내] …) sits in the same slot under the compass: step below it instead of hiding behind it
    // (a line is 16px of padding, border and gap plus about 19px of text, and only the text follows the font size setting)
    const stackN = this.game?.sys?.systemUI?.stackEl?.childElementCount | 0;
    if (C.stackN !== stackN) { C.stackN = stackN; C.placeT = 0; this.cueEl.style.top = stackN ? `calc(${16 + stackN * 16}px + ${38 + stackN * 19}px * var(--tb, 1))` : ''; }
    let word = '';
    if (C.pos && this.game?.player && this.game.camera) {
      const p = this.game.player, dir = this.game.camera.getWorldDirection(this._v);
      const camYaw = Math.atan2(dir.x, -dir.z), to = Math.atan2(C.pos.x - p.pos.x, -(C.pos.z - p.pos.z));
      let d = ((to - camYaw) * 180 / Math.PI + 540) % 360 - 180;
      const q = Math.round(d / 45);
      word = ['앞', '오른쪽 앞', '오른쪽', '오른쪽 뒤', '뒤', '왼쪽 뒤', '왼쪽', '왼쪽 앞'][((q % 8) + 8) % 8];
      const deg = Math.round(d / 5) * 5;
      if (C.deg !== deg) { C.deg = deg; this.cueArrow.style.transform = `rotate(${deg}deg)`; }
    }
    const t = word ? `${C.text} · ${word}` : C.text;
    if (C.shown !== t) { C.shown = t; C.placeT = 0; this.cueText.textContent = t; }
    C.placeT = (C.placeT || 0) - dt;
    if (C.placeT <= 0) { C.placeT = 0.25; this._placeCue(); }
  },

  // ------------------------------------------------------------------ 버프 줄
  /** list: [{id, name, left?, max?, pips?, of?, ready?, charging?, spent?}] — 바뀐 것만 DOM을 고친다 */
  _renderBuffs(list) {
    const M = this._buffs, seen = new Set();
    for (const b of list) {
      if (!b || !b.id) continue;
      seen.add(b.id);
      let r = M.get(b.id);
      if (!r) {
        const nm = h('span.nm'), tm = h('span.tm'), fill = h('i'), bar = h('span.bar', {}, fill), pips = h('span.pips');
        r = { el: h('div.bf', {}, nm, tm, pips, bar), nm, tm, fill, bar, pips, sig: '', w: -1, sec: null };
        M.set(b.id, r); this.buffEl.appendChild(r.el);
      }
      const timed = b.left != null && b.max > 0, hasPips = b.of > 0;
      const sig = `${b.name}|${b.ready ? 1 : 0}|${b.charging ? 1 : 0}|${b.spent ? 1 : 0}|${timed ? 1 : 0}|${hasPips ? `${b.pips}/${b.of}` : ''}`;
      if (r.sig !== sig) {
        r.sig = sig;
        r.nm.textContent = b.name || '';
        r.el.className = 'bf' + (b.ready ? ' ready' : '') + (b.charging ? ' charging' : '') + (b.spent ? ' spent' : '');
        r.bar.style.display = timed ? '' : 'none';
        r.tm.style.display = timed ? '' : 'none';
        r.pips.style.display = hasPips ? '' : 'none';
        if (hasPips) { let t = ''; for (let i = 0; i < b.of; i++) t += i < b.pips ? '<i class="on"></i>' : '<i></i>'; r.pips.innerHTML = t; }
      }
      if (timed) {
        const w = Math.round(clamp(b.left / b.max, 0, 1) * 40), sec = Math.ceil(Math.max(0, b.charging ? b.max - b.left : b.left));
        if (r.w !== w) { r.w = w; r.fill.style.width = `${w * 2.5}%`; }
        if (r.sec !== sec) { r.sec = sec; r.tm.textContent = String(sec); }
      }
    }
    for (const [id, r] of M) if (!seen.has(id)) { r.el.remove(); M.delete(id); }
  },

  // ------------------------------------------------------------------ damage numbers (옵션, 기본 끔)
  _damageNumber(p) {
    if (!this.game.settings.damageNumbers || !p || !p.dmg) return;
    const dst = p.dst;
    const pos = dst?.pos || dst?.position;
    if (!pos || dst === this.game.player) return;
    let slot = this._dmg[0];
    for (const d of this._dmg) if (d.t > slot.t) slot = d;
    slot.t = 0; slot.pos.copy(pos); slot.pos.y += (dst.height || 1.7) * 0.9 + Math.random() * 0.3;
    slot.el.textContent = String(Math.round(p.dmg));
    slot.el.className = 'dn on' + (p.kind === 'execute' ? ' ex' : '');
  },

  /** 키 칩의 글자를 지금 묶인 키에 맞춘다. 묶인 키가 없으면 빈칸 대신 줄 하나. */
  _syncKeys() {
    if (!this.game?.keyLabel) return;
    for (const [action, el] of Object.entries(this.keyChips)) {
      const t = this.game.keyLabel(action), s = !t || t === '없음' ? '–' : t;
      if (el.textContent !== s) el.textContent = s;
    }
  },

  _set(key, v, fn) { if (this._c[key] !== v) { this._c[key] = v; fn(v); } },

  update(dt, game) {
    const st = game.state;
    const show = game.mode === 'play' && game.hudVisible && !this._cracked;
    const hudOff = !!st.sys?.hudOff; // 쭉정이 '창 닫기': 몸의 신호만 남는다
    this.root.classList.toggle('hidden', !show);
    this.root.classList.toggle('closed', hudOff);
    // 자유 탐험: 이야기 전용 표시(당도 막대, 필수 할당 줄)를 가린다
    let open = st.mode === 'open';
    try { const o = game.sys.progress?.isOpenWorld?.(); if (typeof o === 'boolean') open = o; } catch (_) { /* optional */ }
    this._set('open', open, (v) => this.root.classList.toggle('open', v));
    if (this._loot.length && show) this._tickLoot(dt);
    if (show) this._tickCue(dt); else if (this._cue) { this._cue.placeT = 0; this.game.ui?.root?.classList?.remove('cue-over'); } // 가려진 동안에는 다른 글을 흐리게 두지 않는다
    const p = game.player;
    // 몸의 신호(§5.5): 실제 체력 기준. 모드와 무관하게 플레이 중이면 갱신
    const realFrac = p.hpMax > 0 ? p.hp / p.hpMax : 1;
    const low = game.mode === 'play' && realFrac < 0.3 && p.state !== 'dead';
    this._set('low', low ? Math.round((0.3 - realFrac) * 40) : -1, (v) => { this.hurtEdge.classList.toggle('on', v >= 0); this.hurtEdge.style.opacity = v < 0 ? '0' : String(0.35 + v / 24); });
    this._set('desat', game.mode === 'play' && realFrac < 0.15 && p.state !== 'dead', (v) => document.body.classList.toggle('hud-desat', v));
    if (!show) { this.reticle.classList.remove('on'); return; }

    const sui = game.sys.systemUI;
    // ---- 키 칩
    if ((this._keyT -= dt) <= 0 || dt === 0) { this._keyT = 0.5; this._syncKeys(); }
    // ---- 이름
    let name = null;
    try { name = game.sys.stats?.displayName?.(); } catch (_) { name = null; }
    if (!name) { const o = st.origin || {}; name = burnedName(o.nameLetters || Array.from(st.name || ''), o.burnedLetters || []); }
    this._set('name', name, (v) => { this.nameEl.textContent = v; });
    // ---- 체력 (마름 표시값)
    const dh = sui?.displayHp ? sui.displayHp() : { cur: p.hp, max: p.hpMax, real: p.hp, realMax: p.hpMax, lie: false };
    const fr = dh.max > 0 ? clamp(dh.cur / dh.max, 0, 1) : 0;
    this._set('hpw', Math.round(fr * 1000), (v) => { this.hpFill.style.width = `${v / 10}%`; });
    this._lagHp = this._lagHp == null ? fr : (this._lagHp > fr ? Math.max(fr, this._lagHp - dt * 0.35) : fr);
    this._set('hplag', Math.round(this._lagHp * 500), (v) => { this.hpLag.style.width = `${v / 5}%`; });
    this._set('hpn', `${Math.round(dh.cur)} / ${Math.round(dh.max)}`, (v) => { this.hpNum.textContent = v; });
    this._set('hpmaxw', Math.round(clamp(dh.max / 200, 0.45, 1.25) * 100), (v) => { this.hpBar.style.width = `${v * 2.2}px`; });
    const showTrue = !!game.settings.trueHpAssist || !!st.flags?.['trust.yeommak.pulse'] || (st.skills?.native || []).some((x) => /pulse/.test(x));
    const trueFr = dh.realMax > 0 ? clamp(dh.real / dh.max, 0, 1) : 0;
    this._set('true', showTrue ? Math.round(trueFr * 1000) : -1, (v) => { this.hpTrue.style.display = v < 0 ? 'none' : ''; if (v >= 0) this.hpTrue.style.left = `${v / 10}%`; });
    // ---- 기력
    const sf = p.staminaMax > 0 ? clamp(p.stamina / p.staminaMax, 0, 1) : 0;
    this._set('stw', Math.round(sf * 500), (v) => { this.stFill.style.width = `${v / 5}%`; });
    this._set('stx', p.exhaustT > 0, (v) => this.stBar.classList.toggle('ex', v));
    this._set('stmaxw', Math.round(clamp(p.staminaMax / 150, 0.5, 1.2) * 100), (v) => { this.stBar.style.width = `${v * 2}px`; });
    // ---- 당도
    const sugar = Math.round(st.sugar || 0);
    this._set('sg', sugar, (v) => { this.sgFill.style.width = `${v}%`; this.sgNum.textContent = String(v); this.sgBar.classList.toggle('hi', v >= 75); });

    // ---- 무기 (items.hudData 우선)
    let ih = null;
    try { ih = game.sys.items?.hudData?.() || null; } catch (_) { ih = null; }
    const we = ih?.weapon || st.gear?.weapons?.[st.gear?.main || 0] || { id: p.weaponId || 'pipe', lv: 0 };
    const wid = we.id || 'pipe', lv = we.lv || 0;
    const swapKey = game.keyLabel?.('swap') || 'X';
    this._set('wid', `${wid}:${lv}:${we.settled ? 1 : 0}:${ih?.altName || ''}:${swapKey}`, () => {
      this.weaponIc.innerHTML = `<svg viewBox="0 0 48 48">${WEAPON_ICON[wid] || WEAPON_ICON.pipe}</svg>`;
      this.weaponNm.textContent = ih?.weaponName || ((we.settled ? '정산된 ' : '') + (WEAPON_NAME[wid] || wid) + (lv ? ` +${lv}` : ''));
      this.weaponIc.title = ih?.altName ? `${swapKey}: ${ih.altName}` : '';
    });
    // ---- 계약 Q/R (contracts.hudData), 마름 G (maleumSkills.hudData)
    let ch = null, mh = null;
    try { ch = game.sys.contracts?.hudData?.() || null; } catch (_) { ch = null; }
    try { mh = game.sys.maleumSkills?.hudData?.() || null; } catch (_) { mh = null; }
    const slots = st.contracts?.slots || [];
    const gods = { hime: '희미', dolabom: '돌아봄', dorabom: '돌아봄', ippalmun: '이빨문', kkoribaram: '꼬리바람', jamgim: '잠김', beongeori: '벙어리종' };
    for (let i = 0; i < 2; i++) {
      const r = this.sk[i];
      const H = Array.isArray(ch) ? ch[i] : null;
      const god = H ? H.god : slots[i];
      const name = god ? (H?.name || gods[god] || god) : '';
      const frac = !god ? 1 : H ? (H.passive ? 0 : (H.cdMax > 0 ? clamp(H.cd / H.cdMax, 0, 1) : 0)) : 0;
      this._ringSet(r, name.slice(0, 3), frac, !god, H ? !H.open : false);
    }
    const mid = mh ? mh.id : (st.skills?.maleumEquip || (st.skills?.maleum || [])[0] || null);
    const mfrac = !mid ? 1 : mh ? (mh.locked ? 1 : mh.cdMax > 0 ? clamp(mh.cd / mh.cdMax, 0, 1) : 0) : 0;
    this._ringSet(this.sk[2], mid ? (mh?.name || '').replace(/^강제 |의 눈$| 베기$/g, '').slice(0, 2) || '마름' : '', mfrac, !mid, !!mh?.locked);
    // ---- 무기 기술 재사용 대기(전투 쪽이 player.skillCd / skillCdMax를 줄 때만)
    const hasCd = typeof p.skillCd === 'number' && typeof p.skillCdMax === 'number';
    this._set('wskOn', hasCd, (v) => { this.wsk.el.style.display = v ? '' : 'none'; });
    if (hasCd) this._ringSet(this.wsk, '기술', p.skillCdMax > 0 ? clamp(p.skillCd / p.skillCdMax, 0, 1) : 0, false, false);
    // ---- 버프 줄(부적 발동·소모품·특기): 0.1초마다
    this._buffT -= dt;
    if (this._buffT <= 0 || dt === 0) {
      this._buffT = 0.1;
      let bl = null;
      try { bl = game.sys.items?.buffs?.() || []; const sb = game.sys.stats?.buffs?.(); if (sb && sb.length) bl = bl.concat(sb); } catch (_) { bl = []; }
      if (bl.length || this._buffs.size) this._renderBuffs(bl);
    }
    // ---- 병, 퀵아이템
    const it = st.items || {};
    const fl = ih ? ih.flask : it.flask ?? 0, flm = ih ? ih.flaskMax : it.flaskMax ?? 3;
    this._set('flask', `${fl}/${flm}`, (v) => { this.flaskEl.querySelector('.n').textContent = v; this.flaskEl.classList.toggle('empty', fl <= 0); });
    let q = null;
    if (ih?.quickId) q = { name: ih.quickName || ih.quickId, count: ih.quickCount };
    else if ((it.ampoule || 0) > 0) q = { name: '회복 앰플', count: it.ampoule };
    else if ((it.emberPot || 0) > 0) q = { name: '불씨 단지', count: it.emberPot };
    this._set('quick', q ? `${q.name}|${q.count ?? ''}` : '', () => {
      this.quickEl.classList.toggle('none', !q);
      this.quickEl.classList.toggle('zero', !!q && !q.count);
      this.quickEl.querySelector('.nm').textContent = q ? q.name : '';
      this.quickEl.querySelector('.n').textContent = q && q.count != null ? `×${q.count}` : '';
    });
    // ---- 등불
    const oil = clamp(it.oil ?? 100, 0, 100);
    this._set('oil', Math.round(oil), (v) => { this.oilFill.style.width = `${v}%`; this.oilEl.classList.toggle('low', v < 20); });
    this._set('lamp', !!p.lantern, (v) => this.oilEl.classList.toggle('lit', v));
    // ---- 보스 지연 바
    if (this._boss) {
      const shown = this._boss._shown ?? clamp(this._boss.hp / this._boss.max, 0, 1);
      const cur = parseFloat(this.bossLag.style.width) / 100 || 0;
      if (cur > shown) this.bossLag.style.width = `${Math.max(shown, cur - dt * 0.25) * 100}%`;
      else if (cur < shown) this.bossLag.style.width = `${shown * 100}%`;
    }

    // ---- 나침반 (값이 바뀔 때만 DOM을 고친다)
    const dir = game.camera.getWorldDirection(this._v);
    const camYaw = Math.atan2(dir.x, -dir.z) * 180 / Math.PI;
    const W = 420, pxPerDeg = W / 180;
    for (const t of this.ticks) {
      const d = ((t.deg - camYaw + 540) % 360) - 180;
      const on = Math.abs(d) <= 95;
      if (t.on !== on) { t.on = on; t.el.style.display = on ? '' : 'none'; }
      if (!on) continue;
      const x = Math.round(d * pxPerDeg * 2) / 2;
      if (t.x !== x) { t.x = x; t.el.style.transform = `translateX(calc(${x}px - 50%))`; }
    }
    let best = null, bestD = 7; // 가운데 ±7° 안에 걸린 표식
    const place = (r, m) => {
      const deg = Math.atan2(m.x - p.pos.x, -(m.z - p.pos.z)) * 180 / Math.PI;
      const d = ((deg - camYaw + 540) % 360) - 180;
      const x = Math.round(clamp(d, -88, 88) * pxPerDeg * 2) / 2;
      if (r.x !== x) { r.x = x; r.el.style.transform = `translateX(calc(${x}px - 50%))`; }
      const op = Math.abs(d) > 88 ? (m.cls === 'unk' ? '0' : '0.4') : '';
      if (r.op !== op) { r.op = op; r.el.style.opacity = op; }
      if (Math.abs(d) < bestD) { bestD = Math.abs(d); best = m; }
    };
    for (const [id, m] of this.markers) {
      const el = this.markerEls.get(id);
      if (!el) continue;
      place(el._r || (el._r = { el, x: null, op: null }), m);
    }
    let nav = null;
    try { nav = game.sys.screens?.map?.navMarkers?.(dt) || null; } catch (_) { nav = null; }
    if (nav && nav !== this._navList) { this._navList = nav; this._syncNav(nav); }
    if (nav) for (const m of nav) { const r = this._navEls.get(m.id); if (r) place(r, m); }
    this._noteT -= dt;
    if (this._noteT <= 0 || dt === 0) {
      this._noteT = 0.2;
      let note = '';
      if (best) {
        const dist = Math.round(Math.hypot(best.x - p.pos.x, best.z - p.pos.z) / 5) * 5;
        const nm = plain(this.game, best.name ?? best.label ?? '');
        note = nm ? `${nm} · ${dist} m` : `알 수 없는 곳 · ${dist} m`;
      }
      this._set('navNote', note, (v) => { this.navNote.textContent = v; });
    }

    // ---- 락온 표식
    const tgt = p.lockTarget;
    if (tgt && tgt.alive !== false && tgt.pos) {
      const s = this._v.copy(tgt.pos); s.y += (tgt.height || 1.7) * 0.62;
      s.project(game.camera);
      if (s.z < 1 && Math.abs(s.x) < 1.2 && Math.abs(s.y) < 1.2) {
        this.reticle.style.transform = `translate(${((s.x * 0.5 + 0.5) * window.innerWidth).toFixed(1)}px, ${((-s.y * 0.5 + 0.5) * window.innerHeight).toFixed(1)}px)`;
        this.reticle.classList.add('on');
        this.reticle.classList.toggle('broken', !!tgt.broken);
      } else this.reticle.classList.remove('on');
    } else this.reticle.classList.remove('on');

    // ---- 피해 숫자
    if (game.settings.damageNumbers) {
      for (const d of this._dmg) {
        if (d.t > 1) continue;
        d.t += dt > 0 ? dt : 1 / 60;
        const s = this._v.copy(d.pos); s.y += d.t * 0.8; s.project(game.camera);
        if (s.z >= 1 || d.t > 0.9) { d.el.classList.remove('on'); if (d.t > 0.9) d.t = 99; continue; }
        d.el.style.transform = `translate(${((s.x * 0.5 + 0.5) * window.innerWidth).toFixed(0)}px, ${((-s.y * 0.5 + 0.5) * window.innerHeight).toFixed(0)}px)`;
        d.el.style.opacity = String(clamp(1.4 - d.t * 1.6, 0, 1));
      }
    }
  },
  _ringSet(r, name, frac, empty, closed = false) {
    const nk = `${name}|${empty ? 1 : 0}|${closed ? 1 : 0}`;
    if (r.lastName !== nk) { r.lastName = nk; r.nm.textContent = closed ? '×' : name || '—'; r.el.classList.toggle('empty', !!empty); r.el.classList.toggle('closed', !!closed); }
    const q = Math.round(frac * 200);
    if (r.last !== q) {
      r.last = q;
      r.fg.setAttribute('stroke-dashoffset', String((RING_C * (1 - q / 200)).toFixed(2)));
      r.el.classList.toggle('ready', q === 0 && !empty);
    }
  },
};
