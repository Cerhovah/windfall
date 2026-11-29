// 시스템 '마름' UI (GDD §5): 알림 스택, 문체 3단계, 큰 알림, 범람(대야 장면), 스캔라인·색수차,
// 거짓 상태 표시(§5.1), 깨진 글자, 진짜 상태 창(물 위 거꾸로), HUD 균열(§18.2), 하솔 속삭임 채널, 수확 실적(§20).
// 공개 API (ARCHITECTURE §5):
//   say(key, vars?, opts?)  stack(lines[], opts?) → Promise   big(lines[], opts?) → Promise
//   stage / setStage(n)  refuse(kind)  displayHp()  lieOn()  statusModel()  buildStatusWindow()
//   showTrueStatus(opts?) → Promise   crackHUD(opts?) → Promise   flood(key, opts?) → Promise   clearFlood()
//   flickerHp(delta, ms)   whisper(text, sec) / hasol(text, sec)   chapterStart(n)   chapterEnd(n) → Promise
//   achieve(id)  claimAchieve(id)  refuseAchieve(id)  achievements()
// 별칭: game.maleum = { say, stack, big, stage, flood, whisper, hasol }
// 하솔 채널은 dialog.whisper가 주인이다(있으면 그쪽에 넘긴다). 수확 실적의 조건 감지는 collect가 주인이고,
// 여기서는 제안·수령·거부 표시 흐름(collect가 넘겨 준다)만 맡는다. collect가 없을 때만 자체 감지로 대신한다.
import { h } from '../ui/ui.js';
import {
  MSG, HEADS, resolve, fill, stageFor, lieActive, displayedHp, burnedName, gradeFor, glyph,
  ACHIEVEMENTS, TRAIT_NAMES, GODS, HIDDEN_DEBUFFS, DEBUFF_NAMES, CHAPTERS, chapterTitle, literalKey,
} from '../data/maleum.js';

/**
 * 자유 탐험(state.mode 'open')에서는 마름의 목소리가 나오지 않는다(알림 스택·큰 알림·범람·속삭임·수확 실적 제안 모두).
 * 놀이에 필요한 알림만 아래 표의 평범한 문장으로 바꿔 화면 위쪽 알림(ui.toast)으로 띄운다.
 */
const openMode = (game) => game?.state?.mode === 'open';
export const OPEN_LINES = {
  'trait.gain': "특성 '{t}'{t~을/를} 얻었다",
  'contract.taboo': '금기: {taboo}',
  'contract.warn': '금기를 어기기 직전이다',
  'forbid.break': '금기를 어겼다. 계약이 깨진다',
  'contract.curse': '저주가 붙었다: {curse}',
  'contract.grace': '의지로 위반 한 번을 넘겼다',
  'enemy.eliteNight': '밤의 거둠이가 돌아다닌다',
  'enemy.bloodMoon': '핏빛 달이 떴다. 밤의 적이 두 배로 늘어난다',
};

const LINE_LIFE = 2.8;
const LINE_FADE = 0.3;
const MAX_LINES = 5;
const STACK_GAP = 0.45;
const RECEIPT = '0417';
const now = () => performance.now() / 1000;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));

function bars(v, max, n = 14) {
  const k = max > 0 ? clamp(v / max, 0, 1) : 0;
  const f = Math.round(k * n);
  return '█'.repeat(f) + '░'.repeat(n - f);
}

