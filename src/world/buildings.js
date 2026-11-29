// Procedural low-poly buildings for the villages (GDD 3.4, 14.2, 15.3).
// Everything is appended into GeoBuilders (plain arrays) and merged into a handful of meshes per village:
//   static  → one MeshLambert with vertex colors + one shared Canvas atlas (thatch, stone, planks, signs…)
//   windows → one MeshBasic whose vertex colors the villages system rewrites when lights change
// Native villages (염막 · 쇠울음 · 이끼사원) get low thatched houses on stone walls, eave lamps, ropes and nets;
// 빙막 gets salvaged tents and subway debris; 빈울 keeps Tailwind Post's pastel models and colors untouched.
// A GeoBuilder `tone` darkens/desaturates reused old builders (lighthouse, pier, giant trees…) on the fly.
// Builders return plain metadata (world positions, colliders, anchors, emitters, animated props).
import * as THREE from 'three';
import { ROOF_COLORS, DOOR_COLORS, CLOTH_COLORS, NATIVE_DOOR_COLORS, TARP_COLORS, rotXZ, PO_LOCAL, nearRestSite } from '../data/villages.js';

const D2R = Math.PI / 180;

// =================================================================== atlas
const AT = 1024;
function rect(px, py, w, h, inset = 4) {
  return [(px + inset) / AT, 1 - (py + h - inset) / AT, (px + w - inset) / AT, 1 - (py + inset) / AT];
}
export const TILES = {
  red: rect(0, 0, 128, 128), blue: rect(128, 0, 128, 128), green: rect(256, 0, 128, 128),
  yellow: rect(384, 0, 128, 128), purple: rect(512, 0, 128, 128),
  planks: rect(640, 0, 128, 128), stone: rect(768, 0, 128, 128), logs: rect(896, 0, 128, 128),
  board: rect(0, 128, 128, 128), adobe: rect(128, 128, 128, 128), shingle: rect(256, 128, 128, 128),
  emblem: rect(384, 128, 128, 128), awning: rect(512, 128, 128, 128), moss: rect(640, 128, 128, 128),
  sail: rect(768, 128, 128, 128), bread: rect(896, 128, 128, 128),
  t_post: rect(0, 256, 512, 128, 2), t_bakery: rect(512, 256, 256, 128, 2), t_salt: rect(768, 256, 256, 128, 2),
  t_sallang: rect(0, 384, 256, 96, 2), t_mulbi: rect(256, 384, 256, 96, 2), t_guriul: rect(512, 384, 256, 96, 2),
  t_mossnest: rect(768, 384, 256, 96, 2), t_gimseorim: rect(0, 480, 256, 96, 2), t_mine: rect(256, 480, 256, 96, 2),
  t_keeper: rect(512, 480, 256, 96, 2), t_light: rect(768, 480, 256, 96, 2),
  // 낙과 additions (rows 576–800; the plain white region starts at y≈800)
  thatch: rect(0, 576, 128, 128), tarp: rect(128, 576, 128, 128), rust: rect(256, 576, 128, 128), slate: rect(384, 576, 128, 128),
  vending: rect(512, 576, 128, 128), carWin: rect(640, 576, 128, 128), net: rect(768, 576, 128, 128), paper: rect(896, 576, 128, 128),
  s_station: rect(0, 704, 384, 96, 2), s_line: rect(384, 704, 256, 96, 2), s_last: rect(640, 704, 384, 96, 2),
};
// New village names live on the old plaque slots (빈울 keeps the cheerful Tailwind plaque style).
TILES.t_binul = TILES.t_sallang; TILES.t_yeommak = TILES.t_mulbi; TILES.t_soeul = TILES.t_guriul;
TILES.t_iki = TILES.t_mossnest; TILES.t_bingmak = TILES.t_gimseorim; TILES.t_endfire = TILES.t_keeper;
const WHITE_U = 0.5, WHITE_V = 0.2; // canvas y≈820: plain white region

let _atlas = null;
/** Shared Canvas atlas texture (browser only). */
export function getAtlas() {
  if (_atlas) return _atlas;
  const cv = document.createElement('canvas');
  cv.width = cv.height = AT;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, AT, AT);
  drawPatterns(g);
  drawTexts(g);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  _atlas = tex;
  return tex;
}

function tile(g, px, py, fn) {
  g.save(); g.beginPath(); g.rect(px, py, 128, 128); g.clip(); g.translate(px, py); fn(g); g.restore();
}

function drawPatterns(g) {
  // red = striped tiles (horizontal courses)
  tile(g, 0, 0, (c) => {
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 2 ? '#d2d2d2' : '#ffffff'; c.fillRect(0, i * 16, 128, 16);
      c.fillStyle = '#a9a9a9'; c.fillRect(0, i * 16 + 13, 128, 3);
      c.fillStyle = '#bdbdbd';
      for (let x = (i % 2) * 12; x < 128; x += 24) c.fillRect(x, i * 16, 2, 13);
    }
  });
  // blue = wavy
  tile(g, 128, 0, (c) => {
    c.strokeStyle = '#a4a4a4'; c.lineWidth = 5;
    for (let y = 8; y < 140; y += 18) {
      c.beginPath();
      for (let x = -4; x <= 132; x += 4) { const yy = y + Math.sin((x / 32) * Math.PI * 2) * 5; if (x === -4) c.moveTo(x, yy); else c.lineTo(x, yy); }
      c.stroke();
    }
  });
  // green = checker
  tile(g, 256, 0, (c) => {
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { c.fillStyle = (i + j) % 2 ? '#b6b6b6' : '#ffffff'; c.fillRect(i * 16, j * 16, 16, 16); }
  });
  // yellow = dots
  tile(g, 384, 0, (c) => {
    c.fillStyle = '#a8a8a8';
    for (let j = 0; j < 7; j++) for (let i = 0; i < 8; i++) {
      c.beginPath(); c.arc(i * 18 + (j % 2) * 9 + 4, j * 19 + 9, 5.5, 0, Math.PI * 2); c.fill();
    }
  });
  // purple = scallop (fish scale)
  tile(g, 512, 0, (c) => {
    c.strokeStyle = '#9c9c9c'; c.lineWidth = 3;
    for (let j = 0; j < 10; j++) for (let i = -1; i < 8; i++) {
      const x = i * 18 + (j % 2) * 9 + 9, y = j * 14;
      c.beginPath(); c.arc(x, y, 9, 0, Math.PI); c.stroke();
    }
  });
  // planks (vertical boards)
  tile(g, 640, 0, (c) => {
    for (let i = 0; i < 8; i++) {
      c.fillStyle = i % 3 === 0 ? '#f2f2f2' : i % 3 === 1 ? '#ffffff' : '#e8e8e8'; c.fillRect(i * 16, 0, 16, 128);
      c.fillStyle = '#b0b0b0'; c.fillRect(i * 16, 0, 2, 128);
      c.fillStyle = '#d8d8d8'; c.fillRect(i * 16 + 6, (i * 37) % 128, 1, 40);
    }
  });
  // stone (irregular bricks)
  tile(g, 768, 0, (c) => {
    c.fillStyle = '#b8b8b8'; c.fillRect(0, 0, 128, 128);
    let seed = 7; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < 128; y += 21) {
      let x = -((y / 21) % 2) * 14;
      while (x < 128) { const w = 22 + r() * 16; const v = 228 + Math.floor(r() * 27); c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(x + 2, y + 2, w - 3, 18); x += w; }
    }
  });
  // logs (horizontal, shaded)
  tile(g, 896, 0, (c) => {
    for (let i = 0; i < 6; i++) {
      const y = i * 22;
      const grd = c.createLinearGradient(0, y, 0, y + 22);
      grd.addColorStop(0, '#c4c4c4'); grd.addColorStop(0.45, '#ffffff'); grd.addColorStop(1, '#bcbcbc');
      c.fillStyle = grd; c.fillRect(0, y, 128, 22);
    }
  });
  // notice board: cork + pinned notes (colored)
  tile(g, 0, 128, (c) => {
    c.fillStyle = '#c99a63'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#b88850'; for (let i = 0; i < 60; i++) c.fillRect((i * 53) % 128, (i * 29) % 128, 3, 3);
    const notes = [[10, 12, 46, 40, '#fff8ec', -0.08], [64, 10, 50, 36, '#ffe9a8', 0.06], [16, 64, 40, 48, '#d8f0ff', 0.05], [66, 58, 48, 52, '#ffd9e2', -0.05]];
    for (const [x, y, w, h, col, rot] of notes) {
      c.save(); c.translate(x + w / 2, y + h / 2); c.rotate(rot); c.fillStyle = col; c.fillRect(-w / 2, -h / 2, w, h);
      c.fillStyle = '#8a8a9a'; for (let k = 0; k < 4; k++) c.fillRect(-w / 2 + 6, -h / 2 + 10 + k * 8, w - 12 - (k % 2) * 8, 2);
      c.fillStyle = '#ff6b5a'; c.beginPath(); c.arc(0, -h / 2 + 4, 3, 0, Math.PI * 2); c.fill(); c.restore();
    }
  });
  // adobe speckles
  tile(g, 128, 128, (c) => {
    c.fillStyle = '#f4f4f4'; c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 260; i++) { const v = 215 + ((i * 37) % 40); c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect((i * 71) % 128, (i * 113) % 128, 3, 2); }
  });
  // shingles (neutral roofs)
  tile(g, 256, 128, (c) => {
    for (let j = 0; j < 8; j++) for (let i = -1; i < 8; i++) {
      const x = i * 20 + (j % 2) * 10, y = j * 16;
      c.fillStyle = (i + j) % 3 ? '#ededed' : '#ffffff'; c.fillRect(x + 1, y, 18, 15);
      c.fillStyle = '#b8b8b8'; c.fillRect(x, y + 13, 20, 3);
    }
  });
  // postbox emblem: cream disc with a red envelope and a wind swirl
  tile(g, 384, 128, (c) => {
    c.fillStyle = '#fff4dc'; c.beginPath(); c.arc(64, 64, 58, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#e2493c'; c.fillRect(30, 46, 68, 44);
    c.strokeStyle = '#fff4dc'; c.lineWidth = 5; c.beginPath(); c.moveTo(30, 46); c.lineTo(64, 74); c.lineTo(98, 46); c.stroke();
    c.strokeStyle = '#ffb347'; c.lineWidth = 5; c.beginPath(); c.arc(64, 64, 50, -2.6, -0.6); c.stroke();
  });
  // awning stripes (colored)
  tile(g, 512, 128, (c) => {
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#ef6a5a'; c.fillRect(i * 16, 0, 16, 128); }
    c.fillStyle = 'rgba(0,0,0,0.08)'; c.fillRect(0, 110, 128, 18);
  });
  // moss
  tile(g, 640, 128, (c) => {
    c.fillStyle = '#e8e8e8'; c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 160; i++) { const v = 200 + ((i * 41) % 55); c.fillStyle = `rgb(${v},${v},${v})`; c.beginPath(); c.arc((i * 59) % 128, (i * 97) % 128, 3 + (i % 4), 0, Math.PI * 2); c.fill(); }
  });
  // sail canvas with patches
  tile(g, 768, 128, (c) => {
    c.fillStyle = '#fbf5e6'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#e9dcc2'; for (let y = 0; y < 128; y += 20) c.fillRect(0, y, 128, 2);
    c.fillStyle = '#d8c7a6'; c.fillRect(70, 30, 30, 26); c.fillRect(18, 80, 24, 20);
  });
  // bread loaf crust (colored)
  tile(g, 896, 128, (c) => {
    const grd = c.createLinearGradient(0, 0, 0, 128); grd.addColorStop(0, '#f7c36b'); grd.addColorStop(1, '#c47a34');
    c.fillStyle = grd; c.fillRect(0, 0, 128, 128);
    c.strokeStyle = '#fbe1a6'; c.lineWidth = 6; for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(14 + i * 30, 20); c.lineTo(34 + i * 30, 108); c.stroke(); }
  });
  let seed = 11; const rr = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // thatch: layered straw strands (neutral, tinted by vertex color)
  tile(g, 0, 576, (c) => {
    c.fillStyle = '#d6d6d6'; c.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 520; i++) {
      const x = rr() * 128, y = rr() * 128, v = 170 + Math.floor(rr() * 85);
      c.strokeStyle = `rgb(${v},${v},${v})`; c.lineWidth = 1 + rr() * 1.5;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + (rr() - 0.5) * 6, y + 10 + rr() * 14); c.stroke();
    }
    c.fillStyle = 'rgba(0,0,0,0.18)'; for (let y = 22; y < 128; y += 26) c.fillRect(0, y, 128, 3);
  });
  // tarp: woven plastic + patches + creases
  tile(g, 128, 576, (c) => {
    c.fillStyle = '#e6e6e6'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#d2d2d2'; for (let i = 0; i < 128; i += 4) { c.fillRect(i, 0, 1, 128); c.fillRect(0, i, 128, 1); }
    c.fillStyle = '#bdbdbd'; c.fillRect(18, 20, 34, 26); c.fillRect(78, 70, 30, 40);
    c.strokeStyle = '#9a9a9a'; c.lineWidth = 2; c.strokeRect(18, 20, 34, 26); c.strokeRect(78, 70, 30, 40);
    c.strokeStyle = 'rgba(0,0,0,0.12)'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, 90); c.lineTo(128, 60); c.stroke();
  });
  // rust: corrugated sheet with blotches
  tile(g, 256, 576, (c) => {
    for (let i = 0; i < 16; i++) { c.fillStyle = i % 2 ? '#c8c8c8' : '#ededed'; c.fillRect(i * 8, 0, 8, 128); }
    for (let i = 0; i < 40; i++) { const v = 120 + Math.floor(rr() * 70); c.fillStyle = `rgba(${v},${v - 10},${v - 20},0.55)`; c.beginPath(); c.arc(rr() * 128, rr() * 128, 3 + rr() * 12, 0, Math.PI * 2); c.fill(); }
  });
  // slate: overlapping flat stones
  tile(g, 384, 576, (c) => {
    c.fillStyle = '#bcbcbc'; c.fillRect(0, 0, 128, 128);
    for (let j = 0; j < 8; j++) for (let i = -1; i < 7; i++) {
      const x = i * 20 + (j % 2) * 10, v = 200 + Math.floor(rr() * 50);
      c.fillStyle = `rgb(${v},${v},${v})`; c.fillRect(x + 1, j * 16 + 1, 18, 13);
    }
  });
  // vending machine front: product rows behind glass + slot panel (muted by vertex tint)
  tile(g, 512, 576, (c) => {
    c.fillStyle = '#2a2d30'; c.fillRect(0, 0, 128, 128);
    const cans = ['#8a4a42', '#4a6a7a', '#7a7a4a', '#5a5a62', '#8a6a42'];
    for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) {
      c.fillStyle = cans[(r * 3 + i) % cans.length]; c.fillRect(10 + i * 14, 10 + r * 20, 9, 14);
      c.fillStyle = '#9aa2a8'; c.fillRect(10 + i * 14, 26 + r * 20, 9, 2);
    }
    c.fillStyle = '#16181a'; c.fillRect(96, 8, 26, 82);
    c.fillStyle = '#5a6066'; c.fillRect(100, 20, 18, 6); c.fillRect(100, 34, 18, 10);
    c.fillStyle = '#101112'; c.fillRect(8, 96, 112, 24);
  });
  // carriage window: dark glass with reflected streaks
  tile(g, 640, 576, (c) => {
    c.fillStyle = '#1c2024'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = 'rgba(200,210,220,0.18)'; for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(i * 30, 0); c.lineTo(i * 30 + 14, 0); c.lineTo(i * 30 - 26, 128); c.lineTo(i * 30 - 40, 128); c.fill(); }
    c.strokeStyle = '#6a7076'; c.lineWidth = 6; c.strokeRect(3, 3, 122, 122);
  });
  // net: knotted mesh
  tile(g, 768, 576, (c) => {
    c.fillStyle = '#f2f2f2'; c.fillRect(0, 0, 128, 128);
    c.strokeStyle = '#7a7a7a'; c.lineWidth = 2;
    for (let i = -128; i < 256; i += 14) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + 128, 128); c.stroke(); c.beginPath(); c.moveTo(i, 128); c.lineTo(i + 128, 0); c.stroke(); }
  });
  // paper: official forms with ruled lines (마름 흔적, 금줄 종이)
  tile(g, 896, 576, (c) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#c8c8c8'; for (let y = 14; y < 128; y += 10) c.fillRect(10, y, 108 - (y % 30), 2);
    c.strokeStyle = '#b0b0b0'; c.lineWidth = 2; c.strokeRect(6, 6, 116, 116);
  });
}

function stationSign(g, px, py, w, h, main, sub, lineColor) {
  g.save(); g.translate(px, py);
  g.fillStyle = '#e8eaec'; g.fillRect(0, 0, w, h);
  g.fillStyle = lineColor; g.fillRect(0, 0, 18, h); g.fillRect(w - 18, 0, 18, h);
  g.fillStyle = '#26292c';
  g.font = `bold ${Math.round(h * 0.42)}px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(main, w / 2, h * 0.42, w - 60);
  if (sub) { g.font = `${Math.round(h * 0.2)}px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`; g.fillStyle = '#55595e'; g.fillText(sub, w / 2, h * 0.8, w - 60); }
  g.restore();
}

/** Charred-wood plaque with pale carved letters (native and outpost signs). */
function darkPlaque(g, px, py, w, h, text, size) {
  g.save();
  g.translate(px, py);
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, '#4a4038'); grd.addColorStop(1, '#2e2722');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#6a5e52'; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = '#cfc6b6';
  g.font = `bold ${size}px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Nanum Gothic", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.7)'; g.shadowOffsetY = 2; g.shadowBlur = 1;
  g.fillText(text, w / 2, h / 2 + 3, w - 30);
  g.restore();
}

