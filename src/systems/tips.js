// 도움말 한 줄(자유 탐험): 배울 일이 눈앞에 벌어질 때 나침반 아래(hud.cue)에 한 줄로 알려 준다.
// 이야기 모드에는 1화 전투 연습이 있으므로 나오지 않는다. 설정 '도움말'(settings.tips === false)로 끈다.
//
// 규칙: 기록마다 한 번씩(state.progress.hints['tip.<id>']), 20초에 하나까지. 보스전·창·장면·죽음 중에는 띄우지 않고 기다리며,
//       기다리는 도움말은 30초가 지나면 버린다(다음에 같은 일이 생기면 다시 줄을 선다).
//       자리·때에 매인 것(벼랑, 밤, 적 위)은 그 자리·때를 벗어나면 4초 만에 버린다.
// 키 이름은 game.keyLabel(action)이 준다. 없으면 지금 바인딩에서 읽는다(keyOf).
// progress가 데리고 있다: progress.init → init, 매 틱 → update, 새 게임·불러오기 → onNewGame / onLoad. 조회는 game.sys.tips.
//
// API: push(id) 줄에 세운다 · seen(id) 이미 보여 줬는가 · text(id) 지금 키로 만든 글 · queue [{id, age}]
import { TUNING } from '../player/tuning.js';
import { height } from '../world/heightfield.js';

export const TIP_RULES = {
  gap: 20,          // 도움말 사이 간격(초)
  ttl: 30,          // 줄에서 기다리는 시간(초)
  sec: 7,           // 떠 있는 시간(초)
  kills: 5,         // 이만큼 쓰러뜨리면 강공격·무기 기술을 알려 준다
  drop: 15,         // 이만큼(m) 아래로 꺼진 자리 앞에 서면 활공을 알려 준다
  dropAt: [4, 7, 10], // 바라보는 쪽으로 이만큼(m) 앞의 땅 높이를 본다
  dusk: 18.5,       // 첫 해 질 녘(시). 새벽 4시까지를 밤으로 본다
  seeR: 16,         // 이 안에서 벌어진 적의 예비동작만(m)
  flyGap: 2,        // 첫 활공의 조종법은 앞 도움말에서 이만큼(초)만 지나면 띄운다: 활공이 끝나기 전에 읽어야 한다
  retry: 2,         // 뜬 지 이만큼(초) 안에 다른 신호가 덮으면 한 번 더 보여 준다
};

/** 바인딩 코드 → 짧은 이름(game.keyLabel이 없을 때만 쓴다). */
export function rawKey(code) {
  if (!code) return '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code.startsWith('Mouse')) return ['좌클릭', '휠 버튼', '우클릭'][+code.slice(5)] || code;
  const m = /^(Alt|Shift|Control|Meta)(Left|Right)$/.exec(code);
  if (m) return m[1] === 'Control' ? 'Ctrl' : m[1];
  return code;
}
/** 지금 그 동작에 묶인 키 이름. 묶인 키가 없으면 ''. */
export function keyOf(game, action) {
  const B = game?.input?.bindings;
  if (B && !B[action]?.[0]) return ''; // keyLabel은 묶인 키가 없으면 '없음'을 준다: 글 속에 '등불(없음)'이라고 쓰지 않는다
  let k = null;
  try { k = game?.keyLabel?.(action); } catch (_) { k = null; }
  if (typeof k === 'string' && k) return k;
  return rawKey(B?.[action]?.[0]);
}

/** 내려찍기를 쓸 수 있는 몸인가(전투 쪽이 player.canPlunge나 TUNING.combat.plunge를 둘 때만). */
function hasPlunge(game) {
  const p = game.player;
  return typeof p?.canPlunge === 'function' || typeof p?.startPlunge === 'function' || typeof p?._startPlunge === 'function'
    || !!(TUNING.combat?.plunge || TUNING.walk?.plunge || TUNING.plunge);
}

