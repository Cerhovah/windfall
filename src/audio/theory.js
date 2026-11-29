// Pure music theory + seeded phrase generation for the generative soundtrack (GDD 10.2, 15.3).
// No WebAudio here, so it can be unit-checked in Node (tools/music.test.mjs).
//
// Everything is produced as absolute MIDI numbers on an 8th-note grid.
// One phrase = 4 bars = 32 steps. Phrases follow an A · A' · B · A'' song form, and the
// melody is a seeded Markov walk over the pentatonic ladder (adjacent motion ~70%).

export const BPM = 84;
export const NIGHT_BPM = 72;
export const TITLE_BPM = 78;
export const STEPS_PER_BAR = 8;
export const BARS_PER_PHRASE = 4;
export const PHRASE_STEPS = STEPS_PER_BAR * BARS_PER_PHRASE;

export const SCALES = {
  major: [0, 2, 4, 7, 9],
  minor: [0, 3, 5, 7, 10],
};

// Chord shapes, semitones relative to the key root. root = bass note (relative).
const CHORDS = {
  I: [0, 4, 7], ii: [2, 5, 9], IV: [5, 9, 12], V: [7, 11, 14], vi: [9, 12, 16], Isus: [0, 2, 7], IVadd9: [5, 7, 9, 12],
  i: [0, 3, 7], III: [3, 7, 10], iv: [5, 8, 12], v: [7, 10, 14], VI: [8, 12, 15], VII: [10, 14, 17],
};
const CHORD_ROOT = { I: 0, ii: 2, IV: 5, V: 7, vi: 9, Isus: 0, IVadd9: 5, i: 0, III: 3, iv: 5, v: 7, VI: 8, VII: 10 };

const PROGRESSIONS = {
  major: [
    ['I', 'vi', 'IV', 'V'],
    ['I', 'IV', 'vi', 'V'],
    ['IV', 'I', 'V', 'vi'],
    ['I', 'V', 'vi', 'IV'],
    ['vi', 'IV', 'I', 'V'],
    ['I', 'IV', 'I', 'V'],
  ],
  minor: [
    ['i', 'VI', 'III', 'VII'],
    ['i', 'iv', 'VI', 'v'],
    ['i', 'VII', 'VI', 'VII'],
    ['VI', 'VII', 'i', 'i'],
    ['i', 'III', 'iv', 'VI'],
  ],
  peak: [
    ['Isus', 'IV', 'I', 'V'],
    ['IVadd9', 'I', 'vi', 'V'],
    ['I', 'IV', 'Isus', 'I'],
  ],
};

/**
 * Per-region keys. root: tonic MIDI for chords, box: music-box ladder base (same pitch class),
 * bass: plucked bass base, choir: choir base. Region ids follow src/data/regions.js.
 */
export const KEYS = {
  0: { id: 0, name: 'C', mode: 'major', prog: 'major', root: 60, box: 72, bass: 48, choir: 60, seed: 'dandelion' },
  1: { id: 1, name: 'D', mode: 'major', prog: 'major', root: 62, box: 74, bass: 50, choir: 62, seed: 'coast' },
  2: { id: 2, name: 'Am', mode: 'minor', prog: 'minor', root: 57, box: 69, bass: 45, choir: 57, seed: 'canyon' },
  3: { id: 3, name: 'F', mode: 'major', prog: 'major', root: 65, box: 77, bass: 53, choir: 65, seed: 'forest' },
  4: { id: 4, name: 'Em', mode: 'minor', prog: 'minor', root: 64, box: 76, bass: 52, choir: 64, seed: 'snow' },
  5: { id: 5, name: 'C', mode: 'major', prog: 'peak', root: 60, box: 72, bass: 48, choir: 60, seed: 'peak' },
  title: { id: 'title', name: 'C', mode: 'major', prog: 'major', root: 60, box: 72, bass: 48, choir: 60, seed: 'tailwind-title' },
};

