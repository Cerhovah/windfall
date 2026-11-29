// Dev tools (?dev=1):
// F2 teleport menu · F3 stats overlay · F4 time +3h · F5 spawn enemy menu · F6 all abilities + god toggle
// F7 sugar/clock panel · F8 jump to chapter · F9 kill everything nearby
import { h } from './ui.js';
import { PLACES } from '../data/regions.js';

const SPOTS = {
  '착지점·선별장': [-300, 330], '객차 잔해': [-260, 360], '빈울': [-560, 600], '봉화탑1': [-760, 380],
  '염막': [640, 700], '불지기 등대': [820, 760], '소금 갯벌': [430, 660], '수몰 사당': [700, 760],
  '쇠울음 광산촌': [520, -220], '장부의 문': [760, -380], '메사': [800, -420],
  '이끼사원': [-520, -200], '잠긴 성소': [-760, -460], '순례자 길': [-400, -250],
  '빙막': [-120, -640], '무명의 굴': [40, -760], '봉화탑5': [120, -830],
  '끝불 오두막': [0, 200], '깊은목 테두리': [0, 175],
};
const ENEMY_KINDS = ['chaff', 'unripe', 'husk', 'crab', 'deer', 'mole', 'pilgrim', 'wolf', 'seedbug', 'reaper', 'hunter'];
const ELITE_AFFIXES = ['swift', 'sturdy', 'volatile', 'shield', 'command', 'bond', 'plate'];