// k(action) → '(키)' 또는 '' . 키 이름 뒤에 조사를 붙이지 않는다(어떤 키로 바꿔도 말이 어긋나지 않게).
export const TIPS = {
  flash: { text: (k) => `흰 섬광이 번쩍이면 구르거나${k('dodge')}, 막기${k('guard')}를 짧게 눌러 튕겨낸다` },
  red: { text: (k) => `붉은 섬광은 막지도 튕겨내지도 못한다. 굴러서${k('dodge')} 피한다` },
  execute: { text: (k) => `균형이 무너진 적은 바로 앞에서 마무리 일격${k('interact')}을 넣을 수 있다` },
  heavy: { text: (k) => `강공격${k('attackH')}은 누르고 있으면 모아 친다. 무기 기술${k('weaponSkill')}도 함께 써 본다` },
  glide: { text: (k) => `벼랑 끝이다. 점프${k('jump')}하고 공중에서 한 번 더 누르면 활공한다`, ttl: 4 },
  // 설정 '활공 상하 반전'을 켰으면 앞뒤가 바뀐다
  fly: { text: (k, g) => { const F = `앞${k('forward')}`, B = `뒤${k('back')}`, inv = !!g?.settings?.invertAir; return `손을 떼면 멀리 난다 · ${inv ? B : F} 내려간다 · ${inv ? F : B} 느려진다 · 좌우${k('left')}${k('right')} 돈다`; }, ttl: 4, now: true },
  lantern: { text: (k) => `날이 어둡다. 등불${k('lantern')}을 켜면 둘레가 보인다`, ttl: 4 },
  equip: { text: (k) => `새 무기를 얻었다. 무기 교체${k('swap')}로 꺼내 들고, 가방${k('inventory')}에서 장비를 바꾼다` },
  plunge: { text: (k) => `적의 머리 위다. 활공하다가 약공격${k('attackL')}을 누르면 내리찍는다`, ttl: 4, ready: hasPlunge },
};

const isOpen = (g) => g?.state?.mode === 'open'; // progress.isOpen과 같은 판정(progress가 이 파일을 부르므로 거꾸로 import하지 않는다)

