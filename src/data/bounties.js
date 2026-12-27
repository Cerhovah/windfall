// 마을 게시판 의뢰(docs/OPEN_WORLD_CONTENT.md). 순수 데이터와 순수 함수만 둔다(Node 검사 대상).
// 게시판마다 의뢰 3칸: 0 = 처치, 1 = 야영지 소탕 / 전망 지점 찾기, 2 = 숨은 우두머리(한 번) → 그 뒤로는 정예 처치와 들판의 사건을 번갈아.
// 장소 의뢰는 지금 레벨 + LEVEL_AHEAD까지를 먼저 고른다. 받지 않은 의뢰는 게시판을 볼 때 지금 사정에 맞춰 다시 정해진다(받은 의뢰는 그대로).
// 끝낸 의뢰는 쉼터에서 쉬면 새 의뢰로 바뀐다. 상태는 state.bounties (systems/bounties.js).
import { POIS, REGION_LEVEL } from './pois.js';

/**
 * 게시판: 마을마다 이미 서 있는 알림판(villages 시스템의 board)을 그대로 쓴다. 자리는 여기 두지 않는다.
 * regions = 이 게시판이 다루는 지역(앞의 것이 주 지역).
 */
export const BOARDS = [
  { village: 'binul', name: '빈울 게시판', regions: [0] },
  { village: 'yeommak', name: '염막 게시판', regions: [1] },
  { village: 'soeul', name: '쇠울음 게시판', regions: [2] },
  { village: 'iki', name: '이끼사원 게시판', regions: [3] },
  { village: 'bingmak', name: '빙막 게시판', regions: [4, 5] },
];
export const BOARD_BY_VILLAGE = Object.fromEntries(BOARDS.map((B) => [B.village, B]));
export const SLOTS = 3;

/**
 * 지역별 처치 의뢰 후보 [종류, 수]. 어느 것이나 8분 안에 끝난다(tools/balance.sim.mjs가 게시판에서부터 잰다).
 * 의뢰를 받은 동안에는 그 지역의 길목 무리가 찾는 종류로 바뀌고(systems/roadside.js) 가까운 길목에 표식이 선다.
 * 쭉정이 열 마리는 뒤쪽 지역에서 20분 넘게 걸려 뺐다(쭉정이가 드물다).
 */
export const KILL_POOL = {
  0: [['chaff', 8], ['unripe', 4], ['shell', 4]],
  1: [['crab', 6], ['unripe', 4], ['shell', 5]],
  2: [['mole', 4], ['shell', 6], ['hunter', 2]],
  3: [['pilgrim', 5], ['deer', 3], ['backwalker', 3]],
  4: [['wolf', 6], ['shell', 6], ['deer', 3]],
  5: [['shell', 3], ['pilgrim', 3], ['wolf', 4]],
};
export const ELITE_NEED = 2;
/** 장소 의뢰는 플레이어 레벨보다 이만큼 높은 곳까지를 먼저 고른다. */
export const LEVEL_AHEAD = 2;

/** 보상: 지역 권장 레벨 아래 값(L)에 비례. 진행 단계 보정은 지급할 때 곱한다. */
export function bountyReward(kind, region) {
  const L = REGION_LEVEL[region]?.[0] || 1;
  if (kind === 'boss') return { xp: 300 + 80 * L, coin: 80 + 10 * L, items: [['flaskShard', 1]] };
  if (kind === 'camp') return { xp: 120 + 40 * L, coin: 30 + 6 * L, items: [['coreStone', 1]] };
  if (kind === 'elite') return { xp: 140 + 40 * L, coin: 35 + 6 * L, items: [['whetstone', 1]] };
  if (kind === 'worldEvent') return { xp: 100 + 35 * L, coin: 30 + 5 * L, items: [['whetstone', 1]] };
  if (kind === 'vista') return { xp: 60 + 20 * L, coin: 15 + 3 * L };
  return { xp: 80 + 30 * L, coin: 20 + 5 * L, shard: true }; // kill: 그 적의 부적 조각 하나(있으면)
}

function pick(list, n) { return list.length ? list[((n % list.length) + list.length) % list.length] : null; }

/**
 * 게시판 한 칸의 새 의뢰를 만든다(같은 입력이면 같은 결과).
 * ctx: { cleared(id) → bool, discovered(id) → bool, armed(id) → bool, taken: [이미 다른 칸이 쓰는 대상 id…], hunted: ['지역:적' 이미 다른 처치 의뢰가 찾는 적…],
 *        level: 플레이어 레벨(없으면 레벨을 따지지 않는다), events: 들판의 사건이 벌어지는가 }
 * 반환: { id, village, slot, kind, region, enemy?, poi?, need, have: 0, state: 'open', reward }
 */
export function makeBounty(B, slot, seq, ctx = {}) {
  const region = pick(B.regions, seq + slot);
  const cleared = ctx.cleared || (() => false), discovered = ctx.discovered || (() => false), armed = ctx.armed || (() => true);
  const taken = new Set(ctx.taken || []);
  const top = typeof ctx.level === 'number' ? ctx.level + LEVEL_AHEAD : Infinity;
  const fits = (P) => (P.level || 1) <= top;
  const inRegion = (type) => POIS.filter((P) => P.type === type && B.regions.includes(P.region) && !taken.has(P.id));
  /** 레벨에 맞는 곳이 있으면 그 가운데서만 고른다 */
  const near = (list) => { const n = list.filter(fits); return n.length ? n : list; };
  const base = { id: `${B.village}:${slot}:${seq}`, village: B.village, slot, need: 1, have: 0, state: 'open' };
  const kill = () => {
    // 다른 칸이 이미 찾는 적은 건너뛴다: 한 게시판에 똑같은 의뢰가 둘 붙지 않게(다 쓰고 있으면 그대로)
    const pool = KILL_POOL[region] || KILL_POOL[0], hunted = ctx.hunted || [], n = seq + slot * 2;
    let k = pick(pool, n);
    for (let i = 0; i < pool.length; i++) if (!hunted.includes(`${region}:${pick(pool, n + i)[0]}`)) { k = pick(pool, n + i); break; }
    return { ...base, kind: 'kill', region, enemy: k[0], need: k[1], reward: bountyReward('kill', region) };
  };
  const place = (kind, P) => ({ ...base, kind, region: P.region, poi: P.id, reward: bountyReward(kind, P.region) });
  if (slot === 2) {
    const boss = near(inRegion('boss').filter((P) => !cleared(P.id)))[0];
    // 아직 버거운 우두머리는 뒤로 미루고, 이 지역이 이미 버거우면 정예도 마찬가지이므로 우두머리를 그대로 둔다
    if (boss && (fits(boss) || (REGION_LEVEL[region]?.[0] || 1) > top)) return place('boss', boss);
    if (ctx.events && seq % 2 === 0) return { ...base, kind: 'worldEvent', region, reward: bountyReward('worldEvent', region) };
    return { ...base, kind: 'elite', region, need: ELITE_NEED, reward: bountyReward('elite', region) };
  }
  if (slot === 1) {
    const vistas = near(inRegion('vista').filter((P) => !cleared(P.id) && !discovered(P.id)));
    const camps = near(inRegion('camp').filter((P) => armed(P.id)));
    const v = pick(vistas, seq >> 1), c = pick(camps, seq >> 1);
    let wantVista = seq % 2 === 1;
    if (v && c && fits(v) !== fits(c)) wantVista = fits(v); // 한쪽만 레벨에 맞으면 그쪽
    if (v && (wantVista || !c)) return place('vista', v);
    if (c) return place('camp', c);
  }
  return kill();
}