export const debugSystem = {
  name: 'debug',
  init(game) {
    this.game = game;
    this.el = h('div.debug');
    this.el.style.display = 'none';
    game.ui.root.appendChild(this.el);
    this.fpsT = 0; this.frames = 0; this.fps = 0;
    window.__game = game;
    window.addEventListener('keydown', (e) => {
      if (!game.dev) return;
      const k = e.code;
      if (!/^F([2-9])$/.test(k)) return;
      e.preventDefault();
      if (k === 'F3') this.el.style.display = this.el.style.display === 'none' ? '' : 'none';
      if (k === 'F2') this.teleportMenu();
      if (k === 'F4') game.sky.setTime(game.sky.hours + 3);
      if (k === 'F5') this.spawnMenu();
      if (k === 'F6') {
        Object.keys(game.player.abilities).forEach((a) => { game.player.abilities[a] = true; });
        this.god = !this.god;
        game.ui.toast(this.god ? '개발: 능력 전부 + 무적' : '개발: 무적 해제');
      }
      if (k === 'F7') this.sugarPanel();
      if (k === 'F8') this.chapterMenu();
      if (k === 'F9') { for (const en of game.sys.enemies?.nearby?.(game.player.pos, 40) || []) game.sys.enemies?.applyHit?.(en, { dmg: 99999, poiseDmg: 999, kind: 'debug', source: 'debug' }); }
    });
    game.events.on('player:hurt', () => { if (this.god) game.player.hp = game.player.hpMax; });
  },
  _grid(title, entries, cols = 3) {
    const panel = h('div.panel', { style: { padding: '18px', background: '#14161c', color: '#cfe3ff' } }, h('div', { style: { marginBottom: '10px', fontWeight: 700 } }, title));
    const grid = h('div', { style: { display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: '8px' } });
    let close;
    for (const [label, fn] of entries) grid.appendChild(h('button.btn', { onclick: () => { close(); fn(); } }, label));
    panel.appendChild(grid);
    close = this.game.ui.openModal(panel);
  },
  teleportMenu() {
    const game = this.game;
    this._grid('텔레포트', Object.entries(SPOTS).map(([n, [x, z]]) => [n, () => { if (game.physics.interior) game.exitInterior(); game.player.teleport(x + 2, undefined, z + 2); game.rig.snap(game.player); }]));
  },
  spawnMenu() {
    const game = this.game, p = game.player;
    this._grid('적 소환 (앞 8 m)', ENEMY_KINDS.map((kind) => [kind, () => {
      const x = p.pos.x + Math.sin(p.yaw) * 8, z = p.pos.z + Math.cos(p.yaw) * 8;
      const e = game.sys.enemies?.spawn?.(kind, x, z, { aggro: true });
      if (!e) game.ui.toast('enemies.spawn 없음');
    }]).concat(ELITE_AFFIXES.map((id) => ['정예 쭉정이 · ' + id, () => {
      // 접사 확인용: 정예 쭉정이 하나와 곁의 쭉정이 하나(결속의 짝)
      const x = p.pos.x + Math.sin(p.yaw) * 8, z = p.pos.z + Math.cos(p.yaw) * 8;
      game.sys.enemies?.spawn?.('chaff', x, z, { aggro: true, noBurrow: true, affixes: [id], packId: 'dbg' });
      game.sys.enemies?.spawn?.('chaff', x + 1.5, z, { aggro: true, noBurrow: true, affixes: false, packId: 'dbg' });
    }])).concat([['보스 시작', () => this._grid('보스', ['scale', 'neulbom', 'minkyu', 'root'].map((id) => [id, () => game.sys.bosses?.start?.(id)]))]]), 4);
  },
  sugarPanel() {
    const game = this.game, st = game.state;
    const add = (k, d) => () => {
      if (k === 'sugar') (game.sys.stats?.addSugar ? game.sys.stats.addSugar(d, 'debug') : (st.sugar = Math.max(0, Math.min(100, st.sugar + d))));
      if (k === 'clock') { st.ledger.clock = Math.max(0, Math.min(10, st.ledger.clock + d)); game.events.emit('clock', { n: st.ledger.clock }); }
      if (k === 'essence') (game.sys.stats?.addEssence ? game.sys.stats.addEssence(d, 'debug') : (st.essence += d));
      if (k === 'stage') { const s = Math.max(1, Math.min(3, (st.sys.stage || 1) + d)); game.sys.systemUI?.setStage?.(s); st.sys.stage = s; }
      game.ui.toast(`${k}: 당도 ${st.sugar} · 시계 ${st.ledger.clock} · 진액 ${st.essence} · 문체 s${st.sys.stage}`);
    };
    this._grid('당도·시계·진액·문체', [['당도 +10', add('sugar', 10)], ['당도 −10', add('sugar', -10)], ['시계 +1', add('clock', 1)], ['시계 −1', add('clock', -1)], ['진액 +1000', add('essence', 1000)], ['문체 +1', add('stage', 1)], ['문체 −1', add('stage', -1)]], 4);
  },
  chapterMenu() {
    const game = this.game;
    this._grid('화 이동', Array.from({ length: 10 }, (_, i) => [`제${i + 1}화`, () => {
      if (game.sys.quests?.debugJumpChapter) game.sys.quests.debugJumpChapter(i + 1);
      else { game.state.chapter = i + 1; game.ui.toast('quests.debugJumpChapter 없음 — chapter 값만 바꿈'); }
    }]), 5);
  },
  /** 전투 연출가 한 줄(F3 통계): 단계·긴장도·공격권·압박 배율·실력 추정·증원 집계·방어 습관 */
  _directorLine(game) {
    const d = game.sys.director?.debug?.();
    if (!d) return 'director -';
    const hb = game.sys.enemies?.habitInfo?.();
    const E = game.sys.enemies, mk = E?.activeMark?.();
    return `director ${d.phase} ${d.phaseT.toFixed(0)}s  I ${d.intensity.toFixed(2)} strain ${d.strain.toFixed(2)}  tok ${d.tokens}  aggr ${d.aggression.toFixed(2)}  gap ${d.gap.attack}/${d.gap.hit} (${(E?._gapT > 0 ? E._gapT : 0).toFixed(1)})  skill ${d.skill.toFixed(2)}${d.strong ? ' strong' : d.struggling ? ' struggling' : ''}  diff ${d.difficulty.toFixed(2)}  aggro ${d.aggro}
  heat d${d.heat.dmg} p${d.heat.press} x${d.heat.death} hurt ${d.heat.hurt}  budget ${d.budget.cycle}/${d.budget.rest}  sent r${d.reinforce} a${d.ambush} c${d.calls} peak ${d.peakWaves} refund ${d.refunded}  habit ${hb ? (hb.style || '-') : '-'} trick ${(E?._trickT || 0).toFixed(0)}/${(E?._trickEvery?.() || 0).toFixed(0)}s  mark ${mk ? mk.type : '-'}`;
  },
  update(dt, game) {
    this.frames++; this.fpsT += dt;
    if (this.fpsT > 0.5) { this.fps = Math.round(this.frames / this.fpsT); this.frames = 0; this.fpsT = 0; }
    if (this.el.style.display === 'none') return;
    const p = game.player, r = game.renderer.info, st = game.state;
    const a = p.attack;
    this.el.textContent = `fps ${this.fps}  calls ${r.render.calls}  tris ${(r.render.triangles / 1000).toFixed(0)}k
state ${p.state}  hp ${p.hp?.toFixed?.(0)}/${p.hpMax?.toFixed?.(0)}  st ${p.stamina?.toFixed?.(0)}  iframe ${(p.iframe || 0).toFixed(2)}  parry ${(p.parryT || 0).toFixed(2)}
attack ${a ? `${a.kind}${a.step} ${a.phase} ${a.t.toFixed(2)}` : '-'}  lock ${p.lockTarget ? p.lockTarget.kind || 'boss' : '-'}  noise ${(p.noise || 0).toFixed(0)}
pos ${p.pos.x.toFixed(0)}, ${p.pos.y.toFixed(1)}, ${p.pos.z.toFixed(0)}  time ${game.sky.hours.toFixed(2)} d${game.sky.day}  region ${game.regionAtPlayer()}
sugar ${st.sugar}  clock ${st.ledger?.clock}  essence ${st.essence}  ripen ${st.ripen}  stage s${st.sys?.stage}  ch ${st.chapter}  enemies ${game.sys.enemies?.hittables?.()?.length ?? '-'}
${this._directorLine(game)}`;
  },
};
