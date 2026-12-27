// 낙과 등록(GDD §4 0:00, §10.2, §23): 이름(한글 2~4자, 기본 '정다온'), 나이대, 원래 직업 5종, 원래 얼굴(어두운 색 세트).
// 이름 글자가 기억 슬롯이 된다는 안내는 하지 않는다. 작은 글씨: '이 정보는 정산 기준이 됩니다.'
// 이야기 모드(구판) 전용 화면이다. 자유 탐험의 새 게임은 이 화면을 거치지 않는다(ui/title.js startOpen).
// 흐름: deleteSlot → game.newGame(slot, name, {mode:'story'}) → state.origin·stats·cosmetic 기록 → 'origin:set' → game.startPlay().
import { h } from '../ui/ui.js';
import '../ui/screens.css';
import { deleteSlot } from '../core/save.js';
import { ORIGINS, AGE_BANDS } from '../data/maleum.js';

export const DEFAULT_NAME = '정다온';
export const SKIN = ['#8a6e5a', '#9c7c62', '#765c4a', '#a88a70', '#5e4838'];
export const HAIR = ['#141312', '#2a2420', '#3e342c', '#55504a', '#6b6258'];
export const CLOTH = ['#3a3d42', '#2f3a33', '#463c34', '#2a2c38', '#4a4646'];
const CLOTH_NAMES = ['회색 작업복', '이끼색 조끼', '낡은 패딩', '검은 정장', '교복 조각'];

/** 이름 검사: 공백 제거 후 완성형 한글 2~4자. 반환 {ok, name, err}. 빈 값은 기본 이름. */
export function validateName(raw) {
  const s = String(raw ?? '').replace(/\s+/g, '');
  if (!s) return { ok: true, name: DEFAULT_NAME, err: '' };
  if (!/^[가-힣]+$/.test(s)) return { ok: false, name: s, err: '완성된 한글만 접수됩니다.' };
  const n = Array.from(s).length;
  if (n < 2) return { ok: false, name: s, err: '2자 이상 접수됩니다.' };
  if (n > 4) return { ok: false, name: s, err: '4자까지 접수됩니다.' };
  return { ok: true, name: s, err: '' };
}
/** 구버전 호환: 잘못된 입력이면 기본 이름. */
export function sanitizeName(raw, fallback = DEFAULT_NAME) { const v = validateName(raw); return v.ok ? v.name : fallback; }

/** state에 등록 정보를 기록한다(순수 함수, Node 테스트 대상). */
export function applyOrigin(state, pick) {
  const job = ORIGINS.find((o) => o.id === pick.job) || ORIGINS[0];
  const letters = Array.from(pick.name);
  state.name = pick.name;
  state.origin = { ...(state.origin || {}), name: pick.name, nameLetters: letters, burnedLetters: [], job: job.id, age: pick.age, face: { skin: pick.skin, hair: pick.hair, cloth: pick.cloth } };
  state.stats = { ...(state.stats || {}), ...job.stats, pts: 0 };
  if (state.player) state.player.cosmetic = { ...(state.player.cosmetic || {}), face: pick.skin, hair: pick.hair, cloth: pick.cloth };
  return state;
}

function figureSvg(p) {
  const skin = SKIN[p.skin], hair = HAIR[p.hair], cloth = CLOTH[p.cloth];
  return `<svg viewBox="0 0 120 150" xmlns="http://www.w3.org/2000/svg">
  <rect width="120" height="150" fill="#0c0d10"/>
  <path d="M0 118 L120 112 L120 150 L0 150 Z" fill="#141518"/>
  <rect x="47" y="104" width="10" height="36" fill="#1e1f22"/><rect x="63" y="104" width="10" height="36" fill="#1e1f22"/>
  <path d="M38 62 L82 62 L86 108 L34 108 Z" fill="${cloth}"/>
  <path d="M38 64 L28 100 L34 102 L42 72 Z M82 64 L92 100 L86 102 L78 72 Z" fill="${cloth}"/>
  <path d="M54 62 L60 74 L66 62" fill="none" stroke="#0c0d10" stroke-width="1.5"/>
  <rect x="55" y="66" width="2" height="22" fill="#8fa6c8" opacity=".55"/>
  <rect x="53" y="86" width="7" height="9" fill="#cfe3ff" opacity=".35"/>
  <rect x="54" y="50" width="12" height="12" fill="${skin}"/>
  <path d="M44 34 Q44 20 60 20 Q76 20 76 34 L76 46 Q76 58 60 58 Q44 58 44 46 Z" fill="${skin}"/>
  <path d="M42 36 Q42 16 60 16 Q78 16 78 36 L74 30 Q66 26 56 28 Q48 30 46 40 Z" fill="${hair}"/>
  <rect x="50" y="38" width="6" height="1.6" fill="#0c0d10"/><rect x="64" y="38" width="6" height="1.6" fill="#0c0d10"/>
  <rect x="56" y="50" width="8" height="1.2" fill="#3a2a22" opacity=".7"/>
  <rect x="38" y="16" width="44" height="44" fill="none" stroke="#cfe3ff" stroke-width=".6" stroke-dasharray="2 3" opacity=".5"/>
</svg>`;
}

