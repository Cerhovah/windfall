// 수확 실적 24종 + 숨은 실적 1종과 칭호 (GDD 20, 5.4, 18.2).
// PURE data + pure helpers (no three / DOM) so tools/a11.check.mjs can load it from Node.
//
// id·이름·진실 문구는 마름 UI(systemUI, data/maleum.js)의 실적 표와 같은 값을 쓴다. 감지·상태(state.sys.achieve[id]:
// 'pending' | 'claimed' | 'refused')·보상은 collect.js 하나가 맡고, systemUI/screens는 이 표를 읽어 보여 주기만 한다.
//
// 실적 하나: { id, name, after, cond, title, desc }
//  - name : 마름이 붙인 이름
//  - after: 9화 소금 대야 이후(state.sys.stage >= 3) 다시 쓰인 이름 (GDD 18.2)
//  - cond : collect.js가 해석하는 조건 { ev, n?, id? }
//  - title: 수령 시 붙는 칭호 이름 (TITLES 키와 같은 실적 id로 보정치를 찾는다)
//  - desc : 실적 화면 설명 (마름 공문서체)

export const ACHIEVEMENTS = [
  { id: 'firstHarvest', name: '첫 수확', after: '귀하가 처음으로 다른 것을 죽인 날', desc: '위협 개체 1체 처리', title: '첫 수확자', cond: { ev: 'kill', n: 1 } },
  { id: 'sameKind', name: '동종 선별', after: '같은 열차를 탄 사람을 벤 날', desc: '낙과 1인 처리', title: '선별 보조', cond: { ev: 'killFallen', n: 1 } },
  { id: 'noDeath', name: '무상 생존', after: '한 번도 되감기지 않은 하루', desc: '사망 0회로 한 화 완료', title: '무상 생존자', cond: { ev: 'chapterClean' } },
  { id: 'inQuota', name: '정원 내', after: '세 명이 남지 못한 날', desc: '선별 통과', title: '정원 내 낙과', cond: { ev: 'inQuota' } },
  { id: 'rank1', name: '1위', after: '다음 수확 순번', desc: '작황표 1위 등극', title: '작황 1위', cond: { ev: 'rank', n: 1 } },
  { id: 'ripe', name: '완숙', after: '거의 다 익은 몸', desc: '당도 75 도달', title: '완숙', cond: { ev: 'sugar', n: 75 } },
  { id: 'peel', name: '껍질 벗기', after: '이름 한 글자를 판 날', desc: '이름 글자 1개 정산', title: '껍질 없는 자', cond: { ev: 'burnName', n: 1 } },
  { id: 'nameless', name: '무기명', after: '아무도 부르지 못하는 이름', desc: '이름 글자 전부 정산', title: '0417호', cond: { ev: 'burnNameAll' } },
  { id: 'parry10', name: '반사 신경', after: '몸이 먼저 기억한 것', desc: '튕겨내기 10회', title: '튕기는 손', cond: { ev: 'parry', n: 10 } },
  { id: 'broken', name: '균형 붕괴', after: '무너지는 것을 처음 본 날', desc: '위협 개체 붕괴 유도', title: '붕괴 유도자', cond: { ev: 'broken', n: 1 } },
  { id: 'execute', name: '정리 작업', after: '꺾인 목의 무게', desc: '마무리 일격 1회', title: '정리 담당', cond: { ev: 'execute', n: 1 } },
  { id: 'ripen5', name: '숙성 5단계', after: '다섯 번 껍질을 낸 날', desc: '숙성 5 도달', title: '중숙', cond: { ev: 'ripen', n: 5 } },
  { id: 'ripen10', name: '숙성 10단계', after: '열 번 껍질을 낸 날', desc: '숙성 10 도달', title: '만숙', cond: { ev: 'ripen', n: 10 } },
  { id: 'scale', name: '선별관 교체', after: '저울을 부순 날', desc: "대형 개체 '저울' 처리", title: '저울 너머', cond: { ev: 'boss', id: 'scale' } },
  { id: 'neulbom', name: '부유물 정리', after: '고래를 잠재운 날', desc: "대형 개체 '늘봄' 처리", title: '해안 정화 담당', cond: { ev: 'boss', id: 'neulbom' } },
  { id: 'minkyu', name: '경쟁 정리', after: '집에 가고 싶던 사람을 벤 날', desc: '작황 1위 처리', title: '정상', cond: { ev: 'boss', id: 'minkyu' } },
  { id: 'root', name: '근원 접근', after: '뿌리를 본 날', desc: '깊은목 B4 도달', title: '뿌리 앞', cond: { ev: 'root' } },
  { id: 'contract1', name: '잔해 계약', after: '죽은 신과 손을 잡은 날', desc: '첫 계약 등록', title: '계약자', cond: { ev: 'contract', n: 1 } },
  { id: 'shopper', name: '우수 고객', after: '살을 세 번 판 날', desc: '마름 상점 이용 3회', title: '우수 고객', cond: { ev: 'maleumShop', n: 3 } },
  { id: 'quota5', name: '성실 근무', after: '시키는 대로 다섯 번', desc: '필수 할당 5회 달성', title: '성실 근무자', cond: { ev: 'quota', n: 5 } },
  { id: 'sugar50', name: '당도 기준 충족', after: '단내가 나기 시작한 날', desc: '당도 50 도달', title: '단맛', cond: { ev: 'sugar', n: 50 } },
  { id: 'memory5', name: '정산 우수', after: '다섯 가지를 잊은 날', desc: '기억 5건 정산', title: '정산 우수', cond: { ev: 'burn', n: 5 } },
  { id: 'watch10', name: '관측 대상', after: '모두가 보고 있던 날', desc: '관측 수 10 도달', title: '관측 대상', cond: { ev: 'watch', n: 10 } },
  { id: 'rewind10', name: '재파종 10회', after: '열 번 다시 깨어난 아침', desc: '되감김 10회', title: '재파종', cond: { ev: 'deaths', n: 10 } },
];

