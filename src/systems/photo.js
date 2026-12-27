// Photo mode (GDD 11.3): C toggles. Time freezes, free camera within 30 m of the player, 6 filters, 4 frames,
// companion poses, PNG export with title + postcard code watermark, postcard 'P' codes, creature dex shots.
import * as THREE from 'three';
import { h } from '../ui/ui.js';
import { height, raycastTerrain } from '../world/heightfield.js';
import { restoreMask } from '../world/restore.js';
import { REGIONS } from '../data/regions.js';
import { encodeCode, decodeCode } from '../core/codec.js';

// ------------------------------------------------------------------ filters (CSS for preview, colour matrix fallback for export)
export const FILTERS = [
  { key: 'clear', name: '맑음', ops: [['saturate', 1.08], ['contrast', 1.04]], tint: null, vignette: 0.16, grain: 0 },
  { key: 'film', name: '필름', ops: [['sepia', 0.22], ['contrast', 1.08], ['saturate', 0.88], ['brightness', 1.03]],
    tint: { stops: ['rgba(255,214,170,.55)', 'rgba(120,150,160,.4)'], blend: 'soft-light', alpha: 1 }, vignette: 0.38, grain: 0.08 },
  { key: 'sunset', name: '노을', ops: [['sepia', 0.3], ['saturate', 1.35], ['hue-rotate', -12], ['brightness', 1.02]],
    tint: { stops: ['rgba(255,160,90,.8)', 'rgba(170,90,160,.65)'], blend: 'soft-light', alpha: 1 }, vignette: 0.28, grain: 0 },
  { key: 'mono', name: '흑백', ops: [['grayscale', 1], ['contrast', 1.15], ['brightness', 1.02]], tint: null, vignette: 0.34, grain: 0.06 },
  { key: 'pastel', name: '파스텔', ops: [['saturate', 0.72], ['brightness', 1.1], ['contrast', 0.88]],
    tint: { stops: ['rgba(255,200,225,.7)', 'rgba(190,225,255,.7)'], blend: 'screen', alpha: 0.35 }, vignette: -0.24, grain: 0 },
  { key: 'night', name: '밤빛', ops: [['brightness', 0.82], ['saturate', 0.85], ['contrast', 1.06]],
    tint: { stops: ['rgba(80,90,190,.9)', 'rgba(20,24,70,.95)'], blend: 'multiply', alpha: 0.45 }, vignette: 0.5, grain: 0.03, sparkle: true },
];
export const FRAMES = ['없음', '기록지', '폴라로이드', '인장', '필름'];
export const POSES = ['기본', '돌아보기', '고개 숙이기', '멈춰 서기'];

export function filterCss(f) {
  return f.ops.map(([k, v]) => (k === 'hue-rotate' ? `hue-rotate(${v}deg)` : `${k}(${v})`)).join(' ') || 'none';
}

/** 3x4 affine colour matrix (rows r,g,b: [a,b,c,offset] in 0..1 units) for an op list, applied left to right. */
export function filterMatrix(f) {
  let m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  for (const [k, v] of f.ops) m = mulAffine(opMatrix(k, v), m);
  return m;
}
function opMatrix(k, v) {
  const lin = (a) => [a[0], a[1], a[2], 0, a[3], a[4], a[5], 0, a[6], a[7], a[8], 0];
  if (k === 'grayscale') {
    const s = 1 - Math.min(1, v);
    return lin([0.2126 + 0.7874 * s, 0.7152 - 0.7152 * s, 0.0722 - 0.0722 * s, 0.2126 - 0.2126 * s, 0.7152 + 0.2848 * s, 0.0722 - 0.0722 * s, 0.2126 - 0.2126 * s, 0.7152 - 0.7152 * s, 0.0722 + 0.9278 * s]);
  }
  if (k === 'sepia') {
    const s = 1 - Math.min(1, v);
    return lin([0.393 + 0.607 * s, 0.769 - 0.769 * s, 0.189 - 0.189 * s, 0.349 - 0.349 * s, 0.686 + 0.314 * s, 0.168 - 0.168 * s, 0.272 - 0.272 * s, 0.534 - 0.534 * s, 0.131 + 0.869 * s]);
  }
  if (k === 'saturate') {
    const s = v;
    return lin([0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]);
  }
  if (k === 'hue-rotate') {
    const a = (v * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return lin([
      0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]);
  }
  if (k === 'brightness') return [v, 0, 0, 0, 0, v, 0, 0, 0, 0, v, 0];
  if (k === 'contrast') { const o = 0.5 - 0.5 * v; return [v, 0, 0, o, 0, v, 0, o, 0, 0, v, o]; }
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
}
function mulAffine(b, a) { // b ∘ a
  const o = new Array(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) o[r * 4 + c] = b[r * 4] * a[c] + b[r * 4 + 1] * a[4 + c] + b[r * 4 + 2] * a[8 + c];
    o[r * 4 + 3] = b[r * 4] * a[3] + b[r * 4 + 1] * a[7] + b[r * 4 + 2] * a[11] + b[r * 4 + 3];
  }
  return o;
}
/** Apply an affine colour matrix to RGBA bytes in place (CSS filters clamp after every op; one clamp is close enough). */
export function applyMatrix(data, m) {
  const o0 = m[3] * 255, o1 = m[7] * 255, o2 = m[11] * 255;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    data[i] = m[0] * r + m[1] * g + m[2] * b + o0;
    data[i + 1] = m[4] * r + m[5] * g + m[6] * b + o1;
    data[i + 2] = m[8] * r + m[9] * g + m[10] * b + o2;
  }
  return data;
}

// ------------------------------------------------------------------ creature dex judgement (pure; camera = THREE.PerspectiveCamera)
export const CREATURES = {
  crow: { name: '까마귀', size: 0.9 }, raven: { name: '까마귀', size: 0.9 },
  ashmoth: { name: '재나방', size: 0.35 }, moth: { name: '재나방', size: 0.35 },
  mossglow: { name: '반딧불 이끼', size: 3 }, moss: { name: '반딧불 이끼', size: 3 },
};
export function creatureInfo(kind, entry) {
  const k = String(kind || '').toLowerCase().replace(/[^a-z]/g, '');
  const base = CREATURES[k] || { name: entry?.name || kind || '생물', size: 1 };
  return { name: entry?.name || base.name, size: entry?.size || entry?.radius || base.size };
}
const _jv = new THREE.Vector3(), _jd = new THREE.Vector3(), _jp = new THREE.Vector3();
/**
 * Pick the creatures that are framed big enough. list: [{kind, rare, pos}]. Returns [{kind, rare, frac, name}] best first.
 * A creature counts if its angular diameter is ≥ minFrac of the screen height, it is inside the frame and not behind terrain,
 * or if a swarm of ≥ 4 of the same kind is in frame within 50 m.
 */