export function keyFor(region) {
  if (region === 'title') return KEYS.title;
  return KEYS[region] || KEYS[0];
}

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** mulberry32 seeded RNG → () => [0,1) */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mod = (a, n) => ((a % n) + n) % n;

/** MIDI of pentatonic ladder index i above base. */
export function ladder(base, scale, i) {
  return base + scale[mod(i, scale.length)] + 12 * Math.floor(i / scale.length);
}

export function chordOf(name) {
  return { name, tones: CHORDS[name], root: CHORD_ROOT[name], pcs: CHORDS[name].map((s) => mod(s, 12)) };
}

function isChordTone(midi, keyRoot, chord) {
  return chord.pcs.includes(mod(midi - keyRoot, 12));
}

/** Nearest ladder index to i (searching ±3) whose note is a chord tone. */
export function snapToChord(i, key, chord, lo = -20, hi = 40) {
  const scale = SCALES[key.mode];
  for (let d = 0; d <= 3; d++) {
    for (const s of d === 0 ? [0] : [d, -d]) {
      const j = i + s;
      if (j < lo || j > hi) continue;
      if (isChordTone(ladder(key.box, scale, j), key.root, chord)) return j;
    }
  }
  return i;
}

function pick(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; }

// 8-step rhythm templates (1 = onset). Grouped by density.
const RHYTHMS = {
  sparse: [
    [1, 0, 0, 0, 1, 0, 0, 0],
    [1, 0, 0, 0, 1, 0, 1, 0],
    [1, 0, 1, 0, 0, 0, 0, 0],
    [1, 0, 0, 1, 0, 0, 0, 0],
  ],
  medium: [
    [1, 0, 1, 0, 1, 0, 1, 0],
    [1, 0, 0, 1, 0, 0, 1, 0],
    [1, 0, 1, 1, 0, 0, 1, 0],
    [1, 0, 1, 0, 1, 0, 0, 0],
    [1, 0, 0, 1, 0, 1, 1, 0],
  ],
  busy: [
    [1, 0, 1, 1, 1, 0, 1, 0],
    [1, 1, 1, 0, 1, 0, 1, 0],
    [1, 0, 1, 0, 1, 1, 1, 0],
    [1, 0, 1, 1, 0, 1, 1, 0],
  ],
};
const CADENCE_RHYTHMS = [
  [1, 0, 1, 0, 1, 0, 0, 0],
  [1, 0, 0, 1, 1, 0, 0, 0],
  [1, 0, 1, 0, 0, 0, 0, 0],
];

function rhythmFor(rng, density) {
  const r = rng();
  if (density < 0.35) return pick(rng, r < 0.75 ? RHYTHMS.sparse : RHYTHMS.medium);
  if (density < 0.7) return pick(rng, r < 0.2 ? RHYTHMS.sparse : r < 0.85 ? RHYTHMS.medium : RHYTHMS.busy);
  return pick(rng, r < 0.5 ? RHYTHMS.medium : RHYTHMS.busy);
}

const MEL_LO = 0, MEL_HI = 9;

/**
 * One Markov move on the ladder. Returns [newIndex, newDir, kind] where kind is
 * 'step' (±1), 'skip' (±2), 'repeat' or 'leap'.
 */
export function markovMove(rng, i, dir, lo = MEL_LO, hi = MEL_HI) {
  if (rng() < 0.22) dir = -dir;
  // gravity toward the middle of the range so the line breathes instead of drifting
  if (i >= hi - 1) dir = -1; else if (i <= lo + 1) dir = 1;
  const r = rng();
  let kind, j;
  if (r < 0.70) { kind = 'step'; j = i + dir; }
  else if (r < 0.85) { kind = 'skip'; j = i + 2 * dir; }
  else if (r < 0.93) { kind = 'repeat'; j = i; }
  else { kind = 'leap'; j = i - 3 * dir; dir = -dir; }
  if (j > hi) { j = hi - (j - hi); dir = -1; }
  if (j < lo) { j = lo + (lo - j); dir = 1; }
  return [j, dir, kind];
}

