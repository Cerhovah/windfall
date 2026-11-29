// Dialog system (GDD 5.2 하솔 채널, 15, 16.2 고지서, 17 약관, 23 고지서·약관 두루마리, 24 포먼트 목소리).
// dialog.say(speakerId, lines, opts?) → Promise<void>          opts: {voice:'maleum', speed, auto, name, color}
// dialog.choose(speakerId, text, options, opts?) → Promise<index>
//     options: string | {text, lie?:true, disabled?:true}. Emits 'dialog:choice' {speaker,index,text,lie,honest}
//     and 'dialog:lie' when a lie:true option is picked. opts: {timer (s), timeoutIndex, voice, village}
// dialog.letter({from, to, title, body, fine, scroll, timer, options, kind}) → Promise<{scrolledToEnd, choice, timedOut}>
//     scroll:true tracks scroll-to-end (scrollTop + clientHeight ≥ scrollHeight − 4). timer: countdown (bill).
// dialog.whisper(text, sec?) → Promise   Hasol's channel: left edge, faint handwritten italic, breath noise only.
// Dark paper box at the bottom, 2 lines × 40 chars per box, typing 40 chars/s with a formant mumble.
// The Maleum speaks in a fixed-pitch monotone vowel 'eo' with a bit-crushed edge. E / Space / Enter / click advance.
import { h } from '../ui/ui.js';
import { MAIN_NPCS, fillTemplate, hashStr } from '../data/npcs.js';

export const LINE_MAX = 40;
export const LINES_PER_BOX = 2;
export const CHARS_PER_SEC = 40;

// ------------------------------------------------------------------ pure text helpers
const clen = (s) => Array.from(s).length;

/** Greedy word wrap at `max` characters (code points). Explicit \n kept. Over-long words are hard-split. */
export function wrapText(text, max = LINE_MAX) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    const words = para.split(/ +/).filter((w) => w.length);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (let w of words) {
      while (clen(w) > max) {
        if (line) { out.push(line); line = ''; }
        const cs = Array.from(w);
        out.push(cs.slice(0, max).join(''));
        w = cs.slice(max).join('');
      }
      if (!w) continue;
      if (!line) line = w;
      else if (clen(line) + 1 + clen(w) <= max) line += ' ' + w;
      else { out.push(line); line = w; }
    }
    if (line) out.push(line);
  }
  while (out.length > 1 && out[out.length - 1] === '') out.pop();
  while (out.length > 1 && out[0] === '') out.shift();
  return out;
}

/** Split items [{who, text}] into boxes of LINES_PER_BOX wrapped lines: [{who, text:'l1\nl2'}]. */
export function paginate(items, max = LINE_MAX, per = LINES_PER_BOX) {
  const pages = [];
  for (const it of items) {
    const ls = wrapText(it.text, max);
    for (let k = 0; k < ls.length; k += per) pages.push({ who: it.who, text: ls.slice(k, k + per).join('\n') });
  }
  return pages;
}

/** Normalize choice options to [{text, lie, disabled}]. */
export function normalizeOptions(options) {
  return (options || []).map((o) => (o && typeof o === 'object' ? { text: String(o.text ?? ''), lie: !!o.lie, disabled: !!o.disabled } : { text: String(o), lie: false, disabled: false }));
}

/** Scroll-to-end test used by terms scrolls and bills (GDD 23). */
export function atScrollEnd(el) { return !!el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4; }

const isSyllable = (ch) => {
  const c = ch.charCodeAt(0);
  return (c >= 0xac00 && c <= 0xd7a3) || (c >= 0x3131 && c <= 0x318e) || /[A-Za-z0-9]/.test(ch);
};
const PAUSES = { '.': 0.18, '?': 0.2, '…': 0.28, ',': 0.1, '—': 0.14 };

// ------------------------------------------------------------------ formant voice
const VOWELS = { a: [800, 1250], e: [520, 1850], i: [310, 2350], o: [500, 880], u: [350, 760] };
const VOWEL_KEYS = Object.keys(VOWELS);
const EO = [600, 1000]; // 'ㅓ' — the Maleum's only vowel

class FormantVoice {
  constructor(audio) { this.audio = audio; this.ctx = null; this.lastT = 0; }