export function judgeCreatures(list, camera, { minFrac = 0.06, occluded = null } = {}) {
  if (!Array.isArray(list) || !camera) return [];
  camera.updateMatrixWorld();
  const cp = camera.getWorldPosition(_jv);
  const dir = camera.getWorldDirection(_jd);
  const fov = (camera.fov * Math.PI) / 180;
  const byKind = new Map();
  for (const c of list) {
    if (!c || !c.pos || !c.kind) continue;
    const dx = c.pos.x - cp.x, dy = c.pos.y - cp.y, dz = c.pos.z - cp.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.3 || dist > 220) continue;
    if (dx * dir.x + dy * dir.y + dz * dir.z <= 0) continue;
    _jp.set(c.pos.x, c.pos.y, c.pos.z).project(camera);
    if (Math.abs(_jp.x) > 0.92 || Math.abs(_jp.y) > 0.92 || _jp.z > 1) continue;
    if (occluded && occluded(cp, c.pos, dist)) continue;
    const info = creatureInfo(c.kind, c);
    const frac = (2 * Math.atan(info.size / dist)) / fov;
    const e = byKind.get(c.kind) || { kind: c.kind, name: info.name, rare: false, frac: 0, n: 0, nearN: 0 };
    e.n++;
    if (dist < 50) e.nearN++;
    if (frac > e.frac) e.frac = frac;
    if (c.rare && frac >= minFrac * 0.6) e.rare = true;
    byKind.set(c.kind, e);
  }
  const out = [];
  for (const e of byKind.values()) if (e.frac >= minFrac || e.nearN >= 4) out.push(e);
  out.sort((a, b) => b.frac - a.frac);
  return out;
}