function fillLengths(arr) {
  let last = -1;
  for (let s = 0; s < arr.length; s++) {
    if (arr[s]) { if (last >= 0) arr[last].len = s - last; last = s; }
  }
  if (last >= 0) arr[last].len = Math.max(2, arr.length - last);
}

/**
 * Melody: 32 steps of null | {midi, i, v, len}. endKind 'question' lands on the 5th/3rd, 'answer' on the tonic.
 */
export function genMelody(rng, key, chords, density, endKind = 'answer') {
  const scale = SCALES[key.mode];
  const out = new Array(PHRASE_STEPS).fill(null);
  let i = snapToChord(3 + Math.floor(rng() * 3), key, chords[0], MEL_LO, MEL_HI);
  let dir = rng() < 0.5 ? 1 : -1;
  let first = true;
  for (let bar = 0; bar < BARS_PER_PHRASE; bar++) {
    const chord = chords[bar];
    const tpl = bar === BARS_PER_PHRASE - 1 ? pick(rng, CADENCE_RHYTHMS) : rhythmFor(rng, density);
    let lastOnset = -1;
    for (let s = 0; s < STEPS_PER_BAR; s++) if (tpl[s]) lastOnset = s;
    for (let s = 0; s < STEPS_PER_BAR; s++) {
      if (!tpl[s]) continue;
      if (!first) [i, dir] = markovMove(rng, i, dir);
      first = false;
      if (s === 0) i = snapToChord(i, key, chord, MEL_LO, MEL_HI);
      if (bar === BARS_PER_PHRASE - 1 && s === lastOnset) i = cadenceIndex(i, key, endKind);
      const v = (s === 0 ? 1 : s % 2 === 0 ? 0.82 : 0.68) * (0.88 + rng() * 0.16);
      out[bar * STEPS_PER_BAR + s] = { i, midi: ladder(key.box, scale, i), v, len: 1 };
    }
  }
  fillLengths(out);
  return out;
}

function cadenceIndex(i, key, endKind) {
  // tonic indices are multiples of 5; "question" lands on the 5th degree (index 3 of each octave)
  const scale = SCALES[key.mode];
  const want = endKind === 'answer' ? 0 : 3;
  let best = i, bd = 99;
  for (let j = MEL_LO; j <= MEL_HI; j++) {
    if (mod(j, scale.length) !== want) continue;
    const d = Math.abs(j - i);
    if (d < bd) { bd = d; best = j; }
  }
  return best;
}

/** Light variation of an existing melody: nudges, passing notes, removals. Downbeats keep their chord tone. */
export function varyMelody(rng, melody, key, chords, amount, endKind = 'answer') {
  const scale = SCALES[key.mode];
  const out = melody.map((n) => (n ? { ...n } : null));
  for (let s = 0; s < PHRASE_STEPS; s++) {
    const bar = Math.floor(s / STEPS_PER_BAR), inBar = s % STEPS_PER_BAR;
    const n = out[s];
    if (bar === BARS_PER_PHRASE - 1 && inBar >= 4) continue; // keep the cadence region stable
    if (n && inBar !== 0) {
      const r = rng();
      if (r < amount * 0.5) {
        const j = Math.max(MEL_LO, Math.min(MEL_HI, n.i + (rng() < 0.5 ? 1 : -1)));
        n.i = j; n.midi = ladder(key.box, scale, j);
      } else if (r < amount * 0.7) {
        out[s] = null;
      }
    } else if (!n && inBar % 2 === 1 && rng() < amount * 0.45) {
      // passing note between neighbours
      const prev = findPrev(out, s), next = findNext(out, s);
      if (prev && next) {
        const j = Math.round((prev.i + next.i) / 2) + (prev.i === next.i ? (rng() < 0.5 ? 1 : -1) : 0);
        const jj = Math.max(MEL_LO, Math.min(MEL_HI, j));
        out[s] = { i: jj, midi: ladder(key.box, scale, jj), v: 0.6, len: 1 };
      }
    }
  }
  // re-land the cadence
  let last = -1;
  for (let s = 0; s < PHRASE_STEPS; s++) if (out[s]) last = s;
  if (last >= 0) {
    const j = cadenceIndex(out[last].i, key, endKind);
    out[last].i = j; out[last].midi = ladder(key.box, scale, j);
  }
  // downbeats on chord tones
  for (let bar = 0; bar < BARS_PER_PHRASE; bar++) {
    const n = out[bar * STEPS_PER_BAR];
    if (n && !(bar === BARS_PER_PHRASE - 1 && last === bar * STEPS_PER_BAR)) {
      const j = snapToChord(n.i, key, chords[bar], MEL_LO, MEL_HI);
      n.i = j; n.midi = ladder(key.box, scale, j);
    }
  }
  fillLengths(out);
  return out;
}

