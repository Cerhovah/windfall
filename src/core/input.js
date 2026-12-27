// Keyboard + mouse (pointer lock) + gamepad input, unified into actions.

const DEFAULT_BINDINGS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  dodge: ['Space'],
  jump: ['AltLeft', 'AltRight', 'KeyB'], // B: a way to jump and glide without Alt (browser menus live on Alt)
  attackL: ['Mouse0'],
  attackH: ['Mouse2'],
  guard: ['KeyF'],
  lock: ['Mouse1', 'KeyT'],
  skill1: ['KeyQ'],
  skill2: ['KeyR'],
  skillM: ['KeyG'],
  weaponSkill: ['KeyZ'], // weapon skill (also: hold guard + attackH, pad LB+RT)
  flask: ['KeyC'],
  useItem: ['KeyV'],
  lantern: ['KeyL'],
  swap: ['KeyX'],
  interact: ['KeyE'],
  inventory: ['Tab', 'KeyI'],
  map: ['KeyM'],
  journal: ['KeyJ'],
  pause: ['Escape'],
  hotbar1: ['Digit1'], hotbar2: ['Digit2'], hotbar3: ['Digit3'], hotbar4: ['Digit4'],
  photo: ['KeyP'],
};

// Friendly names of key codes for prompts and HUD key caps. Left and right modifiers read the same on purpose:
// "Alt", not "AltLeft" (the settings screen has its own list that tells the two apart).
const CODE_LABELS = {
  AltLeft: 'Alt', AltRight: 'Alt', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', MetaLeft: 'Win', MetaRight: 'Win',
  Space: 'Space', Tab: 'Tab', Escape: 'Esc', Enter: 'Enter', NumpadEnter: 'Enter', Backspace: 'Bksp', CapsLock: 'Caps', ContextMenu: 'Menu',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  Insert: 'Ins', Delete: 'Del', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
  NumpadAdd: '숫자판 +', NumpadSubtract: '숫자판 -', NumpadMultiply: '숫자판 *', NumpadDivide: '숫자판 /', NumpadDecimal: '숫자판 .',
  Mouse0: '좌클릭', Mouse1: '휠 클릭', Mouse2: '우클릭', Mouse3: '마우스 4', Mouse4: '마우스 5',
};
/** Key code → short label for the player ('' for no code). */
export function codeLabel(code) {
  if (!code) return '';
  if (CODE_LABELS[code]) return CODE_LABELS[code];
  const m = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(code);
  // F1..F24 and anything unusual read fine as they are. Kept in the table: the HUD and the prompt ask every frame.
  return (CODE_LABELS[code] = m ? m[1] || m[2] || `숫자판 ${m[3]}` : code);
}

