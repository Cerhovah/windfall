// GDD §27 text check: scans string literals in src/data/**/*.js for banned words (titles and phrases owned by other works,
// '플레이어' as a system address, juice wording). Story data owned by the story team (quests, npcs, letters) is also held
// to the tone rule "no exclamation marks". Run: node tools/banned.test.mjs   (exit 1 on any violation)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'src', 'data');

export const BANNED = [
  '성좌', '도깨비', '스타 스트림', '스타스트림', '그림자 군주', '게이트 브레이크', '헌터 협회',
  '팔굽혀펴기', '윗몸일으키기 100', '플레이어', '탑의 관리자', '튜토리얼 층', '튜토리얼층',
  '과즙', '즙이 튄다',
];
// Files whose every player-facing string must avoid '!' (GDD 3 tone, 5.4 rules).
const NO_BANG = new Set(['quests.js', 'npcs.js', 'letters.js']);

/** Extract string literal contents (with line numbers) from JS source. Skips comments and regex literals. */
export function stringsOf(src) {
  const out = [];
  let i = 0, line = 1, prev = '';
  const n = src.length;
  const regexOk = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(return|typeof|case|in|of|new|delete|void|throw)$/.test(prev);
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; } i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c, start = line;
      let s = '';
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { s += src[i + 1] || ''; i += 2; continue; }
        if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
          let depth = 1; i += 2; s += ' ';
          while (i < n && depth) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; else if (src[i] === '\n') line++; i++; }
          continue;
        }
        if (src[i] === '\n') line++;
        s += src[i]; i++;
      }
      i++;
      out.push({ s, line: start });
      prev = 'x';
      continue;
    }
    if (c === '/' && regexOk()) {
      i++;
      let cls = false;
      while (i < n && (cls || src[i] !== '/')) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '\n') break; i++; }
      i++;
      while (i < n && /[a-z]/i.test(src[i])) i++;
      prev = 'x';
      continue;
    }
    if (!/\s/.test(c)) {
      if (/[A-Za-z0-9_$]/.test(c)) { let w = ''; while (i < n && /[A-Za-z0-9_$]/.test(src[i])) w += src[i++]; prev = w; continue; }
      prev = c;
    }
    i++;
  }
  return out;
}

function walk(dir) {
  const files = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) files.push(...walk(p));
    else if (f.endsWith('.js')) files.push(p);
  }
  return files;
}

export function scan(files = walk(DATA)) {
  const hits = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const name = f.split(/[\\/]/).pop();
    for (const { s, line } of stringsOf(src)) {
      for (const w of BANNED) if (s.includes(w)) hits.push({ file: relative(ROOT, f), line, word: w, text: s.slice(0, 60) });
      if (NO_BANG.has(name) && /[가-힣]/.test(s) && /!/.test(s)) hits.push({ file: relative(ROOT, f), line, word: '!', text: s.slice(0, 60) });
    }
  }
  return hits;
}

// self-check of the tokenizer: comments and regex literals are skipped, string literals are found
const PROBE_SRC = ["const a = 'x//y'; // '플레이어'", 'const r = /[\'"]/; /* "성좌" */ const b = \'z!\';'].join('\n');
const probe = stringsOf(PROBE_SRC).map((p) => p.s);
if (probe.join('|') !== 'x//y|z!') { console.error('tokenizer self-check failed', probe); process.exit(2); }

const files = walk(DATA);
const hits = scan(files);
if (hits.length) {
  for (const h of hits) console.log(`  ${h.file}:${h.line}  [${h.word}]  ${h.text}`);
  console.log(`FAIL — ${hits.length} violation(s) in ${new Set(hits.map((h) => h.file)).size} file(s) of ${files.length}`);
  process.exit(1);
}
console.log(`OK — ${files.length} data files, no banned words (GDD 27)`);
