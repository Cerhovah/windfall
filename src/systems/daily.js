// 필수 할당 (GDD 16.4, 6 '하루'). 4화부터 매 게임일 06:00에 마름이 할당 1개를 발급한다.
//  - 달성: 진액 +150, 당도 +2 (마름 보상). 'quota:done'
//  - 거부: J 화면의 '거부'(refuse()). 그날은 미달로 친다. 거부 누적 state.quota.refusals
//  - 미달: 다음 06:00에 판정. 2일 연속 미달이면 'quota:penalty'{streak, day}를 내고
//    game.sys.abyss.enterEchoRoom({reason:'quota'})로 잔향의 방에 보낸다(플레이 중일 때까지 미룸, 저장에도 남김).
// 전작의 일일 특급 배달·축제는 폐기했다.
//
// Public API (game.sys.daily):
//   active() → bool, current() → 화면용 요약 | null, start() = begin() (rankReveal이 부르고 flag 'quota.on'을 켠다. 4화면 자동),
//   refuse() → bool, pay() → bool (진액 납부 할당), hudLine() → string | null
// state.quota = { day, task, done, refused, missStreak, completed, refusals, misses, penaltyPending }
import { mulberry32, hashString } from '../core/noise.js';

export const QUOTA_REWARD = { essence: 150, sugar: 2 };
export const QUOTA_START_CHAPTER = 4;
export const QUOTA_HOUR = 6;
export const PENALTY_STREAK = 2;

/** 할당 종류. goal(ch, rng)는 4화 기준 수치에서 화마다 조금씩 늘어난다. */
export const QUOTA_KINDS = {
  kill: { title: (n) => `위협 개체 선별 ${n}체`, goal: (ch, r) => 8 + Math.floor(r() * 5) + (ch - 4) * 2, unit: '체' },
  lamps: { title: (n) => `흰 등 ${n}곳 방문`, goal: () => 2, unit: '곳' },
  pay: { title: (n) => `진액 ${n} 납부`, goal: (ch) => 300 + Math.max(0, ch - 4) * 100, unit: '' },
  earn: { title: (n) => `진액 ${n} 수급`, goal: (ch, r) => 400 + Math.floor(r() * 3) * 50 + (ch - 4) * 150, unit: '' },
  execute: { title: (n) => `마무리 일격 ${n}회`, goal: (ch) => 3 + Math.floor(Math.max(0, ch - 4) / 2), unit: '회' },
};
const KIND_ORDER = ['kill', 'lamps', 'pay', 'earn', 'execute', 'kill'];

/** Deterministic task for a game day (pure, Node-checked). */
export function makeQuota(day, chapter = 4, seed = 'MORAUN-0047') {
  const r = mulberry32(hashString(`quota:${seed}:${day}`));
  const kind = KIND_ORDER[Math.floor(r() * KIND_ORDER.length) % KIND_ORDER.length];
  const K = QUOTA_KINDS[kind];
  const ch = Math.max(QUOTA_START_CHAPTER, chapter | 0);
  const goal = K.goal(ch, r);
  return { day, kind, goal, progress: 0, title: K.title(goal), sites: [] };
}

/**
 * The 06:00 verdict on yesterday's quota (pure, Node-checked).
 * q: state.quota. Returns { missed, penalty, streak } and mutates q.missStreak / q.misses.
 */
export function judgeQuota(q) {
  if (!q || !q.task) return { missed: false, penalty: false, streak: q?.missStreak || 0 };
  if (q.done) { q.missStreak = 0; return { missed: false, penalty: false, streak: 0 }; }
  q.missStreak = (q.missStreak || 0) + 1;
  q.misses = (q.misses || 0) + 1;
  const penalty = q.missStreak >= PENALTY_STREAK;
  const streak = q.missStreak;
  if (penalty) q.missStreak = 0;
  return { missed: true, penalty, streak };
}