export const systemUISystem = {
  name: 'systemUI',
  lines: [],
  _leakN: 0,
  _sfxT: 0,
  _checkT: 0,
  _glyphT: 0,
  _windows: new Set(),
  _hpFlick: null,

  init(game) {
    this.game = game;
    const layer = h('div.mr-layer');
    this.stackEl = h('div.mr-stack');
    this.scanEl = h('div.mr-scan');
    this.bigEl = h('div.mr-big', {}, h('div.mr-big-in'));
    this.floodEl = h('div.mr-flood');
    this.whisperEl = h('div.mr-whisper');
    this.edgeEl = h('div.mr-edge');
    layer.append(this.scanEl, this.edgeEl, this.floodEl, this.stackEl, this.whisperEl, this.bigEl);
    game.ui.root.appendChild(layer);
    this.layer = layer;

    const self = this;
    const say = (k, v, o) => self.say(k, v, o);
    const stack = (l, o) => self.stack(l, o);
    const big = (l, o) => self.big(l, o);
    game.maleum = {
      say, stack, big, get stage() { return self.stage; },
      flood: (k, o) => self.flood(k, o), whisper: (t, s) => self.whisper(t, s), hasol: (t, s) => self.hasol(t, s),
    };

    const ev = game.events;
    // 거부 누적(숙성·실적·계약·하사) → s2 진입 조건. 각 시스템이 state.sys.refusals를 직접 올리고 이벤트를 낸다.
    // 여기서는 다시 세지 않고 단계만 다시 판정한다(실적 거부만 refuse()가 센다).
    for (const t of ['refusal', 'maleum:refuse', 'ripen:refuse', 'stats:refuse', 'contract:refuse', 'skill:refuse', 'achieve:refuse', 'quota:refuse']) ev.on(t, () => this._checkStage());
    // 수확 실적 자동 감지: collect가 없을 때만(대체 경로). collect가 있으면 그쪽이 감지해 achieve(id)를 넘겨 준다.
    ev.on('enemy:dead', (p) => {
      if (this._collectOwns()) return;
      const e0 = p?.enemy || p;
      if (e0?.isBoss) return;
      this._count('kill');
      this.achieve('firstHarvest');
      const e = p?.enemy || p;
      const k = String(p?.kind || e?.kind || '');
      if (e?.isFallen || /hunter|fallen|nakgwa|sweet|rival/i.test(k)) this.achieve('sameKind');
    });
    const own = (fn) => (p) => { if (!this._collectOwns()) fn(p); };
    ev.on('player:parry', own(() => { if (this._count('parry') >= 10) this.achieve('parry10'); }));
    ev.on('enemy:broken', own(() => this.achieve('broken')));
    ev.on('combat:execute', own(() => this.achieve('execute')));
    ev.on('boss:dead', own((p) => { const id = p?.id; if (id === 'scale' || id === 'neulbom' || id === 'minkyu' || id === 'root') this.achieve(id); if (id === 'scale') this.achieve('inQuota'); }));
    ev.on('boss:start', own((p) => { if (p?.id === 'root') this.achieve('root'); }));
    ev.on('stats:ripen', own((p) => { const L = p?.level ?? game.state.ripen; if (L >= 5) this.achieve('ripen5'); if (L >= 10) this.achieve('ripen10'); }));
    ev.on('memory:burn', own(() => { if (this._count('memBurn') >= 5) this.achieve('memory5'); this._checkName(); }));
    ev.on('contract:sign', own(() => this.achieve('contract1')));
    // 상점 결제는 items가 shop:buy를 한 번 낸다. 같은 결제가 두 번 들어와도 400 ms 안이면 한 번으로 센다.
    ev.on('shop:buy', own((p) => {
      if (!(p?.shop === 'maleum' || p?.kind === 'maleum')) return;
      const t = Date.now(); if (t - (this._shopT || 0) < 400) return; this._shopT = t;
      if (this._count('shop') >= 3) this.achieve('shopper');
    }));
    ev.on('quota:done', own(() => { if (this._count('quota') >= 5) this.achieve('quota5'); }));
    ev.on('sugar', (p) => this._sugarMarks(p?.v ?? game.state.sugar, p?.delta ?? 0));
    // 관측 수(state.sys.watch): 강보름이 정원(4번째)으로 함께 있는 동안 극적인 순간이 관측된다(GDD S11, 실적 watch10, 특성 '관측 대상').
    // 꺾기·튕겨내기 +1, 주요 개체 처리 +3. 실적·특성 판정은 collect/_poll과 stats._autoTraits가 이 값을 읽어 처리한다.
    ev.on('combat:execute', () => this._watch(1));
    ev.on('combat:parry', () => this._watch(1));
    ev.on('boss:dead', (p) => { if (!p?.fallback) this._watch(3); });
    // S11 보상: quests 보상은 플래그만 세우므로 특성은 여기서 직접 준다.
    ev.on('quest:done', (p) => { if (p?.id === 'S11') this._grantObserved(); });
    ev.on('player:death', () => { this.clearFlood(); });
    ev.on('interior', () => { /* 실내에서도 알림은 그대로 */ });
  },

  onNewGame(state) { this._ensure(state); this._reset(); },
  onLoad(state) { this._ensure(state); this._reset(); },

  _ensure(state) {
    const s = state.sys || (state.sys = {});
    s.stage = s.stage || 1;
    s.refusals = s.refusals || 0;
    s.achieve = s.achieve || {};
    s.counts = s.counts || {};
    s.watch = s.watch || 0;
    if (s.title === undefined) s.title = null;
    if (s.chapterDeaths === undefined) s.chapterDeaths = state.ledger?.deaths || 0;
    if (s.chapterSeen === undefined) s.chapterSeen = state.chapter || 1;
    if (s.sugarMark === undefined) s.sugarMark = 0;
  },
  _reset() {
    for (const l of this.lines) l.el.remove();
    this.lines.length = 0;
    this.clearFlood();
    this.bigEl.classList.remove('on');
    this._hpFlick = null;
    this._leakN = 0;
    this.layer.classList.toggle('s3', this.stage === 3);
  },
  /** collect가 실적 감지를 맡고 있는가(GDD §20 담당: A11 collect). */
  _collectOwns() { return typeof this.game?.sys?.collect?.achieve === 'function'; },
  /** 강보름이 정원으로 함께 있는가(관측 수가 오르는 조건). */
  _watched() {
    const f = this.game?.state?.flags || {};
    return f['party.fourth'] === 'boreum' && !f['taken.boreum'] && !f['boreum.harvested'];
  },
  _watch(n) {
    const st = this.game?.state;
    if (!st?.sys || !this._watched()) return;
    st.sys.watch = (st.sys.watch | 0) + n;
    this.say('watch', {}, { sound: false });
    if (!this._collectOwns() && st.sys.watch >= 10) this.achieve('watch10');
    this.game.events.emit('sys:watch', { watch: st.sys.watch, delta: n });
  },
  _grantObserved() {
    const g = this.game, st = g?.state;
    if (!st) return;
    try { g.sys.stats?.addTrait?.('observed'); } catch (e) { console.error('[systemUI] observed trait', e); }
    if (!st.flags['trait.observed']) {
      if (typeof g.setFlag === 'function') g.setFlag('trait.observed', true);
      else st.flags['trait.observed'] = true;
    }
  },
  _count(k, n = 1) {
    const c = this.game.state.sys.counts || (this.game.state.sys.counts = {});
    c[k] = (c[k] || 0) + n;
    return c[k];
  },

  // ------------------------------------------------------------------ stage
  get stage() { return clamp(this.game?.state?.sys?.stage | 0 || 1, 1, 3); },
  setStage(n) {
    const st = this.game.state;
    const v = clamp(n | 0, 1, 3);
    if ((st.sys.stage | 0) === v) return;
    st.sys.stage = v;
    this.layer.classList.toggle('s3', v === 3);
    this.game.events.emit('maleum:stage', { stage: v });
    this.game.events.emit('systemUI:stage', { stage: v });
  },
  refuse(kind = '') {
    const s = this.game.state.sys;
    s.refusals = (s.refusals || 0) + 1;
    if (/achieve/.test(kind)) s.achieveRefusals = (s.achieveRefusals || 0) + 1;
    this._checkStage();
    return s.refusals;
  },
  _checkStage() {
    const g = this.game, st = g.state;
    const f = (k) => !!st.flags[k];
    const next = stageFor({
      stage: st.sys.stage,
      ch6Done: f('ch6.done') || st.flags['q.M12'] === 'done' || (st.chapter || 1) >= 7,
      refusals: st.sys.refusals || 0,
      basinDone: f('basin.done') || f('ch9.basin') || st.flags['q.M18'] === 'done',
    });
    if (next > this.stage) this.setStage(next);
  },

  /** 쭉정이 '알림 차단'(§10.6): 알림 비표시, 거짓 표시 해제. */
  muted() {
    const st = this.game.state;
    return !!(st.sys.alertsOff || st.flags['husk.alertsOff'] || this.game.sys.stats?.alertsBlocked?.());
  },
  _fx() { const v = this.game.settings.fxIntensity; return v == null ? 1 : clamp(+v, 0, 1); },

  // ------------------------------------------------------------------ lines
  /** 키 문구를 현재 단계로 한 줄 띄운다. opts: {stage, sound:false, big:false}. 반환: 표시한 문장(침묵이면 null). */
  say(key, vars = {}, opts = {}) {
    if (!this.game) return null;
    if (openMode(this.game)) {
      const t = OPEN_LINES[key];
      if (t) { const text = fill(t, vars || {}); this.game.ui?.toast?.(text, '', 3600); return text; }
      return null;
    }
    let stage = opts.stage || this.stage;
    // 새어 나옴(§5.3): 당도 90 이상이면 s1·s2에서도 4줄에 1줄이 s3
    if (!opts.stage && stage < 3 && (this.game.state.sugar || 0) >= 90 && MSG[key] && !MSG[key].force) {
      this._leakN = (this._leakN + 1) % 4;
      if (this._leakN === 0) stage = 3;
    }
    const r = resolve(key, vars, stage);
    if (!r) {
      if (!MSG[key]) return this.line(String(key), opts);
      return null;
    }
    return this.line(`${r.head} ${r.text}`, { ...opts, kind: r.kind, sfx: r.sfx, stage: r.stage });
  },

  /** 원문 한 줄(머리말 포함 가능). 머리말이 없으면 현재 단계 머리말을 붙인다. */
  line(text, opts = {}) {
    if (!this.game || this.muted() || openMode(this.game)) return null;
    let t = String(text);
    let stage = opts.stage || this.stage;
    if (!/^\[[^\]]+\]/.test(t)) t = `${HEADS[opts.kind || 'info'][stage - 1]} ${t}`;
    else if (/^\[수확\]/.test(t)) stage = 3;
    const m = t.match(/^(\[[^\]]+\])\s*(.*)$/);
    const head = m ? m[1] : '', body = m ? m[2] : t;
    const last = this.lines[this.lines.length - 1];
    const tnow = now();
    if (last && !last.dead && last.head === head && last.body === body) {
      last.n++; last.t0 = tnow;
      last.countEl.textContent = `×${last.n}`;
      last.el.classList.remove('out');
    } else {
      const countEl = h('span.mr-n');
      const el = h('div.mr-line' + (stage === 3 ? '.s3' : '') + (head === '[경고]' ? '.warn' : ''), {}, h('span.mr-h', {}, head), ' ', h('span.mr-t', {}, body), countEl);
      this.stackEl.appendChild(el);
      this.lines.push({ el, head, body, n: 1, t0: tnow, countEl, dead: false });
      while (this.lines.length > MAX_LINES) { const o = this.lines.shift(); o.el.remove(); }
    }
    this.stackEl.classList.toggle('streamer', !!this.game.settings.streamer);
    if (opts.sound !== false) this._sound(opts.sfx || (/^\[(고지|통지)\]/.test(head) && /처리|판정/.test(body) ? 'thud' : 'chime'), stage, opts.pitch);
    this._flash(stage);
    this.game.events.emit('maleum:line', { text: t, stage });
    return t;
  },

  /** 여러 줄을 0.45초 간격으로 쌓는다. 항목: 'key' | '[머리] 원문' | {key, vars, stage} | {text}. */
  async stack(lines = [], opts = {}) {
    const gap = opts.gap ?? STACK_GAP;
    for (let i = 0; i < lines.length; i++) {
      const it = lines[i];
      if (typeof it === 'string') {
        if (MSG[it]) this.say(it, opts.vars || {}, opts);
        else {
          // s1 원문('[안내] …')으로 온 줄은 2·3단계에서 표의 문체로 바꿔 띄운다. 1단계는 원문 그대로.
          const lk = !opts.raw && (opts.stage || this.stage) > 1 && !/^\[수확\]/.test(it) ? literalKey(it) : null;
          if (lk) this.say(lk.key, lk.vars, opts); else this.line(it, opts);
        }
      }
      else if (it && it.key) this.say(it.key, it.vars || {}, { ...opts, stage: it.stage || opts.stage });
      else if (it && it.text) this.line(it.text, { ...opts, stage: it.stage || opts.stage });
      if (i < lines.length - 1) await wait(gap);
    }
  },

  /** 화면 중앙 큰 알림(§5.2): 글자 2.2배, 암전 60%. 항목 형식은 stack과 같다. */
  big(lines = [], opts = {}) {
    if (!this.game || this.muted() || openMode(this.game)) return Promise.resolve();
    const inner = this.bigEl.firstChild;
    inner.innerHTML = '';
    this.bigEl.classList.add('on');
    this.bigEl.classList.toggle('s3', this.stage === 3);
    const token = (this._bigToken = (this._bigToken || 0) + 1);
    const texts = lines.map((it) => this._text(it, opts));
    return (async () => {
      for (let i = 0; i < texts.length; i++) {
        if (token !== this._bigToken) return;
        const tx = texts[i];
        if (!tx) continue;
        const s3 = /^\[수확\]/.test(tx.text);
        inner.appendChild(h('div.mr-big-line' + (s3 ? '.s3' : ''), {}, tx.text));
        this._sound(tx.sfx, s3 ? 3 : tx.stage);
        this._flash(s3 ? 3 : tx.stage);
        if (opts.voice !== false) this._voice(tx.text);
        await wait(opts.gap ?? 0.7);
      }
      await wait(opts.hold ?? (2.4 + texts.length * 0.4));
      if (token !== this._bigToken) return;
      this.bigEl.classList.remove('on');
      await wait(0.6);
    })();
  },
  _text(it, opts = {}) {
    let key = null, vars = opts.vars || {}, stage = opts.stage, raw = null;
    if (typeof it === 'string') { if (MSG[it]) key = it; else raw = it; }
    else if (it?.key) { key = it.key; vars = it.vars || vars; stage = it.stage || stage; }
    else if (it?.text) { raw = it.text; stage = it.stage || stage; }
    if (key) {
      const r = resolve(key, vars, stage || this.stage);
      return r ? { text: `${r.head} ${r.text}`, sfx: r.sfx, stage: r.stage } : null;
    }
    if (raw == null) return null;
    const st = stage || this.stage;
    const t = /^\[[^\]]+\]/.test(raw) ? raw : `${HEADS.info[st - 1]} ${raw}`;
    return { text: t, sfx: 'chime', stage: /^\[수확\]/.test(t) ? 3 : st };
  },

  /** 같은 문구가 화면을 덮을 만큼 쌓인다(§18.2). 띠링이 점점 낮게 늘어지다 끊긴다. opts: {count, interval, vars, stage, last} */
  async flood(key, opts = {}) {
    const count = opts.count ?? 42;
    const token = (this._floodToken = (this._floodToken || 0) + 1);
    this.floodEl.classList.add('on');
    for (let i = 0; i < count; i++) {
      if (token !== this._floodToken) return;
      const tx = this._text(key, opts);
      if (!tx) break;
      const el = h('div.mr-flood-line', { style: { left: `${4 + Math.random() * 56}%`, top: `${3 + (i * 37) % 90 + Math.random() * 3}%`, opacity: String(0.55 + Math.random() * 0.45) } }, tx.text);
      this.floodEl.appendChild(el);
      const k = i / Math.max(1, count - 1);
      if (i < count * 0.85) this._sound('chime', 1, Math.pow(2, -k * 14 / 12), 1 + k * 2.5);
      await wait((opts.interval ?? 0.16) * (1 - k * 0.55));
    }
    if (token !== this._floodToken) return;
    await wait(0.9);
    if (opts.last) {
      this.floodEl.innerHTML = '';
      const tx = this._text(opts.last, opts);
      if (tx) this.floodEl.appendChild(h('div.mr-flood-line.last', {}, tx.text));
    }
  },
  clearFlood() {
    this._floodToken = (this._floodToken || 0) + 1;
    if (!this.floodEl) return;
    this.floodEl.innerHTML = '';
    this.floodEl.classList.remove('on');
  },

  /** 하솔의 목소리 채널(§5.2). 주인은 dialog.whisper(text, sec)다. 있으면 그쪽에 넘기고 Promise를 돌려준다. */
  whisper(text, sec) {
    if (!this.game || !text || openMode(this.game)) return Promise.resolve();
    const D = this.game.sys.dialog;
    if (typeof D?.whisper === 'function') {
      try { return D.whisper(text, sec) || Promise.resolve(); } catch (e) { console.error('[systemUI] dialog.whisper', e); }
    }
    return this._ownWhisper(text, sec ?? 3.6);
  },
  /** bosses·restSites가 쓰는 이름. whisper와 같다. */
  hasol(text, sec) { return this.whisper(text, sec); },
  /** dialog가 없을 때의 대체 채널: 왼쪽 가장자리 흐린 손글씨 이탤릭, 숨소리만. */
  _ownWhisper(text, sec = 3.6) {
    this.whisperEl.textContent = text;
    this.whisperEl.classList.add('on');
    clearTimeout(this._whT);
    this._whT = setTimeout(() => this.whisperEl.classList.remove('on'), sec * 1000);
    if (!this._playSfx('breath', {})) this._breath();
    if (this.game.settings.subtitles !== false) this.game.events.emit('hasol:whisper', { text });
    return wait(sec);
  },

  /** 탭 책의 '상태' 탭을 연다(§4 3:20 첫 상태창). */
  openStatus() { this.game.sys.screens?.openBook?.('status'); },

  chapterStart(n) {
    const t = chapterTitle(n);
    this.game.ui.showBanner(`제${n}화`, t, 3);
  },
  async chapterEnd(n) {
    const ch = CHAPTERS[n];
    if (!ch) return;
    await this.stack(ch.end, { gap: 0.9 });
    await wait(1.2);
    this.game.ui.showBanner(`제${n}화 ${ch.title}`, '끝', 3.5);
  },

  // ------------------------------------------------------------------ sound & screen fx
  _playSfx(name, opts) {
    const a = this.game.audio;
    if (!a?.started) return true; // 소리가 아직 켜지지 않았으면 조용히 넘어간다
    if (typeof a.hasSfx === 'function' && a.hasSfx(name)) { try { a.sfx(name, opts); } catch (_) { /* ignore */ } return true; }
    return false;
  },
  _sound(kind, stage = 1, pitch = 1, slow = 1) {
    const t = now();
    if (t - this._sfxT < 0.09) return;
    this._sfxT = t;
    if (kind === 'thud') { if (!this._playSfx('stampThud', {})) this._synthThud(); return; }
    if (pitch === 1 && slow === 1 && this._playSfx('maleumChime', { stage })) return;
    this._synthChime(stage, pitch, slow);
  },
  /** 마름 단조 목소리(audio.maleumVoice). 큰 알림에만 쓴다. */
  _voice(text) {
    const a = this.game.audio;
    if (!a?.started || typeof a.maleumVoice !== 'function') return;
    try { a.maleumVoice(String(text).replace(/^\[[^\]]+\]\s*/, ''), { volume: 0.55 }); } catch (_) { /* ignore */ }
  },
  _audioOut() {
    const a = this.game.audio;
    if (!a?.started || !a.ctx || a.ctx.state !== 'running') return null;
    return { c: a.ctx, out: a.sfxBus || a.master || a.ctx.destination };
  },
  /** 띠링: 사인 1320 + 1980 Hz, 0.25초. [수확]은 반음씩 낮추고 느리게, 디튠. */
  _synthChime(stage = 1, pitch = 1, slow = 1) {
    const o = this._audioOut(); if (!o) return;
    const { c, out } = o;
    const t = c.currentTime + 0.005;
    const s3 = stage === 3;
    const p = pitch * (s3 ? Math.pow(2, -1 / 12) : 1);
    const dur = 0.25 * slow * (s3 ? 1.8 : 1);
    const parts = [[1320, 0.0, 0.11], [1980, 0.035 * slow, 0.07]];
    for (const [f, dt, peak] of parts) {
      const osc = c.createOscillator(); const g = c.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(f * p, t + dt);
      if (s3) { osc.detune.setValueAtTime(-18, t + dt); osc.frequency.linearRampToValueAtTime(f * p * 0.97, t + dt + dur); }
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.exponentialRampToValueAtTime(peak, t + dt + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + dur);
      osc.connect(g).connect(out); osc.start(t + dt); osc.stop(t + dt + dur + 0.05);
    }
  },
  _noiseBuf(c) {
    if (this._nb && this._nb.sampleRate === c.sampleRate) return this._nb;
    const b = c.createBuffer(1, Math.floor(c.sampleRate * 0.6), c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this._nb = b;
    return b;
  },
  /** 도장 '쾅': 노이즈 120 Hz 로우패스 + 60 Hz 사인, 0.18초. */
  _synthThud() {
    const o = this._audioOut(); if (!o) return;
    const { c, out } = o;
    const t = c.currentTime + 0.005;
    const n = c.createBufferSource(); n.buffer = this._noiseBuf(c);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 120; lp.Q.value = 0.9;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    n.connect(lp).connect(g).connect(out); n.start(t); n.stop(t + 0.2);
    const s = c.createOscillator(); s.type = 'sine'; s.frequency.setValueAtTime(60, t); s.frequency.exponentialRampToValueAtTime(44, t + 0.18);
    const g2 = c.createGain(); g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(0.32, t + 0.005); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    s.connect(g2).connect(out); s.start(t); s.stop(t + 0.22);
  },
  _breath() {
    const o = this._audioOut(); if (!o) return;
    const { c, out } = o;
    const t = c.currentTime + 0.01;
    const n = c.createBufferSource(); n.buffer = this._noiseBuf(c);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.25); g.gain.linearRampToValueAtTime(0.0001, t + 0.58);
    n.connect(bp).connect(g).connect(out); n.start(t); n.stop(t + 0.6);
  },
  _glass() {
    if (this._playSfx('glassCrack', {})) return;
    const o = this._audioOut(); if (!o) return;
    const { c, out } = o;
    const t = c.currentTime + 0.005;
    for (let i = 0; i < 5; i++) {
      const n = c.createBufferSource(); n.buffer = this._noiseBuf(c);
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3000 + i * 900;
      const g = c.createGain(); const tt = t + i * 0.035;
      g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(0.2 / (i + 1), tt + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.12);
      n.connect(hp).connect(g).connect(out); n.start(tt); n.stop(tt + 0.14);
    }
  },
  _drip() {
    if (this._playSfx('splash', { volume: 0.4 })) return;
    const o = this._audioOut(); if (!o) return;
    const { c, out } = o;
    for (let i = 0; i < 6; i++) {
      const t = c.currentTime + 0.02 + i * (0.05 + Math.random() * 0.06);
      const s = c.createOscillator(); s.type = 'sine';
      const f = 900 + Math.random() * 900; s.frequency.setValueAtTime(f, t); s.frequency.exponentialRampToValueAtTime(f * 1.9, t + 0.05);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      s.connect(g).connect(out); s.start(t); s.stop(t + 0.1);
    }
  },
  /** 상단 0.05초 스캔라인 플래시(§3.5). [수확]은 색수차 1 px. */
  _flash(stage) {
    const fx = this._fx();
    if (fx <= 0) return;
    const el = this.scanEl;
    el.style.opacity = String(0.25 + 0.5 * fx);
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
    if (stage === 3) {
      document.body.classList.add('mr-chroma');
      clearTimeout(this._chromaT);
      this._chromaT = setTimeout(() => document.body.classList.remove('mr-chroma'), 520);
    }
  },
  /** 금기 위반 직전 경고(§10.5): 화면 가장자리 0.3초 붉은 맥동. */
  edgePulse(sec = 0.3) {
    const el = this.edgeEl;
    el.style.animationDuration = `${sec}s`;
    el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  },

  // ------------------------------------------------------------------ lying status
  lieOn() {
    const st = this.game.state;
    return lieActive({ ch4Done: !!(st.flags['ch4.done'] || st.flags['q.M09'] === 'done' || (st.chapter || 1) >= 5), sugar: st.sugar || 0, husk: this.muted() });
  },
  _realHp() {
    const p = this.game.player;
    const st = this.game.state;
    const max = p?.hpMax || this.game.sys.stats?.derived?.hpMax || st.hp?.max || 100;
    const cur = p ? p.hp : (st.hp?.cur ?? max);
    return { cur, max };
  },
  /** HUD·상태창이 쓰는 표시 체력. {cur, max, real, realMax, lie} */
  displayHp() {
    const r = this._realHp();
    const lie = this.lieOn();
    const d = displayedHp(r.cur, r.max, this.game.state.sugar || 0, lie);
    if (this._hpFlick && now() < this._hpFlick.until) d.cur = Math.max(0, Math.round(r.cur + this._hpFlick.delta));
    return { cur: d.cur, max: d.max, real: r.cur, realMax: r.max, lie };
  },
  /** 체력 숫자가 잠깐 다른 값으로 깜빡였다 돌아온다(§18.1: 실제 −17, 0.2초). */
  flickerHp(delta = -17, ms = 200) { this._hpFlick = { delta, until: now() + ms / 1000 }; },

  _debuffs() {
    const g = this.game;
    let list = null;
    try { list = g.sys.stats?.debuffs?.() || null; } catch (_) { list = null; }
    if (!list) list = g.player?.debuffs || g.state.debuffs || [];
    if (!Array.isArray(list)) list = Object.keys(list).filter((k) => list[k]);
    return list.map((d) => (typeof d === 'string' ? { id: d, name: DEBUFF_NAMES[d] || d } : { id: d.id, name: d.name || DEBUFF_NAMES[d.id] || d.id }));
  },
  _name() {
    const g = this.game, o = g.state.origin || {};
    let n = null;
    try { n = g.sys.stats?.displayName?.(); } catch (_) { n = null; }
    return n || burnedName(o.nameLetters || Array.from(g.state.name || '정다온'), o.burnedLetters || []);
  },
  _checkName() {
    const o = this.game.state.origin || {};
    const burned = (o.burnedLetters || []).length;
    if (burned >= 1) this.achieve('peel');
    if (burned >= (o.nameLetters || []).length && burned > 0) this.achieve('nameless');
  },
  _contractRows() {
    const g = this.game;
    let list = null;
    try { list = g.sys.contracts?.list?.() || null; } catch (_) { list = null; }
    const slots = g.state.contracts?.slots || [null, null];
    const out = [];
    for (let i = 0; i < 2; i++) {
      const id = slots[i];
      if (!id) { out.push({ empty: true }); continue; }
      const c = list ? list.find((x) => x.id === id) : null;
      const def = GODS[id];
      out.push({ id, god: c?.name || def?.name || id, skill: c?.skill || def?.skill || '', taboo: c?.taboo || def?.taboo || '' });
    }
    return out;
  },
  _traitNames() {
    const g = this.game, eq = g.state.traits?.equipped || [];
    let all = null;
    try { all = g.sys.stats?.traits?.() || null; } catch (_) { all = null; }
    return eq.map((id) => all?.find((t) => t.id === id)?.name || TRAIT_NAMES[id] || id);
  },
  _hasol() {
    const g = this.game, st = g.state;
    let v = null;
    try { v = g.sys.stats?.hasolRemain?.(); } catch (_) { v = null; }
    if (v == null && st.hasol?.remain != null) v = st.hasol.remain;
    if (v == null) {
      const burned = Object.values(st.memories || {}).filter((x) => x === 'burned').length;
      v = 100 - burned * 2.5 - (st.sugar || 0) * 0.45 - (st.ledger?.deaths || 0) * 0.5;
    }
    return Math.round(clamp(v, 3, 100));
  },

  /** 상태창(§5.1) 데이터. 거짓 규칙을 이미 적용한 값. */
  statusModel() {
    const g = this.game, st = g.state;
    const d = g.sys.stats?.derived || {};
    const S = st.stats || {};
    const sugar = Math.round(st.sugar || 0);
    const hp = this.displayHp();
    const lie = hp.lie;
    const p = g.player;
    let rank = '미공개';
    try { rank = g.sys.ranking?.statusText?.() || rank; } catch (_) { /* ranking 없음 */ }
    const deb = this._debuffs().filter((x) => !(lie && HIDDEN_DEBUFFS.includes(x.id)) && !(lie && HIDDEN_DEBUFFS.includes(x.name)));
    const contracts = this._contractRows();
    const stageNow = this.stage;
    const foot = ['status', 'accurate'].map((k) => { const r = resolve(k, {}, stageNow); return r ? `${r.head} ${r.text}` : ''; }).filter(Boolean);
    return {
      name: this._name(), receipt: st.origin?.regNo || RECEIPT, title: st.sys.title || '(없음)', ripen: st.ripen || 1,
      grade: sugar >= 50 && !this.muted() ? '[열람 권한 없음]' : gradeFor(st.ripen || 1),
      gradeLocked: sugar >= 50 && !this.muted(),
      rank,
      stats: { str: d.str ?? S.str ?? 10, dex: d.dex ?? S.dex ?? 10, vit: d.vit ?? S.vit ?? 10, sen: d.sen ?? S.sen ?? 10, wil: d.wil ?? S.wil ?? 10 },
      willBroken: sugar >= 70 && !this.muted(),
      pts: S.pts || 0,
      hp, stamina: Math.round(p?.staminaMax || d.staminaMax || 100), staminaCur: Math.round(p?.stamina ?? 100),
      sugar, rewinds: 0,
      contracts, taboos: contracts.filter((c) => !c.empty && c.taboo).map((c) => c.taboo),
      traits: this._traitNames(), debuffs: deb, foot, stage: stageNow,
    };
  },

  /** 상태창 DOM. 깨진 글자는 0.5초마다 교체된다. 반환: {el, refresh()} */
  buildStatusWindow() {
    const el = h('div.mr-status');
    const win = { el, refresh: () => this._paintStatus(el) };
    this._paintStatus(el);
    this._windows.add(win);
    return win;
  },
  _paintStatus(el) {
    const m = this.statusModel();
    const s = m.stats;
    const row = (...cells) => h('div.mr-row', {}, ...cells.map((c) => (typeof c === 'string' ? h('span', {}, c) : c)));
    const kv = (k, v, cls = '') => h('span.mr-kv' + cls, {}, h('b', {}, k), ' ', v);
    const rule = () => h('div.mr-rule');
    const wil = m.willBroken ? h('span.mr-kv.mr-glitch', {}, h('b', {}, '의', h('i.g', {}, glyph())), ' ', String(s.wil).slice(0, 1), h('i.g', {}, '?')) : kv('의지', String(s.wil));
    const hpTxt = `${m.hp.cur} / ${m.hp.max}`;
    const contractCells = m.contracts.map((c) => (c.empty ? '[ — ]' : `[${c.god}] ${c.skill}`)).join('   ');
    const head = resolve('welcome', {}, m.stage)?.head || '[안내]';
    el.innerHTML = '';
    if (openMode(this.game)) {
      // 자유 탐험: 레벨 / 경험치 / 은화. 당도·등급·접수 번호·작황표와 마름의 꼬리말은 없다.
      const g = this.game, st = g.state;
      let need = 0, can = false, max = 99;
      try { need = g.sys.stats?.need?.() ?? 0; can = !!g.sys.stats?.canLevelUp?.(); max = g.sys.stats?.levelMax?.() ?? 99; } catch (_) { /* stats 없음 */ }
      const xp = Math.round(st.essence || 0);
      el.append(
        h('div.mr-title', {}, '상태'), rule(),
        row(kv('이름', m.name), kv('레벨', String(m.ripen))),
        row(kv('경험치', m.ripen >= max ? `${xp.toLocaleString()} (최고 레벨)` : `${xp.toLocaleString()} / ${Number.isFinite(need) ? need.toLocaleString() : '—'}`), kv('은화', Math.round(st.salt || 0).toLocaleString())),
        can ? h('div.mr-foot.mr-levelup', {}, '쉼터에서 레벨 업') : '',
        rule(),
        row(kv('근력', String(s.str)), kv('민첩', String(s.dex)), kv('지구', String(s.vit)), kv('감응', String(s.sen)), kv('의지', String(s.wil))),
        m.pts > 0 ? row(kv('잔여 포인트', String(m.pts))) : '',
        rule(),
        h('div.mr-bar', {}, h('b', {}, '체력'), h('span.mr-blocks', {}, bars(m.hp.cur, m.hp.max)), h('span', {}, hpTxt)),
        h('div.mr-bar', {}, h('b', {}, '기력'), h('span.mr-blocks', {}, bars(m.staminaCur, m.stamina)), h('span', {}, String(m.stamina))),
        m.debuffs.length ? row(kv('상태 이상', m.debuffs.map((x) => x.name).join(', '))) : '',
        rule(),
        row(kv('계약', contractCells)),
        row(kv('금기', m.taboos.length ? m.taboos.join(' / ') : '(없음)')),
        row(kv('특성', m.traits.length ? m.traits.join(', ') : '(없음)')),
      );
      return;
    }
    el.append(
      h('div.mr-title', {}, `${head} 낙과 정보`), rule(),
      row(kv('이름', m.name), kv('접수 번호', m.receipt)),
      row(kv('칭호', m.title), kv('숙성', String(m.ripen))),
      row(kv('등급', m.grade, m.gradeLocked ? '.mr-locked' : ''), kv('작황표', m.rank)),
      rule(),
      row(kv('근력', String(s.str)), kv('민첩', String(s.dex)), kv('지구', String(s.vit)), kv('감응', String(s.sen)), wil),
      row(kv('잔여 포인트', String(m.pts))),
      rule(),
      h('div.mr-bar', {}, h('b', {}, '체력'), h('span.mr-blocks', {}, bars(m.hp.cur, m.hp.max)), h('span', {}, hpTxt)),
      h('div.mr-bar', {}, h('b', {}, '기력'), h('span.mr-blocks', {}, bars(m.staminaCur, m.stamina)), h('span', {}, String(m.stamina))),
      h('div.mr-bar.sugar', {}, h('b', {}, '당도'), h('span.mr-blocks', {}, bars(m.sugar, 100)), h('span', {}, String(m.sugar))),
      row(kv('되감김', `${m.rewinds}회`)),
      m.debuffs.length ? row(kv('상태 이상', m.debuffs.map((x) => x.name).join(', '))) : '',
      rule(),
      row(kv('계약', contractCells)),
      row(kv('금기', m.taboos.length ? m.taboos.join(' / ') : '(없음)')),
      row(kv('특성', m.traits.length ? m.traits.join(', ') : '(없음)')),
      rule(),
      ...m.foot.map((f) => h('div.mr-foot' + (/^\[수확\]/.test(f) ? '.s3' : ''), {}, f)),
    );
  },

  // ------------------------------------------------------------------ true status
  /** 진짜 상태(§5.1): 테두리 없는 손글씨 창이 물 위에 거꾸로 뜬다. opts: {upright, sec} → Promise(닫힘) */
  showTrueStatus(opts = {}) {
    const g = this.game, st = g.state;
    const r = this._realHp();
    const deb = this._debuffs();
    const lines = [
      ['체력', `${Math.round(r.cur)} / ${Math.round(r.max)}`],
      ['당도', String(Math.round(st.sugar || 0))],
      ['하솔', `${this._hasol()}% 남음`],
      ['되감김', `${st.ledger?.deaths || 0}회`],
      ['숨은 것', deb.length ? deb.map((d) => d.name).join(', ') : '없음'],
    ];
    const hand = (txt) => h('span.mr-hand', {}, ...Array.from(txt).map((ch) => h('i', { style: { transform: `rotate(${(Math.random() * 7 - 3.5).toFixed(1)}deg) translateY(${(Math.random() * 2 - 1).toFixed(1)}px)` } }, ch)));
    const box = h('div.mr-true' + (opts.upright ? '.up' : ''), {}, ...lines.map(([k, v]) => h('div.mr-true-row', {}, hand(k), hand(v))));
    const wrap = h('div.mr-true-wrap', {}, box);
    this.layer.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('on'));
    g.events.emit('maleum:trueStatus', { hp: r.cur, sugar: st.sugar, deaths: st.ledger?.deaths || 0 });
    return new Promise((resolve) => {
      let done = false;
      const close = () => {
        if (done) return; done = true;
        window.removeEventListener('keydown', close, true); window.removeEventListener('mousedown', close, true);
        wrap.classList.remove('on'); setTimeout(() => wrap.remove(), 700); resolve();
      };
      setTimeout(() => { window.addEventListener('keydown', close, true); window.addEventListener('mousedown', close, true); }, 900);
      setTimeout(close, (opts.sec ?? 7) * 1000);
    });
  },

  // ------------------------------------------------------------------ HUD crack (§18.2)
  /** 상태창이 유리처럼 갈라져 떨어진다(0.8초 2D 파편 물리, 소금물 소리), 파편 너머로 진짜 수치가 붉게 드러난다. → Promise */
  crackHUD(opts = {}) {
    const g = this.game, st = g.state;
    const W = window.innerWidth, H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = h('canvas.mr-crack');
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const ctx = cv.getContext('2d');
    ctx.scale(dpr, dpr);
    // 깨질 '유리' 이미지: 상단 상태 패널 + HUD 띠 + 청백 막
    const glass = document.createElement('canvas');
    glass.width = cv.width; glass.height = cv.height;
    const gx = glass.getContext('2d'); gx.scale(dpr, dpr);
    gx.fillStyle = 'rgba(207,227,255,0.07)'; gx.fillRect(0, 0, W, H);
    const pw = Math.min(560, W * 0.8), ph = 172, px = (W - pw) / 2, py = 58;
    gx.fillStyle = 'rgba(8,10,16,0.86)'; gx.fillRect(px, py, pw, ph);
    gx.strokeStyle = '#8fa6c8'; gx.lineWidth = 1; gx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    gx.fillStyle = '#cfe3ff'; gx.font = '16px "D2Coding", Consolas, monospace'; gx.textBaseline = 'top';
    const st1 = resolve('status', {}, 1), ac = resolve('accurate', {}, 1);
    const rowsTxt = [`[안내] 낙과 정보`, `이름   ${this._name()}      접수 번호  ${RECEIPT}`, `체력   ${bars(this.displayHp().cur, this.displayHp().max)}`, `되감김 0회`, `${st1.head} ${st1.text}`, `${ac.head} ${ac.text}`];
    rowsTxt.forEach((t, i) => gx.fillText(t, px + 16, py + 14 + i * 25));
    gx.fillStyle = 'rgba(207,227,255,0.18)';
    gx.fillRect(24, 22, 260, 10); gx.fillRect(24, 38, 220, 6); gx.fillRect(24, H - 70, 180, 46); gx.fillRect(W - 150, H - 60, 120, 30);
    // 파편: 지터 격자 삼각 분할
    const cols = 8, rws = 6;
    const P = [];
    for (let j = 0; j <= rws; j++) for (let i = 0; i <= cols; i++) {
      const edge = i === 0 || j === 0 || i === cols || j === rws;
      P.push([(i / cols) * W + (edge ? 0 : (Math.random() - 0.5) * W / cols * 0.7), (j / rws) * H + (edge ? 0 : (Math.random() - 0.5) * H / rws * 0.7)]);
    }
    const ix = W / 2 + (Math.random() - 0.5) * 80, iy = py + ph * 0.55;
    const shards = [];
    const idx = (i, j) => j * (cols + 1) + i;
    for (let j = 0; j < rws; j++) for (let i = 0; i < cols; i++) {
      const a = P[idx(i, j)], b = P[idx(i + 1, j)], c = P[idx(i + 1, j + 1)], d = P[idx(i, j + 1)];
      for (const tri of [[a, b, c], [a, c, d]]) {
        const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3, cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
        const dx = cx - ix, dy = cy - iy, dl = Math.hypot(dx, dy) || 1;
        shards.push({ tri, cx, cy, x: 0, y: 0, vx: (dx / dl) * (80 + Math.random() * 220), vy: (dy / dl) * 120 - 60 - Math.random() * 160, r: 0, vr: (Math.random() - 0.5) * 7, delay: Math.min(0.25, dl / 2600) });
      }
    }
    // 갈라짐 선
    const cracks = [];
    for (let k = 0; k < 14; k++) {
      const ang = (k / 14) * Math.PI * 2 + Math.random() * 0.3;
      let x = ix, y = iy; const pts = [[x, y]];
      for (let s = 0; s < 6; s++) { const L = 30 + Math.random() * 90; x += Math.cos(ang + (Math.random() - 0.5) * 0.6) * L; y += Math.sin(ang + (Math.random() - 0.5) * 0.6) * L; pts.push([x, y]); }
      cracks.push(pts);
    }
    this.layer.appendChild(cv);
    const hud = g.sys.hud;
    hud?.setCracked?.(true);
    for (const l of this.lines) l.el.remove();
    this.lines.length = 0;
    this._glass();
    g.rig?.shake?.(0.25 * this._fx(), 0.3);

    const real = { sugar: Math.round(st.sugar || 0), hasol: this._hasol(), deaths: st.ledger?.deaths || 0 };
    const reveal = h('div.mr-reveal', {},
      h('div', {}, `당도 ${real.sugar}`), h('div', {}, `하솔 잔존 ${real.hasol}%`), h('div', {}, `되감김 ${real.deaths}회`));
    return new Promise((resolve) => {
      let t0 = null, dripped = false;
      const crackDur = 0.28, fall = 0.8;
      const frame = (ts) => {
        if (t0 == null) t0 = ts;
        const t = (ts - t0) / 1000;
        ctx.clearRect(0, 0, W, H);
        if (t < crackDur) {
          ctx.drawImage(glass, 0, 0, W, H);
          ctx.strokeStyle = 'rgba(232,240,255,.85)'; ctx.lineWidth = 1.2;
          const k = t / crackDur;
          for (const pts of cracks) {
            const n = Math.max(1, Math.round(k * (pts.length - 1)));
            ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i <= n; i++) ctx.lineTo(pts[i][0], pts[i][1]);
            ctx.stroke();
          }
        } else {
          const ft = t - crackDur;
          if (!dripped && ft > fall * 0.65) { dripped = true; this._drip(); }
          for (const s of shards) {
            const lt = Math.max(0, ft - s.delay);
            s.x = s.vx * lt; s.y = s.vy * lt + 0.5 * 2400 * lt * lt; s.r = s.vr * lt;
            ctx.save();
            ctx.globalAlpha = clamp(1 - ft / fall, 0, 1);
            ctx.translate(s.cx + s.x, s.cy + s.y); ctx.rotate(s.r); ctx.translate(-s.cx, -s.cy);
            ctx.beginPath(); ctx.moveTo(s.tri[0][0], s.tri[0][1]); ctx.lineTo(s.tri[1][0], s.tri[1][1]); ctx.lineTo(s.tri[2][0], s.tri[2][1]); ctx.closePath();
            ctx.save(); ctx.clip(); ctx.drawImage(glass, 0, 0, W, H); ctx.restore();
            ctx.strokeStyle = 'rgba(232,240,255,.55)'; ctx.lineWidth = 1; ctx.stroke();
            ctx.restore();
          }
          if (!reveal.isConnected && ft > 0.15) { this.layer.appendChild(reveal); requestAnimationFrame(() => reveal.classList.add('on')); }
          if (ft > fall) {
            cv.remove();
            g.events.emit('maleum:cracked', real);
            setTimeout(() => {
              reveal.classList.remove('on');
              setTimeout(() => { reveal.remove(); if (opts.restoreHud !== false) hud?.setCracked?.(false); resolve(real); }, 900);
            }, (opts.hold ?? 4.5) * 1000);
            return;
          }
        }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
  },

  // ------------------------------------------------------------------ achievements (§20)
  /** 표시용 목록. collect.achievements()가 있으면 그 목록(숨은 [수령 거부] 포함)을 그대로 쓴다. */
  achievements() {
    const g = this.game;
    const a = g.state.sys.achieve || {};
    const after = this.stage === 3;
    let list = null;
    try { list = g.sys.collect?.achievements?.() || null; } catch (_) { list = null; }
    if (Array.isArray(list) && list.length) return list.map((d) => ({ ...d, label: d.label || (after ? d.after || d.name : d.name), status: d.status ?? a[d.id] ?? null }));
    return ACHIEVEMENTS.map((d) => ({ ...d, label: after ? d.after : d.name, status: a[d.id] || null }));
  },
  /** 달성 → 수령 대기(표시 흐름). collect가 감지해 넘겨 준다. 이미 처리된 것은 무시. */
  achieve(id) {
    const g = this.game; if (!g) return false;
    if (openMode(g)) return false; // 수확 실적(당도 +5 보상)은 이야기 전용
    const a = g.state.sys.achieve || (g.state.sys.achieve = {});
    if (a[id]) return false;
    const d = ACHIEVEMENTS.find((x) => x.id === id);
    if (!d) return false;
    a[id] = 'pending';
    const label = this.stage === 3 ? d.after : d.name;
    this.say('achieve.offer', { a: label });
    if (!g.state.sys.achieveHinted) { g.state.sys.achieveHinted = true; setTimeout(() => this.say('achieve.where'), 900); }
    g.events.emit('achieve:offer', { id });
    return true;
  },
  claimAchieve(id) {
    const g = this.game, a = g.state.sys.achieve;
    if (a[id] !== 'pending') return false;
    const d = ACHIEVEMENTS.find((x) => x.id === id);
    a[id] = 'claimed';
    g.state.sys.title = d?.title || g.state.sys.title;
    if (g.sys.stats?.addSugar) g.sys.stats.addSugar(5, 'achieve');
    else { g.state.sugar = Math.min(100, (g.state.sugar || 0) + 5); g.events.emit('sugar', { v: g.state.sugar, delta: 5 }); }
    this.say('achieve.claim', { a: d?.title || '' });
    g.events.emit('achieve:claim', { id, title: d?.title });
    return true;
  },
  refuseAchieve(id) {
    const g = this.game, a = g.state.sys.achieve;
    if (a[id] !== 'pending') return false;
    a[id] = 'refused';
    this.refuse('achieve');
    this.say('achieve.refuse');
    g.events.emit('achieve:refuse', { id, total: g.state.sys.achieveRefusals || 0 });
    return true;
  },
  _sugarMarks(v, delta) {
    const s = this.game.state.sys;
    if (!this._collectOwns()) { if (v >= 50) this.achieve('sugar50'); if (v >= 75) this.achieve('ripe'); }
    if (delta <= 0) return;
    for (const mk of [50, 75, 90]) if (v >= mk && (s.sugarMark || 0) < mk) { s.sugarMark = mk; this.say('sugar.mark', { n: mk }); }
  },
  _poll() {
    const g = this.game, st = g.state;
    this._checkStage();
    // S11 보상 플래그만 남은 세이브(이전 판본) 보정: 특성이 없으면 준다.
    if ((st.flags['trait.observed'] || st.flags['q.S11'] === 'done') && st.traits?.owned && !st.traits.owned.includes('observed')) this._grantObserved();
    if (this._collectOwns()) return; // 실적 감지는 collect 담당
    if ((st.sys.watch || 0) >= 10) this.achieve('watch10');
    if ((st.ledger?.deaths || 0) >= 10) this.achieve('rewind10');
    if (st.flags['ch2.done'] || st.flags['q.M03'] || (st.chapter || 1) >= 3) this.achieve('inQuota');
    if ((st.contracts?.slots || []).some(Boolean)) this.achieve('contract1');
    if ((st.sugar || 0) >= 50) this.achieve('sugar50');
    if ((st.sugar || 0) >= 75) this.achieve('ripe');
    try { if (g.sys.ranking?.revealed?.() && g.sys.ranking.playerRank() === 1) this.achieve('rank1'); } catch (_) { /* ranking 없음 */ }
    // 사망 0회로 한 화 완료
    const ch = st.chapter || 1;
    if (ch > (st.sys.chapterSeen || 1)) {
      if ((st.ledger?.deaths || 0) === (st.sys.chapterDeaths || 0)) this.achieve('noDeath');
      st.sys.chapterSeen = ch; st.sys.chapterDeaths = st.ledger?.deaths || 0;
    }
  },

  // ------------------------------------------------------------------ frame
  update(dt, game) {
    const t = now();
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const l = this.lines[i];
      const age = t - l.t0;
      if (!l.dead && age > LINE_LIFE) { l.dead = true; l.el.classList.add('out'); }
      if (age > LINE_LIFE + LINE_FADE) { l.el.remove(); this.lines.splice(i, 1); }
    }
    if (game.mode === 'title' || game.mode === 'loading') return;
    if (t >= this._checkT) { this._checkT = t + 1; this._poll(); }
    // 깨진 글자 0.5초 교체(상태창이 열려 있을 때만)
    if (this._windows.size && t >= this._glyphT) {
      this._glyphT = t + 0.5;
      for (const w of this._windows) {
        if (!w.el.isConnected) { this._windows.delete(w); continue; }
        const gs = w.el.querySelectorAll('.g');
        for (const e of gs) e.textContent = glyph();
      }
    }
  },
};

export { fill, resolve };