function findPrev(arr, s) { for (let k = s - 1; k >= 0; k--) if (arr[k]) return arr[k]; return null; }
function findNext(arr, s) { for (let k = s + 1; k < arr.length; k++) if (arr[k]) return arr[k]; return null; }

/** Bell counter-melody: half notes in a lower register, moving against the melody. */
export function genCounter(rng, key, chords, melody) {
  const scale = SCALES[key.mode];
  const out = new Array(PHRASE_STEPS).fill(null);
  const lo = -4, hi = 3;
  let i = snapToChord(-1, key, chords[0], lo, hi);
  let prevMel = null;
  for (let s = 0; s < PHRASE_STEPS; s += 4) {
    const bar = Math.floor(s / STEPS_PER_BAR);
    const mel = melody[s] || findPrev(melody, s) || melody.find(Boolean);
    if (s > 0 && rng() < 0.3 && s % 8 !== 0) { prevMel = mel; continue; } // breathe
    if (prevMel && mel) {
      const md = Math.sign(mel.i - prevMel.i);
      const dir = md === 0 ? (rng() < 0.5 ? 1 : -1) : -md; // contrary motion
      i += rng() < 0.8 ? dir : 2 * dir;
    }
    if (i > hi) i = hi - 1; if (i < lo) i = lo + 1;
    if (s % 8 === 0 || rng() < 0.6) i = snapToChord(i, key, chords[bar], lo, hi);
    // avoid unisons/octaves with the melody on the same beat
    if (mel && mod(ladder(key.box, scale, i) - mel.midi, 12) === 0) i = Math.max(lo, Math.min(hi, i + (i < hi ? 1 : -1)));
    out[s] = { i, midi: ladder(key.box, scale, i), v: s % 8 === 0 ? 1 : 0.8, len: 4 };
    prevMel = mel;
  }
  fillLengths(out);
  return out;
}

const BASS_TEMPLATES = [
  ['R', null, null, '5', null, null, 'R', null],
  ['R', null, null, null, '5', null, null, null],
  ['R', null, null, 'R', null, '5', null, 'A'],
  ['R', null, '5', null, 'O', null, '5', null],
  ['R', null, null, null, 'R', null, '5', null],
];

/** Plucked bass: chord roots with fifths/octaves and an approach note into the next bar. */
export function genBass(rng, key, chords, templateIndex = null) {
  const out = new Array(PHRASE_STEPS).fill(null);
  const tpl = BASS_TEMPLATES[templateIndex ?? Math.floor(rng() * BASS_TEMPLATES.length) % BASS_TEMPLATES.length];
  const scale = SCALES[key.mode];
  for (let bar = 0; bar < BARS_PER_PHRASE; bar++) {
    let r = chords[bar].root; if (r > 7) r -= 12;
    const root = key.bass + r;
    const nextRoot = key.bass + ((chords[(bar + 1) % BARS_PER_PHRASE].root > 7) ? chords[(bar + 1) % BARS_PER_PHRASE].root - 12 : chords[(bar + 1) % BARS_PER_PHRASE].root);
    for (let s = 0; s < STEPS_PER_BAR; s++) {
      const k = tpl[s];
      if (!k) continue;
      let m = root;
      if (k === '5') m = root + 7;
      else if (k === 'O') m = root + 12;
      else if (k === 'A') {
        // nearest scale tone just below/above the next root
        m = nextRoot - 2;
        while (!scale.includes(mod(m - key.root, 12)) && m > nextRoot - 5) m--;
      }
      out[bar * STEPS_PER_BAR + s] = { midi: m, v: s === 0 ? 1 : 0.75, len: 1 };
    }
  }
  fillLengths(out);
  return out;
}

