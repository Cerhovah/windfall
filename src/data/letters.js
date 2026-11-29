// Address clues (delivery makeClue reuse, GDD 20 S01–S06), keepsake notes, bills, terms scroll and story letters.
// PURE module: no three / DOM imports, so tools/clues.test.mjs can run it from Node.
// A "house" here only needs { id, village, villageName, pos:{x,z}, tags, resident }.

// ============================================================================ vocabulary
// `pattern` must name what world/buildings.js actually draws on each roof colour
// (red=stripes, blue=waves, green=checker, yellow=dots, purple=scallop/fish-scale) and
// must stay identical to data/villages.js ROOF_PATTERN_KO. Copied, not imported, so this
// module keeps zero imports (villages.js pulls in the heightfield).
export const ROOF = {
  red: { adj: '빨간', noun: '빨간색', pattern: '줄무늬 기와' },
  blue: { adj: '파란', noun: '파란색', pattern: '물결무늬 기와' },
  green: { adj: '초록', noun: '초록색', pattern: '바둑무늬 기와' },
  yellow: { adj: '노란', noun: '노란색', pattern: '물방울무늬 기와' },
  purple: { adj: '보라', noun: '보라색', pattern: '비늘무늬 기와' },
};
export const DOOR = {
  white: { adj: '하얀', noun: '하얀색' },
  brown: { adj: '갈색', noun: '갈색' },
  skyblue: { adj: '하늘색', noun: '하늘색' },
};
export const LANDMARK = {
  windmill: '풍차', well: '우물', bigtree: '큰나무', lighthouse: '등대',
  bridge: '다리', arch: '아치', mushroom: '버섯', hotspring: '온천',
};
const ORDER = { left: '왼쪽', middle: '가운데', right: '오른쪽' };
const COUNT = { 2: '둘', 3: '셋', 4: '넷' };

// clause tags: conn = "…고" form, attr = "…는/ㄴ" form (before 집)
const CLAUSE = {
  smoke: {
    true: { conn: '굴뚝에서 연기가 나고', attr: '굴뚝에서 연기가 나는' },
    false: { conn: '굴뚝이 조용하고', attr: '굴뚝이 조용한' },
  },
  light: {
    evening: { conn: '저녁에만 불이 켜지고', attr: '저녁에만 불이 켜지는' },
    allnight: { conn: '밤새 불이 켜져 있고', attr: '밤새 불이 켜져 있는' },
    off: { conn: '늘 불이 꺼져 있고', attr: '늘 불이 꺼져 있는' },
  },
  yard: {
    cat: { conn: '마당에 고양이가 살고', attr: '마당에 고양이가 사는' },
    coop: { conn: '마당에 닭장이 있고', attr: '마당에 닭장이 있는' },
    pots: { conn: '마당에 화분이 줄지어 있고', attr: '마당에 화분이 줄지어 놓인' },
    laundry: { conn: '마당에 빨랫줄이 걸려 있고', attr: '마당에 빨랫줄이 걸린' },
    none: { conn: '마당이 텅 비어 있고', attr: '마당이 텅 빈' },
  },
};

const SECTOR = {
  north: '북쪽', northeast: '북동쪽', east: '동쪽', southeast: '남동쪽',
  south: '남쪽', southwest: '남서쪽', west: '서쪽', northwest: '북서쪽', center: '한가운데',
};
// unit vectors in world xz (−z = north)
const DIRS = {
  north: [0, -1], northeast: [0.7071, -0.7071], east: [1, 0], southeast: [0.7071, 0.7071],
  south: [0, 1], southwest: [-0.7071, 0.7071], west: [-1, 0], northwest: [-0.7071, -0.7071],
};
const SUPER = {
  north: '가장 북쪽', northeast: '가장 북동쪽', east: '가장 동쪽', southeast: '가장 남동쪽',
  south: '가장 남쪽', southwest: '가장 남서쪽', west: '가장 서쪽', northwest: '가장 북서쪽',
};

/** Tag keys the greedy picker may add (order = default tie-break). */
export const POOL_KEYS = ['roof', 'yard', 'light', 'door', 'smoke', 'floors', 'sector'];
const SUPER_MARGIN = 4; // m: the extreme house must beat the runner-up by this much

// ============================================================================ geometry helpers
export function villageFrame(houses, center, radius) {
  let cx = 0, cz = 0;
  if (center) { cx = center.x; cz = center.z; }
  else if (houses.length) {
    for (const h of houses) { cx += h.pos.x; cz += h.pos.z; }
    cx /= houses.length; cz /= houses.length;
  }
  let r = radius || 0;
  if (!r) for (const h of houses) r = Math.max(r, Math.hypot(h.pos.x - cx, h.pos.z - cz));
  return { x: cx, z: cz, r: Math.max(r, 1) };
}