export const charSetupSystem = {
  name: 'charSetup',
  init(game) { this.game = game; },

  open(slot = 1) {
    const game = this.game;
    if (this._open) return;
    this._open = true;
    game.audio.start?.();
    const pick = { name: DEFAULT_NAME, age: '20s', job: 'conv', skin: 1, hair: 0, cloth: 0 };
    const ref = {};
    const card = h('div.wf-card');
    const err = h('div.err');
    const input = h('input.tw-input', { type: 'text', maxlength: 8, placeholder: DEFAULT_NAME, spellcheck: 'false', autocomplete: 'off', value: '' });
    const confirmBtn = h('button.btn.sys', { onclick: () => this._submit(slot, pick, ref) }, '등록');

    const paintCard = () => {
      const job = ORIGINS.find((o) => o.id === pick.job);
      const age = AGE_BANDS.find((a) => a.id === pick.age);
      card.innerHTML = figureSvg(pick);
      card.append(
        h('div', {}, '[안내] 낙과 등록 신청서'),
        h('div', {}, `접수 번호  0417`),
        h('div', {}, `이름       ${pick.name}`),
        h('div', {}, `나이대     ${age?.name || ''}`),
        h('div', {}, `원래 직업  ${job?.name || ''}`),
        h('div', {}, `복장       ${CLOTH_NAMES[pick.cloth]}`),
        h('div.wf-small', {}, '이 정보는 정산 기준이 됩니다.'));
    };
    input.addEventListener('input', () => {
      const v = validateName(input.value);
      err.textContent = v.ok ? '' : v.err;
      confirmBtn.disabled = !v.ok;
      if (v.ok) { pick.name = v.name; paintCard(); }
    });
    input.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); /* Esc는 창을 닫는다 */ if (e.key === 'Enter' && !confirmBtn.disabled) this._submit(slot, pick, ref); });

    const seg = (list, key, label, cls = '.wf-opts') => {
      const wrap = h('div' + cls);
      const btns = list.map((it) => {
        const b = h('button.wf-opt' + (pick[key] === it.id ? '.on' : ''), { onclick: () => { pick[key] = it.id; for (const x of btns) x.classList.toggle('on', x === b); paintCard(); } },
          it.name, it.d ? h('span.d', {}, it.d) : null);
        return b;
      });
      wrap.append(...btns);
      return h('div.wf-field', {}, h('div.lbl', {}, label), wrap);
    };
    const sw = (list, key, label) => {
      const wrap = h('div.wf-swatches');
      const btns = list.map((c, i) => {
        const b = h('button.wf-sw' + (pick[key] === i ? '.on' : ''), { style: { background: c }, title: key === 'cloth' ? CLOTH_NAMES[i] : '', onclick: () => { pick[key] = i; for (const x of btns) x.classList.toggle('on', x === b); paintCard(); } });
        return b;
      });
      wrap.append(...btns);
      return h('div.wf-field', {}, h('div.lbl', {}, label), wrap);
    };
    const form = h('div.wf-form', {},
      h('div.wf-field', {}, h('div.lbl', {}, '이름 (한글 2~4자)'), input, err),
      seg(AGE_BANDS, 'age', '나이대'),
      seg(ORIGINS.map((o) => ({ id: o.id, name: o.name, d: `근 ${o.stats.str} · 민 ${o.stats.dex} · 지 ${o.stats.vit} · 감 ${o.stats.sen} · 의 ${o.stats.wil} — ${o.bonus}` })), 'job', '원래 직업', '.wf-job'),
      sw(SKIN, 'skin', '원래 얼굴 — 피부'),
      sw(HAIR, 'hair', '머리'),
      sw(CLOTH, 'cloth', '떨어질 때 입은 옷'));
    const el = h('div.panel.tw.wf-reg', {},
      h('div.tw-head', {}, h('div.tw-title', {}, h('h2', {}, '낙과 등록'), h('div.tw-sub', {}, '2호선 막차 0시 47분. 기록을 남긴다.')),
        h('button.tw-x', { onclick: () => ref.close?.() }, '×')),
      h('div.tw-body', {}, form, card),
      h('div.tw-foot', { style: { justifyContent: 'flex-end', gap: '.6em', alignItems: 'center' } },
        h('button.btn.ghost', { onclick: () => ref.close?.() }, '취소'), confirmBtn));
    paintCard();
    ref.close = game.ui.openModal(el, { onClose: () => { this._open = false; } });
    setTimeout(() => input.focus(), 60);
  },

  _submit(slot, pick, ref) {
    const game = this.game;
    const v = validateName(pick.name);
    if (!v.ok) return;
    pick.name = v.name;
    ref.close?.();
    this._open = false;
    deleteSlot(slot);
    game.newGame(slot, pick.name, { mode: 'story' });
    applyOrigin(game.state, pick);
    try { game.sys.stats?.applyOrigin?.(game.state.origin.job, true); } catch (e) { console.error('[charSetup] stats.applyOrigin', e); }
    game.events.emit('origin:set', { origin: game.state.origin });
    game.save();
    game.startPlay();
  },
};
