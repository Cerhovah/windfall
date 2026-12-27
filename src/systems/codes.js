// 공유 코드(GDD §22): codec.js 형식 WF1-<kind>(구버전 TW1도 읽음)-<payload>-<crc4>.
//   S  세이브 전체(데모 → 본편 이관). 칸을 골라 기록하고, 타이틀이면 바로 이어 할 수 있다.
//   G  작황표 유령: 이름 첫 글자, 숙성, 당도, 클리어 시간. 최대 5명, 작황표 표시만.
// 타이틀에서 넣은 G 코드는 localStorage에 대기했다가 다음 불러오기·새 등록 때 들어간다(flushPending).
import { h } from '../ui/ui.js';
import '../ui/screens.css';
import { decodeCode, encodeCode } from '../core/codec.js';
import { writeSlot, deleteSlot, slotSummaries, migrate } from '../core/save.js';
import { fmtPlayTime } from './screens.js';
import { chapterTitle } from '../data/maleum.js';

export const CODE_KINDS = {
  S: { name: '세이브 코드', desc: '낙과 한 명의 기록 전체.' },
  G: { name: '유령 순위 코드', desc: '다른 낙과의 작황 기록. 작황표에만 표시된다.' },
};
const PENDING_KEY = 'windfall.ghosts.pending';
export const MAX_GHOSTS = 5;

/** 붙여 넣은 글에서 종류를 읽는다. 'S'|'G'|'C'|'P'|null */
export function detectKind(text) {
  const m = String(text || '').trim().replace(/\s+/g, '').match(/^(?:WF1|TW1)-([SCGP])-/i);
  return m ? m[1].toUpperCase() : null;
}
/** 공백·줄바꿈·따옴표 제거, 접두사 대문자화. */
export function cleanCode(text) {
  let c = String(text || '').trim().replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').replace(/\s+/g, '');
  c = c.replace(/^(wf1|tw1)-([scgp])-/i, (_, p, k) => `${p.toUpperCase()}-${k.toUpperCase()}-`);
  return c;
}
/** 유령 레코드 정규화(신뢰하지 않는 입력). */
export function normalizeGhost(d = {}) {
  const n = Array.from(String(d.n ?? d.name ?? '?').replace(/[^가-힣A-Za-z0-9]/g, ''))[0] || '?';
  const num = (v, a, b, def = 0) => { const x = Number(v); return Number.isFinite(x) ? Math.max(a, Math.min(b, Math.round(x))) : def; };
  return { n, r: num(d.r, 1, 30, 1), s: num(d.s, 0, 100, 0), t: num(d.t, 0, 360000, 0), c: num(d.c, 1, 10, 1), b: num(d.b, 0, 6, 0), id: String(d.id || '').slice(0, 16) };
}
/** 미리보기 [[이름, 값]]. */
export function summarize(kind, data) {
  const d = data || {};
  const rows = [];
  if (kind === 'S') {
    const o = d.origin || {};
    if (d.mode === 'open') {
      // 자유 탐험 기록: 화 대신 레벨과 보스 수
      const bosses = ['scale', 'neulbom', 'minkyu', 'root'].filter((b) => (d.progress?.bosses?.[b] | 0) > 0 || d.flags?.['boss.' + b + '.dead']).length;
      rows.push(['이름', d.name || '여행자']);
      rows.push(['진행', '자유 탐험']);
      rows.push(['레벨', String(d.ripen || 1)]);
      rows.push(['보스', `${bosses}/4`]);
      rows.push(['쓰러진 횟수', `${d.ledger?.deaths || 0}회`]);
    } else {
      rows.push(['낙과', d.name || o.name || '이름 없음']);
      rows.push(['진행', `제${d.chapter || 1}화 ${chapterTitle(d.chapter || 1)}`]);
      rows.push(['숙성', String(d.ripen || 1)]);
      rows.push(['되감김', `${d.ledger?.deaths || 0}회`]);
    }
    rows.push(['함께한 시간', fmtPlayTime(d.playTime || 0)]);
    if (d.demo) rows.push(['데모', '데모에서 발급']);
    if (d.saved) rows.push(['저장한 때', new Date(d.saved).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })]);
  } else if (kind === 'G') {
    const g = normalizeGhost(d);
    rows.push(['낙과', `${g.n}○○`]);
    rows.push(['숙성 / 당도', `${g.r} / ${g.s}`]);
    rows.push(['진행', `제${g.c}화`]);
    if (g.t) rows.push(['시간', fmtPlayTime(g.t)]);
  }
  return rows;
}
/** 유령 점수(§16.6 공식과 같다). */
export function ghostScore(g) { return g.s * 10 + g.r * 25 + g.b * 100; }