/** 8-way sector of a house relative to the village center, or 'center' when close to it. */
export function sectorOf(pos, frame) {
  const dx = pos.x - frame.x, dz = pos.z - frame.z;
  const d = Math.hypot(dx, dz);
  if (d < frame.r * 0.28) return 'center';
  // angle from north, clockwise (east = 90°)
  const ang = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
  const keys = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return keys[Math.round(ang / 45) % 8];
}

/** Direction word from one point to another (8-way), for "여기서 보면 동쪽이야" hints. */
export function directionWord(from, to) {
  const ang = (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180 / Math.PI + 360) % 360;
  const keys = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return SECTOR[keys[Math.round(ang / 45) % 8]];
}

// ============================================================================ predicates
function tagValue(house, key, frame) {
  const t = house.tags || {};
  switch (key) {
    case 'roof': return t.roof ?? null;
    case 'door': return t.door ?? null;
    case 'smoke': return t.smoke == null ? null : !!t.smoke;
    case 'light': return t.light ?? null;
    case 'yard': return t.yard ?? null;
    case 'floors': return t.floors ?? null;
    case 'sector': return sectorOf(house.pos, frame);
    default: return null;
  }
}

/** Does a house satisfy one (non-superlative) predicate? */
function satisfies(house, p, frame) {
  if (p.key === 'landmark') {
    const t = house.tags || {};
    if (t.landmark !== p.value.landmark) return false;
    // "풍차 옆" (no order) reads as any house beside any windmill
    return p.value.order == null || t.landmarkOrder === p.value.order;
  }
  return tagValue(house, p.key, frame) === p.value;
}

function extremeOf(cands, dir) {
  const [ux, uz] = DIRS[dir];
  let best = null, bestV = -Infinity, second = -Infinity;
  for (const h of cands) {
    const v = h.pos.x * ux + h.pos.z * uz;
    if (v > bestV) { second = bestV; bestV = v; best = h; } else if (v > second) second = v;
  }
  return { best, margin: bestV - second };
}

/**
 * Houses in `houses` matching the predicate list (superlative applied last over the survivors).
 * Exported for verification and tests.
 */
export function matchClue(preds, houses, frame) {
  let cands = houses.filter((h) => preds.every((p) => p.key === 'super' || satisfies(h, p, frame)));
  const sup = preds.find((p) => p.key === 'super');
  if (sup && cands.length > 1) {
    const { best, margin } = extremeOf(cands, sup.value);
    cands = best && margin >= SUPER_MARGIN - 1e-6 ? [best] : cands;
  }
  return cands;
}

// ============================================================================ greedy clue builder
/**
 * Build a unique clue for `target` among `houses` (all houses of the same village, target included).
 * opts: { center, radius, rng, prefer:[keys], only:[keys], landmark:true, maxTags:4, patterns:false }
 * Returns { text, preds, keys, ok }
 */
export function buildClue(target, houses, opts = {}) {
  const frame = villageFrame(houses, opts.center, opts.radius);
  const attempt = (maxTags, pool, useLandmark) => {
    const preds = [];
    let cands = houses.slice();
    const t = target.tags || {};
    if (useLandmark && t.landmark && LANDMARK[t.landmark]) {
      const p = { key: 'landmark', value: { landmark: t.landmark, order: t.landmarkOrder || null } };
      preds.push(p);
      cands = cands.filter((h) => satisfies(h, p, frame));
    }
    const used = new Set();
    let added = 0;
    while (cands.length > 1 && added < maxTags) {
      let best = null, bestN = Infinity, bestTie = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const key = pool[i];
        if (used.has(key)) continue;
        const value = tagValue(target, key, frame);
        if (value == null) continue;
        let n = 0;
        for (const h of cands) if (tagValue(h, key, frame) === value) n++;
        if (n >= cands.length) continue; // no reduction
        const preferIdx = opts.prefer ? opts.prefer.indexOf(key) : -1;
        // fewer survivors wins; preferred keys win ties; then rng / pool order
        const tie = (preferIdx >= 0 ? -100 + preferIdx : 0) + (opts.rng ? opts.rng() * 0.5 : i * 0.01);
        if (n < bestN || (n === bestN && tie < bestTie)) { best = { key, value }; bestN = n; bestTie = tie; }
      }
      if (!best) break;
      used.add(best.key);
      preds.push(best);
      cands = cands.filter((h) => tagValue(h, best.key, frame) === best.value);
      added++;
    }
    if (cands.length > 1) {
      // superlative: "그중 가장 북쪽 집"
      let pick = null, pickMargin = 0;
      for (const dir of Object.keys(DIRS)) {
        const { best, margin } = extremeOf(cands, dir);
        if (best === target && margin >= SUPER_MARGIN && margin > pickMargin) { pick = dir; pickMargin = margin; }
      }
      if (pick) preds.push({ key: 'super', value: pick });
    }
    const res = matchClue(preds, houses, frame);
    return { preds, ok: res.length === 1 && res[0] === target };
  };

  const basePool = opts.only ? POOL_KEYS.filter((k) => opts.only.includes(k)) : POOL_KEYS;
  const maxTags = opts.maxTags ?? 4;
  const useLm = opts.landmark !== false;
  const tries = [
    [maxTags, basePool, useLm],
    [Math.max(maxTags, 6), POOL_KEYS, useLm],
    [POOL_KEYS.length, POOL_KEYS, !useLm],
    [POOL_KEYS.length, POOL_KEYS, true],
  ];
  let r = null;
  for (const [m, pool, lm] of tries) {
    r = attempt(m, pool, lm);
    if (r.ok) break;
  }
  const text = clueText(target, r.preds, houses, { patterns: opts.patterns, frame });
  return { text, preds: r.preds, keys: r.preds.map((p) => p.key), ok: r.ok };
}

