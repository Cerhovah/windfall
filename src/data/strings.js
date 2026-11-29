// 화면 낱말(docs/OPEN_WORLD.md "스토리 팩 경계"): 자유 탐험(state.mode 'open')에서는 이야기 속 이름 대신 누구나 아는 말을 쓴다.
//   숙성 → 레벨, 진액 → 경험치, 소금(화폐) → 은화.
// 칸 이름(state.ripen / essence / salt)과 이야기 모드의 글은 그대로다. 글을 만드는 쪽이 모드를 모를 때(전리품 알림, 위쪽 알림,
// 물건 이름·설명)는 화면에 내보내는 자리에서 plain(game, text)를 한 번 거친다.
//   WORDS(game)       → { level, xp, coin, flask } 낱말 묶음
//   openText(text)    → 이야기 낱말을 평범한 말로 바꾼 글(순수 함수)
//   plain(game, text) → 자유 탐험이면 openText(text), 아니면 그대로

const STORY_WORDS = { level: '숙성', xp: '진액', coin: '소금', flask: '소금물 병' };
const OPEN_WORDS = { level: '레벨', xp: '경험치', coin: '은화', flask: '소금물 병' };

export const isOpenState = (game) => game?.state?.mode === 'open';
export function WORDS(game) { return isOpenState(game) ? OPEN_WORDS : STORY_WORDS; }

// 순서가 중요하다: 긴 것, 조사가 붙은 것을 먼저 바꾼다(진액은 받침이 있고 경험치는 없다).
const RULES = [
  [/진액\(경험치\)/g, '경험치'],
  [/숙성\(레벨 업\)/g, '레벨 업'],
  [/진액이/g, '경험치가'], [/진액을/g, '경험치를'], [/진액은/g, '경험치는'], [/진액으로/g, '경험치로'], [/진액과/g, '경험치와'],
  [/진액/g, '경험치'],
  // 화폐로 쓰인 소금만: "소금 +12", "소금 40", "소금이 모자라다", "소금으로 거래". 소금물 병·소금국·소금무덤 해안 같은 이름은 건드리지 않는다.
  [/소금(?= ?[+\-−]?\d)/g, '은화'],
  [/소금이 모자라/g, '은화가 모자라'], [/소금으로 거래/g, '은화로 거래'], [/소금 부족/g, '은화 부족'],
  [/숙성 (\d+)단계/g, '레벨 $1'],
  [/숙성/g, '레벨'],
  [/낙과 자국/g, '떨어뜨린 경험치'],
  // 이야기 속 이름·설명(자유 탐험에서는 뜻이 없는 것들)
  [/낙하 당시 옷/g, '여행자의 옷'],
  [/터널 안의 냄새가 아직 배어 있다\. /g, '길에서 입던 그대로다. '],
  [/태운 기억 1칸을 되찾는다\. 이름 글자는 돌아오지 않는다\./g, '쥐면 경험치 +300.'],
  [/잔향 조각/g, '빛바랜 조각'],
  [/이미 거둬진 마을/g, '사람이 떠난 마을'],
  // 당도·반품은 이야기 모드의 규칙이다(자유 탐험에서는 당도가 0에 묶여 있고 물건은 은화로 산다)
  [/, 당도 [+−-]\d+\./g, '.'], [/ ?당도 [+−-]\d+\./g, ''], [/ ?반품 불가\./g, ''],
  [/작황표 상위권/g, '이름난 사냥꾼'], [/작황표 배지/g, '사냥꾼의 배지'],
];

/** 자유 탐험에서 '빛바랜 조각'(이야기 모드의 잔향 조각)을 쓰면 얻는 경험치. */
export const OPEN_SHARD_XP = 300;

export function openText(text) {
  if (typeof text !== 'string' || !text) return text;
  let s = text;
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s;
}
export function plain(game, text) { return isOpenState(game) ? openText(text) : text; }