/** 숨은 실적: 수령 거부 5회 (Steam 숨은 업적 [수령 거부]). 보상·당도 없음, 상태 'hidden'. */
export const HIDDEN_ACHIEVEMENT = {
  id: 'refuse5', name: '수령 거부', after: '수령 거부', desc: '기록되지 않음', title: null, cond: { ev: 'refusals', n: 5 },
};

export const ACHIEVEMENT_BY_ID = Object.fromEntries(ACHIEVEMENTS.concat([HIDDEN_ACHIEVEMENT]).map((a) => [a.id, a]));

/**
 * 칭호 보정치 (실적 id → 칭호). 한 번에 하나만 장착(state.sys.title = 칭호 이름).
 * bonus 키: str/dex/vit/sen/wil (정수), hpMax/staminaMax (정수), poise (정수), essenceMul (소수).
 */
export const TITLES = {
  firstHarvest: { name: '첫 수확자', bonus: { str: 1 }, desc: '근력 +1' },
  sameKind: { name: '선별 보조', bonus: { dex: 1 }, desc: '민첩 +1' },
  noDeath: { name: '무상 생존자', bonus: { vit: 1 }, desc: '지구 +1' },
  inQuota: { name: '정원 내 낙과', bonus: { hpMax: 5 }, desc: '최대 체력 +5' },
  rank1: { name: '작황 1위', bonus: { str: 1, dex: 1 }, desc: '근력 +1, 민첩 +1' },
  ripe: { name: '완숙', bonus: { hpMax: 10 }, desc: '최대 체력 +10' },
  peel: { name: '껍질 없는 자', bonus: { sen: 1 }, desc: '감응 +1' },
  nameless: { name: '0417호', bonus: { wil: 2 }, desc: '의지 +2' },
  parry10: { name: '튕기는 손', bonus: { poise: 2 }, desc: '강인도 +2' },
  broken: { name: '붕괴 유도자', bonus: { str: 1 }, desc: '근력 +1' },
  execute: { name: '정리 담당', bonus: { dex: 1 }, desc: '민첩 +1' },
  ripen5: { name: '중숙', bonus: { staminaMax: 4 }, desc: '기력 +4' },
  ripen10: { name: '만숙', bonus: { str: 2 }, desc: '근력 +2' },
  scale: { name: '저울 너머', bonus: { vit: 1 }, desc: '지구 +1' },
  neulbom: { name: '해안 정화 담당', bonus: { dex: 1 }, desc: '민첩 +1' },
  minkyu: { name: '정상', bonus: { hpMax: 8 }, desc: '최대 체력 +8' },
  root: { name: '뿌리 앞', bonus: { wil: 1 }, desc: '의지 +1' },
  contract1: { name: '계약자', bonus: { sen: 1 }, desc: '감응 +1' },
  shopper: { name: '우수 고객', bonus: { hpMax: 4 }, desc: '최대 체력 +4' },
  quota5: { name: '성실 근무자', bonus: { staminaMax: 5 }, desc: '기력 +5' },
  sugar50: { name: '단맛', bonus: { essenceMul: 0.03 }, desc: '획득 진액 +3%' },
  memory5: { name: '정산 우수', bonus: { wil: 1 }, desc: '의지 +1' },
  watch10: { name: '관측 대상', bonus: { sen: 1 }, desc: '감응 +1' },
  rewind10: { name: '재파종', bonus: { vit: 1 }, desc: '지구 +1' },
};
const TITLE_BY_NAME = Object.fromEntries(Object.entries(TITLES).map(([id, t]) => [t.name, { id, ...t }]));