// ============================================================================ clue sentence
function landmarkPhrase(p, houses) {
  const name = LANDMARK[p.value.landmark] || p.value.landmark;
  if (p.value.order == null) return `${name} 옆`;
  const orders = new Set();
  for (const h of houses) if (h.tags && h.tags.landmark === p.value.landmark && h.tags.landmarkOrder) orders.add(h.tags.landmarkOrder);
  const n = orders.has('middle') ? Math.max(3, orders.size) : Math.max(2, orders.size);
  return `${name} ${COUNT[n] || n + '개'} 중 ${ORDER[p.value.order] || p.value.order} 옆`;
}

function roofWords(v, patterns) {
  const r = ROOF[v];
  if (!r) return `${v} 지붕`;
  return patterns ? `${r.adj}(${r.pattern}) 지붕` : `${r.adj} 지붕`;
}

/** Turn predicates into the Korean address line. */
export function clueText(target, preds, houses, opts = {}) {
  const villageName = target.villageName || '';
  const head = [villageName];
  const sector = preds.find((p) => p.key === 'sector');
  if (sector) head[0] = `${villageName} ${sector.value === 'center' ? '한가운데' : SECTOR[sector.value]}`.trim();
  const parts = [head[0]];
  const lm = preds.find((p) => p.key === 'landmark');
  if (lm) parts.push(landmarkPhrase(lm, houses));

  // description fragments
  const frags = [];
  const roof = preds.find((p) => p.key === 'roof');
  const door = preds.find((p) => p.key === 'door');
  if (roof && door) {
    const d = DOOR[door.value]?.adj || door.value;
    frags.push({ conn: `${roofWords(roof.value, opts.patterns)}에 ${d} 문,`, attr: `${roofWords(roof.value, opts.patterns)}에 ${d} 문이 달린` });
  } else if (roof) {
    frags.push({ conn: `${roofWords(roof.value, opts.patterns)}에`, attr: `${roofWords(roof.value, opts.patterns)}을 얹은` });
  } else if (door) {
    const d = DOOR[door.value]?.adj || door.value;
    frags.push({ conn: `${d} 문에`, attr: `${d} 문이 달린` });
  }
  for (const key of ['smoke', 'light', 'yard']) {
    const p = preds.find((q) => q.key === key);
    if (p) { const c = CLAUSE[key][String(p.value)]; if (c) frags.push(c); }
  }
  const floors = preds.find((p) => p.key === 'floors');
  const houseWord = floors ? (floors.value === 2 ? '2층집' : '단층집') : '집';
  let desc = '';
  if (frags.length) {
    desc = frags.map((f, i) => (i === frags.length - 1 ? f.attr : f.conn)).join(' ') + ' ' + houseWord;
  } else if (floors) {
    desc = houseWord;
  }
  const sup = preds.find((p) => p.key === 'super');
  if (sup) {
    if (desc) desc = `${desc} 가운데 ${SUPER[sup.value]} 집`;
    else desc = lm ? `그중 ${SUPER[sup.value]} 집` : `${SUPER[sup.value]} 집`;
  }
  if (desc) parts.push(desc);
  else if (lm) parts[parts.length - 1] += ' 집';
  else if (!sector) parts.push('하나뿐인 집');
  else parts[0] += ' 집';
  const who = target.resident ? `${target.resident} 씨께` : '';
  if (who) parts.push(who);
  return parts.join(', ');
}