export const tipsSystem = {
  name: 'tips',
  queue: [],
  _since: TIP_RULES.gap, _t: 0, _last: null,

  init(game) {
    this.game = game;
    const ev = game.events;
    ev.on('enemy:windup', (p) => this._onWindup(p));
    ev.on('enemy:broken', () => { if (!this.game.sys.bosses?.active) this.push('execute'); }); // 보스전에서는 도움말이 미뤄져 보스가 쓰러진 뒤에야 떴다
    ev.on('enemy:dead', () => this._onKill());
    ev.on('weapon:get', () => this.push('equip'));
    ev.on('loot:cycle', () => this._skipAll()); // 다음 회차: 이미 끝까지 해 본 사람이다. 처음 배우는 말을 되풀이하지 않는다
    this._reset();
  },
  _reset() { this.queue = []; this._since = TIP_RULES.gap; this._t = 0; this._last = null; },
  onNewGame(state) { this._hints(state); this._reset(); },
  onLoad(state) { this._hints(state); this._reset(); },

  // ------------------------------------------------------------------ 조회·기록
  enabled() { return isOpen(this.game) && this.game.settings?.tips !== false; },
  _hints(state = this.game?.state) {
    if (!state) return {};
    const P = state.progress && typeof state.progress === 'object' ? state.progress : (state.progress = {});
    if (!P.hints || typeof P.hints !== 'object') P.hints = {};
    return P.hints;
  },
  seen(id) { return !!this._hints()['tip.' + id]; },
  text(id) { return TIPS[id]?.text((a) => { const k = keyOf(this.game, a); return k ? `(${k})` : ''; }, this.game) || ''; },
  /** 도움말을 줄에 세운다. 이미 보여 줬거나 꺼져 있으면 false. */
  push(id) {
    const T = TIPS[id];
    if (!T || !this.enabled() || this.seen(id) || (T.ready && !T.ready(this.game))) return false;
    const q = this.queue.find((e) => e.id === id);
    if (q) { q.age = 0; return true; }
    this.queue.push({ id, age: 0 });
    return true;
  },

  _skipAll() { if (!isOpen(this.game)) return; const H = this._hints(); for (const id in TIPS) H['tip.' + id] = true; this.queue.length = 0; },

  // ------------------------------------------------------------------ 배울 일
  _onWindup(p) {
    const g = this.game;
    if (!p || p.feint || !this.enabled() || g.sys.bosses?.active) return; // 속임 동작에는 섬광이 없다. 보스전의 섬광은 끝난 뒤에 말해 봐야 늦다
    const a = p.attack, red = !!(p.unparryable ?? a?.unparryable);
    if (!red && a?.tells && !a.tells.flash) return;
    const e = p.enemy?.pos, me = g.player?.pos;
    if (e && me && Number.isFinite(e.x) && Math.hypot(e.x - me.x, e.z - me.z) > TIP_RULES.seeR) return;
    this.push(red ? 'red' : 'flash');
  },
  _onKill() {
    if (!isOpen(this.game) || this.seen('heavy')) return;
    const H = this._hints();
    H.kills = (H.kills | 0) + 1;
    if (H.kills >= TIP_RULES.kills) this.push('heavy');
  },
  /** 바라보는 쪽 몇 걸음 앞이 TIP_RULES.drop m 넘게 꺼져 있는가. */
  _atDrop(game) {
    const p = game.player;
    if (!p?.pos || (p.state !== 'idle' && p.state !== 'move') || p.abilities?.cloak === false) return false;
    const sx = Math.sin(p.yaw || 0), sz = Math.cos(p.yaw || 0), ph = game.physics;
    for (const d of TIP_RULES.dropAt) {
      const x = p.pos.x + sx * d, z = p.pos.z + sz * d;
      let y = ph?.groundAt ? ph.groundAt(x, z, p.pos.y + 1)?.y : height(x, z);
      if (!Number.isFinite(y)) continue;
      y = Math.max(0, y); // 물 위로 떨어지는 높이는 수면까지
      if (y > p.pos.y + 1.5) return false; // 바로 앞이 막혀 있다
      if (p.pos.y - y >= TIP_RULES.drop) return true;
    }
    return false;
  },
  _overEnemy(game) {
    const p = game.player;
    if (p?.state !== 'glide') return false;
    for (const e of game.sys.enemies?.ents || []) {
      if (!e?.alive || !e.pos) continue;
      const up = p.pos.y - e.pos.y;
      if (up >= 3 && up <= 40 && Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) <= 8) return true;
    }
    return false;
  },
  /** 0.5초마다 둘레를 본다(벼랑·해 질 녘·활공 중 적 위). */
  _look(game) {
    if (game.interior || game.physics?.interior) return;
    if (!this.seen('glide') && this._atDrop(game)) this.push('glide');
    if (!this.seen('fly') && game.player?.state === 'glide') this.push('fly');
    if (!this.seen('lantern')) { const h = game.sky?.hours ?? 12; if ((h >= TIP_RULES.dusk || h < 4) && !(game.sys.lantern?.on ?? game.player?.lantern)) this.push('lantern'); }
    if (!this.seen('plunge') && hasPlunge(game) && this._overEnemy(game)) this.push('plunge');
  },

  // ------------------------------------------------------------------ 띄우기
  /** 지금 도움말을 띄워도 되는가. over: 앞서 띄운 활공 도움말은 덮어도 된다(벌써 날고 있다). */
  _free(game, over = false) {
    if (game.mode !== 'play' || game.hudVisible === false || game.cutsceneDepth > 0 || game.ui?.modalOpen || game.sys.bosses?.active) return false;
    const s = game.player?.state;
    if (s === 'dead' || s === 'locked') return false;
    try { if (game.sys.regression?.isRewinding?.()) return false; } catch (_) { /* 선택 */ }
    if (over && this._last?.id === 'glide' && game.sys.hud?._cue?.text === this._last.text) return true;
    return !(game.sys.hud?._cue?.t > 0); // 다른 한 줄 신호가 떠 있으면 끝나기를 기다린다
  },
  update(dt, game) {
    if (game.mode !== 'play') return;
    if (!this.enabled()) { if (this.queue.length) this.queue = []; return; }
    this._since += dt;
    // 뜨자마자 다른 신호가 덮어 버린 도움말은 한 번만 다시 줄에 세운다(간격은 그대로 지킨다)
    const L = this._last, C = game.sys.hud?._cue;
    if (L && C && !L.again && this._since < TIP_RULES.retry && C.text && C.text !== L.text) {
      L.again = true;
      delete this._hints()['tip.' + L.id];
      this.queue.unshift({ id: L.id, age: 0, again: true });
    }
    // 묵은 것은 버린다(빈 줄에서는 아무것도 새로 만들지 않는다: 매 프레임 지나는 자리다)
    for (let i = this.queue.length - 1; i >= 0; i--) { const q = this.queue[i]; q.age += dt; if (q.age > (TIPS[q.id].ttl ?? TIP_RULES.ttl) || this.seen(q.id)) this.queue.splice(i, 1); }
    this._t -= dt;
    if (this._t <= 0) { this._t = 0.5; this._look(game); }
    if (!this.queue.length) return;
    let i = this.queue.findIndex((e) => TIPS[e.id].now); // 지금이 아니면 쓸모없는 것은 앞으로 뺀다
    if (this._since < (i >= 0 ? TIP_RULES.flyGap : TIP_RULES.gap) || !this._free(game, i >= 0)) return;
    if (i < 0) i = 0;
    const q = this.queue.splice(i, 1)[0], text = this.text(q.id);
    this._hints()['tip.' + q.id] = true;
    this._since = 0;
    this._last = { id: q.id, text, again: !!q.again };
    game.sys.hud?.cue?.(text, { key: 'tip:' + q.id, sec: TIP_RULES.sec });
  },
};
