// A10: every sfx name other teams play must exist in audio/sfxbank.js (core/audio.js is silent for unknown names).
// Scans src/ for string literals on lines that call sfx / hasSfx / _snd, plus enemies' CUES table.
// node tools/sfx-names.check.mjs
import fs from 'fs';
import path from 'path';
import { pathToFileURL, fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { hasSfx } = await import(pathToFileURL(path.join(root, 'src/audio/sfxbank.js')).href);
// literals on sfx lines that are not sound names (options, kinds, enums)
const IGNORE = new Set(['dog', 'done', 'enemy', 'eye', 'fatal', 'function', 'grass', 'ground', 'hard', 'herb', 'interact', 'keydown',
  'lamp', 'narrator', 'next', 'normal', 'perch', 'scrap', 'sfx', 'soft', 'violet', 'heavy', 'light', 'out', 'in', 'both', 'under', 'surface', 'reposition']);
const CALL = /(\bsfx\??\.?\(|hasSfx|_snd\(|\.sfx\b)/;
const missing = new Map();
let checked = 0;
function scan(file) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (rel.startsWith('src/audio/') || rel === 'src/core/audio.js') return;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((l, i) => {
    const names = [];
    if (CALL.test(l)) for (const m of l.matchAll(/['"]([a-z][A-Za-z0-9]{1,24})['"]/g)) names.push(m[1]);
    if (/^const CUES\s*=/.test(l)) for (const m of l.matchAll(/:\s*['"]([a-z][A-Za-z0-9]+)['"]/g)) names.push(m[1]);
    for (const n of names) {
      if (IGNORE.has(n)) continue;
      checked++;
      if (!hasSfx(n)) { if (!missing.has(n)) missing.set(n, []); missing.get(n).push(`${rel}:${i + 1}`); }
    }
  });
}
(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.js')) scan(p); } })(path.join(root, 'src'));
// names requested in INTEGRATION_REQUESTS.md (A2, A3, A6, A7, A9, A11)
const REQUESTED = ['swingLight', 'swingHeavy', 'hitFlesh', 'hitMetal', 'parry', 'guardBlock', 'execute', 'dodgeCloth', 'heartbeat', 'breath',
  'scrape', 'wetDrag', 'plateCreak', 'clickClack', 'digging', 'pilgrimBell', 'pant', 'tick', 'lanternCreak', 'footstep', 'tellDrum', 'tellFlash',
  'enemySwing', 'shieldHit', 'maleumChime', 'stampThud', 'glassCrack', 'splash', 'subwayChime', 'stationAnnounce', 'fireCrackle', 'corpseBurn',
  'rain', 'quest', 'pickup', 'ui', 'rewind', 'lanternOn', 'lanternOff', 'enemyScreech', 'stamp', 'eat', 'land', 'light', 'glide', 'wave', 'error',
  'houndGrowl', 'houndBite', 'bandage'];
for (const n of REQUESTED) { checked++; if (!hasSfx(n)) { if (!missing.has(n)) missing.set(n, []); missing.get(n).push('INTEGRATION_REQUESTS.md'); } }
if (hasSfx('no-such-sound') || hasSfx(undefined)) missing.set('(hasSfx false positive)', ['']);
if (missing.size) {
  for (const [n, at] of missing) console.log('MISSING', n, at.slice(0, 3).join(' '));
  process.exit(1);
}
console.log(`sfx names ok (${checked} references)`);