export const dailySystem = {
  name: 'daily',

  init(game) {
    this.game = game;
    this._hintShown = false;
    this._pendingCheck = true;
    const ev = game.events;
    ev.on('time:hour', (e) => { if (e && e.h === QUOTA_HOUR) this._rollover(e.day ?? game.sky?.day ?? 1); });
    // 갈라져 나온 것(split)·불려 나온 것(summoned)은 처치 할당에 세지 않는다(한 마리가 세 번 세어지지 않게)
    ev.on('enemy:dead', (p) => { const e = p?.enemy || p; if (!e?.isBoss && !(p?.split || p?.summoned || e?.split || e?.summoned)) this._progress('kill', 1); });
    ev.on('combat:execute', () => this._progress('execute', 1));
    ev.on('essence', (p) => { const d = +p?.delta || 0; if (d > 0 && p?.src !== 'quota') this._progress('earn', d); });
    ev.on('rest', (p) => this._onRest(p));
    ev.on('flag', (e) => { if (e && (e.key === 'quota.on' || e.key === 'quota.open' || e.key === 'quota.start') && e.value) this.start(); });
  },

  // ---------------------------------------------------------------- state
  _q(state = this.game.state) {
    const q = state.quota || (state.quota = {});
    if (typeof q.day !== 'number') q.day = 0;
    if (q.task === undefined) q.task = null;
    if (typeof q.missStreak !== 'number') q.missStreak = 0;
    if (typeof q.completed !== 'number') q.completed = 0;
    if (typeof q.refusals !== 'number') q.refusals = 0;
    if (typeof q.misses !== 'number') q.misses = 0;
    q.done = !!q.done; q.refused = !!q.refused; q.penaltyPending = !!q.penaltyPending;
    return q;
  },
  onNewGame(state) { this._q(state); this._pendingCheck = true; this._hintShown = false; },
  onLoad(state) { this._q(state); this._pendingCheck = true; this._hintShown = !!state.flags?.['quota.hinted']; },
  onSave(state) { this._q(state); },

  /** Quotas run from chapter 4 (or once the story sets flag 'quota.on' / 'quota.open'). */
  active() {
    const st = this.game.state;
    // 자유 탐험에는 필수 할당이 없다(반복 목표는 마을 게시판 의뢰가 맡는다: systems/bounties.js)
    if (st.mode === 'open') return false;
    if (st.ending) return false;
    return (st.chapter || 1) >= QUOTA_START_CHAPTER || !!st.flags?.['quota.on'] || !!st.flags?.['quota.open'];
  },
  /** Alias used by the story's rankReveal (cutscenes.js calls begin() or start()). */
  begin() { return this.start(); },

  /** Issue today's quota right away if none exists for today (M08 rankReveal calls this). */
  start() {
    if (this.game.state?.mode === 'open') return null;
    if (!this.active()) { this.game.setFlag('quota.open', true); }
    const day = this.game.sky?.day ?? this.game.state.day ?? 1;
    const q = this._q();
    if (!q.task || q.day !== day) this._issue(day);
    return this.current();
  },

  current() {
    const q = this._q();
    if (!q.task) return null;
    const t = q.task;
    return {
      active: this.active(), day: q.day, kind: t.kind, title: t.title, progress: Math.min(t.progress, t.goal), goal: t.goal,
      done: q.done, refused: q.refused, missStreak: q.missStreak, completed: q.completed, refusals: q.refusals,
      canPay: t.kind === 'pay' && !q.done && !q.refused && (this.game.state.essence || 0) >= t.goal,
      canRefuse: !q.done && !q.refused,
      text: this._statusText(),
    };
  },

  hudLine() {
    const q = this._q();
    if (!q.task || !this.active()) return null;
    if (q.done) return `필수 할당 · ${q.task.title} · 달성`;
    if (q.refused) return `필수 할당 · ${q.task.title} · 거부`;
    if (q.task.kind === 'pay') return `필수 할당 · ${q.task.title}`;
    return `필수 할당 · ${q.task.title} · ${Math.min(q.task.progress, q.task.goal)} / ${q.task.goal}`;
  },

  _statusText() {
    const q = this._q();
    if (!q.task) return '';
    if (q.done) return '달성. 보상 지급 완료.';
    if (q.refused) return '거부 기록. 06:00 미달 처리 예정.';
    if (q.task.kind === 'pay') return '납부 대기. J 화면에서 납부할 수 있다.';
    return `진행 ${Math.min(q.task.progress, q.task.goal)} / ${q.task.goal}`;
  },

  // ---------------------------------------------------------------- flow
  _rollover(day) {
    if (!this.active()) return;
    const q = this._q();
    if (q.task && q.day >= day) return; // already issued today
    if (q.task) {
      const r = judgeQuota(q);
      if (r.missed) {
        if (r.penalty) {
          // abyss.enterEchoRoom says 'quota.fail' itself; only say it here when there is no echo room
          if (typeof this.game.sys.abyss?.enterEchoRoom !== 'function') this.game.maleum?.say?.('quota.fail');
          q.penaltyPending = true;
          this.game.events.emit('quota:penalty', { streak: r.streak, day });
        } else this.game.maleum?.say?.('quota.warn', { n: r.streak });
        this.game.events.emit('quota:miss', { streak: r.streak, day, penalty: r.penalty });
      }
    }
    this._issue(day);
  },

  _issue(day) {
    const st = this.game.state;
    const q = this._q();
    q.day = day;
    q.task = makeQuota(day, st.chapter || QUOTA_START_CHAPTER, st.seed || 'MORAUN-0047');
    q.done = false;
    q.refused = false;
    const M = this.game.maleum;
    if (typeof M?.say === 'function') M.say('quota.task', { task: q.task.title });
    else this.game.ui?.toast?.(`[안내] 금일 필수 할당: ${q.task.title}.`, '', 3600);
    if (!this._hintShown) {
      this._hintShown = true;
      this.game.setFlag('quota.hinted', true);
      setTimeout(() => this.game.ui?.toast?.('필수 할당은 J 화면에서 확인하고 거부할 수 있다.', '', 4200), 1800);
    }
    this.game.sys.hud?.setQuota?.(this.hudLine());
    this.game.events.emit('quota:issue', { task: { ...q.task }, day });
  },

  _progress(kind, n) {
    if (!this.active()) return;
    const q = this._q();
    const t = q.task;
    if (!t || q.done || q.refused || t.kind !== kind) return;
    const before = t.progress;
    t.progress = Math.min(t.goal, t.progress + n);
    if (t.progress >= t.goal) { this._complete(); return; }
    // one progress line at the half-way mark (lines are 25 chars max, no spam)
    if (before < t.goal / 2 && t.progress >= t.goal / 2) this.game.maleum?.say?.('quota.progress', { n: Math.floor(t.progress), m: t.goal });
    this.game.sys.hud?.setQuota?.(this.hudLine());
  },

  _onRest(p) {
    const q = this._q();
    const t = q.task;
    if (!t || t.kind !== 'lamps' || q.done || q.refused) return;
    const kind = p?.kind || p?.site?.kind;
    if (kind && kind !== 'lamp') return;
    const sid = String(p?.site?.id ?? p?.site ?? p?.id ?? '');
    if (!sid || (t.sites || (t.sites = [])).includes(sid)) return;
    t.sites.push(sid);
    this._progress('lamps', 1);
  },

  _complete() {
    const g = this.game;
    const q = this._q();
    if (q.done) return;
    q.done = true;
    q.missStreak = 0;
    q.completed += 1;
    const S = g.sys.stats;
    if (typeof S?.addEssence === 'function') S.addEssence(QUOTA_REWARD.essence, 'quota');
    else { g.state.essence = (g.state.essence || 0) + QUOTA_REWARD.essence; g.events.emit('essence', { v: g.state.essence, delta: QUOTA_REWARD.essence, src: 'quota' }); }
    if (typeof S?.addSugar === 'function') S.addSugar(QUOTA_REWARD.sugar, 'quota');
    else { g.state.sugar = Math.min(100, (g.state.sugar || 0) + QUOTA_REWARD.sugar); g.events.emit('sugar', { v: g.state.sugar, delta: QUOTA_REWARD.sugar }); }
    g.maleum?.say?.('quota.done', { n: QUOTA_REWARD.essence });
    g.sys.hud?.setQuota?.(this.hudLine());
    g.events.emit('quota:done', { task: { ...q.task }, day: q.day, completed: q.completed });
  },

  /** J screen '거부'. The day then counts as missed at the next 06:00. */
  refuse() {
    const q = this._q();
    if (!q.task || q.done || q.refused) return false;
    q.refused = true;
    q.refusals += 1;
    this.game.maleum?.say?.('quota.refuse');
    this.game.sys.hud?.setQuota?.(this.hudLine());
    this.game.events.emit('quota:refuse', { task: { ...q.task }, day: q.day, refusals: q.refusals });
    return true;
  },

  /** J screen '납부' for an essence-payment quota. */
  pay() {
    const g = this.game;
    const q = this._q();
    const t = q.task;
    if (!t || t.kind !== 'pay' || q.done || q.refused) return false;
    let ok = false;
    if (typeof g.sys.stats?.spendEssence === 'function') ok = !!g.sys.stats.spendEssence(t.goal);
    else if ((g.state.essence || 0) >= t.goal) { g.state.essence -= t.goal; ok = true; g.events.emit('essence', { v: g.state.essence, delta: -t.goal, src: 'quota' }); }
    if (!ok) { g.audio?.sfx?.('error'); return false; }
    t.progress = t.goal;
    this._complete();
    return true;
  },

  /** Two missed days in a row: send the player to 잔향의 방 once they are free to move (not in a cutscene/modal/boss). */
  _tryPenalty(game) {
    const q = this._q();
    if (!q.penaltyPending || this._penaltyBusy) return;
    const A = game.sys.abyss;
    if (typeof A?.enterEchoRoom !== 'function') { q.penaltyPending = false; return; }
    if (A.inEcho) { q.penaltyPending = false; return; }
    if (A.busy || game.ui?.modalOpen || (game.cutsceneDepth || 0) > 0 || game.sys.bosses?.active || game.player?.state === 'dead') return;
    this._penaltyBusy = true;
    let r;
    try { r = A.enterEchoRoom({ reason: 'quota' }); } catch (e) { console.error('[daily] enterEchoRoom', e); r = false; }
    Promise.resolve(r).then((ok) => { if (ok !== false) q.penaltyPending = false; }, () => {}).finally(() => { this._penaltyBusy = false; });
  },

  update(dt, game) {
    if (game.state?.mode === 'open') { const q = this._q(); q.penaltyPending = false; return; }
    if (game.mode === 'play' && this._q().penaltyPending) this._tryPenalty(game);
    if (game.mode !== 'play' || !this._pendingCheck) return;
    // quotas wait for chapter 4; keep checking cheaply until then
    if (!this.active()) return;
    this._pendingCheck = false;
    // after a load or on activation: judge a stale quota and issue today's
    const day = game.sky?.day ?? 1;
    const q = this._q();
    if ((!q.task || q.day < day) && (game.sky?.hours ?? 8) >= QUOTA_HOUR) this._rollover(day);
    else if (!q.task) this._issue(day);
  },
};
