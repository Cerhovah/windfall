// 작황표(GDD §16.6). 점수 = 당도 × 10 + 숙성 × 25 + 대형 개체 처리 × 100.
// NPC 낙과(정원 4명: 탁민규, 서지한, 네 번째 동료)의 점수는 화별 고정 표로 정적 진행한다.
// 4화 첫 공개(플레이어 4위/4), 6화 탁민규 처리 뒤 1위 등극, 8화부터 1위 표기가 '다음 수확 순번'으로 바뀐다.
// 유령(G 코드, 최대 5명)은 표시만 하고 공식 순위에는 들어가지 않는다.
// API: score(), table(), playerRank(), count(), revealed(), reveal(), markHarvested(), statusText(), title(), addGhost(g), removeGhost(i)
export const NPC_TABLE = {
  //            화: 0    1    2    3     4     5     6     7     8     9    10
  minkyu: { name: '탁민규', pts: [0, 0, 380, 760, 1450, 1720, 1980, 1980, 1980, 1980, 1980], margin: 600 },
  jihan: { name: '서지한', pts: [0, 0, 160, 300, 620, 700, 760, 820, 880, 930, 980], margin: 120 },
  fourth: { name: '윤채', pts: [0, 0, 140, 260, 540, 600, 650, 700, 750, 800, 850], margin: 40 },
};
export const FOURTH_NAMES = { yunchae: '윤채', byeongtae: '노병태', boreum: '강보름' };
export const MAX_GHOSTS = 5;

/** 플레이어 점수(§16.6). */
export function scoreOf({ sugar = 0, ripen = 1, bosses = 0 } = {}) {
  return Math.round(sugar) * 10 + ripen * 25 + bosses * 100;
}

/**
 * 순위표 계산(순수 함수).
 * ctx: {chapter, playerScore, playerName, minkyuDown, fourth, nextLabel, ghosts:[{n,r,s,b}]}
 * 탁민규가 살아 있는 동안 NPC 점수는 표 값과 '플레이어 + 여유분' 중 큰 값(플레이어 4위 고정),
 * 처리된 뒤에는 표 값과 플레이어 × 0.85 중 작은 값(플레이어 1위)이다.
 */
export function computeTable(ctx) {
  const ch = Math.max(0, Math.min(10, ctx.chapter | 0));
  const ps = ctx.playerScore | 0;
  const rows = [ctx.selfHarvested
    ? { id: 'player', name: ctx.playerName || '귀하', score: 0, self: true, harvested: true, note: '수확 완료' }
    : { id: 'player', name: ctx.playerName || '귀하', score: ps, self: true }];
  for (const [id, d] of Object.entries(NPC_TABLE)) {
    const name = id === 'fourth' ? (FOURTH_NAMES[ctx.fourth] || d.name) : d.name;
    if (id === 'minkyu' && ctx.minkyuDown) { rows.push({ id, name, score: 0, harvested: true, note: '수확 완료' }); continue; }
    const base = d.pts[ch];
    const score = ctx.minkyuDown ? Math.min(base, Math.floor(ps * 0.85)) : Math.max(base, ps + d.margin);
    rows.push({ id, name, score });
  }
  const live = rows.filter((r) => !r.harvested).sort((a, b) => b.score - a.score || (a.self ? 1 : -1));
  live.forEach((r, i) => { r.rank = i + 1; });
  if (ctx.nextLabel && live[0]) live[0].note = '다음 수확 순번';
  const ghosts = (ctx.ghosts || []).map((g, i) => ({ id: 'ghost' + i, name: `${g.n}○○`, score: g.s * 10 + g.r * 25 + (g.b || 0) * 100, ghost: true, rank: '유령', note: `숙성 ${g.r} · 당도 ${g.s}` }));
  const merged = [...live, ...ghosts].sort((a, b) => b.score - a.score);
  return [...merged, ...rows.filter((r) => r.harvested)];
}