function plaque(g, px, py, w, h, text, size) {
  g.save();
  g.translate(px, py);
  const grd = g.createLinearGradient(0, 0, 0, h);
  grd.addColorStop(0, '#9a6640'); grd.addColorStop(1, '#7a4c2e');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#e8c48a'; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = '#fff4dc';
  g.font = `bold ${size}px "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", "Nanum Gothic", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(40,20,10,0.6)'; g.shadowOffsetY = 3; g.shadowBlur = 2;
  g.fillText(text, w / 2, h / 2 + 3, w - 30);
  g.restore();
}
function drawTexts(g) {
  plaque(g, 0, 256, 512, 128, '바람우체국', 76);
  plaque(g, 512, 256, 256, 128, '빵집', 70);
  plaque(g, 768, 256, 256, 128, '갯벌 염전', 54);
  // the harvested village kept its sign; nobody repainted it
  plaque(g, 0, 384, 256, 96, '빈울', 58);
  darkPlaque(g, 256, 384, 256, 96, '염막', 56);
  darkPlaque(g, 512, 384, 256, 96, '쇠울음', 52);
  darkPlaque(g, 768, 384, 256, 96, '이끼사원', 48);
  darkPlaque(g, 0, 480, 256, 96, '빙막', 56);
  darkPlaque(g, 256, 480, 256, 96, '과심석 갱도', 40);
  darkPlaque(g, 512, 480, 256, 96, '끝불 오두막', 40);
  darkPlaque(g, 768, 480, 256, 96, '불지기 등대', 40);
  // 2호선 debris
  stationSign(g, 0, 704, 384, 96, '시청', '을지로입구 방면', '#3e7a4a');
  stationSign(g, 384, 704, 256, 96, '2호선', '내선순환', '#3e7a4a');
  stationSign(g, 640, 704, 384, 96, '막차', '00:47 · 운행 종료', '#7a3e3e');
}

// =================================================================== primitives
const PRIM = {};
function makePrism() {
  // triangle in the YZ plane (base z∈[-.5,.5] at y=0, apex y=1), extruded along x∈[-.5,.5]
  const A = [-0.5, 0, 0.5], B = [-0.5, 0, -0.5], C = [-0.5, 1, 0];
  const A2 = [0.5, 0, 0.5], B2 = [0.5, 0, -0.5], C2 = [0.5, 1, 0];
  const tris = [
    A2, B2, C2, // +x cap
    A, C, B, // -x cap
    A, A2, C2, A, C2, C, // front slope (+z)
    B, C, C2, B, C2, B2, // back slope (-z)
    A, B, B2, A, B2, A2, // bottom
  ];
  const pos = new Float32Array(tris.length * 3);
  tris.forEach((p, i) => pos.set(p, i * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(tris.length * 2), 2));
  g.computeVertexNormals();
  return g;
}
export function prim(key) {
  if (PRIM[key]) return PRIM[key];
  const [type, a, b] = key.split(':');
  let g;
  switch (type) {
    case 'box': g = new THREE.BoxGeometry(1, 1, 1); break;
    case 'cyl': g = new THREE.CylinderGeometry(0.5 * Number(b), 0.5, 1, Number(a)); g.translate(0, 0.5, 0); break;
    case 'cylc': g = new THREE.CylinderGeometry(0.5, 0.5, 1, Number(a)); break;
    case 'ico': g = new THREE.IcosahedronGeometry(0.5, Number(a)); break;
    case 'dome': g = new THREE.SphereGeometry(0.5, Number(a), Math.max(2, Number(a) >> 1), 0, Math.PI * 2, 0, Math.PI / 2); break;
    case 'prism': g = makePrism(); break;
    case 'quad': g = new THREE.PlaneGeometry(1, 1); break;
    case 'disc': g = new THREE.CircleGeometry(0.5, Number(a)); break;
    case 'torus': g = new THREE.TorusGeometry(0.5, Number(b), 4, Number(a)); break;
    default: throw new Error('unknown prim ' + key);
  }
  if (g.index) g = g.toNonIndexed();
  PRIM[key] = g;
  return g;
}

const _colors = new Map();
export function col(c) {
  if (c && c.isColor) return c;
  let v = _colors.get(c);
  if (!v) { v = new THREE.Color(c); _colors.set(c, v); }
  return v;
}
/** Shade a hex color (k<1 darker, k>1 lighter). Cached by string key. */
export function shade(hex, k) {
  const key = hex + '*' + k;
  let v = _colors.get(key);
  if (!v) { v = new THREE.Color(hex).multiplyScalar(k); _colors.set(key, v); }
  return v;
}

/**
 * Tones for reused Tailwind Post builders: HSL saturation × sat, lightness × light, then a pull toward `mix`.
 * They aim at the GDD 3.1 rule (채도 15–30 %).
 */
export const TONES = {
  dark: { id: 'dark', sat: 0.3, light: 0.62, mix: '#4a4641', k: 0.12 },
  coast: { id: 'coast', sat: 0.22, light: 0.6, mix: '#575551', k: 0.18 },
  rust: { id: 'rust', sat: 0.4, light: 0.58, mix: '#3f302a', k: 0.12 },
  moss: { id: 'moss', sat: 0.32, light: 0.5, mix: '#2f3c33', k: 0.2 },
  ash: { id: 'ash', sat: 0.18, light: 0.68, mix: '#8d8f93', k: 0.18 },
  bone: { id: 'bone', sat: 0.12, light: 0.78, mix: '#cfc8b8', k: 0.35 },
};
const _toned = new Map();
const _hsl = { h: 0, s: 0, l: 0 };
/** Toned copy of a color (cached). */
export function toned(c, tone) {
  const base = col(c);
  const key = tone.id + '|' + base.getHexString();
  let v = _toned.get(key);
  if (!v) {
    v = base.clone();
    v.getHSL(_hsl);
    v.setHSL(_hsl.h, _hsl.s * tone.sat, Math.min(1, _hsl.l * tone.light));
    if (tone.mix) v.lerp(col(tone.mix), tone.k || 0);
    _toned.set(key, v);
  }
  return v;
}

const _lifted = new Map();
/**
 * Lifted copy of a colour (cached): HSL lightness x up to `gain`, strongest on dark colours, fading to nothing at white.
 * A whole cluster built from a soot palette (쇠울음) stays in its hue family but stops rendering as black at noon.
 */
export function lifted(c, gain) {
  const key = gain + '|' + c.getHexString();
  let v = _lifted.get(key);
  if (!v) {
    v = c.clone();
    v.getHSL(_hsl);
    v.setHSL(_hsl.h, _hsl.s, Math.min(1, _hsl.l * (1 + (gain - 1) * Math.pow(1 - _hsl.l, 1.5))));
    _lifted.set(key, v);
  }
  return v;
}

const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3();
export function mat(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ');
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

// =================================================================== geometry builder
const _m = new THREE.Matrix4(), _nm = new THREE.Matrix3(), _v = new THREE.Vector3();
export class GeoBuilder {
  constructor(opts = {}) {
    this.useUV = opts.uv !== false;
    this.useNormal = opts.normal !== false;
    this.P = []; this.N = []; this.U = []; this.C = [];
    this.stack = [new THREE.Matrix4()];
    this.groups = [];
    this.tone = opts.tone || null;
    this.gain = opts.gain || 1; // lightness lift for every colour of this builder (see lifted())
  }
  /** Run fn with another tone (null = exact colors), then restore the previous one. */
  withTone(tone, fn) { const t = this.tone; this.tone = tone; try { return fn(); } finally { this.tone = t; } }
  get top() { return this.stack[this.stack.length - 1]; }
  get vertexCount() { return this.P.length / 3; }
  push(m) { this.stack.push(this.top.clone().multiply(m)); return this; }
  pushT(x, y, z, ry = 0) { return this.push(mat(x, y, z, 0, ry, 0)); }
  pop() { if (this.stack.length > 1) this.stack.pop(); return this; }

  add(g, local, color, uvRect) {
    const m = local ? _m.multiplyMatrices(this.top, local) : _m.copy(this.top);
    let c = this.tone ? toned(color, this.tone) : col(color);
    if (this.gain !== 1) c = lifted(c, this.gain);
    const pos = g.attributes.position.array;
    const n = pos.length / 3;
    const P = this.P, C = this.C;
    for (let i = 0; i < n; i++) {
      _v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).applyMatrix4(m);
      P.push(_v.x, _v.y, _v.z);
      C.push(c.r, c.g, c.b);
    }
    if (this.useNormal) {
      _nm.getNormalMatrix(m);
      const nor = g.attributes.normal.array, N = this.N;
      for (let i = 0; i < n; i++) {
        _v.set(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]).applyMatrix3(_nm).normalize();
        N.push(_v.x, _v.y, _v.z);
      }
    }
    if (this.useUV) {
      const U = this.U;
      if (uvRect) {
        const uv = g.attributes.uv.array;
        const du = uvRect[2] - uvRect[0], dv = uvRect[3] - uvRect[1];
        for (let i = 0; i < n; i++) U.push(uvRect[0] + uv[i * 2] * du, uvRect[1] + uv[i * 2 + 1] * dv);
      } else for (let i = 0; i < n; i++) U.push(WHITE_U, WHITE_V);
    }
    return this;
  }

  /** Record the vertices added inside fn() as a group tagged with `mode` (window lights). */
  group(mode, fn) {
    const start = this.vertexCount;
    fn();
    const count = this.vertexCount - start;
    if (count > 0) this.groups.push({ start, count, mode });
  }

  // --- convenience shapes (o: {rx, ry, rz, uv}) ---
  box(x, y, z, sx, sy, sz, c, o = {}) { return this.add(prim('box'), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, sx, sy, sz), c, o.uv); }
  /** cylinder with bottom at y; o.top = top radius ratio, o.seg */
  cyl(x, y, z, r, h, c, o = {}) {
    const key = `cyl:${o.seg || 8}:${(o.top ?? 1).toFixed(2)}`;
    return this.add(prim(key), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, r * 2, h, r * 2), c, o.uv);
  }
  cone(x, y, z, r, h, c, o = {}) { return this.cyl(x, y, z, r, h, c, { ...o, top: 0 }); }
  ball(x, y, z, sx, sy, sz, c, o = {}) { return this.add(prim(`ico:${o.detail || 0}`), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, sx, sy, sz), c, o.uv); }
  dome(x, y, z, r, h, c, o = {}) { return this.add(prim(`dome:${o.seg || 10}`), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, r * 2, h * 2, r * 2), c, o.uv); }
  prism(x, y, z, sx, sy, sz, c, o = {}) { return this.add(prim('prism'), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, sx, sy, sz), c, o.uv); }
  quad(x, y, z, sx, sy, c, o = {}) { return this.add(prim('quad'), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, sx, sy, 1), c, o.uv); }
  disc(x, y, z, r, c, o = {}) { return this.add(prim(`disc:${o.seg || 10}`), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, r * 2, r * 2, 1), c, o.uv); }
  torus(x, y, z, r, c, o = {}) { return this.add(prim(`torus:${o.seg || 10}:${o.tube || 0.14}`), mat(x, y, z, o.rx || 0, o.ry || 0, o.rz || 0, r * 2, r * 2, r * 2), c, o.uv); }
  /** rod (cylinder) between two local points */
  rod(ax, ay, az, bx, by, bz, r, c, seg = 5) {
    _dir.set(bx - ax, by - ay, bz - az);
    const len = _dir.length();
    if (len < 1e-4) return this;
    _dir.multiplyScalar(1 / len);
    _q.setFromUnitVectors(_up, _dir);
    const m = new THREE.Matrix4().compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _s.set(r * 2, len, r * 2));
    return this.add(prim(`cylc:${seg}`), m, c);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    if (this.useNormal) g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    if (this.useUV) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// =================================================================== shared helpers
/** Local→world helper for a placed object {x,y,z,rotY}. */
export function placer(o) {
  return {
    w(lx, ly, lz) { const [ox, oz] = rotXZ(lx, lz, o.rotY || 0); return { x: o.x + ox, y: o.y + ly, z: o.z + oz }; },
    box(list, lx, ly, lz, hx, hy, hz, lr = 0, extra = {}) {
      const [ox, oz] = rotXZ(lx, lz, o.rotY || 0);
      list.push({ type: 'box', x: o.x + ox, y: o.y + ly, z: o.z + oz, hx, hy, hz, rotY: (o.rotY || 0) + lr, ...extra });
    },
    cyl(list, lx, lz, r, y0, y1, extra = {}) {
      const [ox, oz] = rotXZ(lx, lz, o.rotY || 0);
      list.push({ type: 'cyl', x: o.x + ox, z: o.z + oz, r, y0: o.y + y0, y1: o.y + y1, ...extra });
    },
  };
}

const WOOD = '#8a5f3e', WOOD_D = '#6b4630', WOOD_L = '#b98a5c', STONE = '#bdb3a4', STONE_D = '#948a7d';
const GLOW_WARM = 'warm';
export const PALETTE = { WOOD, WOOD_D, WOOD_L, STONE, STONE_D };

const STYLES = {
  sallang: { wall: '#fbf1df', trim: '#8a5a3b', base: '#bcae9a', pitch: 36, fh: 2.7, frame: '#7a4e33', shutter: '#a9c49c', chim: '#c9a88a' },
  mulbi: { wall: '#f7f9fb', trim: '#5f86a0', base: '#d2c9b8', pitch: 30, fh: 2.6, band: '#86aec8', frame: '#4f7690', shutter: '#e9e2d0', chim: '#d6d0c6' },
  guriul: { wall: '#e6a26a', trim: '#7a4a2a', base: '#c98450', pitch: 17, fh: 2.8, frame: '#6b3f22', chim: '#d08e5c' },
  gimseorim: { wall: '#a2714a', trim: '#5e3d25', base: '#8f98a8', pitch: 42, fh: 2.6, frame: '#efe6d6', snow: '#f6f9ff', chim: '#9aa2ae' },
  mossnest: { wall: '#ad8a5e', trim: '#5e4630', moss: '#6f9e57', frame: '#5e4630', pitch: 0, fh: 2.6, chim: '#8f8a80' },
  mushroom: { wall: '#f4ecda', trim: '#b89a74', frame: '#8a6a48', pitch: 0, fh: 2.5, chim: '#8f8a80' },
  cabin: { wall: '#a2714a', trim: '#5e3d25', base: '#8f98a8', pitch: 40, fh: 2.6, frame: '#efe6d6', snow: '#f6f9ff', chim: '#9aa2ae' },
  stone: { wall: '#d9d2c6', trim: '#7d6f62', base: '#a59cb4', pitch: 34, fh: 2.6, frame: '#6d5a4c', chim: '#b3aa9c' },
};

function lightMode(tag) { return { type: tag || 'evening' }; }

/** Kinds built from the dark native/outpost parts (thatch, stone, tarps) rather than Tailwind's pastel houses. */
export const NATIVE_KINDS = new Set(['salt', 'mine', 'tent', 'mossnest', 'mushroom', 'cabin', 'native']);
const NATIVE_STYLES = {
  // 염막: salt-bleached daub over sea stones, nets and buoys
  salt: { stone: '#575551', wall: '#7d786c', timber: '#3e352c', thatch: '#6f6652', ridge: '#4f4838', base: '#46433f', chim: '#5a5248', rope: '#8a7f68' },
  // 쇠울음: soot-dark stone, rust patches, timber props
  mine: { stone: '#4a3d35', wall: '#5e4c40', timber: '#33281f', thatch: '#5e5444', ridge: '#40382c', base: '#3f302a', chim: '#4e3e34', rope: '#7a6a52' },
  // abandoned huts (얼어붙은 숲)
  cabin: { stone: '#5c6068', wall: '#6a6660', timber: '#3a342e', thatch: '#6a6a64', ridge: '#4a4a46', base: '#4a4c50', chim: '#5a5a58', rope: '#8a847a' },
  native: { stone: '#4a4641', wall: '#6a6356', timber: '#3a3028', thatch: '#655c4a', ridge: '#463f32', base: '#3f3b36', chim: '#55493e', rope: '#857a64' },
};

// =================================================================== houses
/**
 * Build one house into B (static) and Wn (windows). h: house record from layoutVillages (x,y,z,rotY,w,d,kind,tags,platform)
 * opts: { roofHex?, doorHex?, style?, noMailbox?, noPath? }
 * Returns meta { colliders, chimneyTop, roofTop, door, mailbox, cat, chickens, laundry }
 */
export function buildHouse(B, Wn, h, opts = {}) {
  const kind = opts.style || h.kind;
  const native = NATIVE_KINDS.has(kind);
  const S = STYLES[kind] || STYLES.sallang;
  const T = h.tags;
  const tarp = kind === 'tent';
  const roofHex = opts.roofHex || (tarp ? TARP_COLORS[T.roof] : native ? CLOTH_COLORS[T.roof] : ROOF_COLORS[T.roof]);
  const roofUV = opts.roofUV !== undefined ? opts.roofUV : native ? TILES.thatch : TILES[T.roof];
  const doorHex = opts.doorHex || (tarp ? TARP_COLORS[T.door === 'white' ? 'yellow' : T.door === 'brown' ? 'red' : 'blue'] : native ? NATIVE_DOOR_COLORS[T.door] : DOOR_COLORS[T.door]);
  const mode = opts.lightMode || lightMode(T.light);
  const pl = placer(h);
  const meta = { colliders: [], chimneyTop: null, roofTop: null, door: null, mailbox: null, cat: null, chickens: [], laundry: null, frontR: 0, lamp: null };
  const seed = (h.index || 0) * 7 + 3;
  B.pushT(h.x, h.y, h.z, h.rotY);
  Wn.pushT(h.x, h.y, h.z, h.rotY);
  let front; // z of the front wall surface
  let sideX; // half-width used for yard placement
  if (kind === 'mossnest' || kind === 'mushroom') {
    // tree-temple huts: the old round hut under a moss-thatch cone, toned to the wet forest
    const r = B.withTone(opts.tone === undefined ? TONES.moss : opts.tone, () => roundHut(B, Wn, h, S, kind, opts.roofHex || '#5d5a48', opts.roofUV !== undefined ? opts.roofUV : TILES.thatch, NATIVE_DOOR_COLORS[T.door], mode, meta, pl, seed));
    // dyed cloth tied around the roof cone (roof tag)
    B.withTone(null, () => B.cyl(0, meta.ridge - 1.1, 0, kind === 'mushroom' ? 2.4 : 1.36, 0.3, CLOTH_COLORS[T.roof], { seg: 10 }));
    front = r.front; sideX = r.sideX;
  } else if (tarp) {
    const r = B.withTone(null, () => tentHouse(B, Wn, h, roofHex, doorHex, mode, meta, pl, seed));
    front = r.front; sideX = r.sideX;
  } else if (native) {
    const r = B.withTone(null, () => nativeHouse(B, Wn, h, NATIVE_STYLES[kind] || NATIVE_STYLES.native, kind, roofHex, doorHex, mode, meta, pl, seed));
    front = r.front; sideX = r.sideX;
  } else {
    const r = gableHouse(B, Wn, h, S, kind, roofHex, roofUV, doorHex, mode, meta, pl, seed, opts);
    front = r.front; sideX = r.sideX;
  }
  if (!opts.noMailbox) {
    const mx = sideX + 0.35, mz = front + 1.9;
    if (native) {
      // 유품 단: a small shelf on a post where keepsakes are left for the family
      B.withTone(null, () => {
        B.box(mx, 0.6, mz, 0.12, 1.2, 0.12, '#3a2e24');
        B.box(mx, 1.22, mz, 0.6, 0.06, 0.42, '#4a3a2c');
        B.prism(mx, 1.5, mz, 0.7, 0.24, 0.52, '#3a2e24');
        B.cyl(mx, 1.25, mz, 0.15, 0.12, '#5a4a3e', { seg: 7, top: 1.25 });
      });
      meta.mailbox = pl.w(mx, 1.3, mz);
    } else {
      // mailbox post (front-right)
      B.box(mx, 0.55, mz, 0.12, 1.1, 0.12, WOOD_D);
      B.box(mx, 1.25, mz, 0.44, 0.34, 0.58, '#e8574a');
      B.box(mx, 1.44, mz, 0.38, 0.06, 0.54, '#c9453a');
      B.box(mx, 1.25, mz + 0.295, 0.3, 0.05, 0.02, '#5a2a24');
      B.box(mx + 0.25, 1.42, mz - 0.08, 0.03, 0.34, 0.03, WOOD_D);
      B.box(mx + 0.25, 1.56, mz + 0.02, 0.03, 0.14, 0.22, '#ffd36b');
      meta.mailbox = pl.w(mx, 1.25, mz);
    }
  }
  // stepping stones toward the street
  if (!h.platform && !opts.noPath) {
    const stone = native ? '#55524c' : '#d9cfbe';
    B.withTone(native ? null : B.tone, () => {
      for (let i = 0; i < 5; i++) {
        const jx = Math.sin(seed + i * 1.7) * 0.22;
        B.cyl(jx, 0, front + 1.2 + i * 1.05, 0.36 + (i % 2) * 0.05, 0.1, stone, { seg: 6, ry: i });
      }
    });
  }
  // yard
  B.withTone(native ? null : B.tone, () => yard(B, Wn, h, T.yard, front, sideX, meta, pl, seed, native));
  B.pop(); Wn.pop();
  meta.door = pl.w(0, 0, front + 1.5);
  return meta;
}

function addWindow(B, Wn, S, mode, lx, ly, lz, ry, o = {}) {
  const w = o.w || 0.86, hgt = o.h || 0.95;
  const [nx, nz] = [Math.sin(ry), Math.cos(ry)];
  B.box(lx, ly, lz, w + 0.22, hgt + 0.22, 0.12, S.frame, { ry });
  Wn.group(mode, () => Wn.quad(lx + nx * 0.07, ly, lz + nz * 0.07, w, hgt, '#ffffff', { ry }));
  B.box(lx + nx * 0.1, ly, lz + nz * 0.1, 0.06, hgt, 0.04, S.frame, { ry });
  B.box(lx + nx * 0.1, ly + 0.05, lz + nz * 0.1, w, 0.06, 0.04, S.frame, { ry });
  B.box(lx + nx * 0.12, ly - hgt / 2 - 0.12, lz + nz * 0.12, w + 0.36, 0.08, 0.24, S.frame, { ry });
  if (S.shutter && !o.noShutter) {
    const cx = Math.cos(ry), cz = -Math.sin(ry); // local +x of the window plane
    for (const sgn of [-1, 1]) {
      const d = sgn * (w / 2 + 0.33);
      B.box(lx + cx * d + nx * 0.05, ly, lz + cz * d + nz * 0.05, 0.42, hgt + 0.1, 0.05, S.shutter, { ry });
    }
  }
}

function gableHouse(B, Wn, h, S, kind, roofHex, roofUV, doorHex, mode, meta, pl, seed, opts) {
  const W = h.w, D = h.d, floors = h.tags.floors || 1;
  const base = kind === 'guriul' ? 0.25 : 0.35;
  const fh = S.fh;
  const eave = base + floors * fh;
  const p = S.pitch * D2R;
  const rise = (D / 2) * Math.tan(p);
  const ridge = eave + rise;
  const oh = kind === 'guriul' ? 0.35 : 0.5;
  const wallUV = kind === 'gimseorim' || kind === 'cabin' ? TILES.logs : kind === 'guriul' ? TILES.adobe : kind === 'stone' ? TILES.stone : null;
  // foundation + walls + gable
  B.box(0, base / 2, 0, W + 0.3, base, D + 0.3, S.base, { uv: TILES.stone });
  B.box(0, base + (floors * fh) / 2, 0, W, floors * fh, D, S.wall, { uv: wallUV });
  B.prism(0, eave, 0, W - 0.02, rise, D - 0.02, kind === 'gimseorim' || kind === 'cabin' ? S.trim : S.wall, { uv: kind === 'gimseorim' || kind === 'cabin' ? TILES.planks : wallUV });
  // roof slabs (front +z, back -z)
  const t = 0.22;
  const L = (D / 2 + oh) / Math.cos(p);
  for (const s of [1, -1]) {
    const dy = -Math.sin(p), dz = s * Math.cos(p);
    const ny = Math.cos(p), nz = s * Math.sin(p);
    const cy = ridge + 0.04 + dy * (L / 2) - ny * (t / 2);
    const cz = dz * (L / 2) - nz * (t / 2);
    B.box(0, cy, cz, W + oh * 2, t, L, roofHex, { rx: s * p, uv: roofUV });
  }
  B.box(0, ridge + 0.08, 0, W + oh * 2 + 0.1, 0.2, 0.38, shade(roofHex, 0.7));
  const front = D / 2;
  // style details
  if (kind === 'sallang') {
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2 + 0.02), base + (floors * fh) / 2, sz * (D / 2 + 0.02), 0.2, floors * fh, 0.2, S.trim);
    if (floors === 2) {
      B.box(0, base + fh, D / 2 + 0.04, W + 0.08, 0.18, 0.1, S.trim);
      B.box(0, base + fh, -D / 2 - 0.04, W + 0.08, 0.18, 0.1, S.trim);
    }
    // timber A-frame on both gables
    for (const sx of [-1, 1]) {
      const gx = sx * (W / 2 + 0.05);
      B.rod(gx, eave, -D / 2, gx, ridge - 0.1, 0, 0.08, S.trim, 4);
      B.rod(gx, eave, D / 2, gx, ridge - 0.1, 0, 0.08, S.trim, 4);
      B.rod(gx, eave + 0.05, -D / 2 + 0.2, gx, eave + 0.05, D / 2 - 0.2, 0.08, S.trim, 4);
    }
    // round attic windows on both gables
    for (const sx of [-1, 1]) {
      const gy = eave + rise * 0.42;
      B.disc(sx * (W / 2 + 0.03), gy, 0, 0.42, S.frame, { ry: sx * Math.PI / 2, seg: 10 });
      Wn.group(mode, () => Wn.disc(sx * (W / 2 + 0.06), gy, 0, 0.32, '#ffffff', { ry: sx * Math.PI / 2, seg: 10 }));
    }
  } else if (kind === 'mulbi') {
    B.box(0, base + 0.5, 0, W + 0.06, 1.0, D + 0.06, S.band, { uv: TILES.planks });
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2 + 0.02), base + (floors * fh) / 2, sz * (D / 2 + 0.02), 0.16, floors * fh, 0.16, S.trim);
    // buoys + life ring beside the door
    B.ball(-0.95, base + 2.3, D / 2 + 0.18, 0.28, 0.32, 0.28, '#ff8a4c');
    B.ball(-1.25, base + 2.0, D / 2 + 0.18, 0.24, 0.28, 0.24, '#ffffff');
    B.torus(W / 2 - 0.6, base + floors * fh - 0.7, D / 2 + 0.08, 0.32, '#ff6b5a', { seg: 10, tube: 0.18 });
  } else if (kind === 'guriul') {
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.cyl(sx * W / 2, 0, sz * D / 2, 0.34, eave + 0.15, S.wall, { seg: 8, uv: TILES.adobe });
    // vigas (beam ends) under the eaves
    for (const sz of [-1, 1]) for (let i = 0; i < 4; i++) {
      const x = -W / 2 + 0.8 + i * ((W - 1.6) / 3);
      B.cyl(x, eave - 0.35, sz * (D / 2 - 0.1), 0.11, 0.6, S.trim, { rx: sz * Math.PI / 2, seg: 6 });
    }
    // chili string by the door
    for (let i = 0; i < 6; i++) B.cone(0.95, base + 2.2 - i * 0.22, D / 2 + 0.12, 0.07, -0.2, '#d8342a', { seg: 5 });
    B.rod(0.95, base + 2.3, D / 2 + 0.12, 0.95, base + 1.0, D / 2 + 0.12, 0.015, WOOD_D, 3);
    // horno (clay oven) behind the house
    B.dome(-W / 2 + 0.9, 0, -D / 2 - 1.2, 0.8, 0.9, '#d38a58', { seg: 8, uv: TILES.adobe });
    B.box(-W / 2 + 0.9, 0.3, -D / 2 - 0.42, 0.34, 0.4, 0.1, '#5a3420');
    if (floors === 2) { // ladder on the side wall
      const lx = W / 2 + 0.25;
      for (const dz of [-0.3, 0.3]) B.box(lx, eave / 2 + 0.2, dz, 0.08, eave + 0.6, 0.08, WOOD, { rz: -0.12 });
      for (let i = 0; i < 8; i++) B.box(lx - 0.02 - i * 0.03, 0.5 + i * (eave / 8), 0, 0.06, 0.05, 0.62, WOOD_L);
    }
  } else if (kind === 'gimseorim' || kind === 'cabin') {
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2), base + (floors * fh) / 2, sz * (D / 2), 0.46, floors * fh, 0.46, S.wall, { uv: TILES.logs });
    // snow: ridge cap + eave strips + icicles + drifts
    B.box(0, ridge + 0.2, 0, W + oh * 2 + 0.05, 0.3, 0.8, S.snow);
    for (const s of [1, -1]) {
      const ez = s * (D / 2 + oh - 0.15);
      const ey = ridge - (D / 2 + oh - 0.15) * Math.tan(p) + 0.12;
      B.box(0, ey, ez, W + oh * 2, 0.18, 0.42, S.snow, { rx: s * p });
    }
    const ice = '#cfeaff';
    for (let i = 0; i < 7; i++) {
      const x = -W / 2 - oh + 0.5 + i * ((W + oh * 2 - 1) / 6);
      const y = ridge - (D / 2 + oh) * Math.tan(p) - 0.05;
      B.cone(x, y, D / 2 + oh - 0.08, 0.07, -(0.3 + ((i * 37 + seed) % 5) * 0.08), ice, { seg: 4 });
    }
    for (const [sx, sz] of [[-1, 1], [1, 1], [1, -1]]) B.ball(sx * (W / 2 + 0.5), 0.15, sz * (D / 2 + 0.4), 1.2, 0.5, 1.0, S.snow);
    // firewood stack on the left wall
    B.box(-W / 2 - 0.45, 0.6, -D / 4, 0.7, 1.2, 1.6, '#c89a6a', { uv: TILES.logs });
    B.box(-W / 2 - 0.45, 1.28, -D / 4, 0.85, 0.12, 1.8, S.snow);
  } else if (kind === 'stone') {
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2), base + (floors * fh) / 2, sz * (D / 2), 0.3, floors * fh, 0.3, STONE_D, { uv: TILES.stone });
  }
  // door + frame + step + awning in the roof color (roof color is readable from the street)
  const dx = 0;
  B.box(dx, base + 1.08, front + 0.02, 1.36, 2.24, 0.06, S.frame);
  B.box(dx, base + 1.0, front + 0.06, 1.06, 2.02, 0.1, doorHex, { uv: TILES.planks });
  B.box(dx + 0.36, base + 1.0, front + 0.13, 0.09, 0.09, 0.06, '#e8c35a');
  B.box(dx, 0.14, front + 0.5, 1.7, 0.28, 0.8, S.base, { uv: TILES.stone });
  B.box(dx, base + 2.42, front + 0.42, 1.75, 0.1, 0.92, roofHex, { rx: 0.32, uv: roofUV });
  for (const sx of [-0.75, 0.75]) B.box(dx + sx, base + 2.2, front + 0.28, 0.07, 0.4, 0.5, S.frame, { rx: -0.6 });
  // porch lamp
  B.box(dx - 1.0, base + 2.22, front + 0.14, 0.24, 0.32, 0.24, '#4a3a2e');
  Wn.group(mode, () => Wn.box(dx - 1.0, base + 2.19, front + 0.16, 0.17, 0.22, 0.17, '#ffffff'));
  // windows
  const winY = (f) => base + f * fh + 1.5;
  for (let f = 0; f < floors; f++) {
    const y = winY(f);
    if (f === 0) for (const sx of [-1, 1]) addWindow(B, Wn, S, mode, sx * Math.min(W / 2 - 0.95, 2.4), y - 0.1, front + 0.02, 0);
    else {
      const n = W > 6.6 ? 3 : 2;
      for (let i = 0; i < n; i++) addWindow(B, Wn, S, mode, (i - (n - 1) / 2) * ((W - 1.8) / Math.max(1, n - 1)) * (n === 3 ? 1 : 0.8), y - 0.1, front + 0.02, 0);
    }
    addWindow(B, Wn, S, mode, 0, y - 0.1, -D / 2 - 0.02, Math.PI);
    for (const sx of [-1, 1]) addWindow(B, Wn, S, mode, sx * (W / 2 + 0.02), y - 0.1, kind === 'sallang' ? 0 : 0.2, sx * Math.PI / 2, { noShutter: kind === 'sallang' });
  }
  // chimney on the back slope
  const side = seed % 2 ? 1 : -1;
  const cx = side * W * 0.28, cz = -D * 0.22;
  const roofY = ridge - Math.abs(cz) * Math.tan(p);
  const ctop = ridge + 0.95;
  B.box(cx, (roofY - 0.5 + ctop) / 2, cz, 0.7, ctop - roofY + 0.5, 0.7, S.chim, { uv: TILES.stone });
  B.box(cx, ctop + 0.08, cz, 0.88, 0.16, 0.88, shade(S.chim, 0.7));
  meta.chimneyTop = pl.w(cx, ctop + 0.3, cz);
  meta.roofTop = pl.w(0, ridge + 0.2, 0);
  meta.eave = eave; meta.ridge = ridge;
  // colliders: walls, lower roof band, ridge band (walkable roofs)
  const C = meta.colliders;
  pl.box(C, 0, eave / 2, 0, W / 2, eave / 2, D / 2, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.25, 0, W / 2 + oh * 0.6, Math.max(0.12, rise * 0.25), (D / 2) * 0.78, 0, { surface: 'wood' });
  if (rise > 0.8) {
    const y0 = eave + rise * 0.5, y1 = ridge - 0.1;
    pl.box(C, 0, (y0 + y1) / 2, 0, W / 2 + oh * 0.6, (y1 - y0) / 2, (D / 2) * 0.36, 0, { surface: 'wood' });
  }
  return { front, sideX: W / 2 };
}

function roundHut(B, Wn, h, S, kind, roofHex, roofUV, doorHex, mode, meta, pl, seed) {
  const floors = h.tags.floors || 1;
  const mush = kind === 'mushroom';
  const R = mush ? 2.35 : 2.6;
  const fh = S.fh;
  const base = 0.2;
  const eave = base + floors * fh;
  B.cyl(0, 0, 0, R + 0.2, base, '#6b4f36', { seg: 10, uv: TILES.planks });
  B.cyl(0, base, 0, R, floors * fh, S.wall, { seg: 10, top: mush ? 0.9 : 0.97, uv: mush ? null : TILES.planks });
  if (floors === 2) B.cyl(0, base + fh - 0.08, 0, R + 0.08, 0.18, S.trim, { seg: 10 });
  let roofTopY;
  if (mush) {
    const capR = R + 1.5, capH = 2.5;
    B.dome(0, eave - 0.35, 0, capR, capH, roofHex, { seg: 12, uv: roofUV });
    B.cyl(0, eave - 0.45, 0, capR * 0.98, 0.12, '#efe0c2', { seg: 12 });
    roofTopY = eave - 0.35 + capH;
    const C = meta.colliders;
    pl.cyl(C, 0, 0, R, 0, eave);
    pl.cyl(C, 0, 0, capR * 0.72, eave, eave - 0.35 + capH * 0.72, { surface: 'wood' });
  } else {
    const rr = R + 0.85, rh = 2.9;
    B.cone(0, eave - 0.12, 0, rr, rh, roofHex, { seg: 10, uv: roofUV });
    // moss tufts + top knob
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + seed;
      B.ball(Math.cos(a) * (rr - 0.25), eave - 0.05, Math.sin(a) * (rr - 0.25), 0.7, 0.32, 0.7, S.moss || '#6f9e57');
    }
    B.ball(0, eave - 0.12 + rh, 0, 0.36, 0.4, 0.36, S.moss || '#6f9e57');
    roofTopY = eave - 0.12 + rh;
    const C = meta.colliders;
    pl.cyl(C, 0, 0, R, 0, eave);
    pl.cyl(C, 0, 0, rr * 0.5, eave, eave + rh * 0.48, { surface: 'wood' });
  }
  const front = R;
  // door + step + awning
  B.box(0, base + 1.08, front - 0.02, 1.3, 2.22, 0.24, S.frame);
  B.box(0, base + 1.0, front + 0.08, 1.02, 2.0, 0.14, doorHex, { uv: TILES.planks });
  B.box(0.34, base + 1.0, front + 0.17, 0.09, 0.09, 0.06, '#e8c35a');
  B.box(0, base + 2.42, front + 0.42, 1.7, 0.1, 0.9, roofHex, { rx: 0.32, uv: roofUV });
  B.box(-0.95, base + 2.05, front + 0.16, 0.24, 0.32, 0.24, '#4a3a2e');
  Wn.group(mode, () => Wn.box(-0.95, base + 2.02, front + 0.18, 0.17, 0.22, 0.17, '#ffffff'));
  // windows around the drum
  for (let f = 0; f < floors; f++) {
    const y = base + f * fh + 1.35;
    for (const a of [0.85, -0.85, 1.9, -1.9, Math.PI]) {
      if (f === 0 && Math.abs(a) < 0.5) continue;
      const lx = Math.sin(a) * (R + 0.02), lz = Math.cos(a) * (R + 0.02);
      if (mush) {
        B.disc(lx, y, lz, 0.46, S.frame, { ry: a, seg: 10 });
        Wn.group(mode, () => Wn.disc(lx + Math.sin(a) * 0.04, y, lz + Math.cos(a) * 0.04, 0.35, '#ffffff', { ry: a, seg: 10 }));
      } else addWindow(B, Wn, { frame: S.frame }, mode, lx, y, lz, a, { w: 0.72, h: 0.82 });
    }
  }
  // chimney pipe
  const cx = R * 0.42 * (seed % 2 ? 1 : -1), cz = -R * 0.4;
  const ctop = roofTopY - 0.2;
  B.cyl(cx, eave, cz, 0.26, ctop - eave, S.chim, { seg: 6 });
  B.cyl(cx, ctop, cz, 0.36, 0.22, shade(S.chim, 0.7), { seg: 6 });
  meta.chimneyTop = pl.w(cx, ctop + 0.4, cz);
  meta.roofTop = pl.w(0, roofTopY + 0.1, 0);
  meta.eave = eave; meta.ridge = roofTopY;
  return { front: front + 0.1, sideX: R + 0.2 };
}

const FLOWER = ['#ff7aa8', '#ffd84a', '#ff6b5a', '#ffffff', '#b48cff', '#7ad0ff'];
/** Yard props per tag. native = dark versions (black cat, clay jars, drying nets) for 낙과 villages. */
function yard(B, Wn, h, kind, front, sideX, meta, pl, seed, native = false) {
  const step = h.platform ? 0 : 0.28;
  const wd = native ? '#3a2e24' : WOOD_D, wl = native ? '#5a4a3a' : WOOD_L;
  if (kind === 'cat') {
    meta.cat = { ...pl.w(-0.5, step + 0.05, front + 0.5), rotY: h.rotY + 0.35 * (seed % 3 - 1) };
    B.cyl(-1.45, 0, front + 1.0, 0.18, 0.07, native ? '#4a4846' : '#6fb4e8', { seg: 8 });
    B.cyl(-1.45, 0.04, front + 1.0, 0.12, 0.04, native ? '#5a4a3a' : '#c9a26a', { seg: 8 });
    B.cyl(-0.5, step, front + 0.5, 0.34, 0.05, native ? '#4a3a34' : '#e07a8a', { seg: 8 }); // cushion / straw mat
  } else if (kind === 'coop') {
    const cx = sideX + (h.platform ? 1.55 : 1.9), cz = -0.5;
    const fence = native ? '#5a5046' : '#f2eadb';
    B.push(mat(cx, 0, cz, 0, 0, 0));
    for (const [lx, lz] of [[-0.6, -0.45], [0.6, -0.45], [0.6, 0.45], [-0.6, 0.45]]) B.box(lx, 0.17, lz, 0.1, 0.34, 0.1, wd);
    B.box(0, 0.86, 0, 1.4, 1.0, 1.1, native ? '#5e5244' : '#e7c9a3', { uv: TILES.planks });
    B.prism(0, 1.36, 0, 1.6, 0.6, 1.36, native ? '#5e5444' : '#8a5a3b', { uv: native ? TILES.thatch : TILES.shingle });
    B.box(0, 0.62, 0.56, 0.4, 0.46, 0.04, '#1e1814');
    B.box(0, 0.25, 0.9, 0.42, 0.06, 0.9, wl, { rx: 0.62 });
    // little fenced run in front
    for (let i = 0; i < 5; i++) B.box(-0.9 + i * 0.45, 0.3, 2.1, 0.07, 0.6, 0.07, fence);
    for (const z of [1.0, 1.55]) { B.box(-0.9, 0.3, z, 0.07, 0.6, 0.07, fence); B.box(0.9, 0.3, z, 0.07, 0.6, 0.07, fence); }
    B.box(0, 0.48, 2.1, 1.85, 0.06, 0.05, fence);
    B.box(-0.9, 0.48, 1.55, 0.05, 0.06, 1.2, fence);
    B.box(0.9, 0.48, 1.55, 0.05, 0.06, 1.2, fence);
    B.pop();
    meta.chickens.push({ ...pl.w(cx - 0.35, 0, cz + 1.5), rotY: h.rotY + 0.8 }, { ...pl.w(cx + 0.4, 0, cz + 1.2), rotY: h.rotY - 1.9 });
    pl.box(meta.colliders, cx, 0.68, cz, 0.72, 0.68, 0.58, 0, { surface: 'wood' });
  } else if (kind === 'pots') {
    const xs = [-sideX + 0.45, -sideX + 1.05, 1.05, 1.6, sideX - 0.45].filter((x) => Math.abs(x) > 0.85 || x === 1.05);
    xs.forEach((x, i) => {
      const z = front + 0.42 + (i % 2) * 0.12;
      const r = 0.22 + ((seed + i) % 3) * 0.04;
      if (native) {
        // 장독: dark clay jars with lids, some with salt
        B.cyl(x, 0, z, r * 1.2, 0.52, '#3e2e24', { seg: 8, top: 0.7 });
        B.cyl(x, 0.5, z, r * 0.95, 0.08, '#2e221a', { seg: 8 });
        if ((seed + i) % 3 === 0) B.cone(x, 0.58, z, r * 0.7, 0.18, '#bdb7a6', { seg: 6 });
      } else {
        B.cyl(x, 0, z, r, 0.42, '#c8643a', { seg: 7, top: 1.3 });
        B.cyl(x, 0.36, z, r * 1.3, 0.06, '#6b4630', { seg: 7 });
        B.ball(x, 0.62, z, 0.36, 0.3, 0.36, '#5e9e4e');
        const fc = FLOWER[(seed + i * 2) % FLOWER.length];
        B.ball(x - 0.08, 0.78, z, 0.2, 0.18, 0.2, fc);
        B.ball(x + 0.1, 0.74, z + 0.06, 0.16, 0.15, 0.16, FLOWER[(seed + i * 2 + 3) % FLOWER.length]);
      }
    });
  } else if (kind === 'laundry') {
    const lx = -sideX - 1.7;
    for (const lz of [-1.9, 1.9]) {
      B.box(lx, 1.05, lz, 0.12, 2.1, 0.12, wd);
      B.box(lx, 2.02, lz, 0.12, 0.1, 0.6, wd);
    }
    B.rod(lx, 1.95, -1.9, lx, 1.95, 1.9, 0.012, native ? '#8a7f68' : '#f2f2f2', 3);
    B.cyl(lx + 0.6, 0, 1.1, 0.32, 0.36, native ? '#4a3c2e' : '#d8b47a', { seg: 8, top: 1.2 });
    meta.laundry = { a: pl.w(lx, 1.95, -1.65), b: pl.w(lx, 1.95, 1.65), n: 4, seed, native };
  }
}

// =================================================================== mossnest platform for a house
/** Deck the house sits on (built in the house's local frame: +z toward the trunk). */
export function buildHouseDeck(B, h) {
  const pl = placer(h);
  const C = [];
  const P = h.platform;
  const back = -(h.d / 2 + 1.0), frontZ = h.d / 2 + 1.6 + 0.4;
  const len = frontZ - back, zc = (frontZ + back) / 2, wid = P.width;
  B.pushT(h.x, h.y, h.z, h.rotY);
  B.box(0, -0.17, zc, wid, 0.4, len, WOOD_L, { uv: TILES.planks });
  B.box(0, -0.48, zc, wid - 0.4, 0.16, len - 0.4, WOOD_D);
  // railings on back and sides
  const rail = (x0, z0, x1, z1) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.3));
    for (let i = 0; i <= n; i++) B.box(x0 + (x1 - x0) * (i / n), 0.5, z0 + (z1 - z0) * (i / n), 0.12, 1.0, 0.12, WOOD_D);
    B.rod(x0, 0.95, z0, x1, 0.95, z1, 0.06, WOOD, 4);
    B.rod(x0, 0.5, z0, x1, 0.5, z1, 0.035, '#d9c49a', 3);
  };
  rail(-wid / 2 + 0.1, back + 0.1, wid / 2 - 0.1, back + 0.1);
  rail(-wid / 2 + 0.1, back + 0.1, -wid / 2 + 0.1, frontZ - 1.2);
  rail(wid / 2 - 0.1, back + 0.1, wid / 2 - 0.1, frontZ - 1.2);
  // struts down to the trunk
  const rcL = P.outer - h.d / 2 - 1.0;
  for (const sx of [-1, 1]) B.rod(sx * (wid / 2 - 0.6), -0.5, back + 0.6, sx * 1.2, -6.0, rcL - 4.9, 0.16, WOOD_D, 5);
  B.rod(0, -0.5, back + 0.4, 0, -6.5, rcL - 4.9, 0.18, WOOD_D, 5);
  // hanging lanterns at the deck corners
  B.pop();
  pl.box(C, 0, -0.17, zc, wid / 2, 0.2, len / 2, 0, { surface: 'wood' });
  return { colliders: C, lanterns: [pl.w(-wid / 2 + 0.1, 1.15, back + 0.1), pl.w(wid / 2 - 0.1, 1.15, back + 0.1)] };
}

// =================================================================== landmarks
export function buildWindmillTower(B, Wn, wm) {
  const C = [];
  const H = 15, rb = 3.4, rt = 2.3;
  const o = { x: wm.x, y: wm.y, z: wm.z, rotY: wm.facing };
  const pl = placer(o);
  B.pushT(o.x, o.y, o.z, o.rotY); Wn.pushT(o.x, o.y, o.z, o.rotY);
  B.cyl(0, 0, 0, rb + 0.35, 1.2, STONE, { seg: 8, uv: TILES.stone });
  B.cyl(0, 1.2, 0, rb, H - 1.2, '#f4efe4', { seg: 8, top: rt / rb });
  // gallery (stage) at mid height
  const gy = 4.5, gr = 4.4;
  B.cyl(0, gy - 0.3, 0, gr, 0.3, WOOD_L, { seg: 12, uv: TILES.planks });
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; B.box(Math.cos(a) * (gr - 0.15), gy + 0.45, Math.sin(a) * (gr - 0.15), 0.1, 0.9, 0.1, WOOD_D); }
  for (let i = 0; i < 16; i++) {
    const a0 = (i / 16) * Math.PI * 2, a1 = ((i + 1) / 16) * Math.PI * 2;
    B.rod(Math.cos(a0) * (gr - 0.15), gy + 0.9, Math.sin(a0) * (gr - 0.15), Math.cos(a1) * (gr - 0.15), gy + 0.9, Math.sin(a1) * (gr - 0.15), 0.05, WOOD, 4);
  }
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.2; B.rod(Math.cos(a) * (rb - 0.7), gy - 2.2, Math.sin(a) * (rb - 0.7), Math.cos(a) * (gr - 0.4), gy - 0.3, Math.sin(a) * (gr - 0.4), 0.1, WOOD_D, 4); }
  // door (front) + windows
  B.box(0, 1.2, rb - 0.05, 1.2, 2.4, 0.2, '#7a4e33', { uv: TILES.planks });
  B.box(0, 2.5, rb - 0.02, 1.5, 0.2, 0.3, '#5e3d25');
  for (const [a, y] of [[0.0, 10.8], [Math.PI * 0.6, 7.2], [-Math.PI * 0.6, 11.6]]) {
    const r = rb - (rb - rt) * (y / H) + 0.02;
    B.box(Math.sin(a) * r, y, Math.cos(a) * r, 0.9, 1.1, 0.14, '#7a4e33', { ry: a });
    Wn.group({ type: 'evening' }, () => Wn.quad(Math.sin(a) * (r + 0.08), y, Math.cos(a) * (r + 0.08), 0.62, 0.8, '#ffffff', { ry: a }));
  }
  // cap
  B.cyl(0, H, 0, rt + 0.45, 0.5, '#8a5a3b', { seg: 8 });
  B.cone(0, H + 0.5, 0, rt + 0.6, 3.6, '#b5523b', { seg: 8, uv: TILES.shingle });
  B.box(0, H + 1.4, 2.6, 1.4, 1.4, 1.6, '#8a5a3b');
  B.rod(0, H + 4.1, 0, 0, H + 5.4, 0, 0.05, '#4a4a4a', 4);
  B.box(0.35, H + 5.2, 0, 0.9, 0.3, 0.04, '#4a4a4a');
  B.cone(-0.2, H + 5.2, 0, 0.12, 0.3, '#4a4a4a', { rz: Math.PI / 2, seg: 4 });
  B.pop(); Wn.pop();
  pl.cyl(C, 0, 0, rb - 0.1, 0, gy - 0.3);
  pl.cyl(C, 0, 0, gr - 0.2, gy - 0.3, gy, { surface: 'wood' });
  pl.cyl(C, 0, 0, rb - (rb - rt) * (gy / H) - 0.1, gy, H * 0.6);
  pl.cyl(C, 0, 0, rt + 0.3, H * 0.6, H + 2.2, { surface: 'wood' });
  const hub = pl.w(0, H + 1.4, 3.5);
  return { colliders: C, hub, top: pl.w(0, H + 4.4, 0), standTop: pl.w(0, H + 2.2, 0), facing: wm.facing, bladeLen: 10.5 };
}

/** Four lattice sails radiating in the XY plane, facing +z; hub at origin. */
export function bladeGeometry() {
  const B = new GeoBuilder();
  B.cyl(0, 0, -0.3, 0.55, 0.9, '#6b4630', { rx: Math.PI / 2, seg: 8 });
  B.ball(0, 0, 0.65, 0.5, 0.5, 0.5, '#c94f3a');
  for (let k = 0; k < 4; k++) {
    B.push(mat(0, 0, 0, 0, 0, (k * Math.PI) / 2));
    B.box(0, 5.3, 0.2, 0.32, 10.6, 0.26, '#7a4e33');
    B.box(0.85, 6.2, 0.18, 1.5, 8.2, 0.06, '#f6efdc', { uv: TILES.sail });
    for (let i = 0; i < 6; i++) B.box(0.85, 2.4 + i * 1.5, 0.26, 1.7, 0.08, 0.08, '#7a4e33');
    B.box(1.62, 6.2, 0.26, 0.08, 8.2, 0.08, '#7a4e33');
    B.pop();
  }
  return B.geometry();
}

export function buildWell(B, x, y, z, rotY = 0, snowy = false) {
  const C = [];
  B.pushT(x, y, z, rotY);
  B.cyl(0, 0, 0, 1.35, 1.0, STONE, { seg: 10, uv: TILES.stone });
  B.cyl(0, 1.0, 0, 1.45, 0.14, STONE_D, { seg: 10 });
  B.disc(0, 0.86, 0, 2.1, '#3d6f86', { rx: -Math.PI / 2, seg: 10 });
  for (const sx of [-1.15, 1.15]) B.box(sx, 1.8, 0, 0.18, 1.8, 0.18, WOOD_D);
  B.prism(0, 2.65, 0, 1.3, 0.8, 3.1, '#9a5a3c', { ry: Math.PI / 2, uv: TILES.shingle });
  if (snowy) B.box(0, 3.4, 0, 0.5, 0.18, 1.4, '#f6f9ff', { ry: 0 });
  B.rod(-1.15, 2.2, 0, 1.15, 2.2, 0, 0.07, WOOD, 6);
  B.rod(0.2, 2.2, 0, 0.2, 1.5, 0, 0.012, '#d9c49a', 3);
  B.cyl(0.2, 1.15, 0, 0.2, 0.34, '#8a5f3e', { seg: 8, top: 1.15 });
  B.box(1.32, 2.2, 0.25, 0.06, 0.06, 0.5, '#5a4a3a');
  B.pop();
  C.push({ type: 'cyl', x, z, r: 1.45, y0: y, y1: y + 1.14, surface: 'rock' });
  return C;
}

/** Big landmark tree. variant: 'oak' | 'seapine' | 'snowpine' */
export function buildBigTree(B, x, y, z, variant = 'oak', seed = 1) {
  const C = [];
  B.pushT(x, y, z, seed);
  if (variant === 'oak') {
    B.cyl(0, 0, 0, 1.25, 8, '#8a5f3e', { seg: 7, top: 0.65 });
    for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.3; B.rod(0, 5.5, 0, Math.cos(a) * 3.2, 8.8, Math.sin(a) * 3.2, 0.35, '#8a5f3e', 5); }
    const greens = ['#5fae4e', '#6fbe58', '#4f9c46', '#7ccb62'];
    const blobs = [[0, 11, 0, 5.2], [3.2, 9.6, 1.2, 3.6], [-3, 9.8, -1.2, 3.8], [1, 10.2, -3.2, 3.4], [-1.4, 10, 3.2, 3.4], [0.5, 13.2, 0.4, 3.4]];
    blobs.forEach(([bx, by, bz, r], i) => B.ball(bx, by, bz, r * 2, r * 1.7, r * 2, greens[i % 4], { detail: 1 }));
    // swing + round bench
    B.rod(2.6, 8.2, 0.4, 2.6, 2.0, 0.4, 0.02, '#d9c49a', 3); B.rod(2.6, 8.2, -0.4, 2.6, 2.0, -0.4, 0.02, '#d9c49a', 3);
    B.box(2.6, 1.95, 0, 0.5, 0.08, 1.0, WOOD_L);
    B.cyl(0, 0.42, 0, 2.2, 0.12, WOOD_L, { seg: 10, uv: TILES.planks });
    for (let i = 0; i < 5; i++) { const a = i * 1.256; B.box(Math.cos(a) * 1.9, 0.21, Math.sin(a) * 1.9, 0.14, 0.42, 0.14, WOOD_D); }
    C.push({ type: 'cyl', x, z, r: 1.3, y0: y, y1: y + 8 });
    C.push({ type: 'cyl', x, z, r: 2.2, y0: y + 0.3, y1: y + 0.54, surface: 'wood' });
    C.push({ type: 'cyl', x, z, r: 4.6, y0: y + 11.0, y1: y + 13.6, surface: 'grass' });
  } else {
    const snow = variant === 'snowpine';
    const trunk = variant === 'seapine' ? '#7a5038' : '#6b4630';
    B.cyl(0, 0, 0, 0.9, 12, trunk, { seg: 6, top: 0.5 });
    const layers = variant === 'seapine' ? [[6, 5.2], [8.2, 4.4], [10.4, 3.4], [12.4, 2.2]] : [[2.5, 5.6], [5.4, 4.6], [8.2, 3.6], [10.8, 2.6], [13.0, 1.6]];
    for (const [ly, r] of layers) {
      B.cone(0, ly, 0, r, r * 1.25, variant === 'seapine' ? '#3f8a5c' : '#3e7a5a', { seg: 7, ry: ly });
      if (snow) B.cone(0, ly + r * 0.55, 0, r * 0.62, r * 0.72, '#f4f8ff', { seg: 7, ry: ly });
    }
    if (snow) B.ball(0, 0.2, 0, 7, 0.9, 7, '#f6f9ff');
    if (variant === 'seapine') { B.cyl(0, 0.3, 0, 1.9, 0.12, WOOD_L, { seg: 8 }); for (let i = 0; i < 4; i++) { const a = i * 1.57; B.box(Math.cos(a) * 1.6, 0.18, Math.sin(a) * 1.6, 0.12, 0.36, 0.12, WOOD_D); } }
    C.push({ type: 'cyl', x, z, r: 1.0, y0: y, y1: y + 12 });
  }
  B.pop();
  return C;
}

/** 이끼둥지 giant mossy tree with a terrace ring at platY, spiral stairs, canopy, lanterns. */
export function buildGiantTree(B, Wn, t) {
  const C = [];
  const { x, z, ground } = t;
  const rise = t.platY - ground;
  const rAt = (yRel) => t.trunkBase - (t.trunkBase - t.trunkTop) * Math.min(1, yRel / t.height);
  B.pushT(x, ground, z, 0); Wn.pushT(x, ground, z, 0);
  // trunk in 4 stacked tapered drums + root flares
  const segs = 4, sh = t.height / segs;
  for (let i = 0; i < segs; i++) {
    const r0 = rAt(i * sh), r1 = rAt((i + 1) * sh);
    B.cyl(0, i * sh, 0, r0, sh + 0.1, i % 2 ? '#7a5a3e' : '#6e5038', { seg: 10, top: r1 / r0, ry: i * 0.3 });
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.3;
    B.rod(Math.cos(a) * 4.5, 3.2, Math.sin(a) * 4.5, Math.cos(a) * 9.0, -0.4, Math.sin(a) * 9.0, 1.1, '#6e5038', 6);
  }
  // moss patches on trunk
  for (let i = 0; i < 14; i++) {
    const a = i * 2.39, yy = 4 + (i * 3.7) % (t.height - 8);
    const rr = rAt(yy);
    B.ball(Math.cos(a) * rr, yy, Math.sin(a) * rr, 2.4, 1.6, 2.4, i % 2 ? '#6f9e57' : '#86b866', { uv: TILES.moss });
  }
  // canopy
  const cg = ['#4f8a5a', '#5f9e62', '#3f7a56', '#6aae6a'];
  const ctop = t.height;
  const blobs = [[0, ctop + 4, 0, 13], [9, ctop - 1, 3, 9], [-8, ctop, -4, 10], [3, ctop - 2, -9, 9], [-4, ctop - 1.5, 9, 9], [0, ctop + 10, 1, 8]];
  blobs.forEach(([bx, by, bz, r], i) => B.ball(bx, by, bz, r * 2, r * 1.35, r * 2, cg[i % 4], { detail: 1, uv: TILES.moss }));
  // hanging moss strands
  for (let i = 0; i < 18; i++) {
    const a = i * 1.7, rr = 9 + (i % 4) * 2.2, yy = ctop - 4 - (i % 3);
    B.cone(Math.cos(a) * rr, yy, Math.sin(a) * rr, 0.35, -(4 + (i % 5)), '#7fb070', { seg: 4 });
  }
  // terrace ring (12 segments), stairwell segment left open
  const nSeg = 12, rin = t.ringIn, rout = t.ringOut, rmid = (rin + rout) / 2;
  const segAng = (Math.PI * 2) / nSeg;
  // stairs: start angle t.stairStart, rise to the deck spiraling counter-clockwise (increasing angle)
  const stepRise = 0.42;
  const nSteps = Math.ceil(rise / stepRise);
  let a = t.stairStart;
  const steps = [];
  for (let i = 1; i <= nSteps; i++) {
    const yTop = Math.min(rise, i * stepRise);
    const rr = rAt(yTop) + 1.25;
    steps.push({ a, yTop, rr });
    a += 0.95 / rr;
  }
  const TAU = Math.PI * 2;
  const segOf = (ang) => ((Math.floor((((ang % TAU) + TAU) % TAU) / segAng) % nSeg) + nSeg) % nSeg;
  const open = new Set();
  for (const st of steps) if (st.yTop > rise - 2.4 && st.yTop < rise - 0.2) { open.add(segOf(st.a - 0.13)); open.add(segOf(st.a + 0.13)); }
  // the segment where the last step meets the deck must stay solid (that is the landing)
  const landing = segOf(steps[steps.length - 1].a + 0.95 / steps[steps.length - 1].rr + 0.05);
  open.delete(landing);
  for (let k = 0; k < nSeg; k++) {
    if (open.has(k)) continue;
    const ac = (k + 0.5) * segAng;
    const len = 2 * rout * Math.tan(segAng / 2) + 0.15;
    const cxr = Math.cos(ac) * rmid, czr = Math.sin(ac) * rmid;
    const ry = Math.atan2(-Math.sin(ac + Math.PI / 2), Math.cos(ac + Math.PI / 2)); // local x along tangent
    B.box(cxr, rise - 0.2, czr, len, 0.4, rout - rin, WOOD_L, { ry, uv: TILES.planks });
    B.box(Math.cos(ac) * (rout - 0.4), rise - 0.62, Math.sin(ac) * (rout - 0.4), len * 0.9, 0.3, 0.3, WOOD_D, { ry });
    C.push({ type: 'box', x: x + cxr, y: t.platY - 0.2, z: z + czr, hx: len / 2, hy: 0.2, hz: (rout - rin) / 2, rotY: ry, surface: 'wood' });
    // braces under the ring
    B.rod(Math.cos(ac) * (rin + 0.2), rise - 4.5, Math.sin(ac) * (rin + 0.2), Math.cos(ac) * (rout - 0.6), rise - 0.4, Math.sin(ac) * (rout - 0.6), 0.14, WOOD_D, 4);
  }
  // rail along the outer edge of the stairwell + a guard at its low end
  for (const k of open) {
    const a0 = k * segAng, a1 = (k + 1) * segAng;
    B.rod(Math.cos(a0) * rout, rise + 0.9, Math.sin(a0) * rout, Math.cos(a1) * rout, rise + 0.9, Math.sin(a1) * rout, 0.06, WOOD, 4);
    for (const aa of [a0, a1]) B.box(Math.cos(aa) * rout, rise + 0.45, Math.sin(aa) * rout, 0.14, 0.9, 0.14, WOOD_D);
    if (!open.has((k - 1 + nSeg) % nSeg)) {
      // guard rail on the radial edge where the opening starts (stairs below are lowest here)
      B.rod(Math.cos(a0) * rin, rise + 0.9, Math.sin(a0) * rin, Math.cos(a0) * rout, rise + 0.9, Math.sin(a0) * rout, 0.06, WOOD, 4);
      const ry0 = Math.atan2(-Math.cos(a0), -Math.sin(a0)) + Math.PI / 2;
      const mx = Math.cos(a0) * (rin + rout) / 2, mz = Math.sin(a0) * (rin + rout) / 2;
      C.push({ type: 'box', x: x + mx, y: t.platY + 0.5, z: z + mz, hx: (rout - rin) / 2, hy: 0.5, hz: 0.12, rotY: ry0, walkable: false });
    }
  }
  // stair steps (cantilevered from the trunk on a stringer rail)
  for (const s of steps) {
    const ry = Math.atan2(-Math.sin(s.a + Math.PI / 2), Math.cos(s.a + Math.PI / 2));
    const sx = Math.cos(s.a) * s.rr, sz = Math.sin(s.a) * s.rr;
    B.box(sx, s.yTop - 0.15, sz, 1.25, 0.3, 2.1, WOOD_L, { ry });
    C.push({ type: 'box', x: x + sx, y: ground + s.yTop - 0.15, z: z + sz, hx: 0.66, hy: 0.15, hz: 1.05, rotY: ry, surface: 'wood' });
  }
  for (let i = 0; i < steps.length - 1; i += 2) {
    const s0 = steps[i], s1 = steps[Math.min(steps.length - 1, i + 2)];
    const r0 = s0.rr + 1.0, r1 = s1.rr + 1.0;
    B.rod(Math.cos(s0.a) * r0, s0.yTop + 0.9, Math.sin(s0.a) * r0, Math.cos(s1.a) * r1, s1.yTop + 0.9, Math.sin(s1.a) * r1, 0.05, '#d9c49a', 3);
    B.box(Math.cos(s0.a) * r0, s0.yTop + 0.45, Math.sin(s0.a) * r0, 0.08, 0.9, 0.08, WOOD_D);
  }
  // lanterns hung on the ring (glow at night)
  for (let k = 0; k < nSeg; k += 2) {
    if (open.has(k)) continue;
    const ac = (k + 0.5) * segAng;
    const lx = Math.cos(ac) * (rout + 0.2), lz = Math.sin(ac) * (rout + 0.2);
    B.rod(lx, rise - 0.1, lz, lx, rise - 1.2, lz, 0.02, '#4a3a2e', 3);
    B.box(lx, rise - 1.45, lz, 0.4, 0.5, 0.4, '#4a3a2e');
    Wn.group({ type: 'night' }, () => Wn.box(lx, rise - 1.45, lz, 0.32, 0.4, 0.32, '#ffffff'));
  }
  B.pop(); Wn.pop();
  // trunk colliders (slightly inside the mesh so stairs stay reachable)
  for (let i = 0; i < 6; i++) {
    const y0 = i * (t.height / 6), y1 = (i + 1) * (t.height / 6);
    C.push({ type: 'cyl', x, z, r: rAt(y1) - 0.15, y0: ground + y0, y1: ground + y1 });
  }
  return { colliders: C, stairBase: { x: x + Math.cos(t.stairStart) * (t.trunkBase + 1.3), y: ground, z: z + Math.sin(t.stairStart) * (t.trunkBase + 1.3) }, deckY: t.platY };
}

/** Sagging rope bridge between two points (world coords, y = deck top). */
export function buildRopeBridge(B, ax, ay, az, bx, by, bz, sag = 1.4) {
  const C = [];
  const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
  const ry = Math.atan2(-dz, dx);
  const ux = dx / L, uz = dz / L, px = -uz, pz = ux;
  const yAt = (t) => ay + (by - ay) * t - sag * 4 * t * (1 - t);
  const n = Math.round(L / 0.62);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const cx = ax + dx * t, cz = az + dz * t, cy = yAt(t) - 0.09;
    B.box(cx, cy, cz, 0.48, 0.1, 2.0, i % 3 === 0 ? WOOD : WOOD_L, { ry });
  }
  for (const s of [-1, 1]) {
    let prev = null;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const p = [ax + dx * t + px * s * 1.0, yAt(t) + 1.0 + sag * 0.3 * 4 * t * (1 - t), az + dz * t + pz * s * 1.0];
      if (prev) B.rod(prev[0], prev[1], prev[2], p[0], p[1], p[2], 0.05, '#d9c49a', 3);
      if (i % 2 === 0) B.rod(p[0], p[1], p[2], p[0], yAt(t) - 0.05, p[2], 0.02, '#d9c49a', 3);
      prev = p;
    }
    for (const [ex, ey, ez] of [[ax, ay, az], [bx, by, bz]]) B.box(ex + px * s * 1.05, ey + 0.6, ez + pz * s * 1.05, 0.22, 1.5, 0.22, WOOD_D);
  }
  const segN = 16;
  for (let i = 0; i < segN; i++) {
    const t0 = i / segN, t1 = (i + 1) / segN;
    const tm = (t0 + t1) / 2;
    const cy = (yAt(t0) + yAt(t1)) / 2;
    C.push({ type: 'box', x: ax + dx * tm, y: cy - 0.25, z: az + dz * tm, hx: (L / segN) / 2 + 0.15, hy: 0.25, hz: 1.0, rotY: ry, surface: 'wood' });
  }
  return C;
}

export function buildMushroom(B, Wn, x, y, z, s = 1, capHex = '#8f6ad6') {
  const C = [];
  const H = 11 * s, R = 6.2 * s;
  B.pushT(x, y, z, s * 3); Wn.pushT(x, y, z, s * 3);
  B.cyl(0, 0, 0, 1.4 * s, H, '#efe6d2', { seg: 8, top: 0.75, rz: 0.04 });
  B.cyl(0, H * 0.55, 0, 1.6 * s, 0.6 * s, '#e3d6bb', { seg: 8, top: 1.4 });
  B.dome(0.3 * s, H - 0.6 * s, 0, R, 4.2 * s, capHex, { seg: 12 });
  B.cyl(0.3 * s, H - 0.7 * s, 0, R * 0.96, 0.3 * s, '#f1dcc0', { seg: 12 });
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9 + 0.4, rr = R * (0.3 + (i % 3) * 0.2);
    B.ball(0.3 * s + Math.cos(a) * rr, H - 0.6 * s + 4.2 * s * Math.sqrt(Math.max(0, 1 - (rr / R) ** 2)) - 0.05, Math.sin(a) * rr, 1.1 * s, 0.4 * s, 1.1 * s, '#fff4ea');
  }
  // glowing spores under the cap (night) + firefly anchor
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26;
    Wn.group({ type: 'night' }, () => Wn.ball(0.3 * s + Math.cos(a) * R * 0.7, H - 1.4 * s, Math.sin(a) * R * 0.7, 0.36, 0.36, 0.36, '#ffffff'));
  }
  B.pop(); Wn.pop();
  C.push({ type: 'cyl', x, z, r: 1.4 * s, y0: y, y1: y + H - 0.6 * s });
  C.push({ type: 'cyl', x: x + 0.3 * s, z, r: R * 0.78, y0: y + H - 0.6 * s, y1: y + H + 2.8 * s, surface: 'wood' });
  return { colliders: C, anchor: { x: x + 0.3 * s + R * 0.75, y: y + H - 1.0 * s, z } };
}

export function buildArch(B, x, y, z, rotY, span = 9, hgt = 9) {
  const C = [];
  const o = { x, y, z, rotY };
  const pl = placer(o);
  B.pushT(x, y, z, rotY);
  const cols = ['#c9603a', '#d9744a', '#b8552f', '#e08a5a'];
  const half = span / 2, th = 2.2;
  // pillars of stacked rough blocks
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const hh = hgt * 0.17;
      B.box(sx * (half + th / 2) + Math.sin(i * 2.1) * 0.15, hh * (i + 0.5), Math.cos(i * 1.7) * 0.12, th + 0.3 - i * 0.12, hh + 0.05, 2.6 - i * 0.1, cols[(i + (sx > 0 ? 1 : 0)) % 4], { ry: i * 0.08 });
    }
  }
  // curved top: segments along a half-ellipse
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a0 = Math.PI * (i / n), a1 = Math.PI * ((i + 1) / n), am = (a0 + a1) / 2;
    const rx = half + th / 2, ryy = hgt * 0.32;
    const cx = Math.cos(am) * rx, cy = hgt * 0.68 + Math.sin(am) * ryy;
    const segL = Math.hypot(Math.cos(a1) * rx - Math.cos(a0) * rx, Math.sin(a1) * ryy - Math.sin(a0) * ryy) + 0.5;
    const ang = Math.atan2(Math.sin(a1) * ryy - Math.sin(a0) * ryy, Math.cos(a1) * rx - Math.cos(a0) * rx);
    B.box(cx, cy, 0, segL, th, 2.5, cols[i % 4], { rz: ang });
  }
  B.ball(0, hgt * 0.68 + hgt * 0.32 + 0.9, 0, 3.2, 1.2, 2.4, '#d06a40');
  B.pop();
  for (const sx of [-1, 1]) pl.box(C, sx * (half + th / 2), hgt * 0.34, 0, th / 2 + 0.1, hgt * 0.34, 1.3, 0, { surface: 'rock' });
  pl.box(C, 0, hgt * 0.68 + hgt * 0.32 + 0.2, 0, half + th * 0.6, 0.8, 1.25, 0, { surface: 'rock' });
  return C;
}

export function buildCanalBridge(B, canal, y) {
  const C = [];
  const [ax, az] = canal.a, [bx, bz] = canal.b;
  const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
  const ry = Math.atan2(-dz, dx);
  const ux = dx / L, uz = dz / L, px = -uz, pz = ux;
  const cx = (ax + bx) / 2, cz = (az + bz) / 2;
  // water channel with stone edges
  B.box(cx, y + 0.1, cz, L, 0.1, 2.4, '#5fa8d8', { ry });
  for (const s of [-1, 1]) B.box(cx + px * s * 1.45, y + 0.18, cz + pz * s * 1.45, L + 0.4, 0.36, 0.5, STONE, { ry, uv: TILES.stone });
  // little reeds
  for (let i = 0; i < 10; i++) {
    const t = (i + 0.5) / 10, s = i % 2 ? 1 : -1;
    B.cone(ax + dx * t + px * s * 1.9, y, az + dz * t + pz * s * 1.9, 0.18, 0.9, '#7cb85a', { seg: 4 });
  }
  // arched wooden bridge across the canal (perpendicular)
  const [qx, qz] = canal.bridge;
  const bry = ry + Math.PI / 2;
  const n = 9;
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * 2 - 1; // -1..1 across
    const off = t * 2.6;
    const hy = 0.9 * (1 - t * t);
    B.box(qx + px * off, y + 0.25 + hy, qz + pz * off, 0.62, 0.14, 1.8, i % 2 ? WOOD : WOOD_L, { ry: bry, rz: t * 0.55 });
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const t = (i / 4) * 2 - 1, off = t * 2.6, hy = 0.9 * (1 - t * t);
      B.box(qx + px * off + ux * s * 0.9, y + 0.75 + hy, qz + pz * off + uz * s * 0.9, 0.1, 0.9, 0.1, '#c94f3a');
    }
    B.rod(qx - px * 2.6 + ux * s * 0.9, y + 1.15, qz - pz * 2.6 + uz * s * 0.9, qx + ux * s * 0.9, y + 2.05, qz + uz * s * 0.9, 0.06, '#c94f3a', 4);
    B.rod(qx + ux * s * 0.9, y + 2.05, qz + uz * s * 0.9, qx + px * 2.6 + ux * s * 0.9, y + 1.15, qz + pz * 2.6 + uz * s * 0.9, 0.06, '#c94f3a', 4);
  }
  for (const t of [-0.66, 0, 0.66]) C.push({ type: 'box', x: qx + px * t * 2.6, y: y + 0.25 + 0.9 * (1 - t * t) - 0.15, z: qz + pz * t * 2.6, hx: 0.9, hy: 0.2, hz: 0.95, rotY: bry, surface: 'wood' });
  return C;
}

export function buildNoticeBoard(B, x, y, z, rotY) {
  B.pushT(x, y, z, rotY);
  for (const sx of [-1.05, 1.05]) B.box(sx, 1.2, 0, 0.16, 2.4, 0.16, WOOD_D);
  B.box(0, 1.55, 0, 2.2, 1.3, 0.12, WOOD);
  B.quad(0, 1.55, 0.07, 2.0, 1.12, '#ffffff', { uv: TILES.board });
  B.prism(0, 2.3, 0, 2.6, 0.45, 0.7, '#9a5a3c', { uv: TILES.shingle });
  B.box(0, 0.9, 0.12, 1.8, 0.08, 0.2, WOOD_L);
  B.pop();
  return [{ type: 'box', x, y: y + 1.2, z, hx: 1.2, hy: 1.2, hz: 0.15, rotY }];
}

export function buildPostbox(B, Wn, x, y, z, rotY, villageKey) {
  B.pushT(x, y, z, rotY); Wn.pushT(x, y, z, rotY);
  B.cyl(0, 0, 0, 0.5, 0.2, '#5a4a40', { seg: 10 });
  B.cyl(0, 0.2, 0, 0.42, 1.15, '#e2493c', { seg: 10 });
  B.dome(0, 1.35, 0, 0.42, 0.34, '#e2493c', { seg: 10 });
  B.cyl(0, 1.32, 0, 0.45, 0.06, '#ffd36b', { seg: 10 });
  B.box(0, 1.05, 0.4, 0.42, 0.06, 0.06, '#3a1e1a');
  B.disc(0, 0.68, 0.43, 0.3, '#ffffff', { seg: 12, uv: TILES.emblem });
  B.rod(0, 1.68, 0, 0, 2.05, 0, 0.03, '#4a3a2e', 4);
  B.box(0, 2.15, 0, 0.26, 0.3, 0.26, '#4a3a2e');
  Wn.group({ type: 'postbox', village: villageKey }, () => Wn.box(0, 2.13, 0, 0.2, 0.22, 0.2, '#ffffff'));
  B.pop(); Wn.pop();
  return [{ type: 'cyl', x, z, r: 0.48, y0: y, y1: y + 1.6 }];
}

export function buildLampPost(B, Wn, x, y, z, rotY = 0, snowy = false) {
  B.pushT(x, y, z, rotY); Wn.pushT(x, y, z, rotY);
  B.cyl(0, 0, 0, 0.22, 0.3, STONE_D, { seg: 6 });
  B.cyl(0, 0.3, 0, 0.08, 2.9, '#3f3a40', { seg: 6 });
  B.box(0.35, 3.15, 0, 0.8, 0.07, 0.07, '#3f3a40');
  B.box(0.7, 2.85, 0, 0.34, 0.44, 0.34, '#3f3a40');
  B.cone(0.7, 3.07, 0, 0.3, 0.25, '#3f3a40', { seg: 4, ry: Math.PI / 4 });
  if (snowy) B.cone(0.7, 3.12, 0, 0.26, 0.22, '#f6f9ff', { seg: 4, ry: Math.PI / 4 });
  Wn.group({ type: 'night' }, () => Wn.box(0.7, 2.83, 0, 0.27, 0.34, 0.27, '#ffffff'));
  B.pop(); Wn.pop();
}

export function buildPlaza(B, x, y, z, r, color = '#d9cdb8') {
  B.cyl(x, y - 0.12, z, r, 0.2, color, { seg: 16, uv: TILES.stone });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    B.box(x + Math.cos(a) * r, y + 0.04, z + Math.sin(a) * r, 0.8, 0.16, 0.45, shade(color, 0.85), { ry: -a });
  }
}

export function buildSign(B, x, y, z, rotY, tileKey, w = 2.6, hh = 0.98) {
  B.pushT(x, y, z, rotY);
  for (const sx of [-w / 2 - 0.05, w / 2 + 0.05]) B.box(sx, 1.25, 0, 0.16, 2.5, 0.16, WOOD_D);
  B.box(0, 2.0, 0, w + 0.2, hh + 0.16, 0.1, WOOD_D);
  B.quad(0, 2.0, 0.056, w, hh, '#ffffff', { uv: TILES[tileKey] });
  B.quad(0, 2.0, -0.056, w, hh, '#ffffff', { uv: TILES[tileKey], ry: Math.PI });
  B.pop();
}

export function buildBoat(B, x, y, z, rotY, hex = '#4c8fdc') {
  B.pushT(x, y, z, rotY);
  B.box(0, 0.15, 0, 1.0, 0.3, 3.0, shade(hex, 0.8));
  for (const s of [-1, 1]) B.box(s * 0.6, 0.45, 0, 0.12, 0.6, 3.1, hex, { rz: s * 0.35 });
  B.prism(0, 0.0, 1.75, 1.3, 0.75, 0.6, hex, { rx: 0 });
  B.box(0, 0.5, 0.2, 1.1, 0.08, 0.36, WOOD_L);
  B.rod(-0.5, 0.6, -0.6, 0.6, 0.35, 1.3, 0.04, WOOD, 4);
  B.pop();
}

// =================================================================== special buildings
export function buildPostOffice(B, Wn, po) {
  const L = PO_LOCAL;
  const W = L.w, D = L.d, base = 0.4, fh = 2.9, eave = base + fh * 2;
  const p = 33 * D2R, rise = (D / 2) * Math.tan(p), ridge = eave + rise, oh = 0.6;
  const pl = placer(po);
  const C = [];
  const roof = '#f08a5d', wall = '#fff6e6', trim = '#6b4a33';
  B.pushT(po.x, po.y, po.z, po.rotY); Wn.pushT(po.x, po.y, po.z, po.rotY);
  B.box(0, base / 2, 0, W + 0.4, base, D + 0.4, STONE, { uv: TILES.stone });
  B.box(0, base + fh, 0, W, fh * 2, D, wall);
  B.prism(0, eave, 0, W - 0.02, rise, D - 0.02, wall);
  const t = 0.26, Ls = (D / 2 + oh) / Math.cos(p);
  for (const s of [1, -1]) {
    const cy = ridge + 0.04 - Math.sin(p) * (Ls / 2) - Math.cos(p) * (t / 2);
    const cz = s * Math.cos(p) * (Ls / 2) - s * Math.sin(p) * (t / 2);
    B.box(0, cy, cz, W + oh * 2, t, Ls, roof, { rx: s * p, uv: TILES.shingle });
  }
  B.box(0, ridge + 0.1, 0, W + oh * 2 + 0.1, 0.22, 0.42, shade(roof, 0.7));
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2 + 0.02), base + fh, sz * (D / 2 + 0.02), 0.26, fh * 2, 0.26, trim);
  B.box(0, base + fh, D / 2 + 0.05, W + 0.1, 0.22, 0.12, trim);
  B.box(0, base + fh, -D / 2 - 0.05, W + 0.1, 0.22, 0.12, trim);
  // windows
  const S = { frame: trim, shutter: '#8fc3c7' };
  const md = { type: 'allnight' };
  for (const x of [-5, 5]) addWindow(B, Wn, S, md, x, base + fh + 1.6, D / 2 + 0.02, 0);
  for (const x of [-4.5, 0, 4.5]) for (const f of [0, 1]) addWindow(B, Wn, S, md, x, base + fh * f + 1.5, -D / 2 - 0.02, Math.PI);
  for (const sx of [-1, 1]) for (const f of [0, 1]) addWindow(B, Wn, S, md, sx * (W / 2 + 0.02), base + fh * f + 1.5, 1.5, sx * Math.PI / 2);
  // ground floor front: big service window behind the counter + door
  B.box(-2.0, base + 1.6, D / 2 + 0.03, 3.6, 2.0, 0.1, trim);
  Wn.group(md, () => Wn.quad(-2.0, base + 1.6, D / 2 + 0.1, 3.2, 1.7, '#ffffff'));
  B.box(-2.0, base + 1.6, D / 2 + 0.14, 0.08, 1.7, 0.05, trim);
  B.box(3.0, base + 1.15, D / 2 + 0.03, 1.6, 2.4, 0.08, trim);
  B.box(3.0, base + 1.1, D / 2 + 0.08, 1.3, 2.2, 0.1, '#5f9ea6', { uv: TILES.planks });
  B.box(3.5, base + 1.1, D / 2 + 0.15, 0.1, 0.1, 0.06, '#e8c35a');
  for (const x of [-6.0, 6.0]) addWindow(B, Wn, S, md, x, base + 1.5, D / 2 + 0.02, 0);
  // sign + emblem on the gable
  B.quad(0, base + fh * 2 - 0.85, D / 2 + 0.12, 5.6, 1.4, '#ffffff', { uv: TILES.t_post });
  B.box(0, base + fh * 2 - 0.85, D / 2 + 0.07, 5.9, 1.65, 0.06, trim);
  B.disc(0, eave + rise * 0.42, D / 2 + 0.04, 0.9, '#ffffff', { seg: 14, uv: TILES.emblem });
  // veranda: deck, posts, canopy
  const vz0 = D / 2, vz1 = D / 2 + 4.4, vw = 11.6;
  B.box(0, 0.18, (vz0 + vz1) / 2, vw, 0.36, vz1 - vz0, WOOD_L, { uv: TILES.planks });
  B.box(0, 0.1, vz1 + 0.45, 3.2, 0.2, 0.9, STONE, { uv: TILES.stone });
  for (const x of [-vw / 2 + 0.2, -1.9, 1.9, vw / 2 - 0.2]) B.box(x, 1.95, vz1 - 0.2, 0.2, 3.2, 0.2, trim);
  B.box(0, 3.6, (vz0 + vz1) / 2 + 0.2, vw + 0.6, 0.16, vz1 - vz0 + 0.8, '#ffffff', { rx: 0.14, uv: TILES.awning });
  B.box(0, 3.4, vz1 + 0.5, vw + 0.6, 0.35, 0.06, '#ffffff', { uv: TILES.awning });
  // counter desk + bell + scales + parcels
  const [ctx] = L.counter;
  B.box(ctx, 0.95, 7.0, 3.4, 1.15, 0.7, '#a8744c', { uv: TILES.planks });
  B.box(ctx, 1.56, 7.0, 3.6, 0.08, 0.9, '#6b4a33');
  B.cyl(ctx + 1.1, 1.6, 7.0, 0.14, 0.12, '#e8c35a', { seg: 8 });
  B.dome(ctx + 1.1, 1.72, 7.0, 0.12, 0.12, '#e8c35a', { seg: 8 });
  B.box(ctx - 1.0, 1.7, 7.0, 0.5, 0.16, 0.4, '#d9cbb3');
  for (let i = 0; i < 4; i++) B.box(4.5 + (i % 2) * 0.65, 0.66 + Math.floor(i / 2) * 0.55, 6.0 + (i % 3) * 0.2, 0.6, 0.5, 0.5, i % 2 ? '#d8b47a' : '#c99a63');
  B.box(5.2, 0.6, 7.6, 0.7, 0.5, 0.9, '#7a8a5a');
  // mail sacks
  B.ball(-5.2, 0.75, 6.4, 0.9, 1.0, 0.8, '#d9c49a'); B.ball(-4.4, 0.7, 6.0, 0.8, 0.9, 0.7, '#cdb88a');
  // notice board (freestanding)
  B.pop(); Wn.pop();
  const bw = pl.w(L.board[0], 0, L.board[1]);
  const bc = buildNoticeBoard(B, bw.x, po.y, bw.z, po.rotY);
  C.push(...bc);
  B.pushT(po.x, po.y, po.z, po.rotY); Wn.pushT(po.x, po.y, po.z, po.rotY);
  // workshop lean-to on the -x side
  const wx0 = -W / 2, wx1 = -W / 2 - 4.6;
  for (const z of [-4.4, 3.4]) B.box(wx1 + 0.15, 1.6, z, 0.2, 3.2, 0.2, trim);
  B.box((wx0 + wx1) / 2, 3.35, -0.5, 5.2, 0.16, 8.4, '#c0703f', { rz: -0.22, uv: TILES.shingle });
  B.box(-7.9, 0.5, -0.5, 1.0, 0.1, 3.6, '#a8744c', { uv: TILES.planks });
  B.box(-7.9, 0.95, -0.5, 1.1, 0.12, 3.8, '#c99a63', { uv: TILES.planks });
  for (const z of [-2.1, 1.1]) B.box(-7.9, 0.45, z, 0.9, 0.9, 0.12, WOOD_D);
  B.box(-7.9, 1.1, -1.6, 0.3, 0.2, 0.4, '#5a6470');
  B.box(-7.4, 1.06, 0.4, 0.6, 0.06, 0.2, '#9aa0aa');
  // a wingboard frame on the wall
  B.box(-7.08, 2.2, -0.5, 0.1, 0.2, 2.6, '#f2eadb', { rx: 0.2 });
  B.prism(-7.08, 1.7, -0.5, 0.06, 1.0, 3.2, '#ffd36b', { rz: 0 });
  B.box(-7.9, 2.1, 2.6, 0.08, 0.9, 0.9, '#6b4a33');
  // rest bench facing the plaza
  const [bx, bz] = L.bench;
  B.box(bx, 0.45, bz, 2.4, 0.1, 0.6, WOOD_L, { uv: TILES.planks });
  B.box(bx, 0.85, bz - 0.3, 2.4, 0.5, 0.08, WOOD_L, { uv: TILES.planks });
  for (const sx of [-1, 1]) { B.box(bx + sx * 1.05, 0.22, bz, 0.1, 0.44, 0.55, WOOD_D); B.box(bx + sx * 1.1, 0.62, bz, 0.1, 0.08, 0.6, WOOD_D); }
  // chimney + weather vane + wind sock
  B.box(-4.2, ridge - 0.2, -2.2, 0.9, 3.0, 0.9, '#c9a88a', { uv: TILES.stone });
  B.box(-4.2, ridge + 1.35, -2.2, 1.1, 0.18, 1.1, '#9a7a62');
  B.rod(2.5, ridge, 0, 2.5, ridge + 2.2, 0, 0.05, '#4a4a4a', 4);
  B.box(2.9, ridge + 2.0, 0, 1.1, 0.35, 0.05, '#4a4a4a');
  B.box(2.0, ridge + 2.0, 0, 0.3, 0.4, 0.4, '#ffd36b');
  B.rod(W / 2 - 0.4, eave - 0.4, D / 2 - 0.3, W / 2 - 0.4, eave + 2.8, D / 2 - 0.3, 0.05, '#4a4a4a', 4);
  B.cone(W / 2 + 0.4, eave + 2.45, D / 2 - 0.3, 0.32, 1.6, '#ff8a5b', { rz: Math.PI / 2, seg: 6 });
  // lamps at the steps
  for (const x of [-vw / 2 + 0.2, vw / 2 - 0.2]) {
    B.box(x, 2.9, vz1 - 0.05, 0.3, 0.4, 0.3, '#4a3a2e');
    Wn.group({ type: 'night' }, () => Wn.box(x, 2.88, vz1 - 0.02, 0.22, 0.3, 0.22, '#ffffff'));
  }
  B.pop(); Wn.pop();
  // colliders
  pl.box(C, 0, eave / 2, 0, W / 2, eave / 2, D / 2, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.25, 0, W / 2 + oh * 0.5, rise * 0.25, D / 2 * 0.78, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.5 + (rise * 0.5 - 0.1) / 2, 0, W / 2 + oh * 0.5, (rise * 0.5 - 0.1) / 2, D / 2 * 0.36, 0, { surface: 'wood' });
  pl.box(C, 0, 0.18, (vz0 + vz1) / 2, vw / 2, 0.18, (vz1 - vz0) / 2, 0, { surface: 'wood' });
  pl.box(C, ctx, 0.95, 7.0, 1.7, 0.6, 0.35, 0, { surface: 'wood' });
  pl.box(C, 0, 3.6, (vz0 + vz1) / 2 + 0.2, vw / 2 + 0.3, 0.12, (vz1 - vz0) / 2 + 0.4, 0, { surface: 'wood' });
  pl.box(C, -7.9, 0.5, -0.5, 0.55, 0.5, 1.9, 0, { surface: 'wood' });
  pl.box(C, (wx0 + wx1) / 2, 3.35, -0.5, 2.5, 0.2, 4.2, 0, { surface: 'wood' });
  const v = (a, y = 0) => pl.w(a[0], y, a[1]);
  return {
    colliders: C,
    counter: v(L.counter, 0.36), clerk: v(L.clerk, 0.36), board: v(L.board), boardFace: po.rotY,
    bench: v(L.bench, 0.45), workshop: v(L.workshop), door: v(L.door, 0.36), postbox: v(L.postbox),
    chimneyTop: pl.w(-4.2, ridge + 1.7, -2.2), roofTop: pl.w(0, ridge + 0.25, 0),
  };
}

export function buildBakery(B, Wn, bk) {
  const W = 9, D = 7.4, base = 0.35, fh = 3.1, eave = base + fh;
  const p = 38 * D2R, rise = (D / 2) * Math.tan(p), ridge = eave + rise, oh = 0.55;
  const pl = placer(bk);
  const C = [];
  const roof = '#8a4f3a', wall = '#fff1dc', trim = '#7a4e33';
  B.pushT(bk.x, bk.y, bk.z, bk.rotY); Wn.pushT(bk.x, bk.y, bk.z, bk.rotY);
  B.box(0, base / 2, 0, W + 0.3, base, D + 0.3, STONE, { uv: TILES.stone });
  B.box(0, base + fh / 2, 0, W, fh, D, wall);
  B.prism(0, eave, 0, W - 0.02, rise, D - 0.02, wall);
  const t = 0.24, Ls = (D / 2 + oh) / Math.cos(p);
  for (const s of [1, -1]) {
    const cy = ridge + 0.04 - Math.sin(p) * (Ls / 2) - Math.cos(p) * (t / 2);
    const cz = s * Math.cos(p) * (Ls / 2) - s * Math.sin(p) * (t / 2);
    B.box(0, cy, cz, W + oh * 2, t, Ls, roof, { rx: s * p, uv: TILES.shingle });
  }
  B.box(0, ridge + 0.1, 0, W + oh * 2, 0.22, 0.4, shade(roof, 0.7));
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2 + 0.02), base + fh / 2, sz * (D / 2 + 0.02), 0.22, fh, 0.22, trim);
  // giant loaf on the ridge + sign
  B.ball(0, ridge + 1.0, 0, 3.0, 1.4, 1.6, '#ffffff', { detail: 1, uv: TILES.bread });
  B.quad(0, base + fh + 0.55, D / 2 + 0.06, 3.0, 1.4, '#ffffff', { uv: TILES.t_bakery });
  // display window + awning + door
  B.box(-2.2, base + 1.4, D / 2 + 0.03, 3.2, 1.9, 0.1, trim);
  Wn.group({ type: 'evening' }, () => Wn.quad(-2.2, base + 1.4, D / 2 + 0.1, 2.9, 1.6, '#ffffff'));
  for (let i = 0; i < 5; i++) B.ball(-3.3 + i * 0.55, base + 0.78, D / 2 + 0.25, 0.5, 0.3, 0.32, '#ffffff', { uv: TILES.bread });
  B.box(-2.2, base + 0.6, D / 2 + 0.25, 3.0, 0.08, 0.4, WOOD_L);
  B.box(-2.2, base + 2.75, D / 2 + 0.7, 3.6, 0.08, 1.4, '#ffffff', { rx: 0.42, uv: TILES.awning });
  B.box(2.2, base + 1.1, D / 2 + 0.04, 1.4, 2.3, 0.08, trim);
  B.box(2.2, base + 1.05, D / 2 + 0.08, 1.15, 2.1, 0.1, '#f2c14e', { uv: TILES.planks });
  B.box(2.62, base + 1.05, D / 2 + 0.15, 0.09, 0.09, 0.06, '#7a4e33');
  B.box(2.2, 0.15, D / 2 + 0.5, 1.8, 0.3, 0.8, STONE);
  const md = { type: 'evening' };
  const S = { frame: trim, shutter: '#f2c14e' };
  for (const sx of [-1, 1]) addWindow(B, Wn, S, md, sx * (W / 2 + 0.02), base + 1.6, 0, sx * Math.PI / 2);
  addWindow(B, Wn, S, md, 0, base + 1.6, -D / 2 - 0.02, Math.PI);
  B.disc(W / 2 + 0.03, eave + rise * 0.42, 0, 0.45, trim, { ry: Math.PI / 2, seg: 10 });
  Wn.group(md, () => Wn.disc(W / 2 + 0.06, eave + rise * 0.42, 0, 0.34, '#ffffff', { ry: Math.PI / 2, seg: 10 }));
  // chimney
  B.box(-2.6, ridge - 0.4, -1.4, 0.8, 2.6, 0.8, '#c9a88a', { uv: TILES.stone });
  B.box(-2.6, ridge + 0.95, -1.4, 1.0, 0.16, 1.0, '#9a7a62');
  // outdoor table + parasol + stools
  B.cyl(4.0, 0, 5.8, 0.55, 0.78, WOOD_L, { seg: 8, top: 1 });
  B.cyl(4.0, 0.78, 5.8, 0.75, 0.06, '#fff6e6', { seg: 10 });
  B.rod(4.0, 0.8, 5.8, 4.0, 2.6, 5.8, 0.04, WOOD_D, 4);
  B.cone(4.0, 2.3, 5.8, 1.5, 0.6, '#ef6a5a', { seg: 8, uv: TILES.awning });
  for (const a of [0.4, 2.4, 4.4]) B.cyl(4.0 + Math.cos(a) * 1.1, 0, 5.8 + Math.sin(a) * 1.1, 0.25, 0.45, WOOD, { seg: 6 });
  B.pop(); Wn.pop();
  pl.box(C, 0, eave / 2, 0, W / 2, eave / 2, D / 2, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.25, 0, W / 2 + oh * 0.5, rise * 0.25, D / 2 * 0.78, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.5 + (rise * 0.5) / 2, 0, W / 2 + oh * 0.5, (rise * 0.5) / 2, D / 2 * 0.36, 0, { surface: 'wood' });
  return { colliders: C, door: pl.w(2.2, 0, D / 2 + 1.5), counter: pl.w(-2.2, 0, D / 2 + 1.6), chimneyTop: pl.w(-2.6, ridge + 1.3, -1.4), roofTop: pl.w(0, ridge + 0.2, 0) };
}

export function buildStorehouse(B, Wn, sh) {
  const W = 11, D = 8, base = 0.3, fh = 5.2, eave = base + fh;
  const p = 40 * D2R, rise = (D / 2) * Math.tan(p), ridge = eave + rise, oh = 0.5;
  const pl = placer(sh);
  const C = [];
  B.pushT(sh.x, sh.y, sh.z, sh.rotY); Wn.pushT(sh.x, sh.y, sh.z, sh.rotY);
  B.box(0, base / 2, 0, W + 0.3, base, D + 0.3, STONE, { uv: TILES.stone });
  B.box(0, base + fh / 2, 0, W, fh, D, '#b85c46', { uv: TILES.planks });
  B.prism(0, eave, 0, W - 0.02, rise, D - 0.02, '#b85c46', { uv: TILES.planks });
  const t = 0.24, Ls = (D / 2 + oh) / Math.cos(p);
  for (const s of [1, -1]) {
    const cy = ridge + 0.04 - Math.sin(p) * (Ls / 2) - Math.cos(p) * (t / 2);
    const cz = s * Math.cos(p) * (Ls / 2) - s * Math.sin(p) * (t / 2);
    B.box(0, cy, cz, W + oh * 2, t, Ls, '#66707e', { rx: s * p, uv: TILES.shingle });
  }
  B.box(0, ridge + 0.08, 0, W + oh * 2, 0.2, 0.36, '#4e5662');
  // big barn doors with white X
  B.box(0, base + 1.9, D / 2 + 0.04, 3.6, 3.8, 0.1, '#9a4a38');
  for (const s of [-1, 1]) B.box(0, base + 1.9, D / 2 + 0.1, 0.18, 5.0, 0.06, '#f6efe4', { rz: s * 0.76 });
  B.box(0, base + 3.85, D / 2 + 0.1, 3.8, 0.18, 0.06, '#f6efe4');
  B.box(0, eave + rise * 0.35, D / 2 + 0.04, 1.4, 1.2, 0.1, '#f6efe4');
  B.box(0, eave + rise * 0.35, D / 2 + 0.1, 1.1, 0.9, 0.06, '#5a3a2a');
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) B.box(sx * (W / 2 + 0.02), base + fh / 2, sz * (D / 2 + 0.02), 0.22, fh, 0.22, '#f6efe4');
  // hay bales + cart wheel
  for (const [x, z, r] of [[-W / 2 - 1.2, 1.5, 0], [-W / 2 - 1.2, -0.3, 0.2], [-W / 2 - 1.1, 0.6, 0]]) B.cyl(x, 0, z, 0.75, 1.1, '#e6c46a', { seg: 8, rz: Math.PI / 2, ry: r });
  B.box(-W / 2 - 1.2, 1.55, 0.6, 1.2, 0.9, 1.2, '#e6c46a');
  B.torus(W / 2 + 0.2, 0.8, 1.5, 0.7, WOOD, { seg: 10, tube: 0.12, ry: Math.PI / 2 });
  B.pop(); Wn.pop();
  pl.box(C, 0, eave / 2, 0, W / 2, eave / 2, D / 2, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.25, 0, W / 2 + oh * 0.5, rise * 0.25, D / 2 * 0.78, 0, { surface: 'wood' });
  pl.box(C, 0, eave + rise * 0.5 + (rise * 0.5 - 0.1) / 2, 0, W / 2 + oh * 0.5, (rise * 0.5 - 0.1) / 2, D / 2 * 0.36, 0, { surface: 'wood' });
  return { colliders: C, roofTop: pl.w(0, ridge + 0.25, 0), door: pl.w(0, 0, D / 2 + 1.5) };
}

export function buildLighthouse(B, Wn, lh) {
  const C = [];
  const pl = placer(lh);
  const H = 25, rb = 3.6, rt = 2.6;
  B.pushT(lh.x, lh.y, lh.z, lh.rotY); Wn.pushT(lh.x, lh.y, lh.z, lh.rotY);
  // boulders around the base
  for (let i = 0; i < 9; i++) { const a = i * 0.7; const wp = pl.w(Math.cos(a) * 9.5, 0, Math.sin(a) * 9.5); if (nearRestSite(wp.x, wp.z, 2.5)) continue; B.ball(Math.cos(a) * 9.5, -0.6, Math.sin(a) * 9.5, 4, 2.4, 3.4, i % 2 ? '#a69c90' : '#b8ada0', { ry: i }); }
  B.cyl(0, 0, 0, rb + 0.5, 1.0, STONE, { seg: 12, uv: TILES.stone });
  const bands = 6;
  for (let i = 0; i < bands; i++) {
    const y0 = 1.0 + (i * (H - 1)) / bands, hh = (H - 1) / bands;
    const r0 = rb - (rb - rt) * ((y0 - 1) / (H - 1)), r1 = rb - (rb - rt) * ((y0 + hh - 1) / (H - 1));
    B.cyl(0, y0, 0, r0, hh + 0.02, i % 2 ? '#6e3a32' : '#8a857c', { seg: 12, top: r1 / r0, uv: TILES.stone });
  }
  // gallery + railing
  B.cyl(0, H, 0, rt + 1.6, 0.35, '#5f6670', { seg: 14 });
  for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; B.box(Math.cos(a) * (rt + 1.45), H + 0.85, Math.sin(a) * (rt + 1.45), 0.08, 1.0, 0.08, '#3f444c'); }
  B.torus(0, H + 1.35, 0, rt + 1.45, '#3f444c', { seg: 20, tube: 0.03, rx: Math.PI / 2 });
  // lantern room
  B.cyl(0, H + 0.35, 0, rt * 0.75, 0.5, '#fbf8f2', { seg: 10 });
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; B.box(Math.cos(a) * rt * 0.72, H + 2.0, Math.sin(a) * rt * 0.72, 0.1, 2.8, 0.1, '#3f444c'); }
  Wn.group({ type: 'flag', param: 'lighthouse.on', color: 'ember' }, () => Wn.cyl(0, H + 0.85, 0, rt * 0.66, 2.4, '#ffffff', { seg: 10 }));
  B.cyl(0, H + 3.3, 0, rt * 0.9, 0.2, '#3f444c', { seg: 10 });
  B.dome(0, H + 3.45, 0, rt * 0.85, 1.4, '#e2574c', { seg: 10 });
  B.rod(0, H + 4.8, 0, 0, H + 5.8, 0, 0.05, '#3f444c', 4);
  B.ball(0, H + 5.9, 0, 0.3, 0.3, 0.3, '#ffd36b');
  // door + small windows
  B.box(0, 2.0, rb - 0.1, 1.2, 2.2, 0.3, '#3f6f86', { uv: TILES.planks });
  B.box(0, 3.25, rb - 0.05, 1.5, 0.2, 0.4, '#3f444c');
  for (const [y, a] of [[8, 0.3], [14, -0.4], [19.5, 0.2]]) {
    const r = rb - (rb - rt) * ((y - 1) / (H - 1)) + 0.02;
    B.box(Math.sin(a) * r, y, Math.cos(a) * r, 0.7, 1.0, 0.14, '#3f444c', { ry: a });
    Wn.group({ type: 'evening' }, () => Wn.quad(Math.sin(a) * (r + 0.08), y, Math.cos(a) * (r + 0.08), 0.48, 0.74, '#ffffff', { ry: a }));
  }
  B.pop(); Wn.pop();
  // keeper hut on the rock
  const hut = { x: 0, y: 0, z: 0, rotY: 0, index: 2, w: 4.2, d: 3.6, kind: 'salt', tags: { roof: 'red', door: 'brown', light: 'trust', yard: 'pots', floors: 1 } };
  const hp = pl.w(5.6, 0, 4.6);
  Object.assign(hut, { x: hp.x, y: lh.y, z: hp.z, rotY: lh.rotY + 0.5 });
  const hm = buildHouse(B, Wn, hut, { noPath: true, noMailbox: true, lightMode: { type: 'flag', param: 'lighthouse.on', color: 'ember' } });
  C.push(...hm.colliders);
  buildSign(B, pl.w(6.5, 0, -3).x, lh.y, pl.w(6.5, 0, -3).z, lh.rotY, 't_light', 2.4, 0.9);
  pl.cyl(C, 0, 0, rb, 0, H, { surface: 'rock' });
  pl.cyl(C, 0, 0, rt + 1.55, H, H + 0.35, { surface: 'rock' });
  pl.cyl(C, 0, 0, rt * 0.78, H + 0.35, H + 3.5, { surface: 'rock' });
  const anchors = [];
  for (const a of [0.6, 2.7, 4.8]) anchors.push(pl.w(Math.cos(a) * (rt + 1.45), H + 1.35, Math.sin(a) * (rt + 1.45)));
  return {
    colliders: C, anchors, gallery: pl.w(0, H + 0.35, 0), lamp: pl.w(0, H + 2.0, 0), door: pl.w(0, 0, rb + 1.5),
    hutDoor: hm.door, hutMailbox: hm.mailbox, chimneyTop: hm.chimneyTop, top: pl.w(0, H + 5.9, 0),
  };
}

export function buildPier(B, Wn, pier, groundY) {
  const C = [];
  const [ax, az] = pier.a;
  const ux = Math.cos(pier.dir), uz = Math.sin(pier.dir);
  const len = pier.len, wid = 4;
  const ry = Math.atan2(-uz, ux);
  const deckY = groundY + 0.45;
  const cx = ax + ux * len / 2, cz = az + uz * len / 2;
  B.box(cx, deckY - 0.15, cz, len, 0.3, wid, WOOD_L, { ry, uv: TILES.planks });
  const px = -uz, pz = ux;
  for (let i = 0; i <= Math.round(len / 4); i++) {
    const t = i * 4;
    for (const s of [-1, 1]) {
      const x = ax + ux * t + px * s * (wid / 2 - 0.15), z = az + uz * t + pz * s * (wid / 2 - 0.15);
      B.cyl(x, -4, z, 0.2, deckY + 4.0 + 0.5, WOOD_D, { seg: 6 });
    }
  }
  // bollards + crates + lamps + end ladder
  for (const t of [16, 32, 48, len - 1]) for (const s of [-1, 1]) B.cyl(ax + ux * t + px * s * 1.6, deckY, az + uz * t + pz * s * 1.6, 0.2, 0.5, '#3f444c', { seg: 8 });
  for (const [t, s] of [[10, 1], [11.2, 1], [27, -1]]) B.box(ax + ux * t + px * s * 1.3, deckY + 0.35, az + uz * t + pz * s * 1.3, 0.7, 0.7, 0.7, '#c99a63', { ry: ry + t, uv: TILES.planks });
  for (const t of [20, len - 2]) {
    const x = ax + ux * t + px * 1.75, z = az + uz * t + pz * 1.75;
    buildLampPost(B, Wn, x, deckY, z, ry + Math.PI / 2);
  }
  // little boats tied alongside
  buildBoat(B, ax + ux * 30 + px * 3.6, 0.15, az + uz * 30 + pz * 3.6, ry + Math.PI / 2 + 0.08, '#4c8fdc');
  buildBoat(B, ax + ux * 44 - px * 3.6, 0.15, az + uz * 44 - pz * 3.6, ry + Math.PI / 2 - 0.1, '#e2574c');
  buildBoat(B, ax + ux * 56 + px * 3.4, 0.15, az + uz * 56 + pz * 3.4, ry + Math.PI / 2 + 0.2, '#f0c443');
  C.push({ type: 'box', x: cx, y: deckY - 0.15, z: cz, hx: len / 2, hy: 0.15, hz: wid / 2, rotY: ry, surface: 'wood' });
  return { colliders: C, start: { x: ax, y: deckY, z: az }, end: { x: ax + ux * (len - 2), y: deckY, z: az + uz * (len - 2) }, mid: { x: cx, y: deckY, z: cz } };
}

export function buildMast(B, m) {
  const C = [];
  const H = 24 + m.i * 1.5;
  B.pushT(m.x, 0, m.z, m.yaw);
  B.push(mat(0, 0, 0, 0, 0, m.tilt));
  B.cyl(0, -4, 0, 0.42, H + 4, '#6b4630', { seg: 7, top: 0.6 });
  B.box(0, H * 0.62, 0, 7.0, 0.3, 0.3, '#6b4630');
  B.box(0, H * 0.88, 0, 4.4, 0.24, 0.24, '#6b4630');
  B.box(0.6, H * 0.47, 0.18, 6.2, H * 0.28, 0.05, '#ffffff', { uv: TILES.sail, rz: 0.08 });
  B.cyl(0, H * 0.78, 0, 1.25, 0.25, '#7a5038', { seg: 10 });
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; B.box(Math.cos(a) * 1.15, H * 0.78 + 0.55, Math.sin(a) * 1.15, 0.08, 0.9, 0.08, '#6b4630'); }
  B.rod(0, H, 0, 3.4, 0.4, 0, 0.03, '#d9c49a', 3);
  B.rod(0, H, 0, -3.4, 0.4, 0, 0.03, '#d9c49a', 3);
  B.box(0, H + 0.6, 0, 0.9, 0.5, 0.04, '#e2574c');
  B.pop();
  // broken hull ribs at the waterline
  for (let i = 0; i < 5; i++) {
    const z = -3 + i * 1.6;
    for (const s of [-1, 1]) B.box(s * 1.9, 0.4, z, 0.3, 2.6, 0.3, '#5a4030', { rz: s * 0.35 });
  }
  B.box(0, 0.2, 0.4, 3.2, 0.3, 7.5, '#6b4a36', { rx: 0.05 });
  B.box(0, 0.5, 4.6, 0.4, 0.4, 3.0, '#6b4a36', { rx: -0.35 });
  B.pop();
  // world positions of the tilted mast (rz=tilt in a frame rotated by yaw)
  const tip = (yy) => {
    const lx = -Math.sin(m.tilt) * yy, ly = Math.cos(m.tilt) * yy;
    const [ox, oz] = rotXZ(lx, 0, m.yaw);
    return { x: m.x + ox, y: ly, z: m.z + oz };
  };
  const nest = tip(H * 0.78 + 0.25);
  C.push({ type: 'cyl', x: nest.x, z: nest.z, r: 1.25, y0: nest.y - 0.35, y1: nest.y, surface: 'wood' });
  const mid = tip(H * 0.35);
  C.push({ type: 'cyl', x: mid.x, z: mid.z, r: 0.45, y0: -2, y1: H * 0.7 });
  const [dx, dz] = rotXZ(0, 0.4, m.yaw);
  C.push({ type: 'box', x: m.x + dx, y: 0.2, z: m.z + dz, hx: 1.6, hy: 0.25, hz: 3.7, rotY: m.yaw, surface: 'wood' });
  return { colliders: C, top: tip(H + 0.2), nest: { ...nest } };
}

export function buildMineHouse(B, Wn, mn) {
  const C = [];
  const hut = { x: mn.x, y: mn.y, z: mn.z, rotY: mn.rotY, index: 4, w: 5.0, d: 4.4, kind: 'mine', tags: { roof: 'yellow', door: 'brown', light: 'trust', yard: 'none', floors: 1 } };
  const hm = buildHouse(B, Wn, hut, { lightMode: { type: 'night', color: 'ember' } });
  C.push(...hm.colliders);
  const pl = placer(mn);
  // mine entrance behind (in the cliff): timber frame + dark mouth
  B.pushT(mn.x, mn.y, mn.z, mn.rotY); Wn.pushT(mn.x, mn.y, mn.z, mn.rotY);
  const ez = -15;
  B.box(0, 1.8, ez - 0.6, 3.4, 3.6, 1.2, '#1e1612');
  for (const sx of [-1.8, 1.8]) B.box(sx, 1.9, ez, 0.4, 3.8, 0.4, '#6b4630');
  B.box(0, 3.9, ez, 4.4, 0.45, 0.45, '#6b4630');
  B.box(0, 4.6, ez + 0.1, 2.6, 0.7, 0.1, '#ffffff', { uv: TILES.t_mine });
  B.box(2.4, 3.2, ez + 0.2, 0.3, 0.4, 0.3, '#4a3a2e');
  Wn.group({ type: 'night', color: 'ember' }, () => Wn.box(2.4, 3.18, ez + 0.24, 0.22, 0.3, 0.22, '#ffffff'));
  buildHeadframe(B, 0, 0, ez + 7, 0);
  // rails + cart + copper ore
  for (const sx of [-0.55, 0.55]) B.box(sx, 0.08, ez + 5, 0.1, 0.1, 10, '#6a6a70');
  for (let i = 0; i < 9; i++) B.box(0, 0.04, ez + 0.6 + i * 1.1, 1.6, 0.08, 0.3, '#6b4630');
  B.box(0, 0.75, ez + 3.8, 1.3, 0.8, 1.7, '#7a6a5a');
  for (const sx of [-0.6, 0.6]) for (const sz of [-0.55, 0.55]) B.cyl(sx, 0.25, ez + 3.8 + sz, 0.22, 0.12, '#3f3a40', { rz: Math.PI / 2, seg: 8 });
  for (let i = 0; i < 6; i++) B.ball(-0.3 + (i % 3) * 0.3, 1.2 + Math.floor(i / 3) * 0.15, ez + 3.6 + (i % 2) * 0.4, 0.4, 0.35, 0.4, i % 2 ? '#d9823a' : '#c46a2a');
  for (let i = 0; i < 5; i++) B.ball(3.2 + (i % 2) * 0.7, 0.3, ez + 4 + i * 0.6, 0.9, 0.6, 0.8, i % 2 ? '#d9823a' : '#b8552f');
  B.pop(); Wn.pop();
  C.push({ type: 'box', ...(() => { const w = pl.w(0, 0.75, ez + 3.8); return { x: w.x, y: w.y, z: w.z }; })(), hx: 0.7, hy: 0.6, hz: 0.9, rotY: mn.rotY, surface: 'wood' });
  return { colliders: C, door: hm.door, mailbox: hm.mailbox, chimneyTop: hm.chimneyTop, entrance: pl.w(0, 0, ez + 1.5) };
}

/** Lower cabin on stilts (slope) — returns deck height via deckY. */
export function buildStiltCabin(B, Wn, cb, heightFn) {
  const C = [];
  const pl = placer(cb);
  const half = 4.6;
  let top = -Infinity;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) { const w = pl.w(sx * half, 0, sz * half); top = Math.max(top, heightFn(w.x, w.z)); }
  const deckY = top + 0.3;
  B.pushT(cb.x, deckY, cb.z, cb.rotY);
  B.box(0, -0.2, 0, half * 2, 0.4, half * 2, WOOD_L, { uv: TILES.planks });
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const w = pl.w(sx * (half - 0.3), 0, sz * (half - 0.3));
    const gy = heightFn(w.x, w.z);
    const hh = deckY - gy + 0.4;
    B.box(sx * (half - 0.3), -hh / 2, sz * (half - 0.3), 0.32, hh, 0.32, WOOD_D);
  }
  for (const s of [-1, 1]) B.box(s * (half - 0.1), 0.5, -half + 0.1, 0.1, 1.0, 0.1, WOOD_D);
  B.rod(-half + 0.1, 0.95, -half + 0.1, half - 0.1, 0.95, -half + 0.1, 0.05, WOOD, 4);
  B.pop();
  const hut = { x: cb.x, y: deckY, z: cb.z, rotY: cb.rotY, index: 3, w: 5.0, d: 4.2, kind: 'cabin', tags: { roof: 'green', door: 'white', light: 'off', yard: 'none', floors: 1 }, platform: true };
  const off = pl.w(0, 0, -1.2);
  hut.x = off.x; hut.z = off.z;
  const hm = buildHouse(B, Wn, hut, { noPath: true, noMailbox: true, lightMode: { type: 'off' } });
  C.push(...hm.colliders);
  C.push({ type: 'box', x: cb.x, y: deckY - 0.2, z: cb.z, hx: half, hy: 0.2, hz: half, rotY: cb.rotY, surface: 'wood' });
  return { colliders: C, door: hm.door, mailbox: hm.mailbox, chimneyTop: hm.chimneyTop, deckY };
}

// =================================================================== animated prop geometries
export function catBodyGeometry() {
  const B = new GeoBuilder();
  B.ball(0, 0.2, -0.04, 0.38, 0.42, 0.46, '#ffffff');
  B.ball(0, 0.47, 0.07, 0.32, 0.28, 0.28, '#ffffff');
  for (const s of [-1, 1]) B.cone(s * 0.09, 0.56, 0.07, 0.06, 0.14, '#ffffff', { seg: 4, rz: -s * 0.25 });
  for (const s of [-1, 1]) B.ball(s * 0.08, 0.05, 0.14, 0.1, 0.09, 0.14, '#ffffff');
  B.ball(0, 0.44, 0.215, 0.045, 0.035, 0.03, '#ffb0b8');
  return B.geometry();
}
export function catTailGeometry() {
  const B = new GeoBuilder();
  B.box(0, 0.09, -0.15, 0.07, 0.07, 0.3, '#ffffff', { rx: -0.5 });
  B.box(0, 0.3, -0.3, 0.07, 0.3, 0.07, '#ffffff', { rx: -0.25 });
  return B.geometry();
}
export function catEyesGeometry() {
  const B = new GeoBuilder();
  for (const s of [-1, 1]) B.box(s * 0.07, 0, 0, 0.05, 0.06, 0.02, '#ffffff');
  return B.geometry();
}
export function chickenGeometry() {
  const B = new GeoBuilder();
  B.ball(0, 0.27, 0, 0.28, 0.25, 0.36, '#ffffff');
  B.ball(0, 0.47, 0.13, 0.15, 0.16, 0.15, '#ffffff');
  B.box(0, 0.57, 0.13, 0.03, 0.08, 0.1, '#e2493c');
  B.cone(0, 0.46, 0.2, 0.035, 0.08, '#f2b93b', { rx: Math.PI / 2, seg: 4 });
  B.box(0, 0.4, 0.2, 0.025, 0.05, 0.03, '#e2493c');
  B.box(0, 0.36, -0.18, 0.04, 0.16, 0.12, '#ffffff', { rx: -0.6 });
  for (const s of [-1, 1]) B.box(s * 0.06, 0.07, 0, 0.03, 0.15, 0.03, '#f2a03b');
  for (const s of [-1, 1]) B.box(s * 0.01, 0.48, 0.21, 0.02, 0.02, 0.01, '#222222');
  return B.geometry();
}
/** Cloth hanging from y=0 down (pivot at the line). */
export function clothGeometry() {
  const B = new GeoBuilder();
  B.box(0, -0.5, 0, 1, 1, 0.03, '#ffffff');
  B.box(-0.35, 0.02, 0, 0.06, 0.08, 0.08, '#d9a05a');
  B.box(0.35, 0.02, 0, 0.06, 0.08, 0.08, '#d9a05a');
  return B.geometry();
}
/** Two opposite light cones along ±x from the origin. */
export function beamGeometry() {
  const parts = [];
  for (const s of [1, -1]) {
    const g = new THREE.CylinderGeometry(9, 0.8, 90, 14, 1, true);
    g.translate(0, 45, 0);
    g.rotateZ(-s * Math.PI / 2);
    parts.push(g.toNonIndexed());
  }
  const B = new GeoBuilder({ uv: false, normal: false });
  for (const g of parts) B.add(g, null, '#fff3c4');
  return B.geometry();
}

// =================================================================== small decor
export function buildFishRack(B, x, y, z, rotY) {
  B.pushT(x, y, z, rotY);
  for (const sx of [-1.6, 1.6]) { B.rod(sx, 0, -0.6, sx, 2.0, 0, 0.06, WOOD_D, 4); B.rod(sx, 0, 0.6, sx, 2.0, 0, 0.06, WOOD_D, 4); }
  for (const yy of [1.95, 1.4]) B.rod(-1.7, yy, 0, 1.7, yy, 0, 0.04, WOOD, 4);
  for (let i = 0; i < 7; i++) {
    const fx = -1.35 + i * 0.45;
    for (const yy of [1.95, 1.4]) {
      if ((i + (yy > 1.5 ? 0 : 1)) % 2) continue;
      B.ball(fx, yy - 0.3, 0, 0.12, 0.5, 0.28, i % 3 ? '#9fb3c0' : '#c9b48a');
      B.cone(fx, yy - 0.62, 0, 0.1, -0.16, '#8a9eaa', { seg: 4 });
    }
  }
  // a folded net
  B.ball(2.4, 0.2, 0.4, 1.4, 0.4, 1.0, '#5f8a6a', { uv: TILES.moss });
  B.ball(2.3, 0.45, 0.3, 0.3, 0.3, 0.3, '#ff8a4c');
  B.pop();
}


// =================================================================== native houses (GDD 3.4: 낮은 초가와 돌담, 처마 등잔, 밧줄과 그물)
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

function nativeHouse(B, Wn, h, S, kind, clothHex, doorHex, mode, meta, pl, seed) {
  const W = h.w, D = h.d, floors = h.tags.floors || 1;
  const base = 0.4, wallH = floors === 2 ? 3.7 : 2.5, eave = base + wallH;
  const oh = 0.7, rise = D * 0.46, ridge = eave + rise;
  const front = D / 2;
  // stone plinth + dry-stone lower wall + daub upper wall + timber corners
  B.box(0, base / 2, 0, W + 0.5, base, D + 0.5, S.base, { uv: TILES.stone });
  B.box(0, base + 0.55, 0, W + 0.08, 1.1, D + 0.08, S.stone, { uv: TILES.stone });
  B.box(0, base + 1.1 + (wallH - 1.1) / 2, 0, W - 0.06, wallH - 1.1, D - 0.06, S.wall, { uv: TILES.adobe });
  for (const [sx, sz] of CORNERS) B.box(sx * (W / 2), base + wallH / 2, sz * (D / 2), 0.24, wallH, 0.24, S.timber);
  if (floors === 2) for (const sz of [-1, 1]) B.box(0, base + 2.45, sz * (D / 2 + 0.04), W + 0.1, 0.16, 0.1, S.timber);
  // thick thatch mass, fringe, ridge roll, dyed ridge cloth
  const tH = rise + 0.45, tD = D + oh * 2;
  B.prism(0, eave - 0.3, 0, W + oh * 2, tH, tD, S.thatch, { uv: TILES.thatch });
  B.box(0, eave - 0.32, 0, W + oh * 2 + 0.12, 0.3, tD + 0.12, shade(S.thatch, 0.78), { uv: TILES.thatch });
  B.rod(-W / 2 - oh, ridge + 0.12, 0, W / 2 + oh, ridge + 0.12, 0, 0.24, S.ridge, 6);
  B.box(0, ridge + 0.34, 0, W * 0.55, 0.06, 0.6, clothHex);
  for (const sx of [-1, 1]) B.box(sx * W * 0.27, ridge - 0.2, 0.36, 0.2, 0.9, 0.04, clothHex, { rx: -0.42 });
  // ropes tied over the thatch, weighted with stones under the eaves
  const slope = Math.atan2(tH, tD / 2);
  for (const rx of [-W / 3, 0, W / 3]) {
    for (const s of [1, -1]) {
      B.rod(rx, eave - 0.25, s * (tD / 2 - 0.05), rx, ridge + 0.14, 0, 0.035, S.rope, 3);
      B.rod(rx, eave - 0.3, s * (tD / 2 + 0.02), rx, eave - 0.85, s * (tD / 2 + 0.02), 0.02, S.rope, 3);
      B.ball(rx, eave - 0.98, s * (tD / 2 + 0.02), 0.26, 0.22, 0.26, S.stone);
    }
  }
  // door + frame + stone step
  B.box(0, base + 1.0, front + 0.02, 1.3, 2.0, 0.08, S.timber);
  B.box(0, base + 0.94, front + 0.07, 1.0, 1.86, 0.08, doorHex, { uv: TILES.planks });
  B.box(0.32, base + 0.95, front + 0.13, 0.06, 0.18, 0.05, '#2a2420');
  B.box(0, 0.14, front + 0.5, 1.6, 0.28, 0.8, S.stone, { uv: TILES.stone });
  // small lattice windows (rice-paper glow when lit)
  const NS = { frame: S.timber };
  const wy = base + 1.75;
  if (W > 5.2) addWindow(B, Wn, NS, mode, -W / 2 + 1.15, wy, front + 0.02, 0, { w: 0.7, h: 0.6, noShutter: true });
  addWindow(B, Wn, NS, mode, 0, wy, -D / 2 - 0.02, Math.PI, { w: 0.7, h: 0.6, noShutter: true });
  for (const sx of [-1, 1]) addWindow(B, Wn, NS, mode, sx * (W / 2 + 0.02), wy, 0.2, sx * Math.PI / 2, { w: 0.62, h: 0.56, noShutter: true });
  if (floors === 2) addWindow(B, Wn, NS, mode, 0.9, base + 3.05, front + 0.02, 0, { w: 0.6, h: 0.5, noShutter: true });
  // eave lamp (처마 등잔): ember glow on lit houses
  const lx = W / 2 - 0.4, lz = tD / 2 - 0.3;
  B.rod(lx, eave - 0.45, lz, lx, eave - 0.85, lz, 0.015, S.rope, 3);
  B.box(lx, eave - 1.05, lz, 0.3, 0.36, 0.3, '#2a2622');
  B.cone(lx, eave - 0.87, lz, 0.26, 0.2, '#2a2622', { seg: 4, ry: Math.PI / 4 });
  Wn.group({ ...mode, lamp: true, color: 'ember' }, () => Wn.box(lx, eave - 1.07, lz, 0.22, 0.26, 0.22, '#ffffff'));
  meta.lamp = pl.w(lx, eave - 1.05, lz);
  // low clay chimney beside the back corner (Korean side chimney)
  const cx = (seed % 2 ? 1 : -1) * (W / 2 + 0.45), cz = -D / 2 + 0.45;
  B.cyl(cx, 0, cz, 0.3, eave + 0.7, S.chim, { seg: 7, top: 0.8 });
  B.cyl(cx, eave + 0.7, cz, 0.3, 0.14, shade(S.chim, 0.7), { seg: 7 });
  meta.chimneyTop = pl.w(cx, eave + 1.0, cz);
  // dry-stone yard wall behind the house
  const wz = -D / 2 - 1.7;
  const n = Math.max(5, Math.round((W + 3) / 0.8));
  for (let i = 0; i < n; i++) {
    const x = -W / 2 - 1.5 + (i * (W + 3)) / (n - 1);
    const hh = 0.7 + ((seed + i * 5) % 4) * 0.08;
    B.box(x, hh / 2, wz + Math.sin(i * 2.3 + seed) * 0.08, 0.78, hh, 0.6, i % 3 ? S.stone : shade(S.stone, 0.85), { ry: Math.sin(i * 1.7) * 0.15, uv: TILES.stone });
  }
  // per-village details
  if (kind === 'salt') {
    B.box(-W / 2 - 0.08, base + 1.5, 0.3, 0.04, 1.5, D * 0.6, '#8a8576', { uv: TILES.net });
    for (let i = 0; i < 3; i++) B.ball(-W / 2 - 0.16, base + 1.0 + i * 0.32, -0.3 + i * 0.4, 0.26, 0.3, 0.26, i % 2 ? '#4a3a2e' : '#5a4e40');
    B.rod(W / 2 + 0.3, 0, front - 0.5, W / 2 + 0.05, 2.4, front - 0.9, 0.05, S.timber, 4); // oar
    B.box(W / 2 + 0.28, 0.25, front - 0.45, 0.06, 0.5, 0.22, S.timber, { rx: 0.15 });
  } else if (kind === 'mine') {
    const a = slope;
    const L = Math.hypot(tH, tD / 2);
    B.box(-W * 0.18, eave - 0.3 + tH / 2 + 0.06, tD / 4 + 0.02, W * 0.42, 0.05, L * 0.5, '#6e4a36', { rx: a, uv: TILES.rust });
    B.rod(-W / 2 - 0.35, 0, front - 0.4, -W / 2 - 0.05, 2.2, front - 0.6, 0.08, S.timber, 4);
    B.rod(-W / 2 - 0.35, 0, -0.4, -W / 2 - 0.05, 2.2, -0.2, 0.08, S.timber, 4);
    B.rod(W / 2 + 0.4, 0.05, front - 1.2, W / 2 + 0.2, 1.2, front - 1.3, 0.035, S.timber, 3); // pick handle
    B.box(W / 2 + 0.2, 1.22, front - 1.3, 0.55, 0.08, 0.08, '#3a3a3c', { ry: 0.3 });
  } else if (kind === 'cabin') {
    B.box(0, ridge + 0.35, 0, W + oh * 2, 0.2, 0.9, '#9a9b9e'); // 재눈 on the ridge
    for (const s of [1, -1]) B.box(0, eave + 0.05, s * (tD / 2 - 0.4), W + oh * 2, 0.14, 0.7, '#9a9b9e', { rx: s * slope });
    B.box(0, wy, -D / 2 - 0.1, 1.0, 0.18, 0.05, S.timber, { rz: 0.4 }); // boarded window
    B.box(0, wy, -D / 2 - 0.12, 1.0, 0.18, 0.05, S.timber, { rz: -0.4 });
  }
  meta.roofTop = pl.w(0, ridge + 0.4, 0);
  meta.eave = eave; meta.ridge = ridge;
  const C = meta.colliders;
  pl.box(C, 0, eave / 2, 0, W / 2 + 0.25, eave / 2, D / 2 + 0.25, 0, { surface: 'rock' });
  pl.box(C, 0, eave + rise * 0.25, 0, W / 2 + oh * 0.6, Math.max(0.12, rise * 0.25), (D / 2) * 0.78, 0, { surface: 'grass' });
  if (rise > 0.8) {
    const y0 = eave + rise * 0.5, y1 = ridge;
    pl.box(C, 0, (y0 + y1) / 2, 0, W / 2 + oh * 0.6, (y1 - y0) / 2, (D / 2) * 0.36, 0, { surface: 'grass' });
  }
  pl.box(C, 0, 0.4, wz, W / 2 + 1.5, 0.4, 0.3, 0, { surface: 'rock' });
  return { front, sideX: W / 2 };
}

// =================================================================== 빙막 tents (salvaged tarps, poles, debris)
function tentHouse(B, Wn, h, tarpHex, flapHex, mode, meta, pl, seed) {
  const W = h.w, D = h.d, H = 2.3, w2 = W / 2;
  const L = Math.hypot(w2, H), ang = Math.atan2(H, w2);
  B.box(0, 0.02, 0.2, W + 0.6, 0.04, D + 0.8, '#3a3a36');
  for (const s of [-1, 1]) {
    B.box(s * w2 / 2, H / 2, 0, L, 0.06, D, tarpHex, { rz: -s * ang, uv: TILES.tarp });
    B.box(s * w2 * 0.42, H * 0.58 + 0.05, -0.1, L * 0.5, 0.05, D * 0.85, '#8d8f93', { rz: -s * ang }); // 재눈 crust
  }
  for (const z of [-D / 2, D / 2]) B.prism(0, 0, z, 0.06, H, W, tarpHex, { ry: Math.PI / 2, uv: TILES.tarp });
  B.box(0, 0.8, D / 2 + 0.05, 1.1, 1.6, 0.04, flapHex, { uv: TILES.tarp });
  Wn.group(mode, () => Wn.quad(0.6, 0.85, D / 2 + 0.09, 0.08, 1.4, '#ffffff')); // light through the flap slit
  B.rod(0, H + 0.03, -D / 2 - 0.3, 0, H + 0.03, D / 2 + 0.3, 0.05, '#5a5650', 5);
  for (const z of [-D / 2 - 0.25, D / 2 + 0.25]) B.rod(0, 0, z, 0, H + 0.05, z, 0.04, '#5a5650', 4);
  // guy ropes + pegs
  for (const [sx, sz] of CORNERS) {
    const ax = sx * w2 * 0.55, ay = H * 0.45, az = sz * D * 0.4;
    const gx = sx * (w2 + 1.1), gz = sz * (D / 2 + 0.6);
    B.rod(ax, ay, az, gx, 0.05, gz, 0.012, '#8a847a', 3);
    B.box(gx, 0.08, gz, 0.06, 0.18, 0.06, '#3a3a3a');
  }
  // lantern pole by the entrance (LED lantern: 낙과의 찬 불빛)
  B.box(w2 + 0.35, 1.0, D / 2 + 0.35, 0.07, 2.0, 0.07, '#4a4a48');
  B.box(w2 + 0.35, 1.72, D / 2 + 0.35, 0.22, 0.3, 0.22, '#2e3034');
  Wn.group({ ...mode, color: 'led' }, () => Wn.box(w2 + 0.35, 1.72, D / 2 + 0.35, 0.16, 0.22, 0.16, '#ffffff'));
  meta.lamp = pl.w(w2 + 0.35, 1.72, D / 2 + 0.35);
  // stovepipe (smoke tag) or a vent cap
  if (h.tags.smoke) {
    B.cyl(w2 * 0.42, H * 0.55, -D * 0.25, 0.11, 1.5, '#3a3a3a', { seg: 6 });
    B.cone(w2 * 0.42, H * 0.55 + 1.5, -D * 0.25, 0.22, 0.18, '#3a3a3a', { seg: 6 });
    meta.chimneyTop = pl.w(w2 * 0.42, H * 0.55 + 1.75, -D * 0.25);
  } else meta.chimneyTop = pl.w(0, H + 0.3, 0);
  // salvage by the side: a crate and a subway seat cushion
  const side = seed % 2 ? 1 : -1;
  B.box(side * (w2 + 0.7), 0.3, -D * 0.2, 0.7, 0.6, 0.6, '#5a4e40', { ry: seed, uv: TILES.planks });
  B.box(side * (w2 + 0.8), 0.15, D * 0.15, 1.6, 0.28, 0.5, '#4a5a4c', { ry: seed * 0.7 });
  meta.roofTop = pl.w(0, H + 0.2, 0);
  meta.eave = 1.0; meta.ridge = H;
  pl.box(meta.colliders, 0, H / 2, 0, w2 * 0.8, H / 2, D / 2, 0, { surface: 'wood' });
  return { front: D / 2, sideX: w2 };
}

// =================================================================== native street parts
/** Wooden pole with a hanging ember lantern (lit at night). Returns colliders. */
export function buildLanternPole(B, Wn, x, y, z, rotY = 0, mode = { type: 'night', color: 'ember' }) {
  B.withTone(null, () => {
    B.pushT(x, y, z, rotY); Wn.pushT(x, y, z, rotY);
    B.cyl(0, 0, 0, 0.12, 3.2, '#3a3028', { seg: 6, top: 0.8 });
    B.box(0.4, 3.0, 0, 0.9, 0.08, 0.08, '#3a3028');
    B.rod(0.75, 2.98, 0, 0.75, 2.6, 0, 0.012, '#857a64', 3);
    B.box(0.75, 2.42, 0, 0.3, 0.36, 0.3, '#2a2622');
    B.cone(0.75, 2.6, 0, 0.26, 0.2, '#2a2622', { seg: 4, ry: Math.PI / 4 });
    Wn.group(mode, () => Wn.box(0.75, 2.4, 0, 0.22, 0.26, 0.22, '#ffffff'));
    B.pop(); Wn.pop();
  });
  return [{ type: 'cyl', x, z, r: 0.16, y0: y, y1: y + 3.2, surface: 'wood' }];
}

/** 그물대: poles with nets hung to dry and a few floats. */
export function buildNetRack(B, x, y, z, rotY = 0) {
  const C = [];
  B.withTone(null, () => {
    B.pushT(x, y, z, rotY);
    for (const px of [-2.4, 0, 2.4]) B.cyl(px, 0, 0, 0.1, 2.6, '#3e352c', { seg: 5 });
    B.rod(-2.6, 2.4, 0, 2.6, 2.4, 0, 0.05, '#3e352c', 4);
    for (const s of [-1, 1]) B.box(s * 1.2, 1.6, 0.03, 2.3, 1.6, 0.03, '#7a7568', { uv: TILES.net, rz: s * 0.05 });
    for (let i = 0; i < 6; i++) B.ball(-2.1 + i * 0.85, 0.85 + (i % 2) * 0.2, 0.08, 0.18, 0.18, 0.18, i % 2 ? '#4a3a2e' : '#5a4e40');
    B.ball(2.9, 0.25, 0.6, 1.4, 0.45, 1.0, '#5a564c', { uv: TILES.net });
    B.pop();
  });
  for (const px of [-2.4, 0, 2.4]) { const [ox, oz] = rotXZ(px, 0, rotY); C.push({ type: 'cyl', x: x + ox, z: z + oz, r: 0.14, y0: y, y1: y + 2.6, surface: 'wood' }); }
  return C;
}

/** 소금 더미: heaped salt, sacks, a wooden rake. */
export function buildSaltPile(B, x, y, z, seed = 1) {
  B.withTone(null, () => {
    B.pushT(x, y, z, seed);
    B.cone(0, 0, 0, 2.2, 1.6, '#c9c6bb', { seg: 9 });
    B.cone(1.6, 0, 0.9, 1.2, 0.9, '#b9b5aa', { seg: 8 });
    B.cone(-1.3, 0, -1.1, 1.0, 0.7, '#bdb9ae', { seg: 7 });
    for (let i = 0; i < 4; i++) B.ball(-2.2 + i * 0.55, 0.32, 1.4 + (i % 2) * 0.2, 0.62, 0.66, 0.5, '#8a8476');
    B.rod(2.0, 0.05, -1.0, 2.6, 1.9, -0.6, 0.035, '#3e352c', 4);
    B.box(2.0, 0.1, -1.0, 0.8, 0.1, 0.1, '#3e352c', { ry: 0.5 });
    B.pop();
  });
  return [{ type: 'cyl', x, z, r: 2.0, y0: y, y1: y + 1.4, surface: 'salt' }];
}

/** 권양탑: timber A-frame headframe with a sheave wheel (drawn in the current builder frame). */
export function buildHeadframe(B, lx, ly, lz, ry = 0) {
  B.withTone(null, () => {
    B.push(mat(lx, ly, lz, 0, ry, 0));
    const H = 9;
    for (const s of [-1, 1]) {
      B.rod(s * 1.9, 0, -1.2, s * 0.5, H, 0, 0.16, '#33281f', 5);
      B.rod(s * 1.9, 0, 1.2, s * 0.5, H, 0, 0.16, '#33281f', 5);
      for (const yy of [2.5, 5.2]) { const k = yy / H; B.rod(s * (1.9 - 1.4 * k), yy, -1.2 * (1 - k), s * (1.9 - 1.4 * k), yy, 1.2 * (1 - k), 0.07, '#3e352c', 4); }
    }
    B.box(0, H, 0, 1.6, 0.25, 0.4, '#33281f');
    B.torus(0, H + 0.9, 0, 0.85, '#3a3836', { seg: 14, tube: 0.12 });
    B.rod(0, H + 0.9, 0, 0, 0.2, 2.4, 0.03, '#2a2a2a', 3);
    B.rod(0, H + 0.9, 0, 0, 0.6, -3.5, 0.03, '#2a2a2a', 3);
    B.pop();
  });
}

// =================================================================== outposts
/** 쇠울음 대장간: open lean-to forge facing the plaza (local +z). */
export function buildSmithy(B, Wn, o) {
  const C = [];
  const pl = placer(o);
  const meta = { colliders: C };
  B.withTone(null, () => {
    B.pushT(o.x, o.y, o.z, o.rotY); Wn.pushT(o.x, o.y, o.z, o.rotY);
    const W = 6, D = 4.4;
    B.box(0, 0.12, 0, W + 0.6, 0.24, D + 0.6, '#3f302a', { uv: TILES.stone });
    B.box(0, 1.5, -D / 2, W, 3.0, 0.5, '#4a3d35', { uv: TILES.stone }); // back wall
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box(sx * (W / 2 - 0.2), 1.6, sz * (D / 2 - 0.2), 0.26, 3.2, 0.26, '#33281f');
    B.box(0, 3.2, 0.1, W + 0.8, 0.12, D + 1.2, '#4a4a4a', { rx: -0.16, uv: TILES.slate });
    // forge hearth with live coals, hood and chimney
    B.box(-1.4, 0.55, -D / 2 + 0.9, 1.6, 1.1, 1.3, '#3a302a', { uv: TILES.stone });
    Wn.group({ type: 'always', color: 'ember' }, () => Wn.box(-1.4, 1.12, -D / 2 + 0.9, 1.1, 0.06, 0.8, '#ffffff'));
    B.cone(-1.4, 1.9, -D / 2 + 0.9, 1.0, 0.9, '#2e2a26', { seg: 4, ry: Math.PI / 4 });
    B.cyl(-1.4, 2.6, -D / 2 + 0.9, 0.28, 2.0, '#2e2a26', { seg: 6 });
    meta.chimneyTop = pl.w(-1.4, 4.8, -D / 2 + 0.9);
    meta.forge = pl.w(-1.4, 1.15, -D / 2 + 0.9);
    // bellows
    B.box(-2.6, 0.7, -D / 2 + 0.9, 0.5, 0.35, 0.9, '#4a3a2c', { rz: 0.15 });
    // anvil on a stump
    B.cyl(1.0, 0, 0.5, 0.38, 0.62, '#3e352c', { seg: 8 });
    B.box(1.0, 0.72, 0.5, 0.42, 0.22, 0.28, '#3a3a3c');
    B.box(1.0, 0.9, 0.5, 0.78, 0.14, 0.3, '#444446');
    B.cone(1.5, 0.9, 0.5, 0.12, 0.34, '#444446', { rz: -Math.PI / 2, seg: 5 });
    meta.anvil = pl.w(1.0, 0.95, 0.5);
    // quench barrel, grindstone, tool rack of salvaged pipes
    B.cyl(2.2, 0, -0.9, 0.42, 0.8, '#3e352c', { seg: 9 });
    B.disc(2.2, 0.78, -0.9, 0.36, '#1d2126', { rx: -Math.PI / 2, seg: 9 });
    B.cyl(-0.2, 0.75, 1.3, 0.4, 0.16, '#6a665c', { rz: Math.PI / 2, seg: 10 });
    B.box(-0.2, 0.35, 1.3, 0.2, 0.7, 0.5, '#33281f');
    for (let i = 0; i < 5; i++) B.rod(1.6 + i * 0.22, 0.1, -D / 2 + 0.3, 1.5 + i * 0.22, 1.9, -D / 2 + 0.3, 0.03, i % 2 ? '#7c8086' : '#5a4a3a', 4);
    B.pop(); Wn.pop();
  });
  pl.box(C, 0, 1.5, -2.2, 3, 1.5, 0.25, 0, { surface: 'rock' });
  pl.box(C, -1.4, 0.55, -1.3, 0.8, 0.55, 0.65, 0, { surface: 'rock' });
  pl.cyl(C, 1.0, 0.5, 0.42, 0, 0.95, { surface: 'rock' });
  pl.cyl(C, 2.2, -0.9, 0.44, 0, 0.8, { surface: 'wood' });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pl.cyl(C, sx * 2.8, sz * 2.0, 0.18, 0, 3.2, { surface: 'wood' });
  meta.front = pl.w(0, 0, 3.4);
  return meta;
}

/** 끝불 오두막: stone-and-thatch hut on the rim, an iron brazier that is never let out, a 금줄 rope. */
export function buildEndfireHut(B, Wn, o, heightFn) {
  const C = [];
  const pl = placer(o);
  const hut = { x: o.x, y: o.y, z: o.z, rotY: o.rotY, index: 6, w: 5.0, d: 4.0, kind: 'cabin', tags: { roof: 'red', door: 'brown', light: 'always', yard: 'none', floors: 1 } };
  const hm = buildHouse(B, Wn, hut, { noPath: false, noMailbox: true, lightMode: { type: 'always', color: 'ember' } });
  C.push(...hm.colliders);
  const meta = { colliders: C, door: hm.door, chimneyTop: hm.chimneyTop, roofTop: hm.roofTop };
  B.withTone(null, () => {
    B.pushT(o.x, o.y, o.z, o.rotY); Wn.pushT(o.x, o.y, o.z, o.rotY);
    // 끝불 brazier beside the door
    const bx = 2.0, bz = 5.2;
    B.cyl(bx, 0, bz, 0.55, 0.5, '#3a3836', { seg: 8, uv: TILES.stone });
    for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; B.rod(bx + Math.cos(a) * 0.45, 0.5, bz + Math.sin(a) * 0.45, bx + Math.cos(a) * 0.3, 1.1, bz + Math.sin(a) * 0.3, 0.04, '#2a2622', 4); }
    B.cyl(bx, 1.05, bz, 0.55, 0.35, '#2a2622', { seg: 9, top: 1.25 });
    Wn.group({ type: 'always', color: 'ember' }, () => Wn.cyl(bx, 1.3, bz, 0.52, 0.12, '#ffffff', { seg: 9 }));
    meta.brazier = pl.w(bx, 1.45, bz);
    // firewood stack and a split block
    B.box(-3.3, 0.5, -0.6, 0.8, 1.0, 2.2, '#4a3c2e', { uv: TILES.logs });
    B.cyl(-2.6, 0, 2.6, 0.35, 0.5, '#3e352c', { seg: 8 });
    // 금줄 across the path toward the rim: two posts, rope, white paper strips
    const posts = [[-3.6, 2.6], [3.6, 2.6]];
    for (const [px, pz] of posts) B.cyl(px, 0, pz, 0.12, 2.2, '#3a3028', { seg: 6 });
    B.rod(-3.6, 2.1, 2.6, 3.6, 2.1, 2.6, 0.035, '#8a7f68', 3);
    for (let i = 0; i < 10; i++) B.quad(-3.0 + i * 0.66, 1.82, 2.62, 0.16, 0.48, '#d8d2c0', { uv: TILES.paper });
    B.pop(); Wn.pop();
  });
  for (const [px, pz] of [[-3.6, 2.6], [3.6, 2.6]]) pl.cyl(C, px, pz, 0.15, 0, 2.2, { surface: 'wood' });
  pl.cyl(C, 2.0, 5.2, 0.6, 0, 1.2, { surface: 'rock' });
  pl.box(C, -3.3, 0.5, -0.6, 0.4, 0.5, 1.1, 0, { surface: 'wood' });
  const sp = pl.w(-3.2, 0, 4.2);
  B.withTone(TONES.dark, () => buildSign(B, sp.x, heightFn ? heightFn(sp.x, sp.z) : o.y, sp.z, o.rotY, 't_endfire', 2.4, 0.9));
  return meta;
}

/** 수몰 사당: a shore grotto of black rocks, three steles of the dead gods, salt offerings and paper. */
export function buildDrownedShrine(B, Wn, o, heightFn) {
  const C = [];
  const pl = placer(o);
  const steles = [];
  B.withTone(null, () => {
    B.pushT(o.x, o.y, o.z, o.rotY);
    for (let i = 0; i < 11; i++) {
      const a = Math.PI * 0.15 + (i / 10) * Math.PI * 1.7;
      const r = 6.2 + Math.sin(i * 2.1) * 0.6;
      const s = 1.6 + ((i * 7) % 5) * 0.25;
      B.ball(Math.cos(a) * r, s * 0.6, -Math.sin(a) * r * 0.75, s * 1.6, s * 1.5, s * 1.4, i % 2 ? '#3f3d3a' : '#4a4743', { ry: i, detail: 1 });
    }
    B.ball(0, 5.0, -3.6, 9.5, 2.4, 4.4, '#3a3835', { detail: 1 }); // overhang
    for (let k = 0; k < 3; k++) {
      const lx = (k - 1) * 1.9, lz = -2.6 + Math.abs(k - 1) * 0.6;
      B.box(lx, 0.15, lz, 1.0, 0.3, 0.7, '#46433f');
      B.box(lx, 1.2, lz, 0.55, 1.9, 0.26, '#5a5753', { ry: (k - 1) * 0.25, uv: TILES.stone });
      B.box(lx, 1.55, lz + 0.14, 0.4, 0.5, 0.02, '#2a2826', { ry: (k - 1) * 0.25 });
      B.cyl(lx + 0.45, 0.3, lz + 0.5, 0.16, 0.12, '#5a4a3e', { seg: 7, top: 1.3 });
      B.cone(lx + 0.45, 0.4, lz + 0.5, 0.13, 0.08, '#c9c6bb', { seg: 6 });
    }
    B.rod(-3.4, 2.6, -1.0, 3.4, 2.6, -1.0, 0.035, '#8a7f68', 3);
    for (let i = 0; i < 9; i++) B.quad(-3.0 + i * 0.75, 2.3, -1.0, 0.16, 0.5, '#d8d2c0', { uv: TILES.paper });
    B.pop();
  });
  for (let k = 0; k < 3; k++) {
    const lx = (k - 1) * 1.9, lz = -2.6 + Math.abs(k - 1) * 0.6;
    steles.push(pl.w(lx, 1.2, lz + 0.9));
    pl.box(C, lx, 1.1, lz, 0.32, 1.1, 0.18, 0, { surface: 'rock' });
  }
  for (let i = 0; i < 11; i += 2) {
    const a = Math.PI * 0.15 + (i / 10) * Math.PI * 1.7, r = 6.2;
    pl.cyl(C, Math.cos(a) * r, -Math.sin(a) * r * 0.75, 1.6, -1, 2.4, { surface: 'rock' });
  }
  return { colliders: C, steles, center: pl.w(0, 0, 0), mouth: pl.w(0, 0, 4.5) };
}

// =================================================================== 2호선 debris (GDD 4)
/** A line-2 carriage, torn open at +x, half sunk and tilted. o: {x,y,z,rotY,tilt}, opts.len. */
export function buildSubwayCar(B, Wn, o, opts = {}) {
  const C = [];
  const len = opts.len || 18, W = 3.0;
  const pl = placer(o);
  const steel = '#7c8086', steelL = '#8a8e93', steelD = '#5a5e63', green = '#3e6a4a';
  B.withTone(null, () => {
    B.pushT(o.x, o.y - 0.5, o.z, o.rotY); Wn.pushT(o.x, o.y - 0.5, o.z, o.rotY);
    B.push(mat(0, 0, 0, 0, 0, o.tilt || 0)); Wn.push(mat(0, 0, 0, 0, 0, o.tilt || 0));
    B.box(0, 0.1, 0, len * 0.9, 0.5, 2.2, '#2e3034');
    for (const bx of [-len * 0.32, len * 0.32]) B.box(bx, -0.15, 0, 2.4, 0.5, 2.6, '#26282b');
    B.box(-0.4, 0.95, 0, len - 0.8, 1.2, W, steel);
    B.box(-0.4, 2.15, 0, len - 0.8, 1.2, W - 0.04, steelL);
    B.box(-0.4, 2.95, 0, len - 0.8, 0.4, W - 0.2, '#6e7277');
    for (const rx of [-len * 0.3, 0, len * 0.25]) B.box(rx, 3.25, 0, 2.2, 0.3, 1.6, '#5e6267');
    for (const s of [-1, 1]) B.box(-0.4, 1.55, s * (W / 2 + 0.01), len - 0.8, 0.18, 0.02, green);
    const nWin = Math.floor((len - 2) / 2.4);
    for (let i = 0; i < nWin; i++) {
      const x = -len / 2 + 1.6 + i * 2.4;
      for (const s of [-1, 1]) {
        const isDoor = i % 3 === 1;
        if (isDoor) {
          B.box(x, 1.45, s * (W / 2 + 0.02), 1.3, 2.0, 0.04, steelD);
          B.quad(x, 2.0, s * (W / 2 + 0.05), 0.9, 0.6, '#ffffff', { uv: TILES.carWin, ry: s > 0 ? 0 : Math.PI });
        } else B.quad(x, 2.15, s * (W / 2 + 0.03), 1.8, 0.9, '#ffffff', { uv: TILES.carWin, ry: s > 0 ? 0 : Math.PI });
        // a few windows still hold a dying fluorescent glow
        if (!isDoor && (i * 7 + (s > 0 ? 3 : 0)) % 5 === 0) Wn.group({ type: 'flicker', color: 'cold', seed: i * 2 + (s > 0 ? 1 : 0) }, () => Wn.quad(x, 2.15, s * (W / 2 - 0.02), 1.6, 0.75, '#ffffff', { ry: s > 0 ? 0 : Math.PI }));
      }
    }
    // closed end (-x) with the cab window; torn end (+x): dark interior, jagged skin, grab poles
    const ex = len / 2 - 0.4;
    B.box(-len / 2 + 0.05, 1.8, 0, 0.1, 2.6, W - 0.1, steelD);
    B.quad(-len / 2 - 0.01, 2.2, 0, 2.0, 0.9, '#ffffff', { uv: TILES.carWin, ry: -Math.PI / 2 });
    B.quad(ex - 1.2, 1.7, 0, W - 0.3, 2.4, '#0e0f10', { ry: Math.PI / 2 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      B.box(ex + 0.2 + Math.sin(i * 3.1) * 0.15, 1.7 + Math.sin(a) * 1.25, Math.cos(a) * 1.4, 0.5, 0.5, 0.06, steel, { ry: 0.6 * Math.sin(i), rz: a });
    }
    for (const pz of [-0.8, 0.8]) B.rod(ex - 0.5, 0.6, pz, ex - 0.5, 2.75, pz, 0.04, '#b9bcc0', 5);
    B.rod(ex - 0.5, 2.6, -0.8, ex - 0.5, 2.6, 0.8, 0.03, '#b9bcc0', 4);
    B.rod(ex + 0.4, 1.0, 0.3, ex + 1.6, 0.4, 0.9, 0.04, '#b9bcc0', 5); // the torn-out pole (쇠파이프)
    B.pop(); Wn.pop();
    B.pop(); Wn.pop();
  });
  C.push({ type: 'box', ...(() => { const w = pl.w(-0.4, 1.25, 0); return { x: w.x, y: w.y, z: w.z }; })(), hx: (len - 0.8) / 2, hy: 1.7, hz: W / 2, rotY: o.rotY, surface: 'wood' });
  return { colliders: C, handle: pl.w(len / 2 + 1.2, 0.6, 0.6), door: pl.w(len / 2 + 1.8, 0, 0), roof: pl.w(0, 3.4, 0) };
}

/** Fallen vending machine with a dying cold glow. */
export function buildVendingMachine(B, Wn, o) {
  const pl = placer(o);
  B.withTone(null, () => {
    B.pushT(o.x, o.y, o.z, o.rotY); Wn.pushT(o.x, o.y, o.z, o.rotY);
    B.push(mat(0, 0, 0, -0.1, 0, 0.06)); Wn.push(mat(0, 0, 0, -0.1, 0, 0.06));
    B.box(0, 0.95, 0, 1.1, 1.9, 0.85, '#5c4440');
    B.quad(-0.08, 1.15, 0.43, 0.8, 1.3, '#d8d8d8', { uv: TILES.vending });
    B.box(0, 0.22, 0.4, 0.9, 0.2, 0.1, '#1a1a1a');
    Wn.group({ type: 'flicker', color: 'cold', seed: 7 }, () => Wn.quad(-0.08, 1.75, 0.44, 0.8, 0.18, '#ffffff'));
    B.pop(); Wn.pop();
    // spilled cans
    for (let i = 0; i < 5; i++) B.cyl(0.6 + i * 0.2, 0.06, 0.9 + (i % 2) * 0.3, 0.06, 0.18, ['#8a4a42', '#4a6a7a', '#7a7a4a'][i % 3], { rx: Math.PI / 2, ry: i, seg: 6 });
    B.pop(); Wn.pop();
  });
  return { colliders: [{ type: 'box', x: o.x, y: o.y + 0.95, z: o.z, hx: 0.6, hy: 0.95, hz: 0.45, rotY: o.rotY, surface: 'wood' }], front: pl.w(0, 0, 1.3) };
}

/** Bent platform sign. o.text: 'station' | 'line' | 'last'. */
export function buildPlatformSign(B, Wn, o) {
  const tile = o.text === 'line' ? TILES.s_line : o.text === 'last' ? TILES.s_last : TILES.s_station;
  const w = o.text === 'line' ? 1.9 : 2.7;
  B.withTone(null, () => {
    B.pushT(o.x, o.y, o.z, o.rotY);
    B.push(mat(0, 0, 0, 0, 0, o.lean || 0));
    for (const sx of [-w / 2 + 0.2, w / 2 - 0.2]) B.box(sx, 1.0, 0, 0.08, 2.0, 0.08, '#5a5e63');
    B.box(0, 2.05, 0, w + 0.1, 0.72, 0.08, '#3a3e42');
    B.quad(0, 2.05, 0.045, w, 0.66, '#ffffff', { uv: tile });
    B.quad(0, 2.05, -0.045, w, 0.66, '#ffffff', { uv: tile, ry: Math.PI });
    B.pop();
    B.pop();
  });
  return { colliders: [{ type: 'cyl', x: o.x, z: o.z, r: 0.3, y0: o.y, y1: o.y + 1.8, surface: 'wood' }], pos: { x: o.x, y: o.y + 2.0, z: o.z } };
}

/** Convenience-store shelf on its side with spilled packages. */
export function buildFallenShelf(B, o) {
  B.withTone(null, () => {
    B.pushT(o.x, o.y, o.z, o.rotY);
    B.push(mat(0, 0.45, 0, 0, 0, Math.PI / 2 - 0.15));
    for (const sz of [-0.4, 0.4]) for (const sx of [-0.9, 0.9]) B.box(sx, 0, sz, 0.06, 1.8, 0.06, '#8a8e93');
    for (const yy of [-0.8, -0.2, 0.4]) B.box(0, yy, 0, 1.9, 0.04, 0.85, '#7a7e83');
    B.pop();
    const cols = ['#6a5a4e', '#4e5a66', '#6a6a52', '#5a4e5e', '#7a6a5a'];
    for (let i = 0; i < 9; i++) B.box(-1.0 + (i % 5) * 0.5, 0.08 + (i % 2) * 0.05, 0.8 + Math.floor(i / 5) * 0.5, 0.32, 0.16, 0.24, cols[i % cols.length], { ry: i * 0.9 });
    B.pop();
  });
  return [{ type: 'box', x: o.x, y: o.y + 0.45, z: o.z, hx: 1.0, hy: 0.45, hz: 0.5, rotY: o.rotY, surface: 'wood' }];
}

/** Salvage barricade along a polyline (seat cushions, sheet metal, poles, tyres). pts: [[x,z],…] */
export function buildBarricade(B, pts, heightFn, seed = 3) {
  const C = [];
  B.withTone(null, () => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const L = Math.hypot(bx - ax, bz - az), ry = Math.atan2(-(bz - az), bx - ax);
      const n = Math.max(1, Math.round(L / 1.6));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = heightFn(x, z);
        const v = (seed + i * 7 + k * 3) % 4;
        if (v === 0) B.box(x, y + 0.6, z, 1.5, 1.2, 0.08, '#6e4a36', { ry, rz: 0.05 * (k % 3 - 1), uv: TILES.rust });
        else if (v === 1) { B.box(x, y + 0.2, z, 1.6, 0.4, 0.55, '#4a5a4c', { ry }); B.box(x, y + 0.55, z, 1.5, 0.32, 0.5, '#465446', { ry: ry + 0.2 }); }
        else if (v === 2) B.torus(x, y + 0.4, z, 0.42, '#1e1e1e', { seg: 10, tube: 0.36, ry: ry + Math.PI / 2 });
        else B.box(x, y + 0.5, z, 1.4, 1.0, 0.5, '#5a4e40', { ry, uv: TILES.planks });
        if (k % 2 === 0) B.rod(x, y, z, x + Math.cos(ry) * 0.3, y + 1.8, z - Math.sin(ry) * 0.3, 0.04, '#5a5e63', 4);
      }
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, my = heightFn(mx, mz);
      C.push({ type: 'box', x: mx, y: my + 0.6, z: mz, hx: L / 2, hy: 0.6, hz: 0.35, rotY: ry, surface: 'wood' });
    }
  });
  return C;
}

/** 선별장: white stakes with numbered paper tags and a slack rope around the arena edge (no colliders). */
export function buildStakeRing(B, cx, cz, r, n, heightFn) {
  B.withTone(null, () => {
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r, y = heightFn(x, z);
      const top = [x, y + 1.25, z];
      if (i < n) {
        B.box(x, y + 0.62, z, 0.12, 1.25, 0.12, '#d9d6cc', { ry: a });
        B.quad(x + Math.cos(a) * 0.08, y + 1.0, z + Math.sin(a) * 0.08, 0.18, 0.26, '#e9e4d8', { ry: Math.PI / 2 - a, uv: TILES.paper });
      }
      if (prev) B.rod(prev[0], prev[1], prev[2], top[0], top[1] - 0.2, top[2], 0.015, '#bdb9ae', 3);
      prev = top;
    }
  });
}

/** Windmill sails left to rot: one sail gone, one spar snapped (빈울's stopped mills). */
export function brokenBladeGeometry() {
  const B = new GeoBuilder();
  B.cyl(0, 0, -0.3, 0.55, 0.9, '#6b4630', { rx: Math.PI / 2, seg: 8 });
  B.ball(0, 0, 0.65, 0.5, 0.5, 0.5, '#c94f3a');
  for (let k = 0; k < 4; k++) {
    B.push(mat(0, 0, 0, 0, 0, (k * Math.PI) / 2));
    if (k === 1) { B.box(0, 2.0, 0.2, 0.32, 4.0, 0.26, '#7a4e33'); B.box(0.1, 4.2, 0.2, 0.3, 0.6, 0.24, '#7a4e33', { rz: 0.5 }); B.pop(); continue; }
    B.box(0, 5.3, 0.2, 0.32, 10.6, 0.26, '#7a4e33');
    if (k !== 3) B.box(0.85, 6.2, 0.18, 1.5, 8.2, 0.06, '#f6efdc', { uv: TILES.sail });
    else B.box(0.85, 8.0, 0.18, 1.5, 3.6, 0.06, '#f6efdc', { uv: TILES.sail, rz: 0.12 });
    for (let i = 0; i < 6; i++) if (k !== 3 || i > 3) B.box(0.85, 2.4 + i * 1.5, 0.26, 1.7, 0.08, 0.08, '#7a4e33');
    B.box(1.62, 6.2, 0.26, 0.08, 8.2, 0.08, '#7a4e33');
    B.pop();
  }
  return B.geometry();
}