function readPending() { try { const v = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } }
function writePending(list) { try { if (list.length) localStorage.setItem(PENDING_KEY, JSON.stringify(list)); else localStorage.removeItem(PENDING_KEY); return true; } catch (_) { return false; } }

export const codesSystem = {
  name: 'codes',
  _mem: [],
  init(game) { this.game = game; },
  onNewGame() { this.flushPending(); },
  onLoad() { this.flushPending(); },

  /** 현재 기록으로 G 코드를 만든다. */
  async makeGhostCode() {
    const game = this.game, st = game.state;
    let name = st.name || '';
    try { name = game.sys.stats?.displayName?.() || name; } catch (_) { /* ignore */ }
    const g = { n: Array.from(name.replace(/^낙과\s*/, ''))[0] || '?', r: st.ripen || 1, s: Math.round(st.sugar || 0), t: Math.round(st.playTime || 0), c: st.chapter || 1, b: (st.rank?.bosses || []).length, id: (st.seed || '') + (st.created || '') };
    return encodeCode('G', g);
  },
  /** 유령 추가. 반환 'ok'|'dup'|'full'|'queued'. */
  addGhost(data) {
    const game = this.game;
    const g = normalizeGhost(data);
    const live = game.mode === 'play' || game.mode === 'paused' || game.mode === 'cutscene';
    if (!live) {
      const list = readPending();
      if (list.some((x) => x.id && x.id === g.id && x.t === g.t)) return 'dup';
      if (!writePending([...list, g].slice(-MAX_GHOSTS))) this._mem.push(g);
      return 'queued';
    }
    if (game.sys.ranking?.addGhost) return game.sys.ranking.addGhost(g);
    const rank = game.state.rank || (game.state.rank = { score: 0, ghosts: [] });
    if (rank.ghosts.some((x) => x.id && x.id === g.id && x.t === g.t)) return 'dup';
    if (rank.ghosts.length >= MAX_GHOSTS) return 'full';
    rank.ghosts.push(g);
    return 'ok';
  },
  flushPending() {
    const list = [...readPending(), ...this._mem];
    if (!list.length) return 0;
    writePending([]); this._mem = [];
    let n = 0;
    for (const g of list) if (this.addGhost(g) === 'ok') n++;
    if (n) setTimeout(() => this.game.maleum?.say?.('rank.update', { r: this.game.sys.ranking?.playerRank?.() || '—' }), 1800);
    return n;
  },

  /** 발급한 코드를 직접 복사할 수 있게 보여 준다. */
  showCode(code, title = '코드') {
    const game = this.game;
    const ref = {};
    const box = h('textarea.tw-codebox', { readonly: true, rows: 5 }, code);
    const el = h('div.panel.tw.wf-codes', {},
      h('div.tw-head', {}, h('div.tw-title', {}, h('h2', {}, title), h('div.tw-sub', {}, '전부 선택해 복사한다.')), h('button.tw-x', { onclick: () => ref.close() }, '×')),
      h('div.tw-body', {}, box));
    ref.close = game.ui.openModal(el);
    setTimeout(() => { box.focus(); box.select(); }, 40);
  },

  open() {
    const game = this.game;
    const ref = {};
    const input = h('textarea.tw-codebox', { rows: 4, placeholder: 'WF1-S-… 또는 WF1-G-…' });
    const preview = h('div.wf-code-preview');
    const actions = h('div.tw-row');
    const status = h('div.tw-sub');
    let decoded = null, run = 0;
    const show = (rows) => { preview.innerHTML = ''; for (const [k, v] of rows) preview.appendChild(h('div.tw-row', {}, h('span.lbl', {}, k), h('span.val', {}, v))); };
    const check = async () => {
      const mine = ++run; // 읽는 동안 글이 또 바뀌면 앞의 확인은 버린다
      decoded = null; actions.innerHTML = ''; preview.innerHTML = ''; status.textContent = '';
      const code = cleanCode(input.value);
      if (!code) return;
      const kind = detectKind(code);
      if (!kind) { status.textContent = '코드 형식이 맞지 않는다.'; return; }
      if (kind !== 'S' && kind !== 'G') { status.textContent = '이 섬에서는 열 수 없는 코드다.'; return; }
      let got = null, bad = null;
      try { got = await decodeCode(code); } catch (e) { bad = e.message || '코드가 손상되었다.'; }
      if (mine !== run) return;
      if (!got) { status.textContent = bad; return; }
      decoded = got;
      status.textContent = kind === 'S' && decoded.data?.mode === 'open' ? '자유 탐험 기록 전체.' : CODE_KINDS[kind].desc;
      show(summarize(kind, decoded.data));
      if (kind === 'S') {
        const busy = game.mode === 'title' ? 0 : game.slot; // 지금 하고 있는 칸에 넣으면 다음 저장이 그대로 덮어쓴다
        if (busy) status.textContent += ` 지금 하고 있는 ${busy}번 칸에는 타이틀에서만 넣을 수 있다.`;
        for (let s of slotSummaries()) {
          if (s.slot === busy) continue;
          actions.appendChild(h('button.btn.sm' + (s.empty ? '' : '.ghost'), { onclick: async () => {
            s = slotSummaries().find((q) => q.slot === s.slot) || s; // 그 사이 다른 탭에서 쓴 칸일 수 있다
            if (!s.empty) {
              const ok = await (game.sys.screens?.confirm?.({ text: `${s.slot}번 칸의 '${s.name}' 기록을 덮어쓴다.`, yes: '덮어쓰기', no: '취소', danger: true }) ?? Promise.resolve(window.confirm('덮어쓴다.')));
              if (!ok) return;
            }
            const st = migrate(decoded.data);
            st.demo = false;
            // 이전 주인의 장부 사본·화덕 백업이 새 인물에게 덮이지 않도록 칸을 먼저 비운다.
            try { deleteSlot(s.slot); } catch (_) { /* ignore */ }
            if (!writeSlot(s.slot, st)) { status.textContent = '저장소가 막혀 있다.'; return; }
            status.textContent = `${s.slot}번 칸에 기록했다.`;
            if (game.mode === 'title') {
              actions.innerHTML = '';
              actions.appendChild(h('button.btn.accent.sm', { onclick: () => { ref.close(); game.sys.title?.continueSlot?.(s.slot); } }, '바로 이어 하기'));
            }
          } }, `${s.slot}번 칸에 기록`));
        }
      } else {
        actions.appendChild(h('button.btn.sys.sm', { onclick: () => {
          const r = this.addGhost(decoded.data);
          status.textContent = r === 'ok' ? '작황표에 유령 순위로 등록했다.' : r === 'queued' ? '다음에 기록을 열 때 작황표에 들어간다.' : r === 'full' ? `유령은 ${MAX_GHOSTS}명까지다.` : '이미 등록된 기록이다.';
          actions.innerHTML = '';
        } }, '작황표에 등록'));
      }
    };
    input.addEventListener('input', check);
    input.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); }); // Esc는 다른 창처럼 닫는다
    const el = h('div.panel.tw.wf-codes', {},
      h('div.tw-head', {}, h('div.tw-title', {}, h('h2', {}, '코드'), h('div.tw-sub', {}, game.mode !== 'title' && game.state?.mode === 'open' ? '세이브 코드를 붙여 넣는다.' : '세이브 코드나 유령 순위 코드를 붙여 넣는다.')), h('button.tw-x', { onclick: () => ref.close() }, '×')),
      h('div.tw-body', {}, input, status, preview, actions,
        game.mode !== 'title' && game.state?.mode !== 'open' ? h('div.tw-row', { style: { marginTop: '1em' } },
          h('button.btn.ghost.sm', { onclick: async () => { const c = await this.makeGhostCode(); this.showCode(c, '유령 순위 코드'); } }, '내 유령 순위 코드 발급')) : null));
    ref.close = game.ui.openModal(el);
    setTimeout(() => input.focus(), 40);
  },
};