// ============================================================================ extra clue (wrong house)
const EXTRA = {
  roof: (v) => `그 집 지붕은 ${ROOF[v]?.noun || v}이야.`,
  door: (v) => `그 집 문은 ${DOOR[v]?.noun || v}이야.`,
  smoke: (v) => (v ? '그 집 굴뚝에선 늘 연기가 피어올라.' : '그 집 굴뚝은 늘 조용해.'),
  light: (v) => ({ evening: '그 집은 저녁에만 창에 불이 켜져.', allnight: '그 집은 밤새 창에 불이 켜져 있어.', off: '그 집 창은 늘 깜깜해.' }[v] || ''),
  yard: (v) => ({ cat: '그 집 마당엔 고양이가 살아.', coop: '그 집 마당엔 닭장이 있어.', pots: '그 집 마당엔 화분이 잔뜩 있어.', laundry: '그 집 마당엔 빨랫줄이 걸려 있어.', none: '그 집 마당은 텅 비어 있어.' }[v] || ''),
  floors: (v) => (v === 2 ? '그 집은 2층이야.' : '그 집은 낮은 단층집이야.'),
  sector: (v) => (v === 'center' ? '그 집은 마을 한가운데쯤 있어.' : `그 집은 마을 ${SECTOR[v]}에 있어.`),
  landmark: (v, t) => `그 집은 ${LANDMARK[v] || v}${t.landmarkOrder ? `(${ORDER[t.landmarkOrder]})` : ''} 바로 옆이야.`,
};

/**
 * One more hint about `target` that was not in the clue yet.
 * used: tag keys already told. other: the wrong house (prefers a tag that tells them apart).
 * Returns { key, text }.
 */
export function extraClueFor(target, used = [], other = null, frame = null) {
  const fr = frame || { x: target.pos.x, z: target.pos.z, r: 1 };
  const keys = ['yard', 'roof', 'door', 'light', 'smoke', 'floors', 'landmark', 'sector'];
  const usedSet = new Set(used);
  const valueOf = (h, k) => (k === 'landmark' ? (h.tags || {}).landmark ?? null : tagValue(h, k, fr));
  const options = keys.filter((k) => !usedSet.has(k) && valueOf(target, k) != null && !(k === 'sector' && !frame));
  let pick = null;
  if (other) pick = options.find((k) => valueOf(other, k) !== valueOf(target, k));
  if (!pick) pick = options[0];
  if (pick) {
    const v = valueOf(target, pick);
    const text = EXTRA[pick](v, target.tags || {});
    if (text) return { key: pick, text };
  }
  if (other) return { key: 'dir', text: `여기서 보면 ${directionWord(other.pos, target.pos)} 어딘가야.` };
  return { key: 'name', text: `${target.resident || '그 사람'} 씨 집은 이 마을 어딘가에 있어.` };
}

// ============================================================================ letters (GDD 7.2)
// ============================================================================ keepsake notes (낙과 유품 쪽지)
export const PERSONALITIES = ['경계', '침묵', '퉁명', '지침'];

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function personalityOf(id) { return PERSONALITIES[hashStr(String(id || '')) % PERSONALITIES.length]; }

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];