export const rankingSystem = {
  name: 'ranking',
  _t: 0,
  init(game) {
    this.game = game;
    game.events.on('boss:dead', (p) => {
      const r = this._rank();
      const id = p?.id;
      if (id && !r.bosses.includes(id)) r.bosses.push(id);
      if (id === 'minkyu') { r.minkyuDown = true; r.lastRank = 1; }
      this._check(true);
    });
    game.events.on('stats:ripen', () => this._check(false));
  },
  onNewGame(state) { this._ensure(state); },
  onLoad(state) { this._ensure(state); },
  _ensure(state) {
    const r = state.rank || (state.rank = {});
    r.score = r.score || 0;
    r.ghosts = Array.isArray(r.ghosts) ? r.ghosts.slice(0, MAX_GHOSTS) : [];
    r.bosses = Array.isArray(r.bosses) ? r.bosses : [];
    if (r.minkyuDown === undefined) r.minkyuDown = !!(state.flags?.['boss.minkyu'] || state.flags?.['boss.minkyu.dead']);
    if (r.lastRank === undefined) r.lastRank = null;
    return r;
  },
  _rank() { return this._ensure(this.game.state); },

  score() {
    const st = this.game.state;
    return scoreOf({ sugar: st.sugar || 0, ripen: st.ripen || 1, bosses: this._rank().bosses.length });
  },
  _ctx() {
    const g = this.game, st = g.state;
    let name = null;
    try { name = g.sys.stats?.displayName?.(); } catch (_) { name = null; }
    const r = this._rank();
    return {
      chapter: st.chapter || 1, playerScore: this.score(), playerName: name || st.name, minkyuDown: !!(r.minkyuDown || st.flags['boss.minkyu'] || st.flags['boss.minkyu.dead']),
      fourth: st.flags['party.fourth'] || st.flags['quota.fourth'] || st.flags['fourth'] || 'yunchae',
      nextLabel: (st.chapter || 1) >= 8 || (st.sys?.stage || 1) >= 3, ghosts: r.ghosts, selfHarvested: !!r.selfHarvested,
    };
  },
  table() { return computeTable(this._ctx()); },
  playerRank() { const row = this.table().find((x) => x.self); return row && typeof row.rank === 'number' ? row.rank : (row?.harvested ? null : 4); },
  count() { return this.table().filter((x) => !x.ghost && !x.harvested).length; },
  // 자유 탐험에는 작황표가 없다(공개되지 않고, 순위 알림도 나오지 않는다)
  revealed() { const st = this.game.state; if (st.mode === 'open') return false; return !!(st.flags['rank.revealed'] || (st.chapter || 1) >= 5); },
  /** 4화 'rankReveal' 컷신이 부른다. */
  reveal() {
    const st = this.game.state;
    if (st.mode === 'open') return null;
    if (!st.flags['rank.revealed']) this.game.setFlag('rank.revealed', true);
    const r = this.playerRank();
    this._rank().lastRank = r;
    this.game.maleum?.say?.('rank.reveal', { r, n: this.count() });
    this.game.events.emit('rank:reveal', { rank: r });
    return r;
  },
  /** 수확 엔딩: 플레이어 줄이 '수확 완료'로 바뀐다. */
  markHarvested() {
    const r = this._rank();
    if (r.selfHarvested) return;
    r.selfHarvested = true;
    this.game.events.emit('rank:harvested', {});
  },
  statusText() { if (!this.revealed()) return '미공개'; const r = this.playerRank(); return r == null ? '수확 완료' : `${r}위 / ${this.count()}`; },
  title() { return (this.game.state.sys?.stage || 1) >= 3 ? '작황표 — 수확 순번' : '작황표'; },
  addGhost(g) {
    const r = this._rank();
    if (r.ghosts.some((x) => x.id && x.id === g.id && x.t === g.t)) return 'dup';
    if (r.ghosts.length >= MAX_GHOSTS) return 'full';
    r.ghosts.push(g);
    this.game.events.emit('rank:ghost', { ghost: g });
    return 'ok';
  },
  removeGhost(i) { this._rank().ghosts.splice(i, 1); },

  _check(announce) {
    const r = this._rank();
    r.score = this.score();
    if (!this.revealed()) return;
    const now = this.playerRank();
    if (now == null) return;
    if (r.lastRank == null) { r.lastRank = now; return; }
    if (now !== r.lastRank) {
      r.lastRank = now;
      if (announce !== false) this.game.maleum?.say?.('rank.update', { r: now });
      this.game.events.emit('rank:update', { rank: now });
    }
  },
  update(dt, game) {
    if (game.mode !== 'play') return;
    this._t += dt;
    if (this._t < 3) return;
    this._t = 0;
    this._check(true);
  },
};
