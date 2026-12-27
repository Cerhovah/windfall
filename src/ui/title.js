// 타이틀(GDD §23): 잿빛 섬 원경 + 하늘을 도는 늘봄 사체 실루엣 + 흰 창 하나.
// 메뉴: 이어하기 / 새 게임(자유 탐험) / 이야기 모드 (구판) / 코드 / 설정. 슬롯 요약 {name, mode, chapter, ripen, deaths, bosses}.
// 새 게임은 등록 화면과 프롤로그 없이 첫 쉼터에서 바로 시작한다. 10화 이야기는 '이야기 모드 (구판)'에서 그대로 시작할 수 있다.
// 늘봄은 whale 시스템이 하늘에 띄워 두면 그쪽을 바라보고, 보이지 않으면 타이틀 전용 실루엣(드로콜 1)을 띄운다.
import * as THREE from 'three';
import { h } from './ui.js';
import { slotSummaries, deleteSlot, inspectSlot, readSpare } from '../core/save.js';
import { height } from '../world/heightfield.js';
import { chapterTitle } from '../data/maleum.js';

const LOOK_SKY = new THREE.Vector3(-120, 260, -60);

function whaleSilhouette() {
  const parts = [];
  const body = new THREE.IcosahedronGeometry(1, 1);
  body.scale(46, 15, 13);
  parts.push(body);
  const tail = new THREE.ConeGeometry(9, 40, 5, 1);
  tail.rotateZ(Math.PI / 2); tail.translate(-62, 2, 0);
  parts.push(tail);
  const fluke = new THREE.BoxGeometry(8, 2, 34);
  fluke.translate(-82, 4, 0); fluke.rotateZ(0.12);
  parts.push(fluke);
  for (const s of [-1, 1]) { const fin = new THREE.BoxGeometry(18, 1.5, 7); fin.rotateY(s * 0.5); fin.rotateX(s * 0.4); fin.translate(10, -8, s * 15); parts.push(fin); }
  // 갈비뼈처럼 드러난 등 줄기
  for (let i = 0; i < 6; i++) { const rib = new THREE.BoxGeometry(1.4, 9, 1.4); rib.translate(-24 + i * 9, 13, 0); parts.push(rib); }
  let pos = [];
  for (const g of parts) {
    const ng = g.index ? g.toNonIndexed() : g;
    pos = pos.concat(Array.from(ng.attributes.position.array));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  // 안개에 묻히지 않는 어두운 실루엣(하늘 앞의 검은 형체)
  const mat = new THREE.MeshBasicMaterial({ color: 0x1f2023, fog: false, transparent: true, opacity: 0.86, depthWrite: false });
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  return m;
}

export const titleSystem = {
  name: 'title',
  t: 3.2, // 처음 보이는 각도: 서쪽 바다 위에서 섬을 바라본다(0에서 시작하면 산허리 바로 옆이었다)
  init(game) {
    this.game = game;
    this._look = new THREE.Vector3();
    this._wp = new THREE.Vector3();
    game.events.on('game:ready', () => this.show());
    game.events.on('game:play', () => this._leave());
    // 다른 탭에서 하다가 돌아왔다: 그 사이의 저장으로 기록 줄을 다시 적는다
    if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (document.visibilityState !== 'hidden' && game.mode === 'title' && !game.ui.modalOpen) this.show(); });
  },
  _whale() {
    const W = this.game.sys.whale;
    try { if (W?.isVisible?.() && W.pos && W.pos.y > 40) return W.pos; } catch (_) { /* whale 없음 */ }
    return null;
  },
  updateCamera(dt, game) {
    this.t += dt * 0.03;
    const cx = -300, cz = 330;
    // 도는 중심을 들판 쪽으로 옮겼다: 착지 고원을 중심으로 돌면 동쪽에서 섬 한가운데 산허리(높이 320)를 스쳐 화면이 비탈로 덮였다
    const r = 300;
    const x = -420 + Math.cos(this.t) * r, z = 420 + Math.sin(this.t) * r;
    const ly = Math.max(height(cx, cz), 0) + 25;
    const wp = this._whale();
    if (this.sil) {
      const show = !wp;
      this.sil.visible = show;
      if (show) {
        const a = this.t * 1.8;
        this.sil.position.set(-120 + Math.cos(a) * 260, 300 + Math.sin(a * 0.7) * 14, -60 + Math.sin(a) * 260);
        this.sil.rotation.set(0.05, -a - Math.PI / 2, Math.sin(a * 0.5) * 0.08);
      }
    }
    const tgt = wp || (this.sil?.visible ? this.sil.position : LOOK_SKY);
    // 섬 원경을 대부분 담도록 시선을 섬 쪽으로 기울인다(보는 곳은 착지 고원 바로 위와 하늘의 고래 사이)
    this._look.set(cx, ly, cz).lerp(tgt, 0.42);
    // 시선이 언덕에 묻히지 않게: 실제로 보는 방향의 부채꼴(±50°, 240 m) 안의 땅보다 늘 높이 뜬다. 가까운 비탈일수록 여유를 크게 둔다.
    let y = Math.max(height(x, z), 0) + 70;
    const fa = Math.atan2(this._look.x - x, this._look.z - z);
    for (let da = -0.9; da <= 0.91; da += 0.3) for (const d of [25, 60, 100, 150, 240]) {
      const need = Math.max(height(x + Math.sin(fa + da) * d, z + Math.cos(fa + da) * d), 0) + (d <= 100 ? 34 : 14);
      if (need > y) y = need;
    }
    // 카메라 곁(120 m 안, 사방)의 비탈보다도 높이: 산허리를 스치며 돌 때 화면 절반이 언덕으로 덮이던 문제
    for (let k = 0; k < 8; k++) for (const d of [30, 70, 120]) {
      const need = Math.max(height(x + Math.sin(k * Math.PI / 4) * d, z + Math.cos(k * Math.PI / 4) * d), 0) + 38;
      if (need > y) y = need;
    }
    this._camY = this._camY == null ? y : this._camY + (y - this._camY) * Math.min(1, dt * 1.2);
    y = Math.max(this._camY, Math.max(height(x, z), 0) + 30);
    game.camera.position.set(x, y, z);
    game.camera.lookAt(this._look);
    game.camera.fov = 52; game.camera.updateProjectionMatrix();
  },
  show() {
    const game = this.game;
    game.mode = 'title';
    game.input.releaseLock();
    game.hudVisible = false;
    if (!this.sil) { this.sil = whaleSilhouette(); game.scene.add(this.sil); }
    this.sil.visible = true;
    const slots = slotSummaries();
    const used = slots.filter((s) => !s.empty && !s.damaged).sort((a, b) => b.saved - a.saved);
    const broken = slots.filter((s) => s.damaged);
    const latest = used[0];
    const menu = h('div.menu');
    const meta = (s) => this._meta(s, true);
    if (latest) menu.appendChild(h('button.btn.accent', { onclick: () => this.continueSlot(latest.slot) }, '이어하기', h('span.meta', {}, `${latest.name} — ${meta(latest)}`)));
    if (used.length > 1) menu.appendChild(h('button.btn', { onclick: () => this.loadPicker() }, '기록 고르기'));
    for (const s of broken) menu.appendChild(h('button.btn', { onclick: () => this.damagedPanel(s.slot) }, '손상된 저장', h('span.meta', {}, `${s.slot}번 칸 · 읽을 수 없다. 남은 내용은 꺼낼 수 있다`)));
    menu.appendChild(h('button.btn' + (latest ? '' : '.accent'), { onclick: () => this.slotPicker('open') }, '새 게임', h('span.meta', {}, '자유 탐험')));
    menu.appendChild(h('button.btn.ghost', { onclick: () => this.slotPicker('story') }, '이야기 모드 (구판)'));
    menu.appendChild(h('button.btn.ghost', { onclick: () => game.sys.codes?.open?.() }, '코드'));
    menu.appendChild(h('button.btn.ghost', { onclick: () => game.sys.settings?.open?.() }, '설정'));
    const el = h('div.title-screen', {},
      // 마름의 환영 창은 이야기 기록을 이어 하는 사람에게만 보인다. 그 밖에는 자유 탐험 안내.
      latest?.mode === 'story'
        ? h('div.title-window', {}, '[안내] 환영합니다,', h('br'), '낙과 님.', h('br'), h('br'), '[안내] 이 정보는', h('br'), '정확합니다.')
        : h('div.title-window', {}, '자유 탐험', h('br'), '순서 없이 어디든 간다.', h('br'), h('br'), '쉼터에서 쉬고', h('br'), '레벨을 올린다.'),
      h('div.t1', {}, '낙과', h('small', {}, '落果')),
      h('div.t2', {}, '수확되지 않을 것'),
      h('div.t3', {}, 'WINDFALL · THE UNHARVESTED'),
      menu,
      h('div.foot', {}, '화면을 누르면 소리가 켜진다 · 키보드와 마우스 / 게임패드'),
    );
    game.ui.setScreen(el);
  },
  _leave() { if (this.sil) this.sil.visible = false; },
  /** 슬롯 한 줄 요약. 자유 탐험: 레벨·보스 수, 이야기 모드: 화·숙성·되감김. */
  _meta(s, long = false) {
    const spare = s.recovered ? ' · 예비 저장' : '';
    if (s.mode === 'open') return `자유 탐험 · 레벨 ${s.ripen} · 보스 ${s.bosses || 0}/4${spare}`;
    return (long ? `제${s.chapter}화 ${chapterTitle(s.chapter)} · 숙성 ${s.ripen} · 되감김 ${s.deaths}회` : `제${s.chapter}화 · 숙성 ${s.ripen} · 되감김 ${s.deaths}회`) + spare;
  },
  continueSlot(slot) {
    const game = this.game;
    game.audio.start();
    let spare = false, look = null, opened = false;
    try { look = inspectSlot(slot); spare = look.from === 'bak'; } catch (_) { /* ignore */ }
    try { opened = game.loadSlot(slot); } catch (e) { console.error('[continue]', e); }
    // 읽히기는 하지만 열리지 않는 저장: 바로 앞의 저장으로 한 번 더. 그것도 안 되면 손상된 저장으로 다룬다(버튼만 눌리고 아무 일도 없는 일이 없게)
    if (!opened && look?.state && !spare) {
      try { const st = readSpare(slot); if (st) { game.loadState(st); opened = spare = true; } } catch (e) { console.error('[continue, spare save]', e); }
    }
    if (!opened) {
      game.mode = 'title'; this.show();
      if (look?.state || look?.damaged) this.damagedPanel(slot);
      else game.ui.toast('이 칸의 기록은 지워져 있다.', '', 4000); // 다른 탭에서 비웠다
      return;
    }
    this._leave(); game.startPlay();
    // 미리 데우기가 덜 끝났으면 화면이 잠시 가려진다: 알림은 걷힌 뒤에
    if (spare) game.whenShown(() => game.ui.toast('마지막 저장이 깨져 있어 바로 앞의 저장으로 이어 한다.', '', 6000));
  },
  /** 열 수 없는 칸: 빈칸처럼 보이지 않게 하고, 남은 글자를 그대로 꺼낼 수 있게 한다. */
  damagedPanel(slot) {
    const game = this.game, look = inspectSlot(slot);
    const raw = look.raw || (look.state ? JSON.stringify(look.state) : '');
    const box = h('textarea.tw-codebox', { readonly: true, rows: 7 });
    box.value = raw;
    const status = h('div.tw-sub', { style: { minHeight: '1.4em' } }, `${raw.length}글자`);
    let close;
    const copy = async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(raw); ok = true; } catch (_) { box.focus(); box.select(); try { ok = document.execCommand('copy'); } catch (_) { ok = false; } }
      status.textContent = ok ? '복사했다.' : '복사가 막혔다. 위 글을 전부 선택해 직접 복사한다.';
    };
    const clear = async () => {
      if (!await this._confirm(`${slot}번 칸의 손상된 저장을 지운다. 되돌릴 수 없다.`, '지우기')) return;
      deleteSlot(slot); close(); this.show();
    };
    const panel = h('div.panel.tw.wf-slots', {}, h('h2', { style: { margin: '0 0 .3em', fontFamily: 'var(--serif)', letterSpacing: '.18em' } }, '손상된 저장'),
      h('div.tw-sub', {}, `${slot}번 칸의 저장을 열 수 없다. 저장된 글은 아래에 그대로 남아 있다.`),
      box, status,
      h('div.tw-dlg-btns', {}, h('button.btn', { onclick: copy }, '내용 복사'), h('button.btn.danger', { onclick: clear }, '이 칸 비우기'), h('button.btn.ghost', { onclick: () => close() }, '뒤로')));
    close = game.ui.openModal(panel);
  },
  _confirm(text, yes) {
    const S = this.game.sys.screens;
    if (S?.confirm) return S.confirm({ text, yes, no: '취소', danger: true });
    return Promise.resolve(window.confirm(text));
  },
  loadPicker() {
    const game = this.game;
    const panel = h('div.panel.tw.wf-slots', {}, h('h2', { style: { margin: '0 0 .9em', fontFamily: 'var(--serif)', letterSpacing: '.18em' } }, '기록'));
    let close;
    for (const s of slotSummaries()) {
      if (s.empty) continue;
      if (s.damaged) {
        panel.appendChild(h('button.btn.wf-slot.ghost', { onclick: () => { close(); this.damagedPanel(s.slot); } }, h('span', {}, `${s.slot}번 · ${s.name}`), h('span.meta', {}, '읽을 수 없다')));
        continue;
      }
      panel.appendChild(h('button.btn.wf-slot', { onclick: () => { close(); this.continueSlot(s.slot); } },
        h('span', {}, `${s.slot}번 · ${s.name}`), h('span.meta', {}, this._meta(s))));
    }
    panel.appendChild(h('button.btn.ghost', { onclick: () => close() }, '뒤로'));
    close = game.ui.openModal(panel);
  },
  /** mode: 'open'(새 게임, 자유 탐험) | 'story'(이야기 모드: 낙과 등록 화면과 프롤로그부터) */
  slotPicker(mode = 'open') {
    const game = this.game;
    game.audio.start();
    const story = mode === 'story';
    const panel = h('div.panel.tw.wf-slots', {}, h('h2', { style: { margin: '0 0 .3em', fontFamily: 'var(--serif)', letterSpacing: '.18em' } }, story ? '이야기 모드 (구판)' : '새 게임'),
      h('div.tw-sub', { style: { marginBottom: '.9em' } }, story ? '10화 이야기를 처음부터 시작한다. 저장할 칸을 고른다.' : '첫 쉼터에서 바로 시작한다. 저장할 칸을 고른다.'));
    let close;
    for (let s of slotSummaries()) {
      panel.appendChild(h('button.btn.wf-slot' + (s.empty ? '' : '.ghost'), { onclick: async () => {
        s = slotSummaries().find((q) => q.slot === s.slot) || s; // 목록을 띄워 둔 사이에 다른 탭에서 이 칸을 썼을 수 있다
        if (!s.empty) { const ok = await this._confirm(s.damaged ? `${s.slot}번 칸에는 손상된 저장이 있다. 지우고 새로 시작한다.` : `${s.slot}번 칸의 '${s.name}' 기록을 지우고 새로 시작한다.`, '지우고 시작'); if (!ok) return; }
        close();
        if (story) this.charSetup(s.slot); else this.startOpen(s.slot);
      } }, h('span', {}, `${s.slot}번 칸`), h('span.meta', {}, s.empty ? '비어 있음' : s.damaged ? '손상된 저장' : `${s.name} · ${this._meta(s)}`)));
    }
    panel.appendChild(h('button.btn.ghost', { onclick: () => close() }, '뒤로'));
    close = game.ui.openModal(panel);
  },
  /** 새 게임(자유 탐험): 등록 화면 없이 바로 시작한다. */
  startOpen(slot) {
    const game = this.game;
    this._leave();
    deleteSlot(slot);
    game.newGame(slot, '', { mode: 'open' });
    game.save();
    game.startPlay();
  },
  /** 이야기 모드: 낙과 등록 화면 → 프롤로그. */
  charSetup(slot) {
    const game = this.game;
    this._leave();
    if (game.sys.charSetup?.open) { game.sys.charSetup.open(slot); return; }
    game.newGame(slot, '정다온', { mode: 'story' });
    game.startPlay();
  },
};