  _ready() {
    const a = this.audio;
    if (!a || !a.started || !a.ctx || !a.sfxBus) return false;
    if (this.ctx === a.ctx) return true;
    try {
      const c = a.ctx;
      const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 160;
      const sub = c.createOscillator(); sub.type = 'triangle'; sub.frequency.value = 160;
      const subG = c.createGain(); subG.gain.value = 0.4;
      const src = c.createGain(); src.gain.value = 1;
      osc.connect(src); sub.connect(subG).connect(src);
      const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 6;
      const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 9;
      const g1 = c.createGain(); g1.gain.value = 1.2;
      const g2 = c.createGain(); g2.gain.value = 0.7;
      src.connect(f1).connect(g1); src.connect(f2).connect(g2);
      const env = c.createGain(); env.gain.value = 0;
      g1.connect(env); g2.connect(env);
      // 8-bit crush path for the Maleum voice (wet mix toggled per syllable)
      const crush = c.createWaveShaper();
      const N = 512, curve = new Float32Array(N);
      for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * 2 - 1; curve[i] = Math.round(x * 8) / 8; }
      crush.curve = curve;
      const dry = c.createGain(); dry.gain.value = 1;
      const wet = c.createGain(); wet.gain.value = 0;
      env.connect(dry); env.connect(crush).connect(wet);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000; lp.Q.value = 0.5;
      const out = c.createGain(); out.gain.value = 0.6;
      dry.connect(lp); wet.connect(lp); lp.connect(out).connect(a.sfxBus);
      osc.start(); sub.start();
      Object.assign(this, { ctx: c, osc, sub, f1, f2, env, out, dry, wet, lp });
      this._noise = null;
      return true;
    } catch (_) { return false; }
  }

  /** One mumbled syllable. pitch: base Hz. opts: {formant, mul, volume, dur, mono (Maleum)} */
  syllable(pitch, opts = {}) {
    if (!pitch || !this._ready()) return;
    const c = this.ctx, t = c.currentTime;
    if (t - this.lastT < 0.05) return;
    this.lastT = t;
    const mono = !!opts.mono;
    const v = mono ? EO : VOWELS[VOWEL_KEYS[(Math.random() * VOWEL_KEYS.length) | 0]];
    const fm = opts.formant ?? 1;
    const f0 = mono ? pitch : pitch * (opts.mul ?? 1) * (0.95 + Math.random() * 0.1);
    const dur = opts.dur ?? (mono ? 0.09 : 0.08);
    const peak = 0.42 * (opts.volume ?? 1);
    try {
      for (const o of [this.osc, this.sub]) {
        o.frequency.cancelScheduledValues(t);
        o.frequency.setValueAtTime(f0 * (mono ? 1 : 1.03), t);
        o.frequency.exponentialRampToValueAtTime(f0 * (mono ? 1 : 0.96), t + dur);
      }
      this.f1.frequency.setTargetAtTime(v[0] * fm, t, 0.01);
      this.f2.frequency.setTargetAtTime(v[1] * fm, t, 0.01);
      this.dry.gain.setTargetAtTime(mono ? 0.25 : 1, t, 0.005);
      this.wet.gain.setTargetAtTime(mono ? 0.9 : 0, t, 0.005);
      const g = this.env.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(peak, t + (mono ? 0.004 : 0.012));
      g.setTargetAtTime(peak * (mono ? 0.9 : 0.62), t + 0.02, 0.03);
      g.setTargetAtTime(0, t + dur, mono ? 0.008 : 0.022);
    } catch (_) { /* ignore scheduling races */ }
  }

  _noiseBuf() {
    const c = this.ctx;
    if (!this._noise) {
      const buf = c.createBuffer(1, c.sampleRate * 1.2, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (0.4 + 0.6 * Math.random());
      this._noise = buf;
    }
    return this._noise;
  }

  /** Paper rustle (letter open/close, scroll). */
  paper(volume = 1) {
    if (!this._ready()) return;
    const c = this.ctx;
    try {
      const t = c.currentTime;
      for (let k = 0; k < 3; k++) {
        const s = c.createBufferSource(); s.buffer = this._noiseBuf();
        const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1400 + k * 700;
        const g = c.createGain();
        const t0 = t + k * 0.08 + Math.random() * 0.03;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.07 * volume, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        s.connect(f).connect(g).connect(this.audio.sfxBus);
        s.start(t0, Math.random() * 0.5); s.stop(t0 + 0.22);
      }
    } catch (_) { /* ignore */ }
  }

  /** Hasol's channel: a breath (band-passed noise, slow in/out). No formant voice. */
  breath(volume = 1, dur = 1.4) {
    if (!this._ready()) return;
    const c = this.ctx;
    try {
      const t = c.currentTime;
      const s = c.createBufferSource(); s.buffer = this._noiseBuf(); s.loop = true;
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 0.8;
      f.frequency.setValueAtTime(700, t); f.frequency.linearRampToValueAtTime(1150, t + dur * 0.45); f.frequency.linearRampToValueAtTime(600, t + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05 * volume, t + dur * 0.4);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(this.audio.sfxBus);
      s.start(t); s.stop(t + dur + 0.05);
    } catch (_) { /* ignore */ }
  }

  /** Countdown tick (bill timer). */
  tick(volume = 1) {
    if (!this._ready()) return;
    const c = this.ctx;
    try {
      const t = c.currentTime;
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 880;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.03 * volume, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g).connect(this.audio.sfxBus); o.start(t); o.stop(t + 0.06);
    } catch (_) { /* ignore */ }
  }
}

