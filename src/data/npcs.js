// NPC data (GDD 15.2, 3.4, 16.1-6, 5.2): cast, village chatter, echo (잔향) lines, 눈알새 quips, pure text helpers.
// Pure module (no three / DOM) so it can be checked with Node: tools/story.test.mjs
// Tone: dark, restrained, human. No exclamation marks. Natives speak short and wary; 낙과 speak like tired city people.

// ------------------------------------------------------------------ Korean helpers
/** true when the last Hangul syllable of `word` has a final consonant (받침). */
export function hasBatchim(word) {
  const s = String(word || '').trim();
  if (!s) return false;
  const c = s.charCodeAt(s.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 !== 0;
  // digits read in Korean: 0영 1일 3삼 6육 7칠 8팔 have 받침
  if (c >= 48 && c <= 57) return '013678'.includes(s[s.length - 1]);
  return false;
}

/** Pick the particle that fits: josa('단추', '이', '가') → '단추가'. */
export function josa(word, withBatchim, withoutBatchim) {
  // ㄹ 받침은 '으로'가 아니라 '로'를 받는다 (서울로, 빈울 우물로).
  if (/^으로/.test(withBatchim) && /[ㄹ]$/.test(lastJong(word))) return `${word}${withoutBatchim}`;
  return `${word}${hasBatchim(word) ? withBatchim : withoutBatchim}`;
}
function lastJong(word) {
  const s = String(word || '').trim();
  const c = s.charCodeAt(s.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 === 8 ? 'ㄹ' : '';
  return /[178]$/.test(s) ? 'ㄹ' : ''; // 일, 칠, 팔
}

/**
 * Fill a template. Tokens: {key} plain, {key:A/B} → value + A after 받침, value + B otherwise.
 * e.g. "{player:아/야}" → "정온아" / "다온아"
 */
export function fillTemplate(tpl, vars = {}) {
  return String(tpl).replace(/\{(\w+)(?::([^/{}]*)\/([^{}]*))?\}/g, (m, key, a, b) => {
    const v = vars[key];
    if (v == null) return m;
    if (a === undefined) return String(v);
    return josa(String(v), a, b);
  });
}

/** Small deterministic string hash (FNV-1a 32-bit). */
export function hashStr(s) {
  let h = 0x811c9dc5;
  const str = String(s);
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Deterministic 0..1 from a string + salt. */
export function hash01(s, salt = 0) { return (hashStr(s + '#' + salt) % 100000) / 100000; }

// ------------------------------------------------------------------ palette (GDD 3.1: 15–30% saturation, ember only for natives/hope)
export const TAG = {
  native: '#9c5a34',   // dimmed ember: natives
  ember: '#ff7a2a',    // hope (used sparingly: 재희, 옥분 after trust)
  fallen: '#6f747c',   // 낙과: ash gray
  maleum: '#cfe3ff',   // 마름 청백
  hasol: '#d8c8b0',    // handwritten channel
  harvest: '#e6c9d8',  // harvested pastel (horror sign)
};

// ------------------------------------------------------------------ cast (GDD 15.2)
// kind: native | fallen | child | bird | voice | dog | shell
// home: GDD coordinate. homes: [{need, is?, x, z}] first match (from the end) wins — story moves people.
// show/hide: flag rules for visibility. lines: plain arrays or {need,is,not,gte,lines,only}.
// echoCap: main story NPCs stop at 2 (GDD 16.1-6). acc: silhouette parts for npcs.js.
export const MAIN_NPCS = {
  nunalsae: {
    id: 'nunalsae', name: '눈알새', kind: 'bird', color: '#e9e4d8', tag: TAG.maleum, pitch: 0, formant: 1, maleum: true,
    lines: [
      ['…', '(흰 판 사이의 눈이 당신을 따라 움직인다.)'],
      ['(눈알새가 고개를 기울인다. 깃털이 아니라 종이 스치는 소리가 난다.)'],
      ['[안내] 관측 중입니다.', '[안내] 신경 쓰지 마십시오.'],
      ['(가까이 가자, 눈알새가 한 걸음 물러나 다시 당신을 본다.)'],
      ['[안내] 귀하의 상태는 양호입니다.'],
      { need: 'q.M14', is: 'done', lines: ['(눈알새의 눈동자 테두리가 젖어 있다. 성소의 물기가 아직 마르지 않았다.)'] },
      { need: 'sys.stage3', lines: ['[수확] 보고 있다.', '[수확] 계속.'] },
    ],
  },
  hasol: {
    id: 'hasol', name: '하솔', kind: 'voice', color: '#d8c8b0', tag: TAG.hasol, pitch: 0, formant: 1, echoCap: 0,
    lines: [
      ['…'],
      ['…말 걸지 마. 내 입으로 하는 거잖아.'],
      ['…숨 쉬는 법은 내가 알아. 너는 걷기나 해.'],
      ['…모래한테 이상한 소리 하지 마.'],
      ['…배고프면 배고프다고 해. 그 몸, 원래 잘 굶어.'],
    ],
  },
  okbun: {
    id: 'okbun', name: '옥분', kind: 'native', color: '#6b5f54', tag: TAG.native, pitch: 168, formant: 0.92, echoCap: 0,
    home: { x: 642, z: 704 }, anchors: [['npcSpots', 'okbun']], acc: ['hood', 'shawl', 'mask'], wander: 1.2, region: 1,
    show: { need: 'q.M04' },
    lines: [
      ['물 들어오기 전에 들어와.', '소금바람 맞으면 잠이 안 와.'],
      ['네 아버지도 바다에서 안 돌아왔다.', '…아니, 하솔이 아버지 말이다.'],
      ['손 줘 봐. 차다.', '네 손이 원래 이렇게 차지는 않았어.'],
      ['우리 애는 국을 남기는 법이 없었어.', '너는 남기는구나.'],
      ['모래가 너를 무서워해.', '무서워하면서도 문 앞에 앉아 기다려.'],
      ['밤에 등잔 끄지 마라.', '그 불은 우리 집 거다.'],
      { need: 'mem.mom_voice', lines: ['밥은?', '…왜 그런 얼굴을 해. 밥 먹었냐고 물었잖아.'] },
      { need: 'q.M07', is: 'done', lines: ['잠수부들이 네 이야기를 하더라.', '죽은 사람을 바다에서 데려온 손이라고.'] },
      { gte: { '$trust.yeommak': 3 }, lines: ['상 차렸다. 오늘은 네 자리도 있어.'] },
      { need: 'q.M18', is: 'done', only: true, lines: ['아직 따뜻하구나.', '그거면 된다. 늦지 않았어.'] },
      { need: 'q.M18', is: 'done', only: true, lines: ['봉화 올리러 가는 거냐.', '…돌아와라. 둘 다.'] },
    ],
  },
  morae: {
    id: 'morae', name: '모래', kind: 'child', color: '#7a6b5c', tag: TAG.native, pitch: 300, formant: 1.2, echoCap: 0,
    home: { x: 648, z: 709 }, anchors: [['npcSpots', 'morae']], acc: ['hood'], wander: 2.2, region: 1,
    show: { need: 'q.M04' }, hide: { gte: { '$sugar': 50 } },
    lines: [
      ['…오빠 아니지.', '오빠는 내 이름을 그렇게 안 불러.'],
      ['조개껍데기 주웠어.', '줄까. …오빠였으면 줬을 거야.'],
      ['엄마가 울었어.', '아무 데서도 안 우는 사람인데.'],
      ['오빠 손은 원래 작살 냄새가 났어.', '지금은 쇠 냄새가 나.'],
      ['잿불은 오빠를 알아봐.', '그러니까 오빠 맞는 거지.'],
      { need: 'q.M18', is: 'done', lines: ['오빠 안에 누가 있어도 괜찮아.', '같이 밥 먹으면 돼.'] },
    ],
  },
  jaehee: {
    id: 'jaehee', name: '재희', kind: 'native', color: '#5a5048', tag: TAG.ember, pitch: 132, formant: 0.88, echoCap: 2,
    home: { x: 818, z: 762 }, anchors: [['npcSpots', 'jaehee'], ['lighthouse', 'door']], acc: ['hood', 'mask', 'pole', 'cloak'], wander: 0.5, region: 1,
    lines: [
      ['맥이 둘이다.', '하나는 빠르고, 하나는 숨어 있다.'],
      ['불은 거짓말을 못 한다.', '그래서 마름은 불을 싫어한다.'],
      ['소금 마흔 줌이면 한 번 씻어 주마.', '씻긴다고 없던 일이 되지는 않는다.'],
      ['죽은 신들은 원래 너희 같은 것들이었다.', '먼저 익어서, 먼저 거둬진 것들.'],
      ['흰 등에서 쉬지 마라.', '그 불빛은 따뜻한 척하는 장부다.'],
      ['손 내밀어.', '…맥이 하나 더 느려졌다. 하솔이 버티고 있다는 뜻이다.'],
      { need: 'q.M09', is: 'done', lines: ['해안에 색이 돌아왔다고들 하더구나.', '나는 그 색이 싫다. 너무 곱다.'] },
      { need: 'q.M17', is: 'done', lines: ['봉화를 봤다.', '저건 우리 불이었다. 오래간만에.'] },
    ],
    echo: {
      1: ['…너, 어제 갯벌에서 넘어졌지.', '아니, 어제가 아니었나. 언제였지.'],
      2: ['너는 {place}에서 쓰러졌다.', '숨이 세 번 끊겼다가 붙었다. 나는 봤다. 보지도 않았는데.'],
    },
  },
  soemal: {
    id: 'soemal', name: '쇠말', kind: 'native', color: '#4e4640', tag: TAG.native, pitch: 98, formant: 0.84, echoCap: 2,
    home: { x: 532, z: -213 }, anchors: [['npcSpots', 'soemal'], ['smithy', 'door']], acc: ['hood', 'apron', 'eyepatch'], wander: 0.4, region: 2,
    lines: [
      ['…'],
      ['쇠는 거짓말 안 한다.', '휘면 휜 거고, 부러지면 부러진 거다.'],
      ['그 쇠파이프. 하늘에서 떨어진 쇠지.', '…만지기 싫었다. 지금은 괜찮다.'],
      ['고철 넷, 진액 조금.', '그거면 날을 세워 준다.'],
      ['갱도엔 혼자 들어가지 마라.', '혼자 들어간 놈은 혼자 나오지 않는다.'],
      { need: 'q.M10', is: 'done', lines: ['끝까지 읽었냐.', '…읽었으면 됐다.'] },
      { need: 'flag.soemalEye', lines: ['눈이 하나 더 생기니 세상이 좁아 보인다.', '고맙다는 말은 못 한다. 할 줄을 몰라서.'] },
    ],
    echo: {
      1: ['…네 쇠파이프, 어제도 고쳐 줬던가.', '손이 기억한다. 머리는 모르는데.'],
      2: ['너는 {place}에서 죽었다.', '나는 그 소리를 들었다. 쇠가 땅에 떨어지는 소리.'],
    },
  },
  iryeong: {
    id: 'iryeong', name: '이령', kind: 'native', color: '#44504a', tag: TAG.native, pitch: 150, formant: 0.95, echoCap: 2,
    home: { x: -516, z: -196 }, anchors: [['npcSpots', 'iryeong']], acc: ['hood', 'mask', 'cloak', 'wethands'], wander: 0.8, region: 3,
    lines: [
      ['젖은 손으로 기도한다.', '마른 손은 마름의 손이라서.'],
      ['어머니는 물 밑에서 아직 누군가를 안고 있다.', '놓으면 둘 다 떠오를 텐데.'],
      ['순례자들은 눈이 없다.', '대신 발소리를 셋까지 센다. 넷째에 돌아본다.'],
      ['이 숲은 원래 노래를 했다.', '지금은 숨만 쉰다.'],
      ['당신 안의 아이가 지쳐 있다.', '쉬게 해 주어라. 당신도 같이.'],
      { need: 'q.M14', is: 'done', lines: ['어머니가 손을 풀었다.', '물 위로 아무것도 떠오르지 않았다. 그게 위로였다.'] },
    ],
    echo: {
      1: ['우리, 전에 이 기도를 같이 하지 않았나.', '물 냄새가 같다.'],
      2: ['당신은 {place}에서 가라앉았다.', '나는 그 물을 손바닥으로 기억한다.'],
    },
  },
  seolah: {
    id: 'seolah', name: '한설아', kind: 'fallen', color: '#5b6068', tag: TAG.fallen, pitch: 205, formant: 1.02, echoCap: 2,
    home: { x: -116, z: -636 }, anchors: [['npcSpots', 'seolah']], acc: ['padding', 'badge'], wander: 1.0, region: 4,
    lines: [
      ['여기선 이름부터 묻지 않아.', '먼저 묻는 건 하나야. 몇 번 죽었어.'],
      ['상태창이 양호하대.', '나도 그랬어. 그러다 손가락이 셋 남았지.'],
      ['라면 한 봉지 있어.', '나눠 먹는 게 규칙이야. 국물은 가장 늦게 온 사람.'],
      ['위로 올라가면 봉화탑이 있어.', '원주민이 같이 불 붙이면 마름 글자가 하루 동안 안 떠.'],
      ['희망 같은 말은 안 해.', '대신 불 피우는 법은 알려 줄게.'],
      { need: 'q.M17', is: 'done', lines: ['봤어. 다들 봤어.', '…오랜만에 아무도 상태창 얘기를 안 해.'] },
    ],
    echo: {
      1: ['너 어제도 여기 왔잖아.', '라면 국물 먼저 마셨던 거, 기억 안 나.'],
      2: ['너 {place}에서 죽었어.', '나 그거 꿈에서 봤어. 꿈이 아니었던 것 같아.'],
    },
  },
  jihan: {
    id: 'jihan', name: '서지한', kind: 'fallen', color: '#4f5560', tag: TAG.fallen, pitch: 128, formant: 0.95, echoCap: 2,
    home: { x: -292, z: 338 }, anchors: [['npcSpots', 'jihan']], acc: ['vest', 'medbag'], wander: 0.8, region: 0,
    homes: [
      { need: 'q.M04', x: 636, z: 712 },
      { need: 'q.M10', x: 526, z: -226 },
      { need: 'q.M13', x: -512, z: -206 },
      { need: 'q.M15', x: -112, z: -632 },
      { need: 'q.M18', x: 6, z: 206 },
    ],
    hide: { need: 'taken.jihan' },
    lines: [
      ['숨 쉬어요. 넷 세고 들이쉬고, 넷 세고 내쉬고.', '…그래요. 그렇게.'],
      ['구급차 타고 십 년.', '여기선 구급차가 없으니까, 내가 구급차예요.'],
      ['어디 다쳤어요. 거짓말 말고요.', '그 상태창 말고, 당신 입으로.'],
      ['원주민 약초는 아직 몰라요.', '셋 중 하나는 틀려요. 그래도 해 볼게요.'],
      ['다들 집에 가고 싶어 해요.', '나는 그냥, 오늘 죽는 사람 없었으면 좋겠어요.'],
      { need: 'q.M12', is: 'done', lines: ['꿰맬게요. 아파도 움직이지 마요.', '…잘 버텼어요. 진짜로.'] },
      { need: 'q.M18', is: 'done', lines: ['당신이 누구 몸에 있든', '맥박은 당신 편이에요. 그건 내가 재 봤어요.'] },
    ],
    echo: {
      1: ['…이 붕대, 내가 어제 감아 준 거 아니에요.', '이상하다. 매듭이 내 매듭인데.'],
      2: ['당신 {place}에서 죽었어요.', '내가 맥 짚었어요. 없었어요. 그런데 왜 지금 있죠.'],
    },
  },
  minkyu: {
    id: 'minkyu', name: '탁민규', kind: 'fallen', color: '#4a4a52', tag: TAG.fallen, pitch: 112, formant: 0.9, echoCap: 2,
    home: { x: -284, z: 352 }, anchors: [['npcSpots', 'minkyu']], acc: ['jacket'], wander: 1.0, region: 0,
    homes: [{ need: 'q.M04', x: 512, z: -232 }],
    hide: { any: [{ need: 'q.M03', is: 'done', not: 'q.M10' }, { need: 'q.M12', is: 'done' }, { need: 'boss.minkyu' }, { need: 'boss.minkyu.seen' }] },
    lines: [
      ['감정은 나중에.', '지금은 숫자부터 봐요. 정원 넷, 우리 일곱.'],
      ['빚이 칠천이었어요.', '여기선 빚이 없어. 대신 순위가 있지.'],
      ['1위면 집에 보내 준다며.', '…그렇게 쓰여 있잖아. 정확하다고.'],
      ['나 나쁜 사람 아니에요.', '그냥 계산을 할 줄 아는 사람이지.'],
      ['당신도 결국 숙성할 거예요.', '다들 그래요. 처음엔 안 한다고 하고.'],
      { need: 'q.M10', is: 'done', lines: ['지명했어요. 미안하진 않아요.', '내가 1위로 남으려면 당신이 필요하니까.'] },
    ],
    echo: {
      1: ['…우리 이 얘기 했었나요.', '같은 계산을 두 번 한 기분이야.'],
      2: ['당신 {place}에서 죽었잖아요.', '내가 봤어. 순위표에서 당신 이름이 꺼졌다가 켜졌어.'],
    },
  },
  yunchae: {
    id: 'yunchae', name: '윤채', kind: 'fallen', color: '#5c5a60', tag: TAG.fallen, pitch: 238, formant: 1.08, echoCap: 3,
    home: { x: -306, z: 344 }, anchors: [['npcSpots', 'yunchae']], acc: ['uniform', 'lantern', 'earphones'], wander: 1.2, region: 0,
    homes: [
      { need: 'q.M04', x: 644, z: 716 },
      { need: 'q.M10', x: 522, z: -228 },
      { need: 'q.M13', x: -510, z: -194 },
      { need: 'q.M15', x: -110, z: -628 },
      { need: 'q.M18', x: -4, z: 210 },
    ],
    hide: { need: 'taken.yunchae' },
    lines: [
      ['등불 끄지 마세요.', '어두우면… 막차 안 같아서요.'],
      ['다음 주가 기말이었어요.', '웃기죠. 그게 제일 먼저 생각나요.'],
      ['이어폰에서 아직 노래가 나와요.', '배터리 없는데. 그러니까 이건 제 머리에서 나는 거예요.'],
      ['당신이 끌어내 줬잖아요.', '그러니까 이제 제가 불 들고 갈게요.'],
      ['무서운 건, 하나도 안 무섭다는 거예요.', '익숙해지고 있어요. 그게 무서워요.'],
      { need: 'q.M13', is: 'done', lines: ['어제 당신이 죽는 꿈을 꿨어요.', '꿈이 아니었죠. 그쵸.'] },
    ],
    echo: {
      1: ['…어제 늪에서 넘어졌잖아요.', '네. 어제요. 당신 무릎에 흙이 묻어 있었어요.'],
      2: ['{place}였어요. 당신이 쓰러진 데.', '숨이 끊길 때 당신 입술이 "아직"이라고 움직였어요.'],
      3: ['막차가 들어와요. 여섯 번째에.', '타지 마요. 반대쪽 선로로 걸어요. 제가 이미 봤어요.', '…저 지금 무슨 말 했어요.'],
    },
  },
  byeongtae: {
    id: 'byeongtae', name: '노병태', kind: 'fallen', color: '#585248', tag: TAG.fallen, pitch: 104, formant: 0.86, echoCap: 3,
    home: { x: -296, z: 326 }, anchors: [['npcSpots', 'byeongtae']], acc: ['coat', 'cane'], wander: 0, region: 0,
    homes: [
      { need: 'q.M04', x: 652, z: 696 },
      { need: 'q.M10', x: 514, z: -214 },
      { need: 'q.M15', x: -124, z: -646 },
    ],
    hide: { need: 'taken.byeongtae' },
    lines: [
      ['허, 젊은이. 늙은이 업느라 허리 나가요.', '…그래도 고맙소.'],
      ['택배 일 사십 년.', '상자 무게는 손이 알아요. 사람 무게도 그렇고.'],
      ['다리가 이래서 미안하오.', '여기 사람들은 미안하다는 말을 잘 안 하더군.'],
      ['손주 놈 생일이 다음 달이오.', '…다음 달이 여기도 있으려나.'],
      ['걸음이 느리면 많이 보여요.', '저 흰 등, 불빛이 꼭 영안실 같구려.'],
    ],
    echo: {
      1: ['어제도 이 길로 업혀 가지 않았소.', '등이 같은 데서 아파요.'],
      2: ['젊은이, {place}에서 쓰러졌잖소.', '내가 지팡이로 짚어 봤어요. 식어 있었소.'],
      3: ['상자가 하나 남았소. 받는 사람 이름이 없어.', '…당신 이름 같았는데 글자가 비어 있었소.'],
    },
  },
  boreum: {
    id: 'boreum', name: '강보름', kind: 'fallen', color: '#5e5560', tag: TAG.fallen, pitch: 232, formant: 1.1, echoCap: 3,
    home: { x: -312, z: 330 }, anchors: [['npcSpots', 'boreum']], acc: ['padding', 'phone'], wander: 1.4, region: 0,
    homes: [
      { need: 'q.M04', x: 630, z: 704 },
      { need: 'q.M10', x: 528, z: -206 },
      { need: 'q.M15', x: -104, z: -650 },
    ],
    hide: { any: [{ need: 'taken.boreum' }, { need: 'boreum.harvested' }] },
    lines: [
      ['관측 수 올라가는 거 봤어요.', '여기서도 누가 보고 있다는 거예요. 그럼 된 거죠.'],
      ['안녕, 새야. 오늘 몇 명 들어왔어.', '…대답은 안 하네. 시청자들 같아.'],
      ['방송 켜고 있었어요. 떨어질 때도.', '마지막 채팅이 "ㅋㅋ"였어요.'],
      ['극적이어야 숫자가 올라요.', '그러니까 저 좀 위험한 데 데려가 줄래요.'],
      ['무섭냐고요. 무서우면 보는 사람이 늘어요.', '그래서 안 무서운 척 안 해요.'],
    ],
    echo: {
      1: ['어제 찍은 거 다시 보니까 당신 넘어지던데.', '근데 그런 영상이 없어요.'],
      2: ['{place}. 거기서 당신 죽는 거, 관측 수 제일 높았어요.', '…저 그거 기억하면 안 되는 거죠.'],
      3: ['다들 보고 있어요. 위에서. 아래서.', '숫자가 다 차면 저도 거둬진대요. 새가 말해 줬어요.'],
    },
  },
  doha: {
    id: 'doha', name: '이도하', kind: 'fallen', color: '#50545c', tag: TAG.fallen, pitch: 140, formant: 0.98, echoCap: 0,
    home: { x: -276, z: 340 }, anchors: [['npcSpots', 'doha']], acc: ['hoodie', 'badge'], wander: 2.0, region: 0,
    hide: { need: 'doha.processed' },
    lines: [
      ['이거 그냥 게임이잖아.', '상태창 버그 찾으면 끝이야. 내가 이런 거 만들던 사람이라니까.'],
      ['봐, 창 모서리 좌표가 반 픽셀 밀려 있어.', '대충 만든 거야. 뚫려.'],
      ['다들 왜 그렇게 진지해.', 'NPC한테 정 붙이지 마. 저거 다 스크립트야.'],
      ['나 먼저 간다.', '엔딩 보고 기다릴게.'],
    ],
  },
  mumyeong: {
    id: 'mumyeong', name: '무명', kind: 'shell', color: '#3e3c3a', tag: '#8a8580', pitch: 96, formant: 0.82, echoCap: 0,
    home: { x: 40, z: -760 }, anchors: [['npcSpots', 'mumyeong']], acc: ['hood', 'cloak'], wander: 0, region: 4,
    show: { need: 'q.M15', is: 'done' }, hide: { need: 'mumyeong.gone' },
    lines: [
      ['□□.', '그게 내 이름이었다. 너도 곧 읽게 될 거다.'],
      ['다 태우면 쭉정이가 된다.', '쭉정이는 거둬지지 않는다. 대신 아무도 아니게 된다.'],
      ['불을 쬐어도 따뜻하지 않다.', '그래도 쬔다. 버릇이다.'],
    ],
  },
  jaebul: {
    id: 'jaebul', name: '잿불', kind: 'dog', color: '#6a625c', tag: TAG.native, pitch: 0, formant: 1, echoCap: 0,
    lines: [
      ['(잿불이 코를 당신 손에 댄다. 냄새를 확인하고, 꼬리를 한 번 흔든다.)'],
      ['(낮게 으르렁거린다. 안개 저편을 보고 있다.)'],
      ['(잿불이 당신 발치에 엎드린다. 하솔의 발이었던 자리다.)'],
      ['(귀가 한쪽만 선다. 무언가 묻힌 냄새를 맡았다.)'],
      ['(잿불이 하품을 한다. 재 냄새가 난다.)'],
    ],
  },
};

export const MAIN_NPC_IDS = Object.keys(MAIN_NPCS);

// ------------------------------------------------------------------ 자유 탐험의 인물 (docs/OPEN_WORLD.md)
// 이야기 속 인물은 자유 탐험에서 이야기 대사를 하지 않는다. 여기에 있는 인물만 서 있고, 이름과 말은 이 표를 쓴다
// (길·탐험 장소·보스·쉼터를 알려 주는 한두 줄). 표에 없는 인물(보스와 겹치는 탁민규 포함)은 나오지 않는다.
// home: 자유 탐험에서 서는 자리(없으면 원래 자리). 첫 쉼터 곁의 셋은 보스 '저울'의 자리 밖에 선다.
export const OPEN_NPCS = {
  doha: {
    name: '쉼터지기', home: { x: -276, z: 340 },
    lines: [
      ['흰 등 앞에서 쉬면 체력과 병이 차.', '대신 쓰러뜨린 것들도 돌아와.'],
      ['쓰러지면 마지막으로 쉰 쉼터에서 일어나.', '갖고 있던 경험치는 쓰러진 자리에 남아. 또 쓰러지기 전에 주워.'],
      ['경험치는 쉼터에서 레벨로 바꿔.', '은화는 마을 상점과 대장간에서 써.'],
      ['쉼터는 가까이 가면 켜져.', '켜진 쉼터끼리는 지도에서 바로 오갈 수 있어.'],
    ],
  },
  jihan: {
    name: '나그네', home: { x: -287, z: 351 },
    lines: [
      ['돌을 놓은 길을 따라가. 덜 헤매고, 걸음도 조금 빨라져.', '갈림길마다 이정표가 있어.'],
      ['고원 서쪽 끝에 저울이 서 있어. 이 들판의 보스야.', '붉은 불빛이 선 돌기둥 앞에서 도전을 걸어. 레벨 5는 되어야 해.'],
      ['보스는 걸어 들어간다고 덤비지 않아.', '돌기둥에서 도전을 걸기 전까지는 그냥 서 있어.'],
      ['빛기둥이 보이면 가 봐.', '상자, 야영지, 옛터, 도전 제단. 색으로 구별돼.'],
    ],
  },
  yunchae: {
    name: '약초꾼', home: { x: -272, z: 351 },
    lines: [
      ['남서쪽으로 내려가면 빈울이야. 사람은 떠났고 게시판만 남았어.', '의뢰는 셋까지 한꺼번에 받을 수 있어.'],
      ['동쪽 바닷가 염막에는 상점이 있어.', '그 너머 쇠울음골에는 대장간이 있고.'],
      ['보스 셋을 쓰러뜨리면 섬 한가운데 구덩이가 열려.', '깊은목이라고 불러. 맨 아래에 뿌리가 있어.'],
      ['높은 데서 뛰어 활공해야 닿는 상자가 있어.', '그런 상자에는 귀한 부적이 들어 있어.'],
      ['들판의 야영지는 레벨 3쯤에 가.', '적이 여럿 모여 있어. 정예도 하나 섞여 있고.'],
    ],
  },
  jaehee: {
    lines: [
      ['등대 불은 밤에도 꺼지지 않아.', '길을 잃으면 이쪽을 봐.'],
      ['갯벌 끝에 죽은 고래가 누워 있어. 늘봄이라고 불러.', '레벨 9는 되어야 해. 등 위의 숨구멍이 약한 데야.'],
      ['봉화탑은 다섯이야.', '불을 올리면 경험치와 은화를 받아.'],
    ],
  },
  soemal: {
    lines: [
      ['무기는 이 화덕의 대장간에서 벼려.', '은화하고 재료를 가져와. 한 단계에 기본 공격력이 1할 올라.'],
      ['광장 남서쪽에 탁민규가 서 있어.', '사람을 상대하듯 싸워야 해. 레벨 13 아래로는 권하지 않아.'],
      ['협곡 위쪽 장부의 문 아래에도 흰 등이 있어.', '멀리 갈 거면 거기서 쉬어 가.'],
    ],
  },
  iryeong: {
    lines: [
      ['숲은 젖어 있고 길이 좁아.', '이정표를 놓치지 마.'],
      ['숲과 고원의 것들은 들판 것보다 훨씬 세.', '지도에 지역마다 권장 레벨이 적혀 있어.'],
      ['순례자 길에 흰 등이 하나 더 있어.'],
    ],
  },
  seolah: {
    lines: [
      ['고원은 추워. 이 화덕에서 쉬어 가.'],
      ['테두리길을 따라 오르면 구덩이 가장자리가 나와.', '보스 셋을 쓰러뜨리기 전에는 내려갈 수 없어.'],
      ['구덩이 맨 아래의 뿌리는 레벨 17은 되어야 해.', '층마다 흰 등이 있으니 내려가면서 쉬어.'],
    ],
  },
};
/** 자유 탐험에서 이 인물의 자리표(없으면 나오지 않는다). */
export function openNpc(id) { return OPEN_NPCS[id] || null; }

/** Ids that never get a world body (voice channel, handled elsewhere). */
export const VIRTUAL_NPCS = new Set(['hasol', 'nunalsae', 'jaebul', 'maleum']);

/**
 * Is a conditional entry eligible under flagFn? flagFn(key) returns flag values; keys starting with '$'
 * return state numbers ('$sugar', '$trust.yeommak', '$chapter', '$clock', '$echo.<id>').
 * entry: { need, is, not, gte:{'$k':n}, lt:{'$k':n}, any:[entry...] }
 */
export function entryEligible(entry, flagFn) {
  if (Array.isArray(entry)) return true;
  if (!entry) return false;
  if (entry.any) return entry.any.some((e) => entryEligible({ ...e, lines: e.lines || [] }, flagFn));
  if (entry.need) {
    const v = flagFn(entry.need);
    if (entry.is !== undefined ? v !== entry.is : !v) return false;
  }
  if (entry.not && flagFn(entry.not)) return false;
  if (entry.gte) for (const [k, n] of Object.entries(entry.gte)) if (!((+flagFn(k) || 0) >= n)) return false;
  if (entry.lt) for (const [k, n] of Object.entries(entry.lt)) if (!((+flagFn(k) || 0) < n)) return false;
  return true;
}

/** Visibility rule: show (default true) and not hide. */
export function npcVisible(def, flagFn) {
  if (!def) return false;
  if (def.show && !entryEligible({ ...def.show, lines: [] }, flagFn)) return false;
  if (def.hide && entryEligible({ ...def.hide, lines: [] }, flagFn)) return false;
  return true;
}

/** Current home for an NPC whose position depends on story progress. */
export function npcHome(def, flagFn) {
  let h = def.home || null;
  for (const e of def.homes || []) if (entryEligible({ ...e, lines: [] }, flagFn)) h = { x: e.x, z: e.z, y: e.y };
  return h;
}

/**
 * Choose a default chatter exchange for a main NPC. Conditional entries that are eligible are
 * preferred (60%). Entries with `only:true` replace the plain pool once eligible (story moved on).
 * `last` = index used last time (avoid repeats). Returns { lines, index }.
 */
export function pickMainChatter(id, flagFn, rand = Math.random, last = -1) {
  const def = MAIN_NPCS[id];
  if (!def) return { lines: ['…'], index: -1 };
  const plain = [], special = [];
  let onlyMode = false;
  def.lines.forEach((e, i) => {
    if (!entryEligible(e, flagFn)) return;
    if (Array.isArray(e)) plain.push(i);
    else { special.push(i); if (e.only) onlyMode = true; }
  });
  let pool;
  if (onlyMode) pool = def.lines.map((e, i) => i).filter((i) => special.includes(i) && def.lines[i].only);
  else if (special.length && rand() < 0.6) pool = special;
  else pool = plain.length ? plain : special;
  if (!pool.length) return { lines: ['…'], index: -1 };
  if (pool.length > 1 && last >= 0) pool = pool.filter((i) => i !== last);
  const index = pool[Math.floor(rand() * pool.length) % pool.length];
  const e = def.lines[index];
  return { lines: (Array.isArray(e) ? e : e.lines).slice(), index };
}

/** Echo level after the cap (main NPCs stop at 2). */
export function echoLevel(id, raw) {
  const def = MAIN_NPCS[id];
  const cap = def?.echoCap ?? 3;
  return Math.max(0, Math.min(cap, raw | 0));
}

/** Echo lines for a level (1..3), filled with {place}. Returns null when there are none. */
export function echoLines(id, raw, vars = {}) {
  const def = MAIN_NPCS[id];
  const lv = echoLevel(id, raw);
  if (!def || !lv || !def.echo) return null;
  let arr = null;
  for (let k = lv; k >= 1 && !arr; k--) arr = def.echo[k];
  if (!arr) return null;
  return arr.map((l) => fillTemplate(l, { place: vars.place || '그 안개 속', player: vars.player || '당신' }));
}

/** Echo pool order (GDD 16.1-6: 옥분 제외, 동료와 원주민 주요 인물 8명). */
export const ECHO_POOL = ['yunchae', 'jihan', 'jaehee', 'soemal', 'iryeong', 'seolah', 'byeongtae', 'boreum'];

/** Region names for echo {place}. */
export const PLACE_NAMES = ['낙과 들판', '소금무덤 해안', '쇠울음골', '젖은 성소 숲', '재눈 고원', '깊은목'];

// ------------------------------------------------------------------ village groups and residents
// house.village keys from the villages system (old and new names both map).
export const VILLAGE_GROUP = {
  sallang: 'binul', binul: 'binul',
  mulbi: 'yeommak', yeommak: 'yeommak',
  guriul: 'soeul', soeul: 'soeul',
  mossnest: 'iki', iki: 'iki',
  gimseorim: 'bingmak', bingmak: 'bingmak',
};
export const VILLAGES = {
  yeommak: { name: '염막', x: 640, z: 700, region: 1, kind: 'native', trust: 'yeommak' },
  soeul: { name: '쇠울음', x: 520, z: -220, region: 2, kind: 'native', trust: 'soeul' },
  iki: { name: '이끼사원', x: -520, z: -200, region: 3, kind: 'native', trust: 'iki' },
  bingmak: { name: '빙막', x: -120, z: -640, region: 4, kind: 'fallen', trust: null },
  binul: { name: '빈울', x: -560, z: 600, region: 0, kind: 'harvested', trust: null },
};

export const PERSONALITIES = ['경계', '침묵', '퉁명', '지침'];

export const NAME_POOL = [
  '갈매', '돌미', '여울', '물새', '갯돌', '부들', '쇠돌', '풀무', '숯이', '너울',
  '바지락', '삿대', '소라', '갈대', '조금', '물때', '모쟁이', '도롱', '보굿', '이엉',
  '굴피', '덕장', '물레', '가래', '쟁기', '고무래', '써레', '섶', '짚신', '멍석',
  '버들', '느릅', '옹이', '두레', '살강', '시렁', '장지', '토방', '부뚜막', '아궁',
];
/** 빙막 낙과 피난민 (modern names). */
export const FALLEN_NAMES = ['김현수', '박지영', '최은지', '정민호', '오세린', '한도윤', '임가람', '배수빈', '문태경', '서하은', '유진우', '조아라'];
/** 빈울: the cozy names of the previous world, now a horror sign (GDD 3.1 수확 파스텔). */
export const HARVEST_NAMES = ['콩이', '단추', '호두', '율무', '밤톨', '솔잎', '들깨', '몽실', '보리', '방울', '자두', '초롱', '달래', '살구'];

/** Voice/hop character per personality: pitch range (Hz), motion multiplier, wander radius (GDD 3.4: small, slow). */
export const PERSONALITY_STYLE = {
  경계: { pitch: [140, 175], hop: 0.9, wander: 2.5, emote: 'question', greet: 'question' },
  침묵: { pitch: [120, 150], hop: 0.7, wander: 1.5, emote: 'dots', greet: 'dots' },
  퉁명: { pitch: [110, 140], hop: 0.85, wander: 2.0, emote: 'dots', greet: 'question' },
  지침: { pitch: [130, 160], hop: 0.6, wander: 1.2, emote: 'dots', greet: 'dots' },
};

// Lines by group. trust tiers: hostile (0), wary (1–2), warm (3+). 빙막 낙과: fallen. 빈울: harvested.
export const RESIDENT_LINES = {
  yeommak: {
    hostile: [
      '가까이 오지 마. 하솔 얼굴 하고.',
      '작살 내려놓은 거 아니야. 들고 있는 거야.',
      '소금 묻은 발로 우리 집 앞에 서지 마.',
      '너희 떨어지는 날엔 바다가 썩어.',
      '…애들 앞에서 웃지 마. 무서워해.',
    ],
    wary: [
      '시신 건져 준 거, 들었어.',
      '국 끓였다. 먹을지 말지는 네가 정해.',
      '물때가 바뀐다. 갯벌 쪽엔 가지 마.',
      '하솔은 숨을 오래 참았지. 너도 그러냐.',
      '{name:이라고/라고} 해. 외우지 않아도 돼.',
    ],
    warm: [
      '불 꺼지기 전에 들어와. 자리 있어.',
      '그물 손질하는 거 볼래. 하솔이 제일 잘했어.',
      '오늘은 소금비가 덜 짜.',
      '네가 누구든, 밥은 먹고 다녀.',
      '봉화 올린다면서. 우리 중에 누가 같이 갈 거야.',
    ],
  },
  soeul: {
    hostile: [
      '하늘 쇠 냄새가 나는군.',
      '갱도 근처엔 오지 마. 무너지면 네 탓이야.',
      '우린 마름이 준 장부에 이름 쓴 적 없다.',
      '말 걸지 마. 쇠 식는다.',
      '눈 돌려. 그 새가 보고 있잖아.',
    ],
    wary: [
      '쇠말 영감이 네 쇠를 만졌다더군.',
      '갱도 승강기, 고쳐 놨다. 혼자 타지는 마.',
      '광부는 빚을 안 진다. 진 빚은 땅이 받아 간다.',
      '{name}. 그게 내 이름이다. 쇠에 새겨 놨지.',
      '녹물 두더지가 깨면 바닥이 운다. 그 소리 들리면 뛰어.',
    ],
    warm: [
      '광장에서 같이 버텼지. 그건 안 잊는다.',
      '숯불 남았다. 손 녹이고 가.',
      '쇠는 두드리면 단단해진다. 사람은 모르겠다.',
      '네 도끼, 날이 잘 섰더군.',
      '오늘 갱도에서 아무도 안 죽었다. 그런 날도 있다.',
    ],
  },
  iki: {
    hostile: [
      '마른 손. 마른 발. 마른 마음.',
      '이 숲에선 소리를 줄여라.',
      '당신 그림자가 둘이면 문을 열지 않겠다.',
      '이끼를 밟지 마라. 다 누군가였다.',
      '…',
    ],
    wary: [
      '이령 님이 당신 얘기를 했다.',
      '물을 손에 묻히고 들어오라.',
      '어머니가 조용한 날은 숲도 조용하다.',
      '{name:이라/라} 부른다. 물에 쓴 이름이라 곧 지워진다.',
      '순례자 길은 세 걸음마다 멈춰라.',
    ],
    warm: [
      '젖은 기도를 같이 했지. 당신 손도 젖어 있었다.',
      '버섯 등잔, 하나 가져가라. 오래 탄다.',
      '숲이 오늘은 한 소절 불렀다.',
      '물 밑이 맑아졌다. 당신 덕일지도.',
      '쉬어라. 이끼가 덮어 준다.',
    ],
  },
  bingmak: {
    hostile: [
      '새로 왔어. 숙성 몇이야.',
      '여기서 마름 상점 얘기 꺼내지 마.',
      '자리 없어. 농담이야. 자리는 있어. 라면이 없지.',
      '손 보여 줘. 검게 물든 데 없나.',
      '상태창 믿는 사람은 오래 못 있어.',
    ],
    wary: [
      '{name:이야/야}. 전에는 회계 일 했어.',
      '어제 누가 또 얼었어. 이름표는 우리가 떼어 놨어.',
      '봉화 얘기, 설아 언니한테 들었어.',
      '여기 사람들은 다 한 번쯤 1위였어. 짧게.',
      '불 쬐고 가. 이건 마름 불 아니야.',
    ],
    warm: [
      '라면 국물 남겨 놨어. 식었어도.',
      '봉화 봤어. 오래 봤어.',
      '집 주소 아직 기억해. 아무한테도 안 팔았어.',
      '너 이름 글자 몇 개 남았어. …말 안 해도 돼.',
      '다음 수확 순번이 누구든, 오늘은 우리 다 여기 있어.',
    ],
  },
  binul: {
    harvested: [
      '오늘도 양호해요.',
      '다 잘됐어요. 정말로요.',
      '아프지 않아요. 아무것도요.',
      '{player} 님도 곧 이렇게 될 거예요. 좋은 거예요.',
      '바람이 불어요. 꽃이 예뻐요. 그렇죠.',
      '저 원래 이름이 뭐였더라. 괜찮아요. 필요 없어요.',
      '웃는 거 힘들지 않아요. 얼굴이 이렇게 굳었어요.',
      '우물 들여다보지 마세요. 다들 거기서 처음 웃었어요.',
    ],
  },
};

export function timeWord(hour) {
  if (hour >= 5 && hour < 11) return '아침';
  if (hour >= 11 && hour < 17) return '낮';
  if (hour >= 17 && hour < 19) return '저녁';
  return '밤';
}

/** Personality for a resident (house may already define one). */
export function personalityFor(id, given) {
  if (given && PERSONALITIES.includes(given)) return given;
  return PERSONALITIES[hashStr(id) % PERSONALITIES.length];
}

/** Trust tier name for natives. */
export function trustTier(v) { return v >= 3 ? 'warm' : v >= 1 ? 'wary' : 'hostile'; }

const NIGHT_LINES = {
  native: ['밤엔 문 걸어. 거둠이가 등불 냄새를 맡아.', '등잔 하나만 켜. 둘 켜면 들킨다.'],
  fallen: ['밤엔 상태창이 더 친절해. 그게 제일 무서워.', '자고 일어나면 한 명씩 줄어.'],
};
const SUGAR_LINES = ['…너한테서 단내가 나.', '애들 들어가라. 저 사람 근처엔 가지 마.', '익었구나. 벌써.'];

/**
 * Resident chatter (1–2 lines).
 * ctx: { group, personality, name, player, trust, sugar, hour, first, village }
 */
export function residentChatter(ctx, rand = Math.random) {
  const group = RESIDENT_LINES[ctx.group] ? ctx.group : (VILLAGE_GROUP[ctx.group] || 'yeommak');
  const G = RESIDENT_LINES[group];
  const vars = { name: ctx.name || '이웃', village: ctx.village || VILLAGES[group]?.name || '마을', player: ctx.player || '낙과', time: timeWord(ctx.hour ?? 12) };
  const pick = (arr) => arr[Math.floor(rand() * arr.length) % arr.length];
  const out = [];
  if (group === 'binul') {
    out.push(pick(G.harvested));
    return out.map((t) => fillTemplate(t, vars));
  }
  const kind = VILLAGES[group]?.kind || 'native';
  const night = (ctx.hour ?? 12) >= 19 || (ctx.hour ?? 12) < 4.6;
  const sugar = ctx.sugar || 0;
  if (kind === 'native' && sugar >= 50 && rand() < 0.5) { out.push(pick(SUGAR_LINES)); return out; }
  const tier = kind === 'fallen' ? (ctx.trust >= 2 ? 'warm' : ctx.trust >= 1 ? 'wary' : 'hostile') : trustTier(ctx.trust || 0);
  if (ctx.first && tier !== 'hostile') out.push(fillTemplate(G.wary[3], vars));
  else if (night && rand() < 0.3) out.push(pick(NIGHT_LINES[kind] || NIGHT_LINES.native));
  else out.push(pick(G[tier]));
  return out.slice(0, 2).map((t) => fillTemplate(t, vars));
}

/** Count of template lines (for checks). */
export function residentLineCount() {
  let n = 0;
  for (const P of Object.values(RESIDENT_LINES)) for (const arr of Object.values(P)) n += arr.length;
  return n;
}

// Body color palettes per group (GDD 3.1: low saturation; 빈울 keeps the old cozy pastel as horror).
export const VILLAGE_PALETTES = {
  yeommak: ['#5f5850', '#6a6158', '#4f4a44', '#71675b', '#58534c'],
  soeul: ['#5a463b', '#4e3e34', '#634c3f', '#56443a', '#47392f'],
  iki: ['#3f4a43', '#46524a', '#3a443d', '#4c564c', '#414c45'],
  bingmak: ['#585c62', '#62666c', '#4e5258', '#6a6c70', '#54585e'],
  binul: ['#ffd27a', '#ffb3a7', '#b8e07a', '#ffe5a0', '#f7c6e0', '#a8d8ff', '#ffcf9e'],
  default: ['#5a5650', '#625d56', '#55514b'],
};

// ------------------------------------------------------------------ 눈알새 (GDD 15.2: toriSay is the Maleum auxiliary channel)
// Short system-voice remarks by stage. Rules (GDD 5.4): ≤25 chars, no emotion words, no exclamation marks.
export const TORI_QUIPS = {
  region: {
    0: { gray: ['[안내] 낙과 들판입니다.', '[안내] 착지 자국 41개 확인.'], restored: ['[안내] 낙과 들판. 안정.', '[안내] 정화 완료 구역.'] },
    1: { gray: ['[안내] 소금무덤 해안입니다.', '[안내] 원주민 밀집. 주의.'], restored: ['[안내] 해안 수확률 상승.', '[안내] 정화 진행 중.'] },
    2: { gray: ['[안내] 쇠울음골입니다.', '[안내] 갱도 붕괴 위험 구역.'], restored: ['[안내] 쇠울음골. 기록 중.', '[안내] 장부 대조 완료.'] },
    3: { gray: ['[안내] 젖은 성소 숲입니다.', '[안내] 관측 장애 구역.'], restored: ['[안내] 젖은 성소 숲. 관측 재개.', '[안내] 습도 정상.'] },
    4: { gray: ['[안내] 재눈 고원입니다.', '[안내] 미등록 낙과 다수.'], restored: ['[안내] 재눈 고원. 체온 유지 권장.', '[안내] 피난 구역 확인.'] },
    5: { gray: ['[안내] 깊은목입니다.', '[안내] 주인께서 기다리십니다.'], restored: ['[안내] 깊은목. 정적.', '[안내] 관측 대상 축소.'] },
  },
  stage: {
    1: ['[안내] 관측 중입니다.', '[안내] 휴식을 권장합니다.', '[안내] 흰 등이 가까이 있습니다.', '[안내] 귀하는 양호합니다.'],
    2: ['[통지] 관측 중.', '[통지] 휴식할 것.', '[통지] 실적 미달.', '[통지] 기록됨.'],
    3: ['[수확] 보고 있다.', '[수확] 더 익어라.', '[수확] 냄새가 좋다.', '[수확] 가까워졌다.'],
  },
  fast: ['[안내] 이동 속도 기록.', '[안내] 낙하 보정 대기.'],
  night: ['[안내] 야간입니다. 등불 소등 권장.', '[안내] 위협 개체 활동 증가.'],
  idle: ['[안내] 정지 상태 기록.', '[안내] 대기 중입니다.'],
  lost: ['…', '[경고] 관측 신호 약화.'],
};
