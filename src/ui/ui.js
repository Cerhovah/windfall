// Core DOM UI helpers shared by every screen: toasts, interaction prompt, banner, subtitles, fade, modal stack.
import { plain } from '../data/strings.js';

export class UI {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('ui');
    this.root.innerHTML = `
      <div id="hud-layer"></div>
      <div id="toasts"></div>
      <div id="prompt"></div>
      <div id="banner"><div class="b-title"></div><div class="b-sub"></div></div>
      <div id="subtitle"></div>
      <div id="screen-layer"></div>
      <div id="modal-layer"></div>
      <div id="fade"></div>
      <div class="click-to-play" id="click-to-play">클릭해서 계속하기</div>
      <div class="wf-notice" id="ui-notice"></div>
    `;
    this.hudLayer = this.root.querySelector('#hud-layer');
    this.toasts = this.root.querySelector('#toasts');
    this.promptEl = this.root.querySelector('#prompt');
    this.banner = this.root.querySelector('#banner');
    this.subtitleEl = this.root.querySelector('#subtitle');
    this.screenLayer = this.root.querySelector('#screen-layer');
    this.modalLayer = this.root.querySelector('#modal-layer');
    this.modalLayer.addEventListener('mousedown', (e) => { if (e.target === this.modalLayer) e.preventDefault(); }); // 창 밖을 눌러도 초점은 창에 남는다
    window.addEventListener('keydown', (e) => this._tab(e), true);
    this.fadeEl = this.root.querySelector('#fade');
    this.clickToPlay = this.root.querySelector('#click-to-play');
    this.noticeEl = this.root.querySelector('#ui-notice');
    this.modals = [];
    this._bannerT = 0;
    this._subT = 0;
    this.clickToPlay.addEventListener('click', () => this.game.resumePlay());
    this.pointer = null; // 마지막으로 누른 자리 {x, y}: 되묻는 창의 '예'가 그 자리에 놓이지 않게(screens.confirm)
    window.addEventListener('pointerdown', (e) => { this.pointer = { x: e.clientX, y: e.clientY }; }, true);
  }

  /** Short notification. kind: '' | 'gold' */
  toast(text, kind = '', ms = 2600) {
    text = plain(this.game, text); // 자유 탐험: 진액 → 경험치, 소금(화폐) → 은화
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 450); }, ms);
  }

  /** Interaction hint near the bottom center; pass null to hide. */
  prompt(html) {
    if (!html) { this.promptEl.classList.remove('show'); this._promptHtml = null; return; }
    if (this._promptHtml !== html) { this.promptEl.innerHTML = plain(this.game, html); this._promptHtml = html; }
    this.promptEl.classList.add('show');
  }

  showBanner(title, sub = '', seconds = 3.5) {
    this.banner.querySelector('.b-title').textContent = plain(this.game, title);
    this.banner.querySelector('.b-sub').textContent = plain(this.game, sub); // 자유 탐험: 이야기 속 부제(이미 거둬진 마을 등)를 평범한 말로
    this.banner.classList.add('show');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.banner.classList.remove('show'), seconds * 1000);
  }

  subtitle(text, seconds = 3) {
    if (this.game.settings && this.game.settings.subtitles === false) return;
    this.subtitleEl.textContent = text;
    clearTimeout(this._subTimer);
    this._subTimer = setTimeout(() => { this.subtitleEl.textContent = ''; }, seconds * 1000);
  }

  fade(on, black = false) {
    this.fadeEl.classList.toggle('black', black);
    this.fadeEl.classList.toggle('on', on);
    return new Promise((r) => setTimeout(r, 650));
  }

  /**
   * Open a modal. `el` is an HTMLElement (usually .panel). Returns close function.
   * While any modal is open: gameplay input disabled, pointer lock released.
   * opts.onClose called when closed (Esc or close()).
   * opts.keys: 키보드로도 고른다. 맨 위의 창일 때 Tab이 그 창의 단추 사이만 돈다(_tab). 눌러서 다시 그려진 창에서는 눌렀던 자리부터 잇는다.
   */
  openModal(el, opts = {}) {
    const entry = { el, opts };
    this.modals.push(entry);
    el.classList.add('interactive');
    this.modalLayer.appendChild(el);
    this.modalLayer.classList.add('show');
    this.game.input.enabled = false;
    this.game.input.releaseLock();
    if (!opts.silent) this.game.audio.sfx('uiOpen');
    const close = () => this.closeModal(entry);
    entry.close = close;
    // 밑의 창에 초점이 남아 있으면 Enter가 가려진 단추를 누른다
    if (opts.keys || this.modals.some((m) => m !== entry && m.el.contains?.(document.activeElement))) this.focusPanel(el);
    return close;
  }

  _tab(e) {
    const top = this.modals[this.modals.length - 1];
    if (e.key !== 'Tab' || !top?.opts.keys || e.altKey || e.ctrlKey || e.metaKey) return;
    if (this.game.sys?.screens?._capture) return; // 새 키를 기다리는 중: 그 키가 Tab일 수 있다
    const all = [...top.el.querySelectorAll('button, input, select, textarea')].filter((q) => q.offsetParent !== null), L = all.filter((q) => !q.disabled), i = L.indexOf(document.activeElement);
    e.preventDefault(); e.stopPropagation();
    if (!L.length) return;
    let to = L[i >= 0 ? (i + (e.shiftKey ? -1 : 1) + L.length) % L.length : e.shiftKey ? L.length - 1 : 0];
    if (i < 0 && top.at >= 0) { // 눌러서 다시 그려졌다: 같은 단추로. 그 단추를 더 누를 수 없거나 단추의 수가 달라졌으면 닫는 단추로(Enter, Tab을 거듭 누르던 손이 옆의 물건을 사거나 특기를 고른다)
      const same = all.length === top.n && all[top.at];
      to = same && !same.disabled ? same : L.find((q) => /^(?:×|닫기|떠나기|돌아가기|나중에 고른다)$/.test(q.textContent.trim())) || L[0];
    }
    top.at = all.indexOf(to); top.n = all.length; to.focus();
  }

  /** 창에 초점을 준다: 여기서 Tab을 누르면 그 창의 첫 단추로 간다(초점이 없으면 게임이 Tab을 가져가 키보드로는 고를 수 없다). 첫 단추에 바로 주지는 않는다: 누르고 있던 Enter·Space가 그 단추를 누른다. */
  focusPanel(el = this.modals[this.modals.length - 1]?.el, keep = false) { // keep: 같은 쪽을 다시 그렸다. Tab은 눌렀던 자리로 돌아간다
    if (!el || typeof el.focus !== 'function') return;
    const m = this.modals.find((q) => q.el === el); if (m && !keep) m.at = -1;
    if (!el.hasAttribute?.('tabindex')) el.tabIndex = -1;
    el.style.outline = 'none';
    el.focus({ preventScroll: true });
  }

  closeModal(entry) {
    const i = this.modals.indexOf(entry);
    if (i < 0) return;
    this.modals.splice(i, 1);
    entry.el.remove();
    if (!entry.opts.silent) this.game.audio.sfx('uiClose');
    if (entry.opts.onClose) entry.opts.onClose();
    const top = this.modals[this.modals.length - 1];
    if (top && !top.el.contains?.(document.activeElement)) this.focusPanel(top.el);
    if (!this.modals.length) {
      this.modalLayer.classList.remove('show');
      this.game.input.enabled = true;
      if (this.game.mode === 'play') queueMicrotask(() => { if (!this.modals.length) this.game.requestLock(); });
    }
  }

  closeTopModal() {
    const top = this.modals[this.modals.length - 1];
    if (top && top.opts.escClose !== false) { top.close(); return true; }
    return false;
  }

  get modalOpen() { return this.modals.length > 0; }

  /** Full-screen screen (title, pause, etc.). Returns element. */
  setScreen(el) {
    this.screenLayer.innerHTML = '';
    if (el) { el.classList.add('interactive'); this.screenLayer.appendChild(el); }
  }

  showClickToPlay(on) { this.clickToPlay.classList.toggle('show', on); }

  /** Full-screen message above everything (the picture is gone, see Game._bindContextLoss). null hides it. */
  notice(text) {
    this.noticeEl.textContent = text || '';
    this.noticeEl.classList.toggle('show', !!text);
  }
}