const ALT = new Set(['AltLeft', 'AltRight']);
const PAGE_KEYS = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'AltLeft', 'AltRight']);
/** Is this element a place where typing goes (then no key is taken from it)? */
export function isTextField(el) {
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  const tag = String(el.tagName).toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return tag === 'INPUT' && !/^(?:button|checkbox|radio|range|color|file|image|reset|submit)$/i.test(el.type || 'text');
}

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    this.down = new Set();
    this.pressedThisFrame = new Set();
    this.releasedThisFrame = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.mouseButtons = new Set();
    this.mousePressed = new Set();
    this.locked = false;
    this.enabled = true; // false while UI modal open
    this.sensitivity = 1;
    this.invertY = false;
    this.gamepadIndex = -1;
    this._prevPad = {};
    this.padAxes = [0, 0, 0, 0];
    // set by Game: () => true while a click on the canvas would (re)capture the mouse. That click is dropped
    // so it does not also swing. After two refused lock requests clicks pass through (no pointer lock here).
    this.swallowUnlockedClicks = null;
    this._swallowedBtn = null;
    this._lockRefused = 0;
    // set by Game: () => true while a run is on screen, also without pointer lock (an open menu, or a browser that refuses the lock).
    // There the few keys the page itself would react to stay with the game, as before: Tab closes the book instead of walking the focus out of the page.
    this.ownsPageKeys = null;

    window.addEventListener('keydown', (e) => {
      // before the repeat check: Alt held with W, D, E or F repeats, and every repeat could still open a browser menu
      if (this._guardsKey(e)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      this.pressedThisFrame.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      if (this._guardsKey(e)) e.preventDefault(); // releasing Alt alone focuses the menu bar on Windows
      this.down.delete(e.code);
      this.releasedThisFrame.add(e.code);
    });
    window.addEventListener('blur', () => this.down.clear());
    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked && document.pointerLockElement !== canvas && canvas.requestPointerLock && this._lockRefused < 2) {
        let swallow = false;
        try { swallow = !!this.swallowUnlockedClicks?.(); } catch (_) { swallow = false; }
        if (swallow) { this._swallowedBtn = e.button; if (e.button === 1) e.preventDefault(); return; }
      }
      this.mouseButtons.add(e.button);
      this.mousePressed.add(e.button);
      this.down.add('Mouse' + e.button);
      this.pressedThisFrame.add('Mouse' + e.button);
      if (e.button === 1) e.preventDefault();
    });
    window.addEventListener('mouseup', (e) => {
      if (this._swallowedBtn != null && e.button === this._swallowedBtn) { this._swallowedBtn = null; return; }
      this.mouseButtons.delete(e.button); this.down.delete('Mouse' + e.button); this.releasedThisFrame.add('Mouse' + e.button);
    });
    window.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this._lockRefused = 0;
    });
    document.addEventListener('pointerlockerror', () => { this._lockRefused++; });
    window.addEventListener('gamepadconnected', (e) => { this.gamepadIndex = e.gamepad.index; });
    window.addEventListener('gamepaddisconnected', () => { this.gamepadIndex = -1; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  requestLock() {
    if (!this.locked && this.canvas.requestPointerLock) {
      try { const p = this.canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (_) { /* ignore */ }
    }
  }
  releaseLock() { if (document.pointerLockElement) document.exitPointerLock(); }

  _codes(action) { return this.bindings[action] || []; }

  /** Is this key code used by any action right now? */
  isBound(code) {
    for (const a in this.bindings) if (this.bindings[a]?.includes(code)) return true;
    return false;
  }

  /** Should the browser's own reaction to this key event be stopped? While the mouse is captured: every bound key (and Alt). Never while typing. */
  _guardsKey(e) {
    if (isTextField(e.target) || isTextField(document.activeElement)) return false;
    if (this.locked) return ALT.has(e.code) || this.isBound(e.code);
    if (e.type === 'keyup' || e.repeat || !PAGE_KEYS.has(e.code)) return false;
    let own = false;
    try { own = !!this.ownsPageKeys?.(); } catch (_) { own = false; }
    return own && (e.target === document.body || ALT.has(e.code));
  }

  isDown(action) {
    if (!this.enabled && action !== 'pause') return false;
    if (this._codes(action).some((c) => this.down.has(c))) return true;
    return !!this._padState()[action];
  }

  pressed(action) {
    if (!this.enabled && !['pause', 'inventory', 'map', 'journal', 'interact'].includes(action)) return false;
    if (this._codes(action).some((c) => this.pressedThisFrame.has(c))) return true;
    const s = this._padState();
    return !!s[action] && !this._prevPad[action];
  }

  released(action) {
    if (this._codes(action).some((c) => this.releasedThisFrame.has(c))) return true;
    const s = this._padState();
    return !s[action] && !!this._prevPad[action];
  }

  mouseClicked(btn = 0) { return this.enabled && this.mousePressed.has(btn); }
  mouseHeld(btn = 0) { return this.enabled && this.mouseButtons.has(btn); }

  // movement vector in local space: x = strafe, y = forward
  moveVector() {
    if (!this.enabled) return { x: 0, y: 0 };
    let x = 0, y = 0;
    if (this.isDown('forward')) y += 1;
    if (this.isDown('back')) y -= 1;
    if (this.isDown('left')) x -= 1;
    if (this.isDown('right')) x += 1;
    const ax = this.padAxes[0], ay = -this.padAxes[1];
    if (Math.abs(ax) > 0.15 || Math.abs(ay) > 0.15) { x = ax; y = ay; }
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    return { x, y };
  }

  lookDelta() {
    if (!this.enabled) return { x: 0, y: 0 };
    let x = this.mouseDX * 0.0022 * this.sensitivity;
    let y = this.mouseDY * 0.0022 * this.sensitivity;
    const rx = this.padAxes[2], ry = this.padAxes[3];
    if (Math.abs(rx) > 0.12) x += rx * 0.045 * this.sensitivity;
    if (Math.abs(ry) > 0.12) y += ry * 0.035 * this.sensitivity;
    if (this.invertY) y = -y;
    return { x, y };
  }

  _padState() {
    if (this._padCache) return this._padCache;
    const s = {};
    if (this.gamepadIndex >= 0 && navigator.getGamepads) {
      const gp = navigator.getGamepads()[this.gamepadIndex];
      if (gp) {
        const b = (i) => gp.buttons[i] && gp.buttons[i].pressed;
        const lt = b(6);
        s.jump = b(0) && !lt; s.interact = b(0) && !lt; s.flask = b(2) && !lt; s.useItem = b(3) && !lt;
        s.dodge = b(1) && !lt; s.sprint = b(10); s.attackL = b(5); s.attackH = b(7); s.guard = b(4); s.lock = b(11);
        s.skill1 = lt && b(2); s.skill2 = lt && b(3); s.skillM = lt && b(1);
        s.inventory = b(8); s.pause = b(9); s.lantern = b(12); s.swap = b(13); s.hotbar1 = b(14); s.hotbar2 = b(15);
        this.padAxes = [gp.axes[0] || 0, gp.axes[1] || 0, gp.axes[2] || 0, gp.axes[3] || 0];
      }
    }
    this._padCache = s;
    return s;
  }

  // call at END of frame
  endFrame() {
    this._prevPad = this._padState();
    this._padCache = null;
    this.pressedThisFrame.clear();
    this.releasedThisFrame.clear();
    this.mousePressed.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
  }
  // call at START of frame
  beginFrame() { this._padCache = null; this._padState(); }
}