// Notes that come with a keepsake: who wrote them is gone; the words stay.
const OPEN = {
  경계: ['{to}에게. 이걸 누가 주울지 모르겠어.', '{to}, 혹시 이거 받으면.'],
  침묵: ['{to}.', '{to}에게. 길게 못 써.'],
  퉁명: ['{to}, 나야. 아직은.', '{to}. 답장은 안 해도 돼.'],
  지침: ['{to}에게. 손이 떨려서 글씨가 이래.', '{to}, 오늘은 좀 오래 걸었어.'],
};
const CLOSE = {
  경계: ['상태창은 믿지 마.', '흰 등에선 자지 마.'],
  침묵: ['그럼.', '…'],
  퉁명: ['밥은 챙겨 먹어.', '울지 말고.'],
  지침: ['조금만 쉬었다 갈게.', '먼저 가 있어.'],
};
const TEMPLATES = {
  안부: {
    title: ['{to}에게 남긴 쪽지', '부치지 못한 안부'],
    core: ['여긴 하늘이 늘 잿빛이야. 그래도 저녁엔 조금 붉어.', '오늘 원주민 아이가 나한테 소금을 한 줌 줬어.', '{flower} 비슷한 꽃을 봤는데 색이 없었어.'],
  },
  감사: {
    title: ['고마웠다는 말', '{to}, 고마워'],
    core: ['그날 나눠 준 {food} 덕분에 하루를 더 버텼어.', '내 이름 불러 준 거, 그게 제일 오래 남아.', '같이 떨어진 게 너라서 다행이었어.'],
  },
  초대: {
    title: ['돌아가면 하자던 약속', '{to}, 기억나'],
    core: ['돌아가면 {food} 먹으러 가자고 했잖아.', '2호선 끝까지 한 번 가 보자고 했지.', '네 생일엔 내가 케이크 산다고 했어.'],
  },
  주문품: {
    title: ['{item}', '맡겨 둔 {item}'],
    core: ['{item:을/를} 너한테 맡길게.', '이 {item}, 원래 주인한테 돌려줘.', '{item:이/가} 아직 따뜻하면 좋겠다.'],
  },
  사과: {
    title: ['미안하다는 말', '{to}에게, 미안해'],
    core: ['숙성했어. 네 이름을 기억하던 걸 팔았어.', '그때 손을 놓은 거, 일부러 그런 거 아니야.', '먼저 1위가 돼서 미안해.'],
  },
};
const FLOWERS = ['민들레', '들국화', '개나리', '코스모스'];
const FOODS = ['라면', '김밥', '떡볶이', '순댓국', '삼각김밥'];
const CARGO_ITEMS = {
  letter: null,
  ceramic: ['깨진 휴대폰', '안경', '손목시계', '유리 묵주'],
  heavy: ['공구 가방', '전공 서적', '택배 상자', '노트북'],
  icecream: ['식은 보온병', '빈 도시락'],
  chick: ['낡은 인형'],
  balloon: ['생일 초 한 묶음'],
  papers: ['사원증', '수험표', '진료 기록', '월세 계약서'],
  soup: ['식은 국 한 통'],
};
const CARGO_LINE = {
  ceramic: '금이 갔어. 더 깨지지 않게.',
  heavy: '무거워. 미안해.',
  icecream: '안은 비었어. 그래도 버리지 마.',
  chick: '동생 거야.',
  balloon: '불은 붙이지 마. 아직.',
  papers: '젖으면 이름이 번져.',
  soup: '데우지 않아도 돼.',
};

/** True when the last Hangul syllable has a final consonant (받침). */
export function hasBatchim(word) {
  const s = String(word || '').trim();
  const c = s.charCodeAt(s.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 !== 0;
  return /[0-9LMNRlmnr]$/.test(s);
}
/** Attach a particle pair like '을/를', '이에요/예요' to a word. */
export function josa(word, pair) {
  const [withB, withoutB] = pair.split('/');
  return word + (hasBatchim(word) ? withB : withoutB);
}
function fill(s, map) {
  return s.replace(/\{(\w+)(?::([^}]+))?\}/g, (_, k, pair) => {
    const w = map[k] ?? '';
    return pair ? josa(w, pair) : w;
  });
}

/**
 * Compose a 2–4 sentence keepsake note (≤180 chars).
 * ctx: { rng, cargo, toName, fromName, fromId }
 * Returns { title, body, template, itemName, personality }
 */
export function composeLetter(ctx) {
  const rng = ctx.rng || Math.random;
  const pers = personalityOf(ctx.fromId || ctx.fromName);
  const cargo = ctx.cargo || 'letter';
  const itemName = CARGO_ITEMS[cargo] ? pick(rng, CARGO_ITEMS[cargo]) : null;
  const tKey = itemName ? '주문품' : pick(rng, ['안부', '감사', '초대', '사과']);
  const tpl = TEMPLATES[tKey];
  const map = { to: ctx.toName || '누구든', item: itemName || '', flower: pick(rng, FLOWERS), food: pick(rng, FOODS) };
  const sentences = [fill(pick(rng, OPEN[pers]), map), fill(pick(rng, tpl.core), map)];
  if (cargo !== 'letter' && CARGO_LINE[cargo]) sentences.push(CARGO_LINE[cargo]);
  sentences.push(pick(rng, CLOSE[pers]));
  while (sentences.join(' ').length > 180 && sentences.length > 2) sentences.splice(sentences.length - 2, 1);
  const title = fill(pick(rng, tpl.title), map);
  return { title, body: sentences.join(' '), template: tKey, itemName, personality: pers };
}