/**
 * Phones and tablets: a finger is the only pointer (coarse, nothing fine attached) and there is no gamepad.
 * `win` is the window; a browser without matchMedia is taken for a desktop.
 */
export function needsDeviceNotice(win = window) {
  const mm = (q) => { try { return !!win.matchMedia?.(q)?.matches; } catch (_) { return false; } };
  if (!mm('(pointer: coarse)') || mm('(any-pointer: fine)')) return false;
  try { if ([...(win.navigator?.getGamepads?.() || [])].some(Boolean)) return false; } catch (_) { /* blocked: no gamepad to be seen */ }
  return true;
}

/** Shown once, before the heavy loading starts. Resolves on the button, or by itself when a gamepad or a mouse turns up. */
export function deviceNotice(win = window) {
  const KEY = 'windfall.deviceNotice';
  let seen = false;
  try { seen = win.localStorage.getItem(KEY) === '1'; } catch (_) { /* storage blocked */ }
  if (seen || !needsDeviceNotice(win)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const mouse = (e) => { if (e.pointerType === 'mouse') done(); };
    const done = () => {
      try { win.localStorage.setItem(KEY, '1'); } catch (_) { /* ignore */ }
      win.removeEventListener('gamepadconnected', done);
      win.removeEventListener('pointermove', mouse);
      el.remove(); resolve(true);
    };
    const el = h('div.wf-notice.show#device-notice', {},
      h('div', {}, '이 게임은 키보드와 마우스, 또는 게임패드가 있어야 할 수 있다.'),
      h('div.sub', {}, '화면을 눌러서는 움직일 수 없다. 컴퓨터에서 열거나 게임패드를 연결한다.'),
      h('button.btn.accent', { onclick: done }, '그래도 계속하기'));
    win.addEventListener('gamepadconnected', done);
    win.addEventListener('pointermove', mouse);
    win.document.body.appendChild(el);
  });
}

/** Tiny DOM helper: h('div.cls#id', {attrs}, children...) */
export function h(tag, attrs = {}, ...children) {
  const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) for (const part of m[2].match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}