// ------------------------------------------------------------------ visuals (GDD 3: desaturated, no bounce)
const CSS = `
#modal-layer.dlg-on { background: linear-gradient(to top, rgba(6,6,8,.55), rgba(6,6,8,0) 50%); }
.dlg-root { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; padding-bottom:max(24px, 4.5vh); cursor:pointer; }
.dlg-root.hidden { visibility:hidden; }
.dlg-box { position:relative; width:min(860px, 94vw); padding:26px 34px 22px; border:1px solid #3a342e;
  background: linear-gradient(180deg, rgba(26,23,20,.94), rgba(14,13,12,.95)); box-shadow: 0 18px 50px rgba(0,0,0,.6); animation: dlgIn .35s ease-out; }
.dlg-box::before { content:''; position:absolute; left:0; right:0; top:0; height:1px; background:linear-gradient(90deg, transparent, rgba(216,200,176,.25), transparent); }
.dlg-text { font-size:calc(var(--fs) * 1.12); line-height:1.75; min-height:3.5em; white-space:pre-wrap; word-break:keep-all; color:#d9d2c6; letter-spacing:.01em; }
.dlg-ghost { opacity:0; }
.dlg-box.narr .dlg-text { font-style:italic; color:#a39a8c; text-align:center; }
.dlg-box.sys { border-color:#8fa6c8; background:rgba(8,10,16,.92); }
.dlg-box.sys .dlg-text { font-family:"D2Coding","Consolas",monospace; color:#cfe3ff; font-size:calc(var(--fs) * 1.0); }
.dlg-box.hand .dlg-text { font-family:"Nanum Pen Script","Gaegu","Gamja Flower",cursive; font-style:italic; color:#d8c8b0; font-size:calc(var(--fs) * 1.3); }
.dlg-name { position:absolute; left:22px; top:0; transform:translateY(-60%); display:flex; align-items:center; gap:8px;
  padding:4px 14px 4px 10px; font-weight:700; font-size:calc(var(--fs) * .92); background:#17140f; color:var(--npc, #c9c0b2);
  border:1px solid var(--npc, #6f747c); border-left-width:3px; white-space:nowrap; letter-spacing:.06em; }
.dlg-box.noname .dlg-name { display:none; }
.dlg-box.sys .dlg-name { font-family:"D2Coding","Consolas",monospace; background:#0b0e15; }
.dlg-lamp { width:7px; height:7px; background:var(--npc, #6f747c); opacity:.8; }
.dlg-next { position:absolute; right:22px; bottom:10px; color:#8a8174; font-size:12px; opacity:0; transition:opacity .2s; }
.dlg-next.on { opacity:.8; }
.dlg-hint { position:absolute; left:34px; bottom:6px; font-size:11px; opacity:.32; color:#a39a8c; }
.dlg-hint .key { font-size:10px; }
.dlg-choices { width:min(860px, 94vw); display:flex; flex-direction:column; align-items:flex-end; gap:7px; margin-bottom:14px; padding-right:10px; }
.dlg-timer { align-self:flex-end; font-family:"D2Coding","Consolas",monospace; font-size:13px; color:#cfe3ff; opacity:.8; margin-bottom:2px; }
.dlg-timer.warn { color:#c86a62; }
.dlg-opt { display:flex; align-items:center; gap:10px; padding:8px 18px 8px 10px; border:1px solid #3a342e; background:rgba(20,18,16,.94);
  font-size:calc(var(--fs) * 1.0); color:#cfc7ba; cursor:pointer; transition: border-color .15s, background .15s, transform .15s; animation: dlgOpt .3s both; }
.dlg-opt.sel { border-color:#9c5a34; background:rgba(40,30,22,.96); transform:translateX(-6px); }
.dlg-opt.picked { border-color:#ff7a2a; color:#f0e6d6; }
.dlg-opt.locked { opacity:.32; text-decoration:line-through; cursor:default; }
.dlg-opt.held { opacity:.45; cursor:default; }
.dlg-optk { display:inline-flex; align-items:center; justify-content:center; width:1.5em; height:1.5em; font-size:.75em; font-weight:700;
  border:1px solid #5a5248; color:#a39a8c; }
.dlg-opt.sel .dlg-optk { border-color:#ff7a2a; color:#ff7a2a; }
@keyframes dlgIn { from { transform:translateY(10px); opacity:0; } }
@keyframes dlgOpt { from { opacity:0; transform:translateY(6px); } }

.ltr-wrap { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(6,6,8,.55); cursor:default; }
.ltr-paper { position:relative; width:min(560px, 92vw); max-height:84vh; overflow:auto; padding:30px 40px 22px; color:#2c2620;
  background-color:#b9ad97; background-size:cover; background-position:center; box-shadow:0 22px 60px rgba(0,0,0,.7); animation: ltrIn .6s ease-out both; }
.ltr-paper.scroll { background-color:#a99d86; border-top:10px solid #4a3f33; border-bottom:10px solid #4a3f33; }
.ltr-paper.sysdoc { font-family:"D2Coding","Consolas",monospace; }
.ltr-head { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; margin-bottom:12px; }
.ltr-meta { font-size:13px; line-height:1.55; padding-top:4px; color:#3a3128; }
.ltr-meta .lb { display:inline-block; font-size:10px; letter-spacing:2px; color:#5d5246; margin-right:8px; font-weight:700; }
.ltr-title { font-size:calc(var(--fs) * 1.05); font-weight:700; margin-bottom:8px; color:#221d18; }
.ltr-to { font-size:calc(var(--fs) * 1.0); font-weight:700; }
.ltr-hand { font-family:"Nanum Pen Script","Gaegu","Gamja Flower","Malgun Gothic",cursive; }
.ltr-body { font-size:calc(var(--fs) * 1.15); line-height:1.95em; white-space:pre-wrap; word-break:keep-all; min-height:5em; padding:2px 4px; color:#241e18;
  background-image: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0, rgba(0,0,0,0) calc(1.95em - 1px), rgba(60,48,36,.22) calc(1.95em - 1px), rgba(60,48,36,.22) 1.95em); }
.ltr-paper.sysdoc .ltr-body { font-size:calc(var(--fs) * .92); line-height:1.8em; background-image:none; }
.ltr-fine { margin-top:22px; font-size:10px; line-height:1.4; color:#4a3f33; opacity:.85; }
.ltr-from { text-align:right; margin-top:12px; font-size:calc(var(--fs) * 1.15); color:#241e18; }
.ltr-foot { display:flex; justify-content:space-between; align-items:center; gap:10px; margin-top:16px; font-size:12px; color:#4a3f33; flex-wrap:wrap; }
.ltr-opts { display:flex; gap:8px; flex-wrap:wrap; margin-top:14px; }
.ltr-btn { font:inherit; font-size:13px; padding:7px 14px; background:#2a241e; color:#d9d2c6; border:1px solid #5a4e42; cursor:pointer; }
.ltr-btn:hover { border-color:#ff7a2a; }
.ltr-timer { font-family:"D2Coding","Consolas",monospace; font-size:14px; color:#7a1f18; }
.ltr-end { font-size:11px; color:#4a3f33; opacity:0; transition:opacity .4s; }
.ltr-end.on { opacity:.8; }
@keyframes ltrIn { 0% { opacity:0; transform: translateY(30px); } 100% { opacity:1; transform:none; } }

.dlg-whisper { position:absolute; left:3.2vw; top:38%; max-width:min(34vw, 420px); pointer-events:none; z-index:6;
  font-family:"Nanum Pen Script","Gaegu","Gamja Flower",cursive; font-style:italic; color:#d8c8b0; font-size:calc(var(--fs) * 1.45);
  line-height:1.5; text-shadow:0 0 12px rgba(0,0,0,.85); opacity:0; transform:translateX(-8px); transition:opacity .9s ease, transform 1.4s ease; word-break:keep-all; }
.dlg-whisper.on { opacity:.75; transform:none; }
`;

