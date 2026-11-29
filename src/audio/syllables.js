// Pure text → syllable list for the formant "babble" voice (GDD 15.2 주민 목소리).
// Hangul syllables are decomposed so the voice really sings the vowel of each 글자.

// Medial jamo index (0..20) → vowel class a/e/i/o/u
const MEDIAL_VOWEL = [
  'a', 'e', 'a', 'e', 'o', 'e', 'o', 'e', 'o', 'a', 'e',
  'e', 'o', 'u', 'o', 'e', 'i', 'u', 'u', 'i', 'i',
];
// Initial consonants that get a soft breathy/fricative burst: ㅅ ㅆ ㅈ ㅉ ㅊ ㅎ ㅋ ㅌ ㅍ
const FRICATIVE_INITIAL = new Set([9, 10, 12, 13, 14, 18, 15, 16, 17]);
// Nasal / liquid finals hum a little longer; stop finals clip short.
const SOFT_FINAL = new Set([4, 8, 16, 21]); // ㄴ ㄹ ㅁ ㅇ
const LATIN_VOWEL = { a: 'a', e: 'e', i: 'i', o: 'o', u: 'u', y: 'i' };

/**
 * @returns {Array<{vowel:'a'|'e'|'i'|'o'|'u'|null, pause:number, fric:boolean, coda:'none'|'soft'|'stop', accent:number, rise:boolean, wave:boolean}>}
 * pause > 0 entries are silences measured in syllable units.
 */
export function parseSyllables(text, max = 64) {
  const out = [];
  const s = String(text || '');
  let latinRun = '';
  const flushLatin = () => {
    if (!latinRun) return;
    let had = false;
    for (const ch of latinRun) {
      const v = LATIN_VOWEL[ch];
      if (v) { out.push(syl(v, false, 'none')); had = true; }
    }
    if (!had) out.push(syl('u', true, 'stop'));
    latinRun = '';
  };
  for (const ch of s) {
    if (out.length >= max) break;
    const c = ch.codePointAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) {
      flushLatin();
      const idx = c - 0xac00;
      const initial = Math.floor(idx / 588);
      const medial = Math.floor((idx % 588) / 28);
      const final = idx % 28;
      out.push(syl(MEDIAL_VOWEL[medial], FRICATIVE_INITIAL.has(initial), final === 0 ? 'none' : SOFT_FINAL.has(final) ? 'soft' : 'stop'));
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) { latinRun += ch.toLowerCase(); continue; }
    flushLatin();
    if (/[0-9]/.test(ch)) { out.push(syl('i', false, 'none')); continue; }
    if (ch === ' ' || ch === '\n' || ch === '\t') { pushPause(out, 0.7); continue; }
    if (ch === ',' || ch === '、' || ch === '·') { pushPause(out, 1.6); continue; }
    if (ch === '?' || ch === '？') { markLast(out, 'rise'); pushPause(out, 2.4); continue; }
    if (ch === '!' || ch === '！') { markLast(out, 'accent'); pushPause(out, 2.2); continue; }
    if (ch === '~' || ch === '～') { markLast(out, 'wave'); pushPause(out, 1.2); continue; }
    if (ch === '.' || ch === '…' || ch === '。') { pushPause(out, 2.0); continue; }
    if (ch === '♪') { markLast(out, 'wave'); continue; }
    // jamo-only (ㅋㅋ, ㅎㅎ) → little laughs
    if (c >= 0x3131 && c <= 0x314e) { out.push(syl('e', true, 'stop')); continue; }
  }
  flushLatin();
  // trim trailing pauses
  while (out.length && out[out.length - 1].pause) out.pop();
  return out.slice(0, max);
}

function syl(vowel, fric, coda) {
  return { vowel, pause: 0, fric, coda, accent: 0, rise: false, wave: false };
}
function pushPause(out, n) {
  if (!out.length) return;
  const last = out[out.length - 1];
  if (last.pause) last.pause = Math.max(last.pause, n);
  else out.push({ vowel: null, pause: n, fric: false, coda: 'none', accent: 0, rise: false, wave: false });
}
function markLast(out, what) {
  for (let k = out.length - 1; k >= 0; k--) {
    if (out[k].pause) continue;
    if (what === 'rise') out[k].rise = true;
    else if (what === 'accent') out[k].accent = 1;
    else if (what === 'wave') out[k].wave = true;
    return;
  }
}

/** Random babble of n syllables (for voice(pitch, n) compatibility). */
export function randomSyllables(n, rng = Math.random) {
  const V = ['a', 'e', 'i', 'o', 'u'];
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push(syl(V[Math.floor(rng() * 5) % 5], rng() < 0.25, rng() < 0.3 ? 'soft' : 'none'));
    if (k % 4 === 3 && k < n - 1) out.push({ vowel: null, pause: 0.7, fric: false, coda: 'none', accent: 0, rise: false, wave: false });
  }
  return out;
}

// Formant table (F1, F2 in Hz) for a small, round, friendly voice.
export const FORMANTS = {
  a: [820, 1250],
  e: [520, 1900],
  i: [320, 2350],
  o: [520, 900],
  u: [350, 780],
};