/** Marimba "droplets": 1–3 high offbeat chord tones per bar. */
export function genDrops(rng, key, chords, density) {
  const scale = SCALES[key.mode];
  const out = new Array(PHRASE_STEPS).fill(null);
  for (let bar = 0; bar < BARS_PER_PHRASE; bar++) {
    const n = 1 + Math.floor(rng() * (1 + density * 2.2));
    for (let k = 0; k < n; k++) {
      const s = bar * STEPS_PER_BAR + pick(rng, [1, 3, 5, 6, 7, 2]);
      if (out[s]) continue;
      const i = snapToChord(5 + Math.floor(rng() * 6), key, chords[bar], 5, 12);
      out[s] = { i, midi: ladder(key.box, scale, i), v: 0.55 + rng() * 0.35 };
    }
  }
  return out;
}

/** Choir (ending): the stamp motif 5–3–8 sung in half notes, then held chord tones. */
export function genChoir(key, chords) {
  const out = new Array(PHRASE_STEPS).fill(null);
  const third = key.mode === 'minor' ? 3 : 4;
  out[0] = { midi: key.choir + 7, len: 4 };
  out[4] = { midi: key.choir + third, len: 4 };
  out[8] = { midi: key.choir + 12, len: 8 };
  const t2 = chords[2].tones, t3 = chords[3].tones;
  out[16] = { midi: key.choir + nearestTone(t2, 7), len: 8 };
  out[24] = { midi: key.choir + nearestTone(t3, 4), len: 8 };
  return out;
}
function nearestTone(tones, target) {
  let best = tones[0], bd = 99;
  for (const t of tones) for (const o of [-12, 0, 12]) { const d = Math.abs(t + o - target); if (d < bd) { bd = d; best = t + o; } }
  return best;
}

/** Smooth voice leading: move each voice to the nearest chord tone, staying in [lo, hi]. */
export function voiceLead(prev, keyRoot, chord, lo, hi) {
  const tones = chord.tones.slice(0, 3);
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  let best = null, bestCost = Infinity;
  for (const p of perms) {
    const v = [];
    let cost = 0;
    for (let k = 0; k < 3; k++) {
      const pc = mod(keyRoot + tones[p[k]], 12);
      const target = prev[k];
      let m = target - mod(target - pc, 12);
      if (target - m > 6) m += 12;
      while (m < lo) m += 12;
      while (m > hi) m -= 12;
      v.push(m);
      cost += Math.abs(m - target);
    }
    // keep voices ordered and distinct
    if (!(v[0] < v[1] && v[1] < v[2])) cost += 8;
    if (cost < bestCost) { bestCost = cost; best = v; }
  }
  return best.slice().sort((a, b) => a - b);
}

// Title theme: a fixed, hummable 8-bar tune on the C pentatonic ladder (the stamp motif is the hook).
const TITLE_MELODY = [
  [3, null, 2, null, 5, null, null, null],
  [4, null, 3, null, 2, null, 1, null],
  [0, null, 1, 2, null, null, 4, null],
  [3, null, null, null, 1, null, null, null],
  [3, null, 2, null, 5, null, 6, null],
  [7, null, 6, null, 5, null, 4, null],
  [4, null, 3, null, 2, null, 1, null],
  [1, null, 2, null, 0, null, null, null],
];
const TITLE_CHORDS = [['I', 'vi', 'IV', 'V'], ['I', 'vi', 'IV', 'I']];