// ============================================================================ hand-over lines
export const WRONG_HOUSE_OPEN = [
  '…우리 건 아니야.',
  '모르는 물건이야. 가져가.',
  '이건 여기 사람 거 아니야. 그래도 짐작 가는 데는 있어.',
  '이 이름은 우리 집에 없어. 잠깐, 들은 적은 있다.',
];
export const NOT_THIS_VILLAGE = [
  '이 마을 사람 물건이 아니야. 적힌 곳을 다시 봐.',
  '여기선 이런 걸 안 써. 낙과 물건이면 빙막 쪽이겠지.',
];

export const RECEIVE_LINES = {
  letter: ['…이 글씨. 맞아.', '받을게. 고마워. 읽는 건 나중에 할게.', '살아 있을 때 쓴 거구나.'],
  ceramic: ['더 깨지지 않았네.', '금 간 데로 빛이 들어와. 괜찮아.'],
  broken: ['…조각이라도 돌아왔으면 됐어.', '부서져도 그 사람 거야.'],
  heavy: ['이걸 들고 왔어. 그 길을.', '무거웠지. 고마워.'],
  icecream: ['비어 있어도 이건 그 사람 손때야.', '아직 냄새가 남아 있어.'],
  melted: ['…다 식었네. 괜찮아.', '식어도 버리지 않을게.'],
  chick: ['동생 거였어. 동생은 없어.', '…이거, 내가 갖고 있을게.'],
  cold: ['차갑다. 손을 좀 녹이고 가.', '추운 데서 왔구나.'],
  balloon: ['생일이었어. 그날이.', '불은 안 붙일게. 아직.'],
  popped: ['괜찮아. 남은 게 있으니까.', '…그래도 왔네.'],
  papers: ['이름이 번지지 않았어.', '이 이름, 오래 기억할게.'],
  wet: ['젖었어도 읽을 수 있어.', '번진 글씨도 그 사람 글씨야.'],
  soup: ['식었어. 그래도 먹을게.', '…같이 먹었으면 좋았을 텐데.'],
  cooled: ['식었어도 돼.', '데우지 않을게. 이대로가 좋아.'],
};

/** Guide hints by village (잿불 nose, narrated). Keys cover old and new village names. */
const MOOD_BASE = {
  binul: ['(잿불이 들판 쪽으로 코를 든다. 너무 달콤한 냄새가 난다.)', '(잿불이 빈울 쪽을 보고 낮게 운다.)'],
  yeommak: ['(잿불이 바닷바람 쪽으로 코를 든다.)', '(소금 냄새를 따라 잿불이 앞장선다.)'],
  soeul: ['(잿불이 녹 냄새 쪽으로 고개를 돌린다.)', '(협곡의 쇠 냄새. 잿불이 그쪽으로 걷는다.)'],
  iki: ['(젖은 이끼 냄새. 잿불이 숲 쪽을 본다.)', '(잿불이 축축한 바람에 코를 댄다.)'],
  bingmak: ['(잿불이 차가운 바람을 향해 귀를 세운다.)', '(재눈 냄새. 잿불이 고원 쪽으로 걷는다.)'],
};
export const TORI_MOOD = {
  ...MOOD_BASE,
  sallang: MOOD_BASE.binul, mulbi: MOOD_BASE.yeommak, guriul: MOOD_BASE.soeul, mossnest: MOOD_BASE.iki, gimseorim: MOOD_BASE.bingmak,
};
export const TORI_SAME_VILLAGE = ['(잿불이 마을 안에서 걸음을 늦춘다. 가까이 왔다.)', '(잿불이 코를 땅에 붙인다. 이 마을 어딘가다.)'];
export const TORI_WAIT = ['(잿불이 당신을 올려다본다. {s}초쯤 기다리면 다시 냄새를 맡을 것 같다.)', '(잿불이 앉는다. {s}초 뒤에 다시 일어날 것이다.)'];
export const TORI_DIR = ['(잿불이 나침반이 가리키는 쪽으로 걷는다.)', '(잿불이 그쪽으로 코를 든다.)'];
export const TORI_SPOT = ['(잿불이 저 집 앞에 앉아 꼬리를 한 번 흔든다.)', '(잿불이 문 앞의 흙을 긁는다. 저기다.)'];