/** 화면 표시용 이름. stage >= 3 이면 다시 쓰인 문구 (GDD 18.2). */
export function achieveLabel(a, stage = 1) {
  if (!a) return '';
  return stage >= 3 && a.after ? a.after : a.name;
}

/**
 * 조건 판정 (순수). counters: collect가 모은 누적값,
 * ctx: { sugar, ripen, clock, rank, deaths, watch, refusals, nameLeft, root, ch2 (2화 선별 통과), contracted (계약 칸 사용 중) }
 */
export function achieveMet(a, counters = {}, ctx = {}) {
  const c = a.cond || {};
  const n = c.n ?? 1;
  switch (c.ev) {
    case 'kill': return (counters.kill || 0) >= n;
    case 'killFallen': return (counters.killFallen || 0) >= n;
    case 'boss': return !!(counters.bosses && counters.bosses[c.id]);
    case 'inQuota': return !!ctx.ch2 || !!(counters.bosses && counters.bosses.scale);
    case 'root': return !!ctx.root || !!(counters.bosses && counters.bosses.root);
    case 'ripen': return (ctx.ripen || 1) >= n;
    case 'burnName': return (counters.burnName || 0) >= n;
    case 'burnNameAll': return (counters.burnName || 0) >= 1 && ctx.nameLeft === 0;
    case 'burn': return (counters.burn || 0) >= n;
    case 'sugar': return (ctx.sugar || 0) >= n;
    case 'parry': return (counters.parry || 0) >= n;
    case 'broken': return (counters.broken || 0) >= n;
    case 'execute': return (counters.execute || 0) >= n;
    case 'contract': return (counters.contract || 0) >= n || (n <= 1 && !!ctx.contracted);
    case 'maleumShop': return (counters.maleumShop || 0) >= n;
    case 'quota': return (counters.quota || 0) >= n;
    case 'watch': return (ctx.watch || 0) >= n;
    case 'deaths': return (ctx.deaths || 0) >= n;
    case 'chapterClean': return (counters.cleanChapters || 0) >= 1;
    case 'rank': return ctx.rank != null && ctx.rank > 0 && ctx.rank <= n;
    case 'refusals': return (ctx.refusals || 0) >= n;
    default: return false;
  }
}

/** Bonus of a title, looked up by achievement id or by title name (state.sys.title stores the name). */
export function titleBonus(key) {
  if (!key) return {};
  const t = TITLES[key] || TITLE_BY_NAME[key];
  return t ? { ...t.bonus } : {};
}
export function titleInfo(key) {
  if (!key) return null;
  if (TITLES[key]) return { id: key, ...TITLES[key] };
  return TITLE_BY_NAME[key] || null;
}