function injectCSS() {
  if (typeof document === 'undefined' || document.getElementById('dlg-style')) return;
  const s = document.createElement('style');
  s.id = 'dlg-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

let paperURL = null;
function paperTexture() {
  if (paperURL !== null) return paperURL;
  const W = 600, H = 820;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  if (!c || !c.createLinearGradient) { paperURL = ''; return paperURL; }
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const g = c.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#c4b8a2'); g.addColorStop(0.55, '#b4a890'); g.addColorStop(1, '#9e927b');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  for (let i = 0; i < 1200; i++) {
    c.strokeStyle = `rgba(${60 + rnd() * 30 | 0},${48 + rnd() * 20 | 0},36,${0.03 + rnd() * 0.06})`;
    c.lineWidth = 0.6 + rnd() * 0.8;
    const x = rnd() * W, y = rnd() * H, a = rnd() * Math.PI, l = 4 + rnd() * 18;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke();
  }
  // salt stains and soot speckles
  for (let i = 0; i < 26; i++) {
    const x = rnd() * W, y = rnd() * H, r = 10 + rnd() * 50;
    const rg = c.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(240,236,226,.10)'); rg.addColorStop(0.8, 'rgba(90,70,50,.08)'); rg.addColorStop(1, 'rgba(90,70,50,0)');
    c.fillStyle = rg; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 2200; i++) { c.fillStyle = `rgba(30,24,18,${0.05 + rnd() * 0.12})`; const s = rnd() < 0.9 ? 1 : 2; c.fillRect(rnd() * W, rnd() * H, s, s); }
  const vg = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.72);
  vg.addColorStop(0, 'rgba(40,30,20,0)'); vg.addColorStop(1, 'rgba(40,30,20,.45)');
  c.fillStyle = vg; c.fillRect(0, 0, W, H);
  try { paperURL = cv.toDataURL('image/jpeg', 0.84); } catch (_) { paperURL = ''; }
  return paperURL;
}

const SPEAKER_SYS = { name: '마름', color: '#cfe3ff', pitch: 104, formant: 1, mono: true, sys: true };