// ============================================================================ side quests S01–S06 (GDD 20): keepsakes of the fallen
// at: where the keepsake lies. to: recipient spawned by the quest, or {npc} a main NPC (fallback when that one is gone).
export const RELICS = [
  {
    id: 'S01', title: '서울시청 별관', item: '사원증',
    at: { x: -318, z: 362 }, chapter: 3,
    to: { id: 'r_taegyeong', name: '문태경', kind: 'fallen', x: -128, z: -652, acc: ['coat', 'badge'] },
    found: ['목줄이 끊어진 사원증이다. 서울시청 별관, 시설관리과.', '사진 속 남자는 넥타이를 반듯하게 매고 있다.'],
    clue: '빙막에 아직 넥타이를 매는 사람이 있다고 했다.',
    receive: ['…제 겁니다. 별관 3층, 보일러실 옆 사무실.', '이 사진 찍던 날 머리를 잘랐어요. 아내가 잘랐죠.', '이걸 다시 걸면, 아직 출근하는 사람 같겠네요.'],
    regain: true, salt: 20,
  },
  {
    id: 'S02', title: '수험표', item: '2027학년도 수험표',
    at: { x: 452, z: 652 }, chapter: 4,
    to: { id: 'r_haeun', name: '서하은', kind: 'fallen', x: -102, z: -628, acc: ['padding'] },
    found: ['소금에 절은 수험표다. 사진 칸의 얼굴이 반쯤 지워져 있다.', '뒷면에 연필로 "누나 나 붙으면 치킨"이라고 적혀 있다.'],
    clue: '빙막의 서하은이 동생을 찾고 있다고 했다.',
    receive: ['…민재 거예요. 같은 칸에 타고 있었어요.', '치킨, 사 줄 수 있었는데.', '찾아 줘서 고마워요. 이제 그만 찾을게요.'],
    regain: true, salt: 20,
  },
  {
    id: 'S03', title: '보내지 못한 문자', item: '깨진 휴대폰',
    at: { x: -262, z: 372 }, chapter: 3,
    to: { npc: 'iryeong' },
    found: ['화면이 거미줄처럼 갈라진 휴대폰이다. 전원이 아직 남아 있다.', '전송되지 않은 문자 한 줄. "엄마 나 오늘 좀 늦어 먼저"'],
    clue: '이끼사원의 이령은 죽은 이들의 이름을 물에 적어 둔다고 했다.',
    receive: ['먼저, 다음 말이 없구나.', '물에 적어 두겠다. 이 말은 끝까지 지워지지 않도록.', '당신도 하나 적겠는가. …아니, 아직은 두어라.'],
    regain: true, salt: 15,
  },
  {
    id: 'S04', title: '이어폰 한 짝', item: '흰 이어폰 한 짝',
    at: { x: 655, z: 690 }, chapter: 4,
    to: { npc: 'yunchae', fallback: { id: 'r_subin', name: '배수빈', kind: 'fallen', x: -134, z: -630, acc: ['uniform'] } },
    found: ['염막 아이 하나가 주워 들고 있던 이어폰이다. 아이는 그걸 내밀고 도망갔다.', '한쪽뿐이다. 다른 한쪽은 누군가의 귀에 있을 것이다.'],
    clue: '등불을 든 낙과가 한쪽 이어폰만 끼고 다녔다.',
    receive: ['…제 거예요. 왼쪽.', '이제 양쪽에서 같은 노래가 나와요. 배터리는 없는데.', '고마워요. 진짜로, 오랜만에 고마워요.'],
    regain: true, salt: 10,
  },
  {
    id: 'S05', title: '녹슨 이름패', item: '광부의 이름패',
    at: { x: 690, z: -170 }, chapter: 5,
    to: { id: 'r_gaeul', name: '가을', kind: 'native', x: 508, z: -232, acc: ['hood', 'shawl'] },
    found: ['갱도 바닥에 녹슨 쇠패가 박혀 있다. 원주민 글자로 이름 하나.', '쇠말이 새긴 글씨다. 획이 깊다.'],
    clue: '쇠울음 광장 끝 집에 남편을 갱도에 잃은 사람이 산다.',
    receive: ['…돌쇠. 그 사람 이름이야.', '낙과가 이걸 들고 올 줄은 몰랐다.', '소금 받아 가. 빚은 안 지는 집이야.'],
    regain: false, salt: 60, trust: { soeul: 1 },
  },
  {
    id: 'S06', title: '먼저 떨어진 사람의 일기', item: '일기장 한 장',
    at: { x: -60, z: -490 }, chapter: 8,
    to: { npc: 'seolah' },
    found: ['얼어붙은 낙과의 숲. 조각상 하나가 종이 한 장을 쥐고 있다.', '"숙성 12. 엄마 목소리를 팔았다. 오늘은 아무 소리도 안 난다."'],
    clue: '빙막의 한설아가 먼저 온 사람들의 기록을 모은다.',
    receive: ['…은정 언니 글씨야. 첫 겨울에 같이 있었어.', '목소리 판 다음 날부터 말을 안 했어. 그리고 얼었어.', '이거 벽에 붙여 둘게. 새로 오는 애들 보라고.'],
    regain: false, salt: 80,
  },
];