/**
 * Stateful phrase generator for one musical section (a region, its gray variant, or the title).
 * next() returns the following 4-bar phrase.
 */
export class PhraseGen {
  constructor(key, opts = {}) {
    this.key = key;
    this.title = !!opts.title;
    this.density = opts.density ?? 0.55;
    this.seed = hashString(key.seed + (opts.salt || ''));
    this.rng = makeRng(this.seed);
    this.count = 0;
    this.A = null;
    this.progA = null;
    this.padVoices = [key.root - 8, key.root - 5, key.root - 1].map((m) => m);
    this.strVoices = [key.root + 4, key.root + 7, key.root + 12];
    this.bassTpl = Math.floor(this.rng() * BASS_TEMPLATES.length);
  }

  _progression(exclude) {
    const set = PROGRESSIONS[this.key.prog] || PROGRESSIONS.major;
    let p = pick(this.rng, set);
    if (exclude && set.length > 1) { let guard = 0; while (p === exclude && guard++ < 6) p = pick(this.rng, set); }
    return p;
  }

  next() {
    const k = this.count % 4;
    const cycle = Math.floor(this.count / 4);
    this.count++;
    const key = this.key, rng = this.rng;
    let prog, melody, form;
    if (this.title) {
      const half = k % 2;
      prog = TITLE_CHORDS[half];
      const scale = SCALES[key.mode];
      melody = new Array(PHRASE_STEPS).fill(null);
      for (let b = 0; b < 4; b++) for (let s = 0; s < 8; s++) {
        const i = TITLE_MELODY[half * 4 + b][s];
        if (i != null) melody[b * 8 + s] = { i, midi: ladder(key.box, scale, i), v: s === 0 ? 1 : 0.8, len: 1 };
      }
      fillLengths(melody);
      const chords = prog.map(chordOf);
      if (k >= 2) melody = varyMelody(rng, melody, key, chords, 0.18, half ? 'answer' : 'question');
      form = half ? "A'" : 'A';
    } else if (k === 0 || k === 1 || k === 3) {
      if (k === 0 && (!this.A || cycle % 2 === 0)) {
        this.progA = this._progression(this.progA);
        const chordsA = this.progA.map(chordOf);
        this.A = genMelody(rng, key, chordsA, this.density, 'question');
        if (cycle > 0) this.bassTpl = Math.floor(rng() * BASS_TEMPLATES.length);
        melody = this.A; form = 'A';
      } else if (k === 0) {
        melody = varyMelody(rng, this.A, key, this.progA.map(chordOf), 0.2, 'question'); form = 'A';
      } else {
        melody = varyMelody(rng, this.A, key, this.progA.map(chordOf), k === 1 ? 0.28 : 0.16, 'answer');
        form = k === 1 ? "A'" : "A''";
      }
      prog = this.progA;
    } else {
      prog = this._progression(this.progA);
      melody = genMelody(rng, key, prog.map(chordOf), Math.min(1, this.density + 0.1), 'question');
      form = 'B';
    }
    const chords = prog.map(chordOf);
    const pad = [], str = [];
    for (let b = 0; b < 4; b++) {
      this.padVoices = voiceLead(this.padVoices, key.root, chords[b], key.root - 9, key.root + 7);
      this.strVoices = voiceLead(this.strVoices, key.root, chords[b], key.root + 2, key.root + 19);
      pad.push(this.padVoices.slice());
      str.push(this.strVoices.slice());
    }
    return {
      form,
      index: this.count - 1,
      prog,
      chords,
      melody,
      counter: genCounter(rng, key, chords, melody),
      bass: genBass(rng, key, chords, this.bassTpl),
      drops: genDrops(rng, key, chords, this.density),
      choir: genChoir(key, chords),
      pad,
      str,
    };
  }
}
