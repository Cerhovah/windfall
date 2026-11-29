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
    `;
    this.hudLayer = this.root.querySelector('#hud-layer');
    this.toasts = this.root.querySelector('#toasts');
    this.promptEl = this.root.querySelector('#prompt');
    this.banner = this.root.querySelector('#banner');
    this.subtitleEl = this.root.querySelector('#subtitle');
    this.screenLayer = this.root.querySelector('#screen-layer');
    this.modalLayer = this.root.querySelector('#modal-layer');
    this.fadeEl = this.root.querySelector('#fade');
    this.clickToPlay = this.root.querySelector('#click-to-play');
    this.modals = [];
    this._bannerT = 0;
    this._subT = 0;
    this.clickToPlay.addEventListener('click', () => this.game.resumePlay());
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
    if (this._promptHtml !== html) { this.promptEl.innerHTML = html; this._promptHtml = html; }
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
    return close;
  }

  closeModal(entry) {
    const i = this.modals.indexOf(entry);
    if (i < 0) return;
    this.modals.splice(i, 1);
    entry.el.remove();
    if (!entry.opts.silent) this.game.audio.sfx('uiClose');
    if (entry.opts.onClose) entry.opts.onClose();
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