// ------------------------------------------------------------------ system
export const dialogSystem = {
  name: 'dialog',
  queue: [],
  cur: null,
  modalClose: null,
  letterClose: null,

  init(game) {
    this.game = game;
    injectCSS();
    this.voice = new FormantVoice(game.audio);
    this.queue = [];
    this.cur = null;
    this.modalClose = null;
    this.letterClose = null;
    this._idleT = 0;
    this._click = false;
    this._locked = false;
    this._wq = [];
    this._wCur = null;
    this._buildDom();
    const reset = () => { this.cancelAll(); this._clearWhispers(); };
    game.events.on('game:new', reset);
    game.events.on('game:loaded', reset);
  },

  get isOpen() { return !!this.modalClose || !!this.letterClose; },
  get busy() { return !!this.cur || this.queue.length > 0; },

  say(speakerId, lines, opts = {}) {
    if (!this.game) return Promise.resolve();
    const arr = Array.isArray(lines) ? lines : [lines];
    if (!arr.length) return Promise.resolve();
    return new Promise((resolve) => this.queue.push({ type: 'say', speakerId, lines: arr, opts: opts || {}, resolve }));
  },

  choose(speakerId, text, options, opts = {}) {
    if (!this.game || !Array.isArray(options) || !options.length) return Promise.resolve(0);
    const opt = normalizeOptions(options);
    this._applyCurseLock(opt);
    return new Promise((resolve) => this.queue.push({ type: 'choose', speakerId, lines: [text ?? ''], options: opt, opts: opts || {}, resolve }));
  },

  letter(data = {}) {
    if (!this.game) return Promise.resolve({});
    return new Promise((resolve) => this.queue.push({ type: 'letter', data: data || {}, opts: {}, resolve }));
  },

  /** Hasol's voice (GDD 5.2): faint handwriting at the left edge, breath only. Sequential; resolves when faded. */
  whisper(text, sec) {
    if (!this.game || !text) return Promise.resolve();
    const s = String(fillTemplate(text, this._vars()));
    const dur = sec ?? Math.max(2.6, Math.min(7, 1.6 + Array.from(s).length * 0.11));
    return new Promise((resolve) => { this._wq.push({ text: s, dur, resolve }); if (!this._wCur) this._nextWhisper(); });
  },

  /** Close everything now; pending promises resolve (choose → last option). */
  cancelAll() {
    const all = [this.cur, ...this.queue].filter(Boolean);
    this.queue = [];
    this.cur = null;
    for (const r of all) if (!r._resolved) { r._resolved = true; r.resolve(r.type === 'choose' ? this._fallbackIndex(r) : r.type === 'letter' ? {} : undefined); }
    if (this.letterClose) { const c = this.letterClose; this.letterClose = null; c(); }
    this._closeModal();
  },

  /** Voice blip for other systems. mono:true = Maleum. */
  blip(pitch, formant = 1, mul = 1, volume = 1, mono = false) { this.voice?.syllable(pitch, { formant, mul, volume, mono }); },
  breath(volume = 1) { this.voice?.breath(volume); },

  /** Resolve name/color/voice of a speaker id. */
  speaker(id, opts = {}) {
    const game = this.game;
    let info = null;
    if (id === 'maleum' || opts.voice === 'maleum') info = { ...SPEAKER_SYS };
    if (!info) { try { info = game.sys.npcs?.speakerInfo?.(id) || null; } catch (_) { info = null; } }
    if (!info && id && MAIN_NPCS[id]) {
      const d = MAIN_NPCS[id];
      info = { name: d.name, color: d.tag || d.color, pitch: d.pitch, formant: d.formant ?? 1, mono: !!d.maleum, sys: !!d.maleum };
    }
    if (!info && id === 'player') info = { name: this._playerName(), color: '#8a8580', pitch: 0, formant: 1 };
    if (!info && (!id || id === 'narrator' || id === 'none')) info = { name: '', color: '#6f747c', pitch: 0, formant: 1, narrator: true };
    if (!info) info = { name: String(id), color: '#6f747c', pitch: 140 + (hashStr(id) % 60), formant: 1 };
    info = { ...info };
    if (id === 'hasol') info.hand = true;
    if (opts.name != null) info.name = opts.name;
    if (opts.color) info.color = opts.color;
    if (opts.pitch != null) info.pitch = opts.pitch;
    if (opts.formant != null) info.formant = opts.formant;
    if (opts.voice === false) info.pitch = 0;
    return info;
  },

  // ---------------------------------------------------------------- helpers
  _playerName() {
    const g = this.game;
    try { const n = g.sys.stats?.displayName?.(); if (n) return n; } catch (_) { /* ignore */ }
    return g.state?.name || '낙과';
  },
  _vars() { return { player: this._playerName() }; },
  _fallbackIndex(req) {
    if (req.opts?.timeoutIndex != null) return req.opts.timeoutIndex;
    const n = req.options.length;
    for (let i = n - 1; i >= 0; i--) if (!req.options[i].disabled) return i;
    return 0;
  },
  _applyCurseLock(opt) {
    // 벙어리종 저주 (GDD 10.5): one random option locked.
    const curses = this.game?.state?.contracts?.curses || [];
    const cursed = curses.some((c) => (typeof c === 'string' ? c : c?.god) === 'beongeori');
    if (!cursed || opt.length < 2) return;
    const free = opt.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
    if (free.length < 2) return;
    opt[free[(Math.random() * free.length) | 0]].disabled = true;
  },

  // ---------------------------------------------------------------- DOM
  _buildDom() {
    this.elName = h('span.dlg-name-t');
    this.elNameTag = h('div.dlg-name', {}, h('span.dlg-lamp'), this.elName);
    this.elShown = h('span.dlg-shown');
    this.elGhost = h('span.dlg-ghost');
    this.elText = h('div.dlg-text', {}, this.elShown, this.elGhost);
    this.elNext = h('div.dlg-next', {}, '▾');
    this.elHint = h('div.dlg-hint', { html: '<span class="key">E</span> <span class="key">Space</span> 넘기기<span class="dlg-hint-esc"> · <span class="key">Esc</span> 건너뛰기</span>' });
    this.elHintEsc = this.elHint.querySelector('.dlg-hint-esc');
    this.elBox = h('div.dlg-box', {}, this.elNameTag, this.elText, this.elNext, this.elHint);
    this.elTimer = h('div.dlg-timer');
    this.elChoices = h('div.dlg-choices');
    this.elRoot = h('div.dlg-root', {}, this.elChoices, this.elBox);
    this.elRoot.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target.closest && e.target.closest('.dlg-opt'))) return;
      this._click = true;
    });
    this.elWhisper = h('div.dlg-whisper');
    (this.game.ui.root || document.body).appendChild(this.elWhisper);
  },

  _ensureModal() {
    const ui = this.game.ui;
    this.elRoot.classList.remove('hidden');
    if (this.modalClose) return;
    // ui.js keeps this object by reference, so escClose can be toggled while the modal stays open
    this._modalOpts = { silent: true, escClose: true, onClose: () => this._onModalClosed() };
    this.modalClose = ui.openModal(this.elRoot, this._modalOpts);
    ui.modalLayer?.classList.add('dlg-on');
    this._lastWho = undefined;
    this._syncLock();
  },

  _closeModal() {
    if (!this.modalClose) return;
    const c = this.modalClose;
    this.modalClose = null;
    this._closingSelf = true;
    c();
    this._closingSelf = false;
    this._setEscClose(true);
    this._modalOpts = null;
    this._afterModalGone();
  },

  /** Esc on choices is blocked (escClose false); otherwise Esc skips. */
  _setEscClose(on) {
    if (this._modalOpts) this._modalOpts.escClose = !!on;
    if (this.elHintEsc) this.elHintEsc.style.display = on ? '' : 'none';
  },

  _onModalClosed() {
    if (this._closingSelf) return;
    this.modalClose = null;
    this._modalOpts = null;
    const r = this.cur;
    if (r && r.type === 'choose' && !r._resolved && !r.pickDone) {
      // Never commit a story choice the player did not pick: Esc skips the remaining text to the question instead.
      const lastI = r.pages.length - 1;
      if (!(r.done && r.pi === lastI)) {
        this._showPage(r, lastI);
        r.shown = r.chars.length;
        this._render(r);
        r.done = true;
        r.holdT = 0;
        this.elNext.textContent = '■';
      }
      // reopen at once (inside ui.closeModal, before it sees an empty stack) so input/pointer lock never flicker
      this._ensureModal();
      if (r.optEls) this._setEscClose(false);
      return;
    }
    if (r && r.type !== 'letter') this._finish(r, r.type === 'choose' ? (r.pickDone && r.picked >= 0 ? r.picked : this._fallbackIndex(r)) : undefined);
    this._afterModalGone();
  },

  _afterModalGone() {
    this.game.ui.modalLayer?.classList.remove('dlg-on');
    try { this.game.sys.npcs?.setSpeaking?.(null); } catch (_) { /* ignore */ }
    this._syncLock();
  },

  _syncLock() {
    const p = this.game.player;
    if (!p) return;
    const want = this.isOpen;
    if (want && !this._locked) {
      // never lock a dead player: lock() → unlock() would stand the corpse back up with 0 HP in the middle of the death rewind
      if (p.state !== 'locked' && p.state !== 'dead') { p.lock('dialog'); this._locked = true; }
    } else if (!want && this._locked) {
      this._locked = false;
      if (p.lockReason === 'dialog') p.unlock();
    }
  },

  // ---------------------------------------------------------------- whisper channel
  _nextWhisper() {
    const w = this._wq.shift();
    this._wCur = w || null;
    if (!w) return;
    w.t = 0;
    this.elWhisper.textContent = w.text;
    this.elWhisper.classList.add('on');
    this.voice?.breath(0.9, Math.min(2.2, w.dur * 0.5));
    try { this.game.events.emit('hasol:whisper', { text: w.text }); } catch (_) { /* ignore */ }
  },
  _updateWhisper(rdt) {
    const w = this._wCur;
    if (!w) return;
    w.t += rdt;
    if (w.t >= w.dur && !w.fading) { w.fading = true; this.elWhisper.classList.remove('on'); }
    if (w.t >= w.dur + 0.9) { w.resolve(); this._nextWhisper(); }
  },
  _clearWhispers() {
    for (const w of [this._wCur, ...this._wq]) if (w) w.resolve();
    this._wq = []; this._wCur = null;
    this.elWhisper?.classList.remove('on');
  },

  // ---------------------------------------------------------------- flow
  _startNext() {
    const req = this.queue.shift();
    if (!req) return;
    const game = this.game;
    this.cur = req;
    req.t = 0;
    req.frame = game.frame;
    if (req.type === 'letter') { this._openLetter(req); return; }
    const vars = this._vars();
    const items = req.lines.map((l) => {
      if (l && typeof l === 'object') return { who: l.who ?? l.speaker ?? req.speakerId, text: fillTemplate(l.text ?? '', vars) };
      return { who: req.speakerId, text: fillTemplate(l ?? '', vars) };
    });
    req.pages = paginate(items);
    if (!req.pages.length) req.pages = [{ who: req.speakerId, text: '' }];
    if (req.type === 'choose') req.options = req.options.map((o) => ({ ...o, text: fillTemplate(o.text, vars) }));
    this._ensureModal();
    this._setEscClose(true);
    this._showPage(req, 0);
  },

  _showPage(req, i) {
    req.pi = i;
    const pg = req.pages[i];
    const info = this.speaker(pg.who, pg.who === req.speakerId ? req.opts : {});
    req.info = info;
    req.chars = Array.from(pg.text);
    req.shown = 0; req.acc = 0; req.pause = 0; req.done = false; req.holdT = 0; req.pageT = 0;
    req.question = /\?$/.test(pg.text.trim());
    this.elRoot.classList.remove('hidden');
    this.elBox.classList.toggle('noname', !info.name);
    this.elBox.classList.toggle('narr', !!info.narrator);
    this.elBox.classList.toggle('sys', !!info.sys);
    this.elBox.classList.toggle('hand', !!info.hand);
    this.elName.textContent = info.name || '';
    if (info.name) this.elNameTag.style.setProperty('--npc', info.color || '#6f747c');
    this._lastWho = pg.who;
    this.elShown.textContent = '';
    this.elGhost.textContent = pg.text;
    this.elNext.classList.remove('on');
    this.elChoices.innerHTML = '';
    req.optEls = null;
    this._setEscClose(true);
    try { this.game.sys.npcs?.setSpeaking?.(pg.who); } catch (_) { /* ignore */ }
    if (info.hand) this.voice?.breath(0.7, 1.1);
    // Maleum's monotone: A10's audio.maleumVoice(text) speaks the whole page; the per-character mono blips are skipped then
    req.extVoice = false;
    if (info.mono && info.pitch && typeof this.game.audio?.maleumVoice === 'function' && this.game.audio.started) {
      try { req.extVoice = this.game.audio.maleumVoice(pg.text) > 0; } catch (_) { req.extVoice = false; }
    }
    if (i > 0) this.game.audio.sfx?.('ui', { volume: 0.25, pitch: 0.7 });
  },

  _render(req) {
    const n = req.shown;
    this.elShown.textContent = req.chars.slice(0, n).join('');
    this.elGhost.textContent = req.chars.slice(n).join('');
  },

  _advancePressed(req) {
    const inp = this.game.input;
    const click = this._click;
    this._click = false;
    if (this.game.frame === req.frame || req.t < 0.08) return false;
    const k = inp.pressedThisFrame;
    return !!(inp.pressed('interact') || this._padAPressed() || k.has('Space') || k.has('Enter') || k.has('NumpadEnter') || click);
  },

  _padAPressed() {
    const inp = this.game.input;
    try {
      const s = inp._padState?.();
      return !!(s && s.jump && !(inp._prevPad && inp._prevPad.jump));
    } catch (_) { return false; }
  },

  _pollPadNav() {
    const inp = this.game.input;
    let ay = 0;
    try {
      inp._padState?.();
      if (inp.gamepadIndex >= 0) ay = (inp.padAxes && inp.padAxes[1]) || 0;
    } catch (_) { ay = 0; }
    const prev = this._padNavDir || 0;
    let dir = prev;
    if (ay < -0.6) dir = -1;
    else if (ay > 0.6) dir = 1;
    else if (Math.abs(ay) < 0.3) dir = 0;
    this._padNavDir = dir;
    this._padNavEdge = dir !== prev ? dir : 0;
  },

  _finish(req, value) {
    if (this.cur === req) this.cur = null;
    if (req._resolved) return;
    req._resolved = true;
    try { this.game.sys.npcs?.setSpeaking?.(null); } catch (_) { /* ignore */ }
    req.resolve(value);
  },

  _typeStep(req, dt) {
    const cps = CHARS_PER_SEC * (req.opts.speed ?? 1) * (req.info?.hand ? 0.7 : 1);
    if (req.pause > 0) { req.pause -= dt; return; }
    req.acc += dt * cps;
    let changed = false;
    while (req.acc >= 1 && req.shown < req.chars.length) {
      req.acc -= 1;
      const ch = req.chars[req.shown++];
      changed = true;
      if (isSyllable(ch)) this._voiceFor(req, ch);
      const p = PAUSES[ch];
      const next = req.chars[req.shown];
      if (p && next !== undefined && !PAUSES[next] && next !== '"' && next !== "'") { req.pause = p; req.acc = 0; break; }
    }
    if (changed) this._render(req);
  },

  _voiceFor(req, ch) {
    const info = req.info;
    if (!info || !info.pitch) return;
    if (info.mono) { if (!req.extVoice) this.voice.syllable(info.pitch, { mono: true, volume: 0.8 }); return; }
    const k = req.shown / Math.max(1, req.chars.length);
    let mul = 1.03 - 0.1 * k;
    if (req.question && k > 0.72) mul += 0.1 * ((k - 0.72) / 0.28);
    mul *= 1 + ((ch.charCodeAt(0) % 7) - 3) * 0.01;
    this.voice.syllable(info.pitch, { formant: info.formant ?? 1, mul, volume: 0.9 });
    try { this.game.sys.npcs?.talkPulse?.(req.pages[req.pi].who); } catch (_) { /* ignore */ }
  },

  _showChoices(req) {
    this.elChoices.innerHTML = '';
    // Esc must not commit a story choice: closeTopModal() now declines and game.js falls through to the pause menu
    this._setEscClose(false);
    req.sel = req.options.findIndex((o) => !o.disabled);
    if (req.sel < 0) req.sel = 0;
    req.picked = -1;
    req.optT = 0;
    const timer = +req.opts.timer || 0;
    req.timeLeft = timer > 0 ? timer : null;
    // 스트리머 모드 (screens settings.streamer / streamerDelay 10|20|30 s): options stay closed for the delay so chat can vote
    const S = this.game.settings || {};
    req.holdLeft = S.streamer && req.opts.streamer !== false ? Math.max(0, +S.streamerDelay || 20) : 0;
    if (req.timeLeft != null || req.holdLeft > 0) { this.elTimer.textContent = ''; this.elChoices.appendChild(this.elTimer); }
    req.optEls = req.options.map((o, i) => {
      const el = h(`div.dlg-opt${o.disabled ? '.locked' : ''}`, {
        style: { animationDelay: `${i * 0.06}s` },
        onmouseenter: () => { if (!o.disabled && req.sel !== i) { req.sel = i; this._markSel(req); this.game.audio.sfx?.('ui', { volume: 0.2, pitch: 1.1 }); } },
        onpointerdown: (e) => { e.stopPropagation(); if (e.button === 0 && !o.disabled && !(req.holdLeft > 0)) { req.sel = i; req.picked = i; } },
      }, h('span.dlg-optk', {}, String(i + 1)), o.text);
      this.elChoices.appendChild(el);
      return el;
    });
    this._markSel(req);
  },

  _markSel(req) {
    if (!req.optEls) return;
    req.optEls.forEach((el, i) => el.classList.toggle('sel', i === req.sel));
  },

  _step(req, dir) {
    const n = req.options.length;
    for (let k = 1; k <= n; k++) { const i = (req.sel + dir * k + n * 4) % n; if (!req.options[i].disabled) { req.sel = i; break; } }
    this._markSel(req);
    this.game.audio.sfx?.('ui', { volume: 0.25, pitch: 1.1 });
  },

  _updateChoice(req, dt, adv) {
    if (!req.optEls) this._showChoices(req);
    if (req.holdLeft > 0) {
      req.holdLeft -= dt;
      const s = Math.max(0, Math.ceil(req.holdLeft));
      if (s !== req._holdSec) { req._holdSec = s; this.elTimer.textContent = `선택까지 ${s}초`; this.elTimer.classList.remove('warn'); }
      if (req.holdLeft > 0) { req.optEls.forEach((el) => el.classList.add('held')); return; }
      req.optEls.forEach((el) => el.classList.remove('held'));
      this.elTimer.textContent = '';
      req.optT = 0;
    }
    req.optT += dt;
    const k = this.game.input.pressedThisFrame;
    const n = req.options.length;
    const nav = this._padNavEdge || 0;
    if (k.has('ArrowUp') || k.has('KeyW') || nav < 0) this._step(req, -1);
    if (k.has('ArrowDown') || k.has('KeyS') || nav > 0) this._step(req, 1);
    for (let i = 0; i < Math.min(9, n); i++) if ((k.has('Digit' + (i + 1)) || k.has('Numpad' + (i + 1))) && !req.options[i].disabled) { req.sel = i; req.picked = i; }
    if (adv && req.optT > 0.25 && !req.options[req.sel]?.disabled) req.picked = req.sel;
    if (req.timeLeft != null && req.picked < 0) {
      req.timeLeft -= dt;
      const s = Math.max(0, Math.ceil(req.timeLeft));
      if (s !== req._lastSec) { req._lastSec = s; this.elTimer.textContent = `남은 시간 ${s}초`; this.elTimer.classList.toggle('warn', s <= 5); if (s <= 5) this.voice?.tick(0.8); }
      if (req.timeLeft <= 0) { req.picked = this._fallbackIndex(req); req.timedOut = true; }
    }
    if (req.picked >= 0 && !req.pickDone) {
      req.pickDone = true;
      req.pickT = 0;
      req.optEls[req.picked]?.classList.add('picked');
      this.game.audio.sfx?.('ui', { volume: 0.5, pitch: 0.9 });
      const o = req.options[req.picked];
      const anyLie = req.options.some((x) => x.lie);
      const payload = { speaker: req.speakerId, index: req.picked, text: o?.text, lie: !!o?.lie, honest: anyLie && !o?.lie, timedOut: !!req.timedOut, village: req.opts.village };
      try { this.game.events.emit('dialog:choice', payload); } catch (_) { /* ignore */ }
      if (o?.lie) { try { this.game.events.emit('dialog:lie', payload); } catch (_) { /* ignore */ } }
    }
    if (req.pickDone) {
      req.pickT += dt;
      if (req.pickT > 0.2) { this.elChoices.innerHTML = ''; req.optEls = null; this._setEscClose(true); this._finish(req, req.picked); }
    }
  },

  update(dt, game) {
    if (!this.game) return;
    this._pollPadNav();
    const rdt = Math.min(0.1, dt / Math.max(0.0001, game.timeScale || 1)); // typing runs in real time
    this._updateWhisper(Math.min(0.1, dt > 0 ? rdt : 0.016));
    if (!this.cur && this.queue.length) this._startNext();
    const req = this.cur;
    if (!req) {
      this._click = false;
      if (this.modalClose) { this._idleT += rdt; if (this._idleT > 0.12) this._closeModal(); }
      return;
    }
    this._idleT = 0;
    req.t += rdt;
    if (req.type === 'letter') { this._updateLetter(req, rdt); return; }
    if (!this.modalClose) this._ensureModal();
    const adv = this._advancePressed(req);
    req.pageT += rdt;
    const last = req.pi >= req.pages.length - 1;
    if (!req.done) {
      if (adv && req.pageT > 0.05) { req.shown = req.chars.length; this._render(req); }
      else this._typeStep(req, rdt);
      if (req.shown >= req.chars.length) {
        req.done = true;
        req.holdT = 0;
        if (!(req.type === 'choose' && last)) this.elNext.classList.add('on');
        this.elNext.textContent = last ? '■' : '▾';
      }
      return;
    }
    req.holdT += rdt;
    if (req.type === 'choose' && last) { this._updateChoice(req, rdt, adv); return; }
    const auto = req.opts.auto;
    if (adv || (typeof auto === 'number' && req.holdT >= auto)) {
      if (!last) this._showPage(req, req.pi + 1);
      else this._finish(req);
    }
  },

  // ---------------------------------------------------------------- letters, bills, terms scrolls
  _openLetter(req) {
    const game = this.game;
    const d = req.data;
    if (this.modalClose) this.elRoot.classList.add('hidden');
    const vars = this._vars();
    const F = (s) => (s ? fillTemplate(s, vars) : '');
    const sysDoc = d.kind === 'scroll' || d.kind === 'bill' || !!d.sys;
    req.result = { scrolledToEnd: false, choice: null, timedOut: false };
    const endNote = h('span.ltr-end', {}, '끝까지 읽었다.');
    const timerEl = d.timer ? h('span.ltr-timer', {}, '') : null;
    const closeBtn = d.options?.length ? null : h('button.ltr-btn', { onclick: (e) => { e.stopPropagation(); req.closeReq = true; } }, d.closeLabel || '접기');
    const optWrap = d.options?.length ? h('div.ltr-opts', {}, ...d.options.map((o, i) => h('button.ltr-btn', { onclick: (e) => { e.stopPropagation(); req.result.choice = i; req.closeReq = true; } }, String(o?.text ?? o)))) : null;
    const paper = h(`div.ltr-paper${d.scroll ? '.scroll' : ''}${sysDoc ? '.sysdoc' : ''}`, {
      style: { backgroundImage: paperTexture() ? `url(${paperTexture()})` : 'none' },
      onpointerdown: (e) => e.stopPropagation(),
    },
      d.title ? h('div.ltr-title', {}, F(d.title)) : null,
      (d.to || d.from) ? h('div.ltr-head', {}, h('div.ltr-meta', {},
        d.to ? h('div.ltr-to', {}, h('span.lb', {}, '받는 이'), F(d.to)) : null,
        d.from && sysDoc ? h('div', { style: { marginTop: '4px' } }, h('span.lb', {}, '발행'), F(d.from)) : null,
      )) : null,
      h(`div.ltr-body${sysDoc ? '' : '.ltr-hand'}`, {}, F(d.body)),
      d.from && !sysDoc ? h('div.ltr-from.ltr-hand', {}, `— ${F(d.from)}`) : null,
      d.fine ? h('div.ltr-fine', {}, F(d.fine)) : null,
      optWrap,
      h('div.ltr-foot', {}, d.scroll ? endNote : h('span', { html: '<span class="key">E</span> 접기' }), timerEl, closeBtn),
    );
    req.paper = paper; req.endNote = endNote; req.timerEl = timerEl;
    req.timeLeft = d.timer ? +d.timer : null;
    const checkEnd = () => {
      if (!d.scroll || req.result.scrolledToEnd) return;
      if (atScrollEnd(paper)) { req.result.scrolledToEnd = true; endNote.classList.add('on'); try { game.events.emit('dialog:scrollEnd', { title: d.title }); } catch (_) { /* ignore */ } }
    };
    paper.addEventListener?.('scroll', () => { checkEnd(); if (!req._rustle || req.t - req._rustle > 0.6) { req._rustle = req.t; this.voice.paper(0.35); } });
    req.checkEnd = checkEnd;
    const wrap = h('div.ltr-wrap', {}, paper);
    this.letterClose = game.ui.openModal(wrap, {
      silent: true, escClose: !d.options?.length,
      onClose: () => {
        this.letterClose = null;
        this.voice.paper(0.6);
        this._finish(req, req.result);
        this._syncLock();
      },
    });
    this.voice.paper(1);
    this._syncLock();
  },

  _updateLetter(req, rdt) {
    const inp = this.game.input;
    const k = inp.pressedThisFrame;
    // short letters that fit without scrolling count as read once they have been on screen a moment
    if (req.data.scroll && !req.result.scrolledToEnd && req.t > 0.4) {
      const p = req.paper;
      if (p && p.scrollHeight && p.scrollHeight <= p.clientHeight + 4) req.checkEnd?.();
    }
    if (req.timeLeft != null && req.result.choice == null) {
      req.timeLeft -= rdt;
      const s = Math.max(0, Math.ceil(req.timeLeft));
      if (s !== req._lastSec) { req._lastSec = s; if (req.timerEl) req.timerEl.textContent = `${s}초`; if (s <= 5) this.voice?.tick(1); }
      if (req.timeLeft <= 0) { req.result.timedOut = true; req.closeReq = true; }
    }
    const pressed = !req.data.options?.length && (inp.pressed('interact') || this._padAPressed() || k.has('Enter') || k.has('NumpadEnter'));
    if (req.t > 0.35 && (pressed || req.closeReq)) {
      if (this.letterClose) this.letterClose(); else this._finish(req, req.result);
    }
    req.closeReq = false;
    if (!this.letterClose && this.cur === req) this._finish(req, req.result);
  },
};