// ------------------------------------------------------------------ postcard drawing (shared by preview overlay and export)
const FONT = "'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif";
let grainCanvas = null;
function grainPattern(ctx) {
  if (!grainCanvas) {
    grainCanvas = document.createElement('canvas');
    grainCanvas.width = grainCanvas.height = 128;
    const g = grainCanvas.getContext('2d');
    const img = g.createImageData(128, 128);
    let s = 1234567;
    for (let i = 0; i < img.data.length; i += 4) {
      s = (s * 1103515245 + 12345) >>> 0;
      const v = (s >>> 24) & 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  return ctx.createPattern(grainCanvas, 'repeat');
}
function roundRect(c, x, y, w, hh, r) {
  c.beginPath();
  if (c.roundRect) c.roundRect(x, y, w, hh, r); else c.rect(x, y, w, hh);
}

/** Tint layer (blend mode) — drawn on top of the filtered photo. */
export function drawTint(ctx, w, hh, f) {
  if (!f.tint) return;
  ctx.save();
  ctx.globalCompositeOperation = f.tint.blend;
  ctx.globalAlpha = f.tint.alpha ?? 1;
  const g = ctx.createLinearGradient(0, 0, 0, hh);
  g.addColorStop(0, f.tint.stops[0]);
  g.addColorStop(1, f.tint.stops[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, hh);
  ctx.restore();
}

/** Vignette, grain, sparkles, frame, message, stamp and watermark. o: {filter, frame, message, code, stamp, date, hours} */
export function drawOverlay(ctx, w, hh, o) {
  const f = FILTERS[o.filter] || FILTERS[0];
  const s = Math.min(w, hh * 1.78) / 1920 * 1.6;
  ctx.save();
  // vignette (negative = soft white edges)
  if (f.vignette) {
    const v = Math.abs(f.vignette);
    const g = ctx.createRadialGradient(w / 2, hh / 2, Math.min(w, hh) * 0.35, w / 2, hh / 2, Math.hypot(w, hh) * 0.55);
    const col = f.vignette > 0 ? (f.key === 'night' ? '12,14,48' : '30,24,40') : '255,250,245';
    g.addColorStop(0, `rgba(${col},0)`);
    g.addColorStop(1, `rgba(${col},${v})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, hh);
  }
  if (f.grain) {
    ctx.globalAlpha = f.grain;
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = grainPattern(ctx);
    ctx.fillRect(0, 0, w, hh);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  if (f.sparkle) {
    let seed = 99;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 46; i++) {
      const x = rnd() * w, y = rnd() * hh * 0.55, r = (0.6 + rnd() * 1.6) * s;
      ctx.fillStyle = `rgba(255,246,210,${0.35 + rnd() * 0.5})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
  drawFrame(ctx, w, hh, s, o);
}

function drawStamp(ctx, x, y, sw, sh, s, label, date) {
  ctx.save();
  // perforated paper: scalloped edge drawn as bumps (never punches holes into the photo)
  ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 5 * s; ctx.shadowOffsetY = 1.5 * s;
  ctx.fillStyle = '#fffdf6';
  ctx.fillRect(x, y, sw, sh);
  ctx.shadowColor = 'transparent';
  const hr = 3.2 * s, step = 9 * s;
  ctx.beginPath();
  for (let px = x + step / 2; px < x + sw; px += step) { ctx.moveTo(px + hr, y); ctx.arc(px, y, hr, 0, 7); ctx.moveTo(px + hr, y + sh); ctx.arc(px, y + sh, hr, 0, 7); }
  for (let py = y + step / 2; py < y + sh; py += step) { ctx.moveTo(x + hr, py); ctx.arc(x, py, hr, 0, 7); ctx.moveTo(x + sw + hr, py); ctx.arc(x + sw, py, hr, 0, 7); }
  ctx.fill();
  const ix = x + 6 * s, iy = y + 6 * s, iw = sw - 12 * s, ih = sh - 12 * s;
  const g = ctx.createLinearGradient(0, iy, 0, iy + ih);
  g.addColorStop(0, '#8fd3f4'); g.addColorStop(1, '#ffe2c4');
  ctx.fillStyle = g; ctx.fillRect(ix, iy, iw, ih);
  // little hill + wing
  ctx.fillStyle = '#7cc45a';
  ctx.beginPath(); ctx.moveTo(ix, iy + ih); ctx.quadraticCurveTo(ix + iw * 0.45, iy + ih * 0.55, ix + iw, iy + ih * 0.8); ctx.lineTo(ix + iw, iy + ih); ctx.fill();
  ctx.fillStyle = '#ff8a5b';
  ctx.beginPath(); ctx.moveTo(ix + iw * 0.25, iy + ih * 0.4); ctx.lineTo(ix + iw * 0.75, iy + ih * 0.32); ctx.lineTo(ix + iw * 0.5, iy + ih * 0.47); ctx.fill();
  ctx.fillStyle = '#3b3450';
  ctx.font = `800 ${9 * s}px ${FONT}`;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(label.slice(0, 10), ix + 3 * s, iy + 3 * s);
  ctx.restore();
  // postmark
  ctx.save();
  ctx.strokeStyle = 'rgba(59,52,80,.55)';
  ctx.lineWidth = 1.6 * s;
  const cx = x - 10 * s, cy = y + sh * 0.62, R = sh * 0.36;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, R * 0.78, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(59,52,80,.6)';
  ctx.font = `700 ${7.5 * s}px ${FONT}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('모라운 과원', cx, cy - 4 * s);
  ctx.fillText(date, cx, cy + 6 * s);
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    const yy = cy - R * 0.5 + i * R * 0.33;
    ctx.moveTo(cx + R * 1.05, yy);
    for (let k = 0; k <= 8; k++) ctx.lineTo(cx + R * 1.05 + k * 6 * s, yy + Math.sin(k * 1.4) * 2 * s);
    ctx.stroke();
  }
  ctx.restore();
}

function fitText(ctx, text, maxW, size, weight, minSize) {
  let sz = size;
  ctx.font = `${weight} ${sz}px ${FONT}`;
  while (sz > minSize && ctx.measureText(text).width > maxW) { sz -= 1; ctx.font = `${weight} ${sz}px ${FONT}`; }
  if (ctx.measureText(text).width <= maxW) return [text];
  // still too long: two lines
  const half = Math.ceil(text.length / 2);
  return [text.slice(0, half), text.slice(half)];
}

/** Watermark brandings: 'title' = game title, 'maleum' = 마름 system line in 청백. */
export const WATERMARKS = ['title', 'maleum'];
const WATERMARK_NAMES = { title: '제목', maleum: '마름' };

/** Size in px of a canvas font string. It starts with the weight ('500 10px …'), so parseFloat() of it gave 500 and threw the title line up onto the postmark. */
export function fontPx(font) { return parseFloat(/([\d.]+)px/.exec(font)?.[1]) || 10; }

function drawWatermark(ctx, x, y, maxW, s, code, color, align = 'right', mark = 'title') {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'bottom';
  const lines = code ? fitText(ctx, code, maxW, Math.round(10 * s), 500, Math.max(7, Math.round(6 * s))) : [];
  const lh = fontPx(ctx.font) * 1.25;
  let yy = y;
  for (let i = lines.length - 1; i >= 0; i--) { ctx.fillText(lines[i], x, yy); yy -= lh; }
  if (mark === 'maleum') {
    ctx.font = `700 ${Math.round(12 * s)}px ${FONT}`;
    ctx.fillStyle = '#cfe3ff';
    ctx.shadowColor = 'rgba(8,14,28,.75)'; ctx.shadowBlur = 4 * s;
    ctx.fillText('[마름] 기록됨 · 모라운 과원', x, yy - 2 * s);
  } else {
    ctx.font = `800 ${Math.round(13 * s)}px ${FONT}`;
    ctx.fillText('낙과 / WINDFALL', x, yy - 2 * s);
  }
  ctx.restore();
}

function drawMessage(ctx, x, y, text, s, color, align = 'left', size = 22) {
  if (!text) return;
  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(size * s)}px ${FONT}`;
  ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([1, 0, -0.12, 1, 0, 0])).translate(y * 0.12, 0));
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawFrame(ctx, w, hh, s, o) {
  const code = o.code || '';
  const date = o.date || '';
  const stamp = o.stamp || '잔향';
  const fr = o.frame | 0;
  ctx.save();
  if (fr === 0) {
    drawMessage(ctx, 22 * s, hh - 26 * s, o.message, s, 'rgba(255,255,255,.95)');
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 4 * s;
    drawWatermark(ctx, w - 16 * s, hh - 12 * s, w * 0.6, s, code, 'rgba(255,255,255,.9)', 'right', o.watermark);
  } else if (fr === 1) { // postcard: cream border, thicker bottom with message & stamp
    const b = 16 * s, bb = 64 * s;
    ctx.fillStyle = '#fff8ec';
    ctx.beginPath(); ctx.rect(0, 0, w, hh); ctx.rect(b, b, w - 2 * b, hh - b - bb); ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(59,52,80,.35)'; ctx.lineWidth = 1.4 * s;
    ctx.strokeRect(b - 4 * s, b - 4 * s, w - 2 * b + 8 * s, hh - b - bb + 8 * s);
    drawMessage(ctx, b + 8 * s, hh - bb / 2, o.message || '', s, '#3b3450', 'left', 24);
    drawWatermark(ctx, w - b, hh - 10 * s, w * 0.45, s, code, 'rgba(59,52,80,.75)', 'right', o.watermark);
    drawStamp(ctx, w - b - 70 * s, b + 12 * s, 58 * s, 70 * s, s, stamp, date);
  } else if (fr === 2) { // polaroid
    const b = 22 * s, bb = 92 * s;
    ctx.fillStyle = '#fffefb';
    ctx.beginPath(); ctx.rect(0, 0, w, hh); ctx.rect(b, b, w - 2 * b, hh - b - bb); ctx.fill('evenodd');
    ctx.fillStyle = 'rgba(0,0,0,.06)';
    ctx.fillRect(b, b, w - 2 * b, 3 * s);
    drawMessage(ctx, w / 2, hh - bb * 0.58, o.message || date, s, '#3b3450', 'center', 28);
    drawWatermark(ctx, w - b, hh - 8 * s, w * 0.5, s, code, 'rgba(59,52,80,.55)', 'right', o.watermark);
    // tape
    ctx.fillStyle = 'rgba(255,211,107,.6)';
    ctx.translate(w / 2, b * 0.6); ctx.rotate(-0.04);
    ctx.fillRect(-60 * s, -12 * s, 120 * s, 26 * s);
  } else if (fr === 3) { // big stamp with perforations
    const b = 30 * s, hr = 9 * s, step = 26 * s;
    ctx.fillStyle = '#fffdf6';
    ctx.beginPath(); ctx.rect(0, 0, w, hh); ctx.rect(b, b, w - 2 * b, hh - 2 * b - 24 * s); ctx.fill('evenodd');
    ctx.fillStyle = '#3b3450';
    for (let x = 0; x <= w; x += step) { ctx.beginPath(); ctx.arc(x, 0, hr, 0, 7); ctx.arc(x, hh, hr, 0, 7); ctx.fill(); }
    for (let y = 0; y <= hh; y += step) { ctx.beginPath(); ctx.arc(0, y, hr, 0, 7); ctx.arc(w, y, hr, 0, 7); ctx.fill(); }
    ctx.strokeStyle = 'rgba(255,138,91,.8)'; ctx.lineWidth = 2.4 * s;
    ctx.strokeRect(b - 6 * s, b - 6 * s, w - 2 * b + 12 * s, hh - 2 * b - 12 * s);
    ctx.fillStyle = '#ff8a5b';
    ctx.font = `900 ${Math.round(34 * s)}px ${FONT}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('50', b + 10 * s, b + 8 * s);
    ctx.font = `800 ${Math.round(13 * s)}px ${FONT}`;
    ctx.fillText('모라운 과원', b + 12 * s, b + 46 * s);
    drawMessage(ctx, b + 4 * s, hh - b - 2 * s, o.message, s, '#3b3450', 'left', 18);
    drawWatermark(ctx, w - b, hh - b + 6 * s, w * 0.55, s, code, 'rgba(59,52,80,.7)', 'right', o.watermark);
  } else { // film strip
    const bh = 52 * s;
    ctx.fillStyle = '#1d1a24';
    ctx.fillRect(0, 0, w, bh); ctx.fillRect(0, hh - bh, w, bh);
    ctx.fillStyle = '#f4ead8';
    const hw = 18 * s, hh2 = 22 * s, gap = 44 * s;
    for (let x = 18 * s; x < w; x += gap) {
      roundRect(ctx, x, (bh - hh2) / 2, hw, hh2, 4 * s); ctx.fill();
      roundRect(ctx, x, hh - bh + (bh - hh2) / 2, hw, hh2, 4 * s); ctx.fill();
    }
    ctx.fillStyle = '#ffb84d';
    ctx.font = `800 ${Math.round(11 * s)}px ${FONT}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(`TW 07 ▶  ${date}`, 24 * s, bh + 14 * s);
    drawMessage(ctx, 24 * s, hh - bh - 22 * s, o.message, s, 'rgba(255,255,255,.95)');
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 4 * s;
    drawWatermark(ctx, w - 20 * s, hh - bh - 6 * s, w * 0.55, s, code, 'rgba(255,255,255,.9)', 'right', o.watermark);
  }
  ctx.restore();
}

// ------------------------------------------------------------------ CSS
const CSS = `
#modal-layer.tw-clear { background: transparent; }
.twp-root { position: absolute; inset: 0; }
.twp-capture { position: absolute; inset: 0; cursor: grab; }
.twp-capture:active { cursor: grabbing; }
.twp-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.twp-flash { position: absolute; inset: 0; background: #fff; opacity: 0; pointer-events: none; }
.twp-flash.on { animation: twpFlash .55s ease-out; }
@keyframes twpFlash { 0% { opacity: .95; } 100% { opacity: 0; } }
.twp-help { position: absolute; left: 16px; top: 16px; padding: 10px 14px; font-size: 13px; line-height: 1.65; max-width: 300px; transition: opacity .25s; }
.twp-help b { color: var(--accent); }
.twp-bar { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; width: min(980px, 96vw); box-sizing: border-box; transition: opacity .25s, transform .25s; }
.twp-root.clean .twp-bar, .twp-root.clean .twp-help { opacity: 0; pointer-events: none; }
.twp-root.clean .twp-bar { transform: translate(-50%, 20px); }
.twp-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 14px; }
.twp-row .lab { font-weight: 800; color: var(--ink-soft); font-size: 12.5px; margin-right: 2px; min-width: 52px; }
/* 종이색 단추: 글자색은 화면 바탕(어두운 주제)과 따로 정한다 */
.twp-chip { font-family: var(--font); font-size: 13.5px; padding: 5px 11px; border-radius: 999px; border: 2px solid #eadcc2; background: #fff8ec; color: #2b2620; cursor: pointer; }
.twp-chip.on { background: #2b2620; color: #fff8ec; border-color: #ff8a5b; }
.twp-row input[type=range] { width: 150px; accent-color: #ff8a5b; }
.twp-row input[type=text] { flex: 1; min-width: 160px; font-family: var(--font); font-size: 14px; padding: 7px 10px; border-radius: 8px; border: 2px solid #eadcc2; background: #fff8ec; color: #2b2620; }
.twp-row input[type=text]::placeholder { color: #75695a; }
.twp-row select { font-family: var(--font); font-size: 13.5px; padding: 5px 8px; border-radius: 8px; border: 2px solid #eadcc2; background: #fff8ec; color: #2b2620; max-width: 170px; }
.twp-row .btn { padding: 7px 14px; font-size: 14px; }
.twp-row .val { font-variant-numeric: tabular-nums; min-width: 44px; font-weight: 700; }
.twp-sep { width: 1px; align-self: stretch; background: #eadcc2; margin: 0 6px; }
.twp-view { position: absolute; top: 16px; right: 16px; padding: 10px 14px; font-size: 14px; max-width: 320px; }
.twp-tint { position: fixed; inset: 0; pointer-events: none; display: none; z-index: 1; }
`;
let cssDone = false;
function injectCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  document.head.appendChild(h('style', {}, CSS));
}
function isTyping() {
  const a = document.activeElement;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable);
}
const pad = (n) => String(n).padStart(2, '0');
function fmtHours(hh) { const h0 = Math.floor(hh) % 24; const m = Math.floor((hh - Math.floor(hh)) * 60); return `${pad(h0)}:${pad(m)}`; }

const STAMP_PHOTO = (kind) => 'photo-' + String(kind).toLowerCase();
// player states during which photo mode must not open (mid-action or cutscene lock)
const BUSY_STATES = new Set(['locked', 'flask', 'attack', 'dodge', 'hitstun', 'knockdown', 'execute', 'dead']);

// ------------------------------------------------------------------ system
export const photoSystem = {
  name: 'photo',
  active: false,

  init(game) {
    this.game = game;
    injectCss();
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0; this.fov = 55; this.roll = 0;
    this.opt = { filter: 0, frame: 1, pose: 0, message: '', stamp: '', watermark: 'title' };
    this._busy = false;
    this._shotFn = () => {
      const cam = this.game.camera;
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
      // roll by tilting the up vector around the view direction
      const d = this._dir();
      cam.up.set(0, 1, 0).applyAxisAngle(d, -this.roll);
      return { pos: this.pos, look: this.look };
    };
    this._fwd = new THREE.Vector3();
    // tint layer: a sibling of the canvas so mix-blend-mode blends with the 3D image
    this.tintEl = h('div.twp-tint');
    try { game.canvas.parentNode.insertBefore(this.tintEl, game.canvas.nextSibling); } catch (_) { document.body.appendChild(this.tintEl); }
    this._ctxFilterOk = null;
    window.addEventListener('resize', () => { if (this.active) this._drawPreview(); });
    // a fresh or loaded save starts with blank postcard text and its own stamps
    const resetOpt = () => { this.opt.stamp = ''; this.opt.message = ''; this._savedOpt = null; };
    game.events?.on?.('game:new', resetOpt);
    game.events?.on?.('game:loaded', resetOpt);
  },

  // ------------------------------------------------------------ toggling
  update(dt, game) {
    const pr = game.input.pressedThisFrame;
    if (!this.active) {
      if (game.input.pressed('photo') && this.canEnter()) this.enter();
      return;
    }
    // keep our camera shot alive if something stopped it
    if (game.rig && game.rig.cine?.fn !== this._shotFn) game.rig.playShot({ fn: this._shotFn, duration: 1e9, hold: true });
    const now = performance.now();
    const rdt = Math.min(0.1, this._lastT ? (now - this._lastT) / 1000 : 0.016);
    this._lastT = now;
    const top = game.ui.modals[game.ui.modals.length - 1];
    if (top?.el !== this.root) return;
    if (!isTyping()) {
      // input.pressed() is gated while a modal is open, so read the bound codes directly.
      // Esc is handled by game.js (closeTopModal).
      const photoKeys = game.input.bindings?.photo || ['KeyP'];
      if (photoKeys.some((c) => pr.has(c))) { this.exit(); return; }
      this._keys(pr, rdt);
    }
    this._moveCam(rdt);
  },

  canEnter() {
    const g = this.game;
    return g.mode === 'play' && !g.ui.modalOpen && !g.cutsceneDepth && !BUSY_STATES.has(g.player.state) && !g.sys.courses?.isEditing?.();
  },

  _dir(out = this._fwd) {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  },

  /** Enter photo mode. view: decoded postcard data to re-create (optional). */
  enter(view = null) {
    const g = this.game;
    if (this.active || g.mode !== 'play' || g.ui.modalOpen) return false;
    this.active = true;
    this.view = view;
    this.prev = {
      timeScale: g.timeScale, hours: g.sky.hours, hud: g.hudVisible, fov: g.camera.fov,
      restore: view ? Float32Array.from(restoreMask.regionValue) : null,
      global: restoreMask.uniforms.uRestoreGlobal.value,
    };
    g.timeScale = 0;
    g.hudVisible = false;
    g.ui.hudLayer.style.visibility = 'hidden';
    g.input.releaseLock();
    if (view) {
      const c = Array.isArray(view.c) ? view.c : [];
      this.pos.set(+c[0] || 0, +c[1] || 100, +c[2] || 0);
      this.yaw = +c[3] || 0; this.pitch = +c[4] || 0; this.fov = THREE.MathUtils.clamp(+c[5] || 55, 20, 80); this.roll = +c[6] || 0;
      this.center.copy(this.pos);
      // a viewed postcard must not overwrite the player's own photo options
      this._savedOpt = { ...this.opt };
      this.opt.filter = THREE.MathUtils.clamp(view.f | 0, 0, FILTERS.length - 1);
      this.opt.frame = THREE.MathUtils.clamp(view.k | 0, 0, FRAMES.length - 1);
      this.opt.message = String(view.m || '').slice(0, 40);
      this.opt.stamp = String(view.s || '');
      this.opt.pose = 0;
      if (Number.isFinite(+view.h)) g.sky.setTime ? g.sky.setTime(+view.h) : (g.sky.hours = +view.h);
      const bits = view.r | 0;
      for (let i = 0; i < REGIONS.length; i++) restoreMask.regionValue[i] = (bits >> i) & 1 ? 1 : 0;
      restoreMask.uniforms.uRestoreGlobal.value = (bits >> 6) & 1 ? 1 : 0;
      restoreMask.refresh();
      if (view.w) g.sys.weather?.preview?.(view.w);
    } else {
      const cam = g.camera;
      this.pos.copy(cam.position);
      const d = cam.getWorldDirection(this._fwd);
      this.yaw = Math.atan2(d.x, d.z);
      this.pitch = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      this.fov = THREE.MathUtils.clamp(cam.fov, 20, 80);
      this.roll = 0;
      this.center.copy(g.player.pos).y += 1.4;
      this.opt.pose = 0;
      const owned = g.state.collect?.stampIds || [];
      if (!owned.includes(this.opt.stamp)) this.opt.stamp = owned[0] || '';
    }
    this._dir();
    this.look.copy(this.pos).add(this._fwd);
    g.rig?.playShot?.({ fn: this._shotFn, duration: 1e9, hold: true });
    this._buildUi();
    this._close = g.ui.openModal(this.root, { onClose: () => this._cleanup(), silent: true });
    g.ui.modalLayer.classList.add('tw-clear');
    this._applyFilter();
    g.audio.sfx('uiOpen');
    if (!view && !this._toldOnce) { this._toldOnce = true; g.ui.toast('사진 모드 · 시간이 멈췄다'); }
    g.events.emit('photo:enter', { view: !!view });
    return true;
  },

  exit() { if (this.active && this._close) this._close(); },

  _cleanup() {
    const g = this.game;
    if (!this.active) return;
    this.active = false;
    g.timeScale = this.prev.timeScale || 1;
    g.hudVisible = this.prev.hud !== false && g.cutsceneDepth === 0;
    g.ui.hudLayer.style.visibility = '';
    g.ui.modalLayer.classList.remove('tw-clear');
    if (g.rig?.cine?.fn === this._shotFn) g.rig.stopShot();
    g.camera.up.set(0, 1, 0);
    g.canvas.style.filter = '';
    this.tintEl.style.display = 'none';
    if (g.sky.setTime) g.sky.setTime(this.prev.hours); else g.sky.hours = this.prev.hours;
    if (this.prev.restore) {
      restoreMask.regionValue.set(this.prev.restore);
      restoreMask.uniforms.uRestoreGlobal.value = this.prev.global;
      restoreMask.refresh();
      g.sys.weather?.preview?.(null);
    }
    if (this.opt.pose) this._poseCompanions(-1);
    this.opt.pose = 0;
    if (this._savedOpt) { Object.assign(this.opt, this._savedOpt); this._savedOpt = null; }
    this.view = null;
    this._lastT = 0;
    this.root = null;
    g.events.emit('photo:exit', {});
  },

  // ------------------------------------------------------------ camera
  _keys(pr, rdt) {
    const k = this.game.input.down;
    const turn = 1.3 * rdt;
    if (k.has('ArrowLeft')) this.yaw += turn;
    if (k.has('ArrowRight')) this.yaw -= turn;
    if (k.has('ArrowUp')) this.pitch += turn;
    if (k.has('ArrowDown')) this.pitch -= turn;
    for (let i = 0; i < FILTERS.length; i++) if (pr.has('Digit' + (i + 1))) this._set('filter', i);
    if (pr.has('KeyF')) this._set('frame', (this.opt.frame + 1) % FRAMES.length);
    if (pr.has('KeyT') && !this.view) this._set('pose', (this.opt.pose + 1) % POSES.length);
    if (pr.has('KeyH')) this.root.classList.toggle('clean');
    if (pr.has('KeyM')) this._cycleWatermark();
    if (pr.has('KeyZ')) this._setRoll(this.roll - 0.05);
    if (pr.has('KeyX')) this._setRoll(this.roll + 0.05);
    if (pr.has('Space') || pr.has('Enter')) this.shoot();
  },

  _moveCam(rdt) {
    const k = this.game.input.down;
    const sp = (k.has('ShiftLeft') || k.has('ShiftRight') ? 18 : 6) * rdt;
    let f = 0, s = 0, u = 0;
    if (!isTyping()) {
      if (k.has('KeyW')) f += 1;
      if (k.has('KeyS')) f -= 1;
      if (k.has('KeyA')) s -= 1;
      if (k.has('KeyD')) s += 1;
      if (k.has('KeyE')) u += 1;
      if (k.has('KeyQ')) u -= 1;
    }
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.45, 1.45);
    const d = this._dir();
    const rx = -Math.cos(this.yaw), rz = Math.sin(this.yaw);
    this.pos.x += (d.x * f + rx * s) * sp;
    this.pos.y += (d.y * f + u) * sp;
    this.pos.z += (d.z * f + rz * s) * sp;
    // stay within 30 m of the subject
    const R = 30;
    const ox = this.pos.x - this.center.x, oy = this.pos.y - this.center.y, oz = this.pos.z - this.center.z;
    const L = Math.hypot(ox, oy, oz);
    if (L > R) { const m = R / L; this.pos.set(this.center.x + ox * m, this.center.y + oy * m, this.center.z + oz * m); }
    const gy = Math.max(height(this.pos.x, this.pos.z), 0) + 0.45;
    if (this.pos.y < gy) this.pos.y = gy;
    this.look.copy(this.pos).add(d);
  },

  _setRoll(r) {
    this.roll = THREE.MathUtils.clamp(r, -0.55, 0.55);
    if (this.ui?.roll) this.ui.roll.value = String(Math.round((this.roll * 180) / Math.PI));
  },

  // ------------------------------------------------------------ UI
  _buildUi() {
    const g = this.game;
    const ui = {};
    this.ui = ui;
    const capture = h('div.twp-capture');
    let drag = null;
    capture.addEventListener('contextmenu', (e) => e.preventDefault());
    capture.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; try { capture.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } try { document.activeElement?.blur?.(); } catch (_) { /* ignore */ } });
    capture.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      const k = 0.0042 * (this.fov / 60) * (g.settings.sensitivity || 1);
      this.yaw -= dx * k;
      this.pitch -= dy * k * (g.settings.invertY ? -1 : 1);
    });
    capture.addEventListener('pointerup', () => { drag = null; });
    capture.addEventListener('wheel', (e) => { e.preventDefault(); this.fov = THREE.MathUtils.clamp(this.fov + (e.deltaY > 0 ? 3 : -3), 20, 80); if (ui.zoom) ui.zoom.value = String(Math.round(this.fov)); }, { passive: false });
    ui.overlay = h('canvas.twp-overlay');
    ui.flash = h('div.twp-flash');
    const help = h('div.panel.twp-help', { html: this.view
      ? '<b>받은 장면</b><br>드래그로 둘러보기 · WASD/Q/E 살짝 움직이기<br>Space 이 장면 저장 · H 화면 정리 · P/Esc 닫기'
      : '<b>사진 모드</b> · 시간이 멈췄다<br>드래그 둘러보기 · WASD 이동 · Q/E 높이 · Shift 빠르게<br>휠 확대 · Z/X 기울이기 · 1~6 필터 · F 프레임 · T 동료 포즈<br>Space 저장 · H 화면 정리 · M 워터마크 · P/Esc 나가기' });
    const chips = (key, names) => {
      const row = names.map((n, i) => h('button.twp-chip', { onclick: () => this._set(key, i) }, n));
      ui[key] = row;
      return row;
    };
    ui.hourVal = h('span.val', {}, fmtHours(g.sky.hours));
    ui.hour = h('input', { type: 'range', min: 0, max: 23.9, step: 0.1, value: g.sky.hours });
    ui.hour.addEventListener('input', () => {
      const v = +ui.hour.value;
      if (g.sky.setTime) g.sky.setTime(v); else g.sky.hours = v;
      ui.hourVal.textContent = fmtHours(v);
    });
    ui.zoom = h('input', { type: 'range', min: 20, max: 80, step: 1, value: Math.round(this.fov) });
    ui.zoom.addEventListener('input', () => { this.fov = +ui.zoom.value; });
    ui.roll = h('input', { type: 'range', min: -30, max: 30, step: 1, value: Math.round((this.roll * 180) / Math.PI) });
    ui.roll.addEventListener('input', () => { this.roll = (+ui.roll.value * Math.PI) / 180; });
    ui.msg = h('input', { type: 'text', maxlength: 40, placeholder: '남길 한마디 (40자까지)', value: this.opt.message });
    ui.msg.addEventListener('input', () => { this.opt.message = ui.msg.value.slice(0, 40); this._drawPreview(); });
    ui.msg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') ui.msg.blur(); e.stopPropagation(); });
    if (this.view) ui.msg.readOnly = true;
    const owned = g.state.collect?.stampIds || [];
    ui.stamp = h('select', {}, h('option', { value: '' }, '인장: 잔향'),
      ...owned.map((id) => h('option', { value: id }, '인장: ' + this._stampName(id))));
    ui.stamp.value = owned.includes(this.opt.stamp) ? this.opt.stamp : '';
    ui.stamp.addEventListener('change', () => { this.opt.stamp = ui.stamp.value; this._drawPreview(); ui.stamp.blur(); });
    const rows = [
      h('div.twp-row', {}, h('span.lab', {}, '필터'), ...chips('filter', FILTERS.map((f) => f.name)), h('span.twp-sep'), h('span.lab', {}, '프레임'), ...chips('frame', FRAMES)),
    ];
    if (!this.view) {
      rows.push(h('div.twp-row', {}, h('span.lab', {}, '동료 포즈'), ...chips('pose', POSES), h('span.twp-sep'),
        h('span.lab', {}, '시각'), ui.hour, ui.hourVal, h('span.twp-sep'), h('span.lab', {}, '확대'), ui.zoom, h('span.lab', {}, '기울기'), ui.roll));
      ui.wm = h('button.btn.ghost', { onclick: () => this._cycleWatermark() }, this._wmLabel());
      rows.push(h('div.twp-row', {}, ui.msg, ui.stamp, ui.wm,
        h('button.btn.ghost', { onclick: () => this.showPostcardCode() }, '장면 코드'),
        h('button.btn.accent', { onclick: () => this.shoot() }, '저장'),
        h('button.btn.ghost', { onclick: () => this.exit() }, '나가기')));
    } else {
      rows.push(h('div.twp-row', {}, ui.msg,
        h('button.btn.ghost', { onclick: () => this._goThere() }, '이 장소로 가 보기'),
        h('button.btn.accent', { onclick: () => this.shoot() }, '이 장면 저장'),
        h('button.btn.ghost', { onclick: () => this.exit() }, '닫기')));
    }
    const bar = h('div.panel.twp-bar', {}, ...rows);
    this.root = h('div.twp-root', {}, capture, ui.overlay, ui.flash, help, bar);
    // buttons must not keep focus, or Space (shutter) would also re-click them
    this.root.addEventListener('click', (e) => { const b = e.target.closest?.('button'); if (b) b.blur(); });
    this._refreshChips();
    requestAnimationFrame(() => this._drawPreview());
  },

  _wmLabel() { return '워터마크: ' + (WATERMARK_NAMES[this.opt.watermark] || WATERMARK_NAMES.title); },

  /** Toggle the watermark branding ('title' ↔ 'maleum'). */
  _cycleWatermark() {
    const i = WATERMARKS.indexOf(this.opt.watermark);
    this.opt.watermark = WATERMARKS[(i + 1) % WATERMARKS.length];
    if (this.ui?.wm) this.ui.wm.textContent = this._wmLabel();
    this.game.audio?.sfx?.('ui');
    this._drawPreview();
  },

  _stampName(id) {
    const n = this.game.sys.collect?.stampName?.(id);
    if (n) return n;
    const m = /^photo-(.+)$/.exec(String(id));
    if (m) return creatureInfo(m[1]).name;
    return String(id);
  },

  _set(key, i) {
    const g = this.game;
    if (key === 'pose' && this.view) return;
    this.opt[key] = i;
    if (key === 'pose') {
      if (i && !g.sys.companions?.list?.().length) g.ui.toast('함께 다니는 동료가 있어야 자세를 잡는다');
      else this._poseCompanions(i - 1);
    }
    if (key === 'filter') this._applyFilter();
    g.audio.sfx('ui', { pitch: 1 + i * 0.05 });
    this._refreshChips();
    this._drawPreview();
  },

  /**
   * Strike a photo pose on every owned companion (i: 0 돌아보기, 1 고개 숙이기, 2 멈춰 서기; i < 0 clears).
   * Uses companions.pose() when that system provides one; otherwise drives the pals' existing
   * emote/setExpr/squash API directly. Durations are long so the pose holds for the whole photo
   * session (time is frozen); exit clears it.
   */
  _poseCompanions(i) {
    const comp = this.game.sys.companions;
    if (!comp) return;
    if (typeof comp.pose === 'function') { comp.pose(i); return; }
    const HOLD = 1e6;
    const ids = comp.list?.() || [];
    for (const id of ids) {
      const pal = comp.pals?.[id];
      if (!pal) continue;
      if (i < 0) {
        if (typeof pal.setExpr === 'function') pal.setExpr('open', 0);
        pal.emoT = 0;
        if (pal.emoSprite) pal.emoSprite.visible = false;
        continue;
      }
      if (i === 0) { pal.emote?.('heart', HOLD); pal.setExpr?.('happy', HOLD); pal.sqv = (pal.sqv || 0) - 3; }
      else if (i === 1) {
        // clear any emote from a previous pose, then a small bow bob
        pal.emoT = 0; if (pal.emoSprite) pal.emoSprite.visible = false;
        pal.setExpr?.('open', HOLD); pal.sqv = (pal.sqv || 0) + 3;
      } else if (i === 2) { pal.emote?.('sparkle', HOLD); pal.setExpr?.('happy', HOLD); pal.sqv = (pal.sqv || 0) - 4; }
    }
  },

  _refreshChips() {
    const ui = this.ui;
    if (!ui) return;
    for (const key of ['filter', 'frame', 'pose']) if (ui[key]) ui[key].forEach((el, i) => el.classList.toggle('on', i === this.opt[key]));
  },

  _applyFilter() {
    const g = this.game;
    const f = FILTERS[this.opt.filter] || FILTERS[0];
    g.canvas.style.filter = filterCss(f);
    if (f.tint) {
      const t = this.tintEl.style;
      t.display = 'block';
      t.background = `linear-gradient(${f.tint.stops[0]}, ${f.tint.stops[1]})`;
      t.mixBlendMode = f.tint.blend;
      t.opacity = String(f.tint.alpha ?? 1);
    } else this.tintEl.style.display = 'none';
  },

  _dateStr() { const d = new Date(); return `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}`; },

  _overlayOpts(code) {
    return { filter: this.opt.filter, frame: this.opt.frame, message: this.opt.message, code, stamp: this.opt.stamp ? this._stampName(this.opt.stamp) : '잔향', date: this._dateStr(), watermark: this.opt.watermark };
  },

  _drawPreview() {
    const cv = this.ui?.overlay;
    if (!cv || !this.active) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(2, Math.round(window.innerWidth * dpr)), hh = Math.max(2, Math.round(window.innerHeight * dpr));
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, hh);
    drawOverlay(ctx, w, hh, this._overlayOpts(this._lastCode || 'WF1-P-장면 코드는 저장할 때 새겨진다'));
  },

  // ------------------------------------------------------------ postcard code
  _restoreBits() {
    let b = 0;
    for (let i = 0; i < REGIONS.length; i++) if (restoreMask.regionValue[i] >= 0.99) b |= 1 << i;
    if (restoreMask.uniforms.uRestoreGlobal.value >= 0.99) b |= 1 << 6;
    return b;
  },
  _weatherId() {
    const w = this.game.sys.weather;
    const v = w?.id ?? w?.current?.id ?? w?.current ?? w?.kind ?? this.game.state.weather?.kind ?? this.game.state.weather;
    return typeof v === 'string' ? v.slice(0, 12) : 'clear';
  },
  postcardData() {
    if (this.view) return this.view;
    const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000;
    return {
      v: 1, c: [r1(this.pos.x), r1(this.pos.y), r1(this.pos.z), r3(this.yaw), r3(this.pitch), Math.round(this.fov), r3(this.roll)],
      h: Math.round(this.game.sky.hours * 100) / 100, d: this.game.sky.day | 0, w: this._weatherId(), r: this._restoreBits(),
      s: this.opt.stamp || '', m: this.opt.message.slice(0, 40), f: this.opt.filter, k: this.opt.frame,
    };
  },
  async makeCode() {
    try { this._lastCode = await encodeCode('P', this.postcardData()); } catch (_) { this._lastCode = ''; }
    return this._lastCode;
  },
  async showPostcardCode() {
    const code = await this.makeCode();
    this._drawPreview();
    if (!code) { this.game.ui.toast('장면 코드를 만들지 못했다'); return; }
    const courses = this.game.sys.courses;
    if (courses?.showCode) courses.showCode('장면 코드', code, '받는 사람은 같은 자리, 같은 시각, 같은 빛으로 이 장면을 다시 본다.');
    else {
      try { await navigator.clipboard.writeText(code); this.game.ui.toast('장면 코드를 복사했다'); } catch (_) { this.game.ui.toast(code.slice(0, 60) + '…'); }
    }
  },

  /** Re-create a postcard. Accepts decoded data or a code string. Resolves true when shown. */
  async viewPostcard(data) {
    const g = this.game;
    try {
      if (typeof data === 'string') {
        const dec = await decodeCode(data);
        if (dec.kind !== 'P') throw new Error('장면 코드가 아니다.');
        data = dec.data;
      }
      if (!data || !Array.isArray(data.c)) throw new Error('코드에 장면 정보가 없다.');
    } catch (e) { g.ui.toast(e.message || '장면을 열지 못했다'); return false; }
    if (this.active) this.exit();
    if (g.mode !== 'play') { g.ui.toast('게임을 시작한 뒤 열 수 있다.'); return false; }
    if (g.ui.modalOpen) g.ui.modals.slice().reverse().forEach((m) => m.close && m.close());
    const ok = this.enter(data);
    if (ok && data.m) g.ui.subtitle(`“${String(data.m).slice(0, 40)}”`, 4);
    return ok;
  },

  async _goThere() {
    const g = this.game;
    const v = this.view;
    if (!v) return;
    if (g.sys.courses?.isRunning?.()) { g.ui.toast('코스를 달리는 중에는 갈 수 없다'); return; }
    const x = +v.c[0], z = +v.c[2];
    this.exit();
    await g.ui.fade(true);
    let tx = x, tz = z;
    if (height(tx, tz) < 0.5) { // over water: step back toward land along the view
      for (let i = 1; i <= 30; i++) { const px = x - Math.sin(+v.c[3]) * i * 5, pz = z - Math.cos(+v.c[3]) * i * 5; if (height(px, pz) > 0.5) { tx = px; tz = pz; break; } }
    }
    g.player.teleport(tx, undefined, tz, +v.c[3] || 0);
    g.rig?.snap?.(g.player);
    await g.ui.fade(false);
    g.ui.toast('장면 속 그 자리에 섰다');
  },

  // ------------------------------------------------------------ shutter
  async shoot() {
    const g = this.game;
    if (this._busy || !this.active) return;
    this._busy = true;
    g.audio.sfx('shutter');
    try {
      const code = await this.makeCode();
      if (!this.active) return;
      const dex = this.view ? [] : this._detectDex();
      const blob = await this._capture(code);
      this.ui.flash.classList.remove('on'); void this.ui.flash.offsetWidth; this.ui.flash.classList.add('on');
      this._drawPreview();
      if (blob) this._download(blob);
      else g.ui.toast('사진을 저장하지 못했다');
      this._rewardDex(dex);
      g.events.emit('photo:taken', { filter: FILTERS[this.opt.filter].key, frame: this.opt.frame, dex: dex.map((d) => d.kind), code });
    } catch (e) {
      console.error('[photo]', e);
      g.ui.toast('사진을 저장하지 못했다');
    } finally { this._busy = false; }
  },

  _capture(code) {
    const g = this.game;
    const r = g.renderer;
    const src = r.domElement;
    const w = src.width, hh = src.height;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = hh;
    const ctx = cv.getContext('2d');
    const f = FILTERS[this.opt.filter] || FILTERS[0];
    if (this._ctxFilterOk === null) {
      try { ctx.filter = 'blur(1px)'; this._ctxFilterOk = ctx.filter === 'blur(1px)'; ctx.filter = 'none'; } catch (_) { this._ctxFilterOk = false; }
    }
    // preserveDrawingBuffer is false: render and copy in the same task
    this._shotFn();
    g.camera.position.copy(this.pos);
    g.camera.lookAt(this.look);
    r.render(g.scene, g.camera);
    if (this._ctxFilterOk) {
      ctx.filter = filterCss(f);
      ctx.drawImage(src, 0, 0);
      ctx.filter = 'none';
    } else {
      ctx.drawImage(src, 0, 0);
      try {
        const img = ctx.getImageData(0, 0, w, hh);
        applyMatrix(img.data, filterMatrix(f));
        ctx.putImageData(img, 0, 0);
      } catch (_) { /* tainted or unsupported: keep the unfiltered image */ }
    }
    drawTint(ctx, w, hh, f);
    drawOverlay(ctx, w, hh, this._overlayOpts(code));
    return new Promise((res) => { try { cv.toBlob((b) => res(b), 'image/png'); } catch (_) { res(null); } });
  },

  _download(blob) {
    const d = new Date();
    const name = `windfall-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.png`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    this.game.ui.toast('사진을 저장했다.');
  },

  // ------------------------------------------------------------ dex
  _detectDex() {
    const g = this.game;
    let list = [];
    try { list = g.sys.creatures?.visibleCreatures?.(g.camera) || []; } catch (_) { list = []; }
    list = Array.isArray(list) ? list.slice() : [];
    // the cloud whale lives in its own system
    const wh = g.sys.whale;
    const wpos = wh?.pos || wh?.mesh?.position || wh?.root?.position || wh?.group?.position;
    if (wpos && Number.isFinite(wpos.x) && !list.some((c) => /whale/i.test(c.kind))) {
      const spout = !!(wh.spouting ?? wh.isSpouting?.());
      list.push({ kind: 'whale', pos: wpos, rare: spout && !!g.sky.isNight, size: 16 });
    }
    if (!list.length) return [];
    this.game.camera.position.copy(this.pos);
    this.game.camera.lookAt(this.look);
    return judgeCreatures(list, g.camera, {
      occluded: (cp, p, dist) => {
        const dx = (p.x - cp.x) / dist, dy = (p.y - cp.y) / dist, dz = (p.z - cp.z) / dist;
        const t = raycastTerrain(cp.x, cp.y, cp.z, dx, dy, dz, dist, 2);
        return t >= 0 && t < dist - 1.5;
      },
    });
  },

  _rewardDex(found) {
    const g = this.game;
    if (!found.length) return;
    const col = g.state.collect || (g.state.collect = { featherIds: [], stampIds: [], journal: [], dex: {} });
    if (!col.dex || typeof col.dex !== 'object') col.dex = {};
    let delay = 0;
    for (const c of found) {
      const prev = col.dex[c.kind];
      const rec = prev && typeof prev === 'object' ? prev : { seen: true };
      const isNew = !rec.photo;
      const rareNew = c.rare && !rec.rare;
      rec.seen = true;
      rec.photo = true;
      rec.photos = (rec.photos || 0) + 1;
      if (c.rare) rec.rare = true;
      if (!rec.day) rec.day = g.sky.day;
      col.dex[c.kind] = rec;
      if (isNew) {
        setTimeout(() => { g.ui.toast(`도감에 「${c.name}」의 모습이 남았다.`); g.audio.sfx('discover'); }, delay);
        delay += 900;
        g.events.emit('photo:dex', { kind: c.kind, rare: !!c.rare, first: true });
      }
      if (rareNew) {
        const id = g.sys.collect?.stampIdFor?.('photo', c.kind) || STAMP_PHOTO(c.kind);
        // record the stamp now (not in the timeout) so the save below includes it
        let granted;
        const collect = g.sys.collect;
        if (typeof collect?.grantStamp === 'function') granted = !!collect.grantStamp(id);
        else {
          if (!Array.isArray(col.stampIds)) col.stampIds = [];
          granted = !col.stampIds.includes(id);
          if (granted) { col.stampIds.push(id); g.events.emit('stamp', { id }); }
        }
        if (granted) {
          setTimeout(() => {
            g.ui.toast(`드문 모습을 남겼다. 「${c.name}」`, 'gold', 4000);
            g.audio.sfx('quest');
          }, delay);
        }
        delay += 1200;
        g.events.emit('photo:dex', { kind: c.kind, rare: true, first: false });
      }
    }
    g.save?.();
  },
};