// ============================================================================ bill (회귀세 고지서, GDD 16.2) — shown via dialog.letter({scroll, timer})
export const BILL = {
  title: '[고지] 되감김 정산 고지서',
  from: '마름 정산과',
  body: [
    '[고지] 되감김 정산 대상입니다.',
    '납부 항목을 선택하십시오.',
    '',
    '(가) 기억 1조각',
    '(나) 원주민 신뢰 1단계 (마을 지정)',
    '(다) 최대 체력 6',
    '',
    '납부는 1회로 완료됩니다.',
    '이의 신청은 접수하지 않습니다.',
  ].join('\n'),
  fine: '부속 조항: 30초 내 미선택 시 귀하가 가장 아끼는 항목(즐겨찾기 지정 기억)이 징수됩니다.',
  options: ['기억 1조각', '원주민 신뢰 1단계', '최대 체력 6'],
};

// ============================================================================ terms scroll (M10 약관, GDD 17 5화)
export const TERMS = {
  title: '쇠울음 정식 의뢰서 · 약관',
  from: '마름 수확 관리',
  body: [
    '본 의뢰는 마름 수확 관리 규정에 따라 발행됩니다.',
    '',
    '제1조 (목적) 의뢰 수행자는 과심석 채굴 구역의 위협 개체를 선별한다.',
    '제2조 (보상) 보상은 진액 및 수확 실적으로 지급한다.',
    '제3조 (책임) 갱도 붕괴로 인한 손실은 수행자가 부담한다.',
    '제4조 (기록) 수행 과정의 모든 동작은 장부에 기록된다.',
    '제5조 (원주민) 원주민과의 접촉은 수행 평가에 반영되지 않는다.',
    '제6조 (관측) 수행자는 관측에 동의한 것으로 본다.',
    '',
    '부속 조항',
    '1. 의뢰서는 반환되지 않는다.',
    '2. 수행자의 이름은 장부의 표기를 따른다.',
    '3. 수행자의 숙성 단계는 공개될 수 있다.',
    '4. 갱도 승강기의 사용료는 면제된다.',
    '5. 의뢰 기간 중 사망은 되감김으로 처리한다.',
    '6. 되감김 비용은 별도 고지한다.',
    '7. 보상 수령 시 동행자 1인의 소유권이 이전된다.',
    '',
    '이 정보는 정확합니다.',
  ].join('\n'),
};

// ============================================================================ story letters
export const STORY_LETTERS = {
  // Ending 불씨 (GDD 19): not a system notice, a handwritten letter.
  ember: {
    to: '{player}에게',
    from: '하솔',
    body: '상태창이 닫혔어. 이제 아무도 우리를 세지 않아.\n엄마가 소금국을 두 그릇 펐다. 하나는 내 거, 하나는 네 거래.\n네 이름이 몇 글자 남았는지 나는 몰라. 그래도 나는 다 기억해. 내가 대신 들고 있을게.\n풀이 씨를 맺었어. 이번 색은 거둬 가는 색이 아니야.\n…고마워. 우리, 끝냈어.',
  },
  // Ending 반환: a dream that reaches Hasol.
  returned: {
    to: '모래에게',
    from: '오빠',
    body: '꿈을 꿨어. 처음 보는 도시였어. 비가 오고, 누가 밥은 먹었냐고 물었어.\n그 사람은 이제 없어. 대신 그 사람이 남긴 걸 내가 꿨어.\n오늘 저녁엔 같이 그물 손질하자. 이번엔 내 손으로.',
  },
  // Ending 동거: Okbun sets the table for two.
  together: {
    to: '두 사람에게',
    from: '옥분',
    body: '밥 두 공기 펐다. 한 입으로 먹어도 두 사람 몫이다.\n하솔아, 그 사람 몫도 남기지 말고 먹어라.\n늙는 건 같이 하는 거다. 그거면 된다.',
  },
  // Demo end card (GDD 18.1)
  demo: {
    to: '',
    from: '',
    body: '제3화 끝\n\n당신은 이름 한 글자로 무엇을 샀습니까.\n이야기는 본편에서 이어집니다.',
  },
};

// Name-letter whispers (GDD 18.1)
export const RIPEN_WHISPER = {
  name: '…그건 팔지 마. 이름은 마지막까지 남겨 둬.',
  other: '…다음엔 이름은 팔지 마.',
  refuse: '…잘했어. 아직은 아무것도 팔지 마.',
};
