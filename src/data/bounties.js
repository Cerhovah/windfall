// 마을 게시판 의뢰(docs/OPEN_WORLD_CONTENT.md). 순수 데이터와 순수 함수만 둔다(Node 검사 대상).
// 게시판마다 의뢰 3칸: 0 = 처치, 1 = 야영지 소탕 / 전망 지점 찾기, 2 = 숨은 우두머리(한 번) → 그 뒤로는 정예 처치.
// 끝낸 의뢰는 쉼터에서 쉬면 새 의뢰로 바뀐다. 상태는 state.bounties (systems/bounties.js).
import { POIS, REGION_LEVEL } from './pois.js';

/** 게시판 자리(마을 광장 가장자리). yaw = 판이 바라보는 쪽. regions = 이 게시판이 다루는 지역(앞의 것이 주 지역). */
export const BOARDS = [
  { village: 'binul', name: '빈울 게시판', x: -548, z: 606, yaw: 2.2, regions: [0] },
  { village: 'yeommak', name: '염막 게시판', x: 654, z: 696, yaw: -1.3, regions: [1] },
  { village: 'soeul', name: '쇠울음 게시판', x: 508, z: -190, yaw: 2.8, regions: [2] },
  { village: 'iki', name: '이끼사원 게시판', x: -510, z: -192, yaw: -2.3, regions: [3] },
  { village: 'bingmak', name: '빙막 게시판', x: -130, z: -632, yaw: 0.9, regions: [4, 5] },
];
export const BOARD_BY_VILLAGE = Object.fromEntries(BOARDS.map((B) => [B.village, B]));
export const SLOTS = 3;

/** 지역별 처치 의뢰 후보 [종류, 수] */
export const KILL_POOL = {
  0: [['chaff', 8], ['unripe', 4], ['shell', 4]],
  1: [['crab', 6], ['unripe', 4], ['shell', 5]],
  2: [['mole', 4], ['shell', 6], ['chaff', 10]],
  3: [['pilgrim', 5], ['deer', 3], ['chaff', 10]],
  4: [['wolf', 6], ['shell', 6], ['deer', 3]],
  5: [['shell', 6], ['pilgrim', 4], ['wolf', 5]],
};
export const ELITE_NEED = 2;

/** 보상: 지역 권장 레벨 아래 값(L)에 비례. 진행 단계 보정은 지급할 때 곱한다. */
export function bountyReward(kind, region) {
  const L = REGION_LEVEL[region]?.[0] || 1;
  if (kind === 'boss') return { xp: 300 + 80 * L, coin: 80 + 10 * L, items: [['flaskShard', 1]] };
  if (kind === 'camp') return { xp: 120 + 40 * L, coin: 30 + 6 * L, items: [['coreStone', 1]] };
  if (kind === 'elite') return { xp: 140 + 40 * L, coin: 35 + 6 * L, items: [['whetstone', 1]] };
  if (kind === 'vista') return { xp: 60 + 20 * L, coin: 15 + 3 * L };
  return { xp: 80 + 30 * L, coin: 20 + 5 * L, shard: true }; // kill: 그 적의 부적 조각 하나(있으면)
}

function pick(list, n) { return list.length ? list[((n % list.length) + list.length) % list.length] : null; }

/**
 * 게시판 한 칸의 새 의뢰를 만든다(같은 입력이면 같은 결과).
 * ctx: { cleared(id) → bool, discovered(id) → bool, armed(id) → bool, taken: [이미 다른 칸이 쓰는 대상 id…] }
 * 반환: { id, village, slot, kind, region, enemy?, poi?, need, have: 0, state: 'open', reward }
 */
export function makeBounty(B, slot, seq, ctx = {}) {
  const region = pick(B.regions, seq + slot);
  const cleared = ctx.cleared || (() => false), discovered = ctx.discovered || (() => false), armed = ctx.armed || (() => true);
  const taken = new Set(ctx.taken || []);
  const inRegion = (type) => POIS.filter((P) => P.type === type && B.regions.includes(P.region) && !taken.has(P.id));
  const base = { id: `${B.village}:${slot}:${seq}`, village: B.village, slot, need: 1, have: 0, state: 'open' };
  const kill = () => { const k = pick(KILL_POOL[region] || KILL_POOL[0], seq + slot * 2); return { ...base, kind: 'kill', region, enemy: k[0], need: k[1], reward: bountyReward('kill', region) }; };
  if (slot === 2) {
    const boss = inRegion('boss').find((P) => !cleared(P.id));
    if (boss) return { ...base, kind: 'boss', region: boss.region, poi: boss.id, reward: bountyReward('boss', boss.region) };
    return { ...base, kind: 'elite', region, need: ELITE_NEED, reward: bountyReward('elite', region) };
  }
  if (slot === 1) {
    const vistas = inRegion('vista').filter((P) => !cleared(P.id) && !discovered(P.id));
    const camps = inRegion('camp').filter((P) => armed(P.id));
    const wantVista = seq % 2 === 1;
    const v = pick(vistas, seq >> 1), c = pick(camps, seq >> 1);
    if (wantVista && v) return { ...base, kind: 'vista', region: v.region, poi: v.id, reward: bountyReward('vista', v.region) };
    if (c) return { ...base, kind: 'camp', region: c.region, poi: c.id, reward: bountyReward('camp', c.region) };
    if (v) return { ...base, kind: 'vista', region: v.region, poi: v.id, reward: bountyReward('vista', v.region) };
  }
  return kill();
}
