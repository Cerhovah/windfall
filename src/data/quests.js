// Main story (GDD 4, 17, 18, 19) and side content S01–S12 (GDD 20) as quest data for systems/quests.js.
// Step triggers (engine): talk:'id' / reach:{x,z,r} / flag:'k' / event:{type, match} / interact:{pos,label,onInteract}
// / script:'name' / ctrl:'name' / check:fn / all:[…] (sub.optional:true = not required to finish).
// Hooks: onEnter(ctx) sync on every entry (also on load) · onStart(ctx) async once · onComplete(ctx) async · onTalk(ctx).
// Quest: { id, title, chapter, main, chapterStart, available(ctx), reward, onDone(ctx), steps[] }.
// Pure data + small pure helpers (endingOptions, quotaMates) so tools/story.test.mjs can check them in Node.
import { RELICS, TERMS, RIPEN_WHISPER } from './letters.js';
import { MAIN_NPCS, josa } from './npcs.js';

// ------------------------------------------------------------------ places (GDD 14.2, 14.3)
export const SPOT = {
  landing: { x: -300, z: 330 },
  carWreck: { x: -260, z: 360 },
  firstLamp: { x: -280, z: 345 },
  gateLamp: { x: -300, z: 300 },
  arena: { x: -300, z: 330 },
  binulWell: { x: -540, z: 580 },
  yeommak: { x: 640, z: 700 },
  okbunHouse: { x: 642, z: 704 },
  wakePuddle: { x: 626, z: 688 },
  lighthouse: { x: 820, z: 760 },
  shrine: { x: 700, z: 760 },
  saltFlat: { x: 430, z: 660 },
  saltFlatLamp: { x: 470, z: 640 },
  coastCave: { x: 722, z: 792 },
  coastCaveDeep: { x: 736, z: 806 },
  soeul: { x: 520, z: -220 },
  board: { x: 515, z: -228 },
  mine: { x: 700, z: -160 },
  ledgerGate: { x: 760, z: -380 },
  ikiTemple: { x: -520, z: -200 },
  pilgrimRoad: { x: -420, z: -260 },
  drownedShrine: { x: -760, z: -460 },
  bingmak: { x: -120, z: -640 },
  frozenForest: { x: -60, z: -480 },
  mumyeongCave: { x: 40, z: -760 },
  emberHut: { x: 0, z: 200 },
  throat: { x: 0, z: 0 },
};

// Beacon towers (GDD 14.2, 17): quest owning each one, and the native who comes along.
export const BELL_SPOTS = {
  1: { x: -760, z: 380, quest: 'M19', name: '들판 봉화탑', native: 'okbun', trust: ['yeommak', 2] },
  2: { x: 930, z: 880, quest: 'M19', name: '바늘바위 봉화탑', native: 'jaehee', trust: ['yeommak', 3] },
  3: { x: 800, z: -420, quest: 'M19', name: '메사 봉화탑', native: 'soemal', trust: ['soeul', 2] },
  4: { x: -760, z: -460, quest: 'M19', name: '수몰 성소 봉화탑', native: 'iryeong', trust: ['iki', 0], needDone: 'M14' },
  5: { x: 120, z: -830, quest: 'M17', name: '재눈 봉화탑', native: 'jaehee', trust: ['yeommak', 3] },
};

/** Marker fallbacks when the npcs system has no body for an id. */
export const NPC_INFO = Object.fromEntries(Object.entries(MAIN_NPCS).filter(([, d]) => d.home).map(([id, d]) => [id, { name: d.name, x: d.home.x, z: d.home.z }]));

// ------------------------------------------------------------------ chapters (GDD 17 banners and cliffhangers)
export const CHAPTERS = {
  1: { title: '막차', cliff: ['[안내] 선별을 시작합니다.', '[안내] 통과 정원: 4명. 현재 인원: 7명.', '[안내] 제한 시간: 해가 질 때까지.'] },
  2: { title: '선별', cliff: ['[안내] 접목을 진행합니다.'] },
  3: { title: '남의 얼굴', cliff: ['[안내] 귀하의 상태는 \'양호\'입니다.', '[안내] 이 정보는 정확합니다.', '[수확] 수확 대상으로 등록되었습니다.'] },
  4: { title: '소금값', cliff: ['[안내] 소금무덤 해안 수확률 34%.'] },
  5: { title: '쇠울음', cliff: ['[경고] 작황 1위 낙과가 귀하를 지명하였습니다.'] },
  6: { title: '작황 1위', cliff: ['[통지] 작황표가 갱신되었습니다. 귀하: 1위.'] },
  7: { title: '젖은 성소', cliff: ['[경고] 이 대화는 기록되지 않았습니다.'] },
  8: { title: '재눈', cliff: ['[안내] …낙과 님, 아직 기억하고 계십니까.'] },
  9: { title: '낙과의 뜻', cliff: ['[수확] 뿌리에 도달하였습니다. 주인께서 기뻐하십니다.'] },
  10: { title: '뿌리', cliff: [] },
};

// Contract ids (GDD 10.5) as used with contracts.sign(godId, slot).
export const GODS = {
  hime: { name: '희미', title: '등잔의 여신', skill: '남은 불씨', taboo: '흰 등에서 쉬지 말 것' },
  dolabom: { name: '돌아봄', title: '뒷걸음의 신', skill: '되짚는 걸음', taboo: '뒤로 구르지 말 것' },
  ippalmun: { name: '이빨문', title: '굶주린 문지기', skill: '삼키는 일격', taboo: '원주민 음식을 먹지 말 것' },
  kkoribaram: { name: '꼬리바람', title: '바람의 잔해', skill: '잿바람 활공', taboo: '같은 날 두 번 죽지 말 것' },
};

// ------------------------------------------------------------------ pure helpers
/** Who helped during the trial (GDD 15.2 정원 4명). */
export function helpedList(flags) {
  const out = [];
  if (flags['help.byeongtae']) out.push('byeongtae');
  if (flags['help.boreum']) out.push('boreum');
  if (flags['help.yunchae']) out.push('yunchae');
  return out;
}
/** Fourth quota mate: { fourth, choose:boolean, candidates } — nobody helped → 윤채 remains. */
export function quotaMates(flags) {
  const h = helpedList(flags);
  if (!h.length) return { fourth: 'yunchae', choose: false, candidates: ['yunchae'] };
  if (h.length === 1) return { fourth: h[0], choose: false, candidates: h };
  return { fourth: null, choose: true, candidates: h };
}

/** Kept memories (GDD 10.3: 22–24 slots; state.memories lists only paid slots). */
export function memoryTotal(st) {
  const letters = st?.origin?.nameLetters?.length || 3;
  return 20 + letters + (letters === 2 ? 2 : 0);
}
export function keptMemoryCount(st) {
  const burned = Object.values(st?.memories || {}).filter((v) => v === 'burned').length;
  return Math.max(0, memoryTotal(st) - burned);
}

/** Ending availability after the root (GDD 19). Returns [{id, title, ok, why}] in display order. */
export function endingOptions(st, keptOverride) {
  const f = st?.flags || {};
  const kept = Number.isFinite(keptOverride) ? keptOverride : keptMemoryCount(st);
  const sugar = st?.sugar || 0;
  const talks = Math.max(+f['hasol.talks'] || 0, st?.rest?.talks | 0); // restSites counts hearth talks too
  const broken = Object.keys(st?.contracts?.broken || {}).length + (+f['taboo.broken'] || 0);
  let beaconsNative = 0;
  for (let n = 1; n <= 5; n++) if (f['beacon.' + n + '.native']) beaconsNative++;
  const trustY = st?.trust?.yeommak || 0;
  const chaff = !!f['husk.job'] || !!f['job.chaff'] || (st?.sys?.achieveRefusals || 0) >= 5;
  return [
    { id: 'return', title: '몸을 돌려준다', ok: true, why: '' },
    { id: 'together', title: '함께 남는다', ok: kept >= 8 && talks >= 12 && broken === 0, why: '기억 8개 이상, 하솔과의 화덕 대화 12회, 금기 위반 없음' },
    { id: 'usurp', title: '삼킨다', ok: sugar >= 80, why: '당도 80 이상' },
    { id: 'ember', title: '불씨로 부순다', ok: beaconsNative >= 5 && trustY >= 5 && chaff && kept >= 6, why: '봉화 5기를 원주민과 함께, 염막 신뢰 5, 쭉정이 또는 실적 거부 5회, 기억 6개 이상' },
  ];
}

export const ENDINGS = {
  return: { title: '반환', sky: '#5d6b7a', hour: 5.2, last: '…모래야. 오빠 왔어.' },
  together: { title: '동거', sky: '#8a5a44', hour: 18.4, last: '밥 두 공기. 오늘도.' },
  usurp: { title: '찬탈', sky: '#cfe3ff', hour: 12, last: '[안내] 환영합니다, 낙과 님.' },
  ember: { title: '불씨', sky: '#ff7a2a', hour: 18.8, last: '[안내] …관측 대상 없음.' },
  harvest: { title: '수확', sky: '#e6c9d8', hour: 12, last: '수확 완료.' },
};

// Hasol hearth talks (GDD 19 동거 조건: 12회). restSites calls quests.hasolTalk() at a 화덕.
export const HASOL_TALKS = [
  ['…또 불 앞이네.', '네가 앉으면 내 무릎이 아파. 원래 그쪽 무릎이 안 좋았어.'],
  ['…모래는 조개껍데기를 세 개씩만 모아.', '네 개째는 나한테 주려고. 지금은 너한테 주겠지.'],
  ['…잠수할 때 숨을 어떻게 참냐고.', '안 참아. 그냥 위를 생각 안 하는 거야.'],
  ['…너네 세상엔 바다가 있었어.', '…있었구나. 그럼 됐어. 짜기는 했어.'],
  ['…엄마한테 화내지 마.', '그 사람, 아버지 돌아오지 않은 날부터 소리를 안 질러.'],
  ['…네 이름 글자. 몇 개 남았어.', '…세지 마. 내가 셀게. 그게 덜 아파.'],
  ['…마름이 양호하대.', '나는 그 말 들을 때마다 숨이 막혀. 내 숨인데.'],
  ['…잿불은 처음부터 알았어.', '냄새가 반은 나고 반은 너래. 개는 거짓말을 못 해.'],
  ['…지하철이 뭐야.', '…땅 밑으로 달리는 배. 이상한 데 사는구나, 너희.'],
  ['…나는 네가 미웠어.', '지금도 조금 미워. 근데 혼자 미워하는 건 지겨워.'],
  ['…나 죽은 거 아니야.', '자는 것도 아니야. 그냥 뒷자리에 앉아 있어. 버스처럼.'],
  ['…끝나면 넌 어디 가.', '…모르면, 일단 밥이나 먹어. 엄마가 그러라고 할 거야.'],
  ['…불 좋다.', '이건 마름 불 아니야. 우리가 피운 거야. 둘이서.'],
  ['…오늘은 아무 말 안 해도 돼.', '나도 그냥 듣고 있을게.'],
];

// ------------------------------------------------------------------ shared scene helpers (ctx is the engine ctx)
// bells (A9) sets 'beacon.N'; the story fallback sets 'bell.N'. Either means lit.
const beaconLit = (ctx, n) => !!(ctx.flag('bell.' + n) || ctx.flag('beacon.' + n));
const fourthName = (ctx) => MAIN_NPCS[ctx.fourth() || 'yunchae']?.name || '윤채';

async function relicPickup(ctx, id) {
  const R = RELICS.find((r) => r.id === id);
  if (!R) return;
  if (!ctx.flag('relic.' + id)) {
    await ctx.say('narrator', R.found);
    ctx.relic(id, R.item);
  }
}

/** M01 landing keepsake sub-step: our own interact, or collect's pickup ('collect:keepsake' {id}). */
function landingRelic(id, kid, pos, label, onPick, onCollected) {
  return {
    id,
    check: (ctx) => {
      if (ctx.vars[kid]) return true;
      let had = false;
      try { had = !!ctx.game.sys.collect?.hasKeepsake?.(kid); } catch (_) { had = false; }
      if (had) { ctx.vars[kid] = 1; try { onCollected(ctx); } catch (_) { /* ignore */ } }
      return had;
    },
    on: { 'collect:keepsake': (ctx, p) => { if (p?.id === kid && !ctx.vars[kid]) { ctx.vars[kid] = 1; try { onCollected(ctx); } catch (_) { /* ignore */ } } } },
    interact: {
      pos, label,
      onInteract: async (ctx) => {
        await onPick(ctx);
        ctx.vars[kid] = 1;
        try { ctx.game.sys.collect?.grantKeepsake?.(kid, { silent: true }); } catch (_) { /* collect optional */ }
      },
    },
  };
}

function relicQuest(R, idx) {
  const toNpc = (ctx) => {
    if (R.to.npc) {
      const gone = ctx.flag('taken.' + R.to.npc) || (R.to.npc === 'boreum' && ctx.flag('boreum.harvested'));
      if (!gone) return R.to.npc;
      return R.to.fallback ? R.to.fallback.id : 'seolah';
    }
    return R.to.id;
  };
  const spawnTo = (ctx) => {
    const spec = R.to.npc ? (toNpc(ctx) === R.to.fallback?.id ? R.to.fallback : null) : R.to;
    if (spec) ctx.spawnNpc({ id: spec.id, name: spec.name, kind: spec.kind, x: spec.x, z: spec.z, acc: spec.acc, lines: [R.receive.slice(0, 1)] });
  };
  return {
    id: R.id, title: `유품 · ${R.title}`, chapter: R.chapter, main: false,
    available: (ctx) => (ctx.st.chapter || 1) >= R.chapter && (ctx.flag('relic.' + R.id) || ctx.done(R.chapter >= 4 ? 'M07' : 'M04')),
    reward: { salt: R.salt, regain: R.regain, trust: R.trust },
    steps: [
      {
        id: 'find', text: `${josa(R.item, '을', '를')} 찾는다`,
        check: (ctx) => !!ctx.flag('relic.' + R.id),
        interact: { pos: { x: R.at.x, z: R.at.z }, label: '유품 줍기', onInteract: (ctx) => relicPickup(ctx, R.id) },
      },
      {
        id: 'give', text: (ctx) => `${R.clue} — ${ctx.npcName(toNpc(ctx))}에게 전한다`,
        onEnter: spawnTo,
        talk: '*relic', talkTo: toNpc,
        onTalk: async (ctx) => {
          await ctx.say(toNpc(ctx), R.receive);
          ctx.setFlag('relic.' + R.id + '.given', true);
        },
      },
    ],
    // trust is granted once through reward.trust (systems/quests._applyReward); no onDone grant here.
    _relicIndex: idx,
  };
}

// M04: the lighthouse pad sits on a steep sea pillar (heightfield stamp y 18). If 재희 is still up on the pad
// (well above the player) when the player reaches the foot of the lighthouse, she comes down to meet them on
// the shore side, so the talk (and restUnlock) never depends on climbing the pillar.
// The meeting spot is saved as two numeric flags so a reload puts her back at the same place (onEnter).
const JAEHEE_MEET_X = 'jaehee.meetX', JAEHEE_MEET_Z = 'jaehee.meetZ';
function jaeheeMeet(ctx, fromPlayer) {
  try {
    const mx = ctx.flag(JAEHEE_MEET_X), mz = ctx.flag(JAEHEE_MEET_Z);
    if (typeof mx === 'number' && typeof mz === 'number') { ctx.moveNpc('jaehee', mx, mz); return; }
    if (!fromPlayer) return;
    const p = ctx.game?.player?.pos;
    const n = ctx.npcPos('jaehee');
    if (!p || !n) return;
    if ((n.y || 0) - (p.y || 0) <= 6) return; // she is already on the player's level: talk where she stands
    const L = SPOT.lighthouse, Y = SPOT.yeommak;
    // 2 m from the player toward 염막 (inland), never further out to sea
    let dx = Y.x - L.x, dz = Y.z - L.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
    const x = Math.round((p.x + dx * 2) * 10) / 10, z = Math.round((p.z + dz * 2) * 10) / 10;
    ctx.setFlag(JAEHEE_MEET_X, x); ctx.setFlag(JAEHEE_MEET_Z, z);
    ctx.moveNpc('jaehee', x, z);
  } catch (_) { /* ignore: talk still works where she stands */ }
}

// ------------------------------------------------------------------ quests
export const QUESTS = [
  // ================================================================ 1화 막차
  {
    id: 'M01', title: '막차', chapter: 1, main: true, chapterStart: true,
    reward: { essence: 60 },
    steps: [
      { id: 'prologue', text: '…', script: 'prologue' },
      { id: 'fall', text: '목표 고리를 지나며 착지 보정 막을 다룬다', script: 'fallControl' },
      { id: 'landed', text: '착지 지점에서 정신을 차린다', reach: { ...SPOT.landing, r: 60 } },
      {
        id: 'relics', text: (ctx) => `흩어진 유품을 줍는다 (${ctx.subCount(['r1', 'r2', 'r3'])}/3)`,
        onStart: async (ctx) => {
          await ctx.maleum(['[안내] 환영합니다, 낙과 님.', '[안내] 귀하는 \'모라운 과원\'에 정식 접수되었습니다.', '[안내] 귀하의 상태는 \'양호\'입니다.', '[안내] 이 정보는 정확합니다.']);
          ctx.game.sys.systemUI?.openStatus?.();
          await ctx.wait(0.6);
          for (let i = 0; i < 300 && ctx.game.ui.modalOpen; i++) await ctx.wait(0.2); // the first status window stays until closed
          await ctx.wait(0.8);
          await ctx.say('narrator', ['흰 재풀이 무릎까지 자라 있다. 바닥에는 오래된 구덩이가 수십 개.', '누군가 먼저 떨어진 자리다. 그 사이로 물건들이 흩어져 있다.']);
          ctx.prompt('E', '줍기');
        },
        all: [
          // collect (A11) places keepsakes k01–k03 at these fixed landing spots; picking them up either way counts
          landingRelic('r1', 'k01', { x: -294, z: 338 }, '이어폰 줍기', async (ctx) => { await ctx.say('narrator', ['한쪽뿐인 흰 이어폰이다. 줄 끝이 그을려 있다.']); ctx.relic('earphone', '이어폰 한 짝'); }, (ctx) => ctx.relic('earphone', '이어폰 한 짝')),
          landingRelic('r2', 'k02', { x: -286, z: 349 }, '사원증 줍기', (ctx) => relicPickup(ctx, 'S01'), (ctx) => ctx.relic('S01', RELICS[0].item)),
          landingRelic('r3', 'k03', { x: -276, z: 357 }, '깨진 휴대폰 줍기', (ctx) => relicPickup(ctx, 'S03'), (ctx) => ctx.relic('S03', RELICS[2].item)),
        ],
        onComplete: async (ctx) => {
          ctx.prompt(null);
          await ctx.say('jihan', ['거기 당신. 다친 데 없어요.', '…없으면 이리 좀 와 줘요. 이 할아버지 다리가 꺾였어요.']);
          await ctx.say('byeongtae', ['허, 미안하오. 늙은이가 먼저 떨어져서.']);
          await ctx.say('jihan', ['손 쓸 게 없어요. 저기 객차 잔해에 쇠라도 있으면 부목을 대죠.']);
        },
      },
      {
        id: 'pipe', text: '객차 잔해에서 쓸 만한 쇠를 뜯어낸다',
        interact: {
          pos: { ...SPOT.carWreck }, label: '손잡이 봉 뜯어내기', radius: 4,
          onInteract: async (ctx) => {
            ctx.sfx('hitMetal', { volume: 0.8 });
            await ctx.say('narrator', ['찌그러진 객차의 손잡이 봉. 두 번 비틀자 용접이 끊어진다.', '손바닥에 아직 미지근한 온기가 남아 있다. 두 시간 전까지 누군가 잡고 있었다.']);
            ctx.weapon('pipe');
            ctx.maleum(['[안내] 장비를 획득하였습니다. 쇠파이프.']);
          },
        },
      },
      { id: 'tutorial', text: (ctx) => ctx.vars.tutText || '땅에서 무언가가 기어 나온다', ctrl: 'combatTutorial', check: (ctx) => !!ctx.vars.tutDone },
      {
        id: 'lamp', text: '흰 등을 찾아 쉰다',
        reach: { ...SPOT.firstLamp, r: 6 },
        onStart: async (ctx) => {
          await ctx.say('doha', ['봤지. 쳐서 죽이면 숫자가 뜨잖아. 진액 십이.', '이거 그냥 게임이잖아. 상태창 버그 찾으면 끝이야.']);
          await ctx.say('boreum', ['…이거 방송 켜져 있나. 새야, 너 나 찍고 있어.']);
          await ctx.say('minkyu', ['다들 진정해요. 숫자부터 봅시다. 몇 명이에요, 우리.']);
          await ctx.say('yunchae', ['일곱이요. 저까지. …등불 켜도 돼요.']);
          await ctx.say('doha', ['난 먼저 간다. 엔딩에서 보자고.']);
          ctx.npcWalk('doha', -360, 260);
          await ctx.say('jihan', ['저쪽에 흰 등이 있어요. 불빛이 좀 차갑긴 한데.', '할아버지는 내가 볼게요. 먼저 가서 확인해 줘요.']);
        },
        onComplete: async (ctx) => {
          ctx.restUnlock('first');
          await ctx.maleum(['[안내] 쉼터(흰 등)입니다. 휴식이 가능합니다.', '[안내] 휴식 시 체력과 소금물 병이 회복됩니다.', '[경고] 휴식 시 위협 개체가 다시 자랍니다.', '[안내] 숙성(레벨 업) 자격: 선별 통과 후 부여.']);
        },
      },
      {
        id: 'jihan', text: '서지한과 이야기한다', talk: 'jihan',
        onTalk: async (ctx) => {
          await ctx.say('jihan', ['할아버지 다리는 고정했어요. 쇠파이프 고마워요.', '…당신 손 떨려요. 괜찮아요. 나도 떨려요.', '구급차 타면서 배운 게 하나 있어요. 떨리는 건 아직 살아 있다는 거예요.']);
          const r = await ctx.choose('jihan', '…여기가 어디인지, 알 것 같아요.', ['모르겠다. 그냥 살아남자.', { text: '게임 같은 거겠지.', lie: true }, '…집에 가고 싶다.']);
          if (r === 0) await ctx.say('jihan', ['그래요. 오늘은 그것만.']);
          else if (r === 1) await ctx.say('jihan', ['그렇게 믿고 싶은 얼굴은 아닌데요.']);
          else await ctx.say('jihan', ['…나도요. 그 말, 아껴 둬요. 여기선 비싸게 팔릴 것 같아서.']);
        },
        onComplete: async (ctx) => {
          ctx.sfx('maleumChime', { volume: 1 });
          ctx.game.sky?.setTime?.(9.5);
          await ctx.cliff(1);
          ctx.banner('제1화', '막차', 4);
        },
      },
    ],
  },

  // ================================================================ 2화 선별
  {
    id: 'M02', title: '선별', chapter: 2, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M01'),
    reward: { essence: 200 },
    steps: [
      {
        id: 'trial', text: (ctx) => ctx.vars.trialText || '해가 질 때까지 정산석을 지킨다',
        ctrl: 'quotaTrial', check: (ctx) => !!ctx.vars.trialDone,
        onEnter: (ctx) => { ctx.setFlag('enemies.noElite', false); }, // chapter 1's no-elite night ends here
        onStart: async (ctx) => {
          await ctx.maleum(['[안내] 선별 과제를 안내합니다.', '[안내] 정산석 3기를 해가 질 때까지 보존하십시오.', '[안내] 동기 낙과의 생존은 평가에 반영되지 않습니다.']);
          await ctx.say('minkyu', ['돌 셋, 사람 일곱. 계산이 안 맞아요.', '각자 하나씩 맡읍시다. 노인은… 빼고.']);
          await ctx.say('jihan', ['할아버지는 누가 업어 줘야 해요. 나는 돌 하나 맡을게요.']);
        },
      },
      { id: 'doha', text: '…', script: 'dohaProcessed' },
      {
        id: 'arena', text: '선별장 한가운데로 간다', reach: { ...SPOT.arena, r: 22 },
        onComplete: async (ctx) => {
          await ctx.maleum(['[안내] 선별관이 입장합니다.', '[안내] 정원 외 인원은 정리 대상입니다.']);
          // 남을 업은 등: stats grants 'carried_back' from these flags (data/traits.js)
          if (ctx.flag('trait.carried') || ctx.flag('help.byeongtae')) { ctx.setFlag('byeongtae.carried', true); ctx.setFlag('ch2.carried', true); ctx.trait('carried_back'); }
        },
      },
    ],
  },
  {
    id: 'M03', title: '저울', chapter: 2, main: true,
    available: (ctx) => ctx.done('M02'),
    // B1 600 진액, 특성 '선별 생존자', ripen.qualified 는 bosses 가 처치 시 지급한다 (중복 지급 금지).
    reward: { flags: { 'ripen.allowed': true, 'ripen.unlocked': true, 'ch2.done': true } },
    steps: [
      { id: 'boss', text: '선별관 저울을 쓰러뜨린다', ctrl: 'boss', boss: { id: 'scale', x: -300, z: 330, r: 28, stand: 'shell', count: 2 }, event: { type: 'boss:dead', match: (p) => p.id === 'scale' } },
      {
        id: 'cull', text: '정원을 정한다', check: (ctx) => !!ctx.vars.culled,
        onStart: async (ctx) => {
          const Q = quotaMates(ctx.st.flags);
          let fourth = Q.fourth;
          if (Q.choose) {
            await ctx.maleum(['[안내] 정원 초과 1명.', '[안내] 처리 방식을 선택하십시오.']);
            const names = Q.candidates.map((id) => MAIN_NPCS[id].name);
            const pick = await ctx.choose('maleum', '[안내] 남길 낙과를 지정하십시오. 미지정 인원은 거둠이 후보로 이송됩니다.', names.map((n) => `${josa(n, '을', '를')} 남긴다`), { voice: 'maleum', timer: ctx.game.settings.streamer ? 30 : 0 });
            fourth = Q.candidates[pick] || Q.candidates[0];
          }
          ctx.setFlag('party.fourth', fourth);
          ctx.setFlag('quota.fourth', fourth); // companions.quotaMate() reads this
          for (const id of ['byeongtae', 'boreum', 'yunchae']) {
            if (id === fourth) continue;
            ctx.setFlag('taken.' + id, true);
            ctx.npcShow(id, false);
          }
          ctx.setFlag('ch2.done', true); // stats grants 'sorting_survivor' from ch2.done / boss.scale
          ctx.trait('sorting_survivor');
          const nm = MAIN_NPCS[fourth].name;
          await ctx.say('narrator', [`흰 손들이 땅에서 올라와 남은 사람들을 끌고 간다. ${nm}만 그 자리에 남는다.`, '비명은 들리지 않는다. 끌려가는 쪽이 소리를 내지 않는다.']);
          if (fourth === 'yunchae') await ctx.say('yunchae', ['…저 왜 남았어요. 아무도 저 안 골랐잖아요.', '아. 그래서구나.']);
          else if (fourth === 'byeongtae') await ctx.say('byeongtae', ['업어 줘서 남았구려. 늙은이 무게가 정원 한 자리라니.']);
          else await ctx.say('boreum', ['병 나눠 줘서… 고마워요. 이거 방송 나가면 안 되는 장면이죠.']);
          await ctx.say('minkyu', ['넷. 맞네요. 계산이 맞았어.', '…미안해하지 마요. 우린 정원 안에 있는 거예요.']);
          ctx.vars.culled = 1;
        },
      },
      { id: 'graft', text: '…', script: 'graft' },
    ],
  },

  // ================================================================ 3화 남의 얼굴 (데모 끝)
  {
    id: 'M04', title: '염막', chapter: 3, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M03'),
    reward: { weapon: 'sickle', flags: { 'hearth.yeommak': true } },
    steps: [
      { id: 'wake', text: '…', script: 'wakeHasol' },
      {
        id: 'okbun', text: '작살을 든 사람들 앞에 선 여자에게 간다', talk: 'okbun',
        onStart: async (ctx) => {
          ctx.npcShow('okbun', true);
          await ctx.say('narrator', ['염막 사람들이 작살을 들고 둘러선다. 천 가면 너머의 눈이 젖어 있다.', '"하솔이 얼굴을 한 역병이다." 누군가 낮게 말한다.']);
        },
        onTalk: async (ctx) => {
          await ctx.say('okbun', ['내려놔.', '…내려놓으라고 했다. 우리 애다.']);
          await ctx.say('okbun', ['우리 애가 이상해졌어. 그건 안다.', '그래도 내 앞에서 내 애한테 쇠를 겨누지는 마.']);
          const r = await ctx.choose('okbun', '…너, 이름이 뭐냐.', [`${ctx.name()}입니다.`, { text: '하솔입니다.', lie: true }, '(말없이 고개를 숙인다)']);
          if (r === 0) { await ctx.say('okbun', ['처음 듣는 이름이다.', '…그래도 거짓말은 안 하는구나. 그거면 들어와.']); ctx.trust('yeommak', 0); }
          else if (r === 1) { await ctx.say('okbun', ['하솔은 나한테 존댓말 안 해.', '…들어와. 거짓말은 밥 먹고 나서 다시 해라.']); }
          else await ctx.say('okbun', ['…들어와. 소금바람 맞으면 잠이 안 온다.']);
          await ctx.fade(true, true);
          await ctx.say('narrator', ['낮은 초가. 화덕에 소금국이 끓는다. 옥분은 국을 두 그릇 푼다.', '하나는 당신 앞에, 하나는 아무도 없는 자리에.']);
          await ctx.say('okbun', ['식기 전에 먹어라.', '…하솔이 아버지 몫이다. 버릇이야. 신경 쓰지 마.']);
          await ctx.say('morae', ['…오빠 아니지.']);
          await ctx.say('okbun', ['모래야, 들어가.', '…그 낫, 하솔이 쓰던 거다. 가져가. 칼보다 낫다.']);
          await ctx.fade(false);
        },
      },
      // r 24: the pillar's flank is too steep to climb, so the shore/waterline at the pillar's foot (~20 m) counts.
      {
        id: 'lighthouse', text: '불지기 등대로 간다', reach: { ...SPOT.lighthouse, r: 24 },
        onComplete: async (ctx) => { jaeheeMeet(ctx, true); },
      },
      {
        id: 'jaehee', text: '불지기 재희를 만난다', talk: 'jaehee',
        onEnter: (ctx) => { jaeheeMeet(ctx, false); },
        onTalk: async (ctx) => {
          await ctx.say('jaehee', ['옥분이가 보냈구나. 손 내밀어.', '…맥이 둘이다. 하나는 빠르고, 하나는 숨어 있다.']);
          await ctx.say('jaehee', ['숨은 쪽이 하솔이다. 아직 안 죽었다.', '너는 그 애 몸에 세 들어 사는 거다. 집세는 나중에 낸다.']);
          await ctx.say('jaehee', ['흰 등에서 쉬면 몸은 낫는다. 대신 장부에 적힌다.', '이 화덕은 적지 않는다. 쉬고 싶으면 여기서 쉬어라.']);
          ctx.restUnlock('lighthouse');
          ctx.restUnlock('yeommak');
        },
      },
    ],
  },
  {
    id: 'M05', title: '첫 계약', chapter: 3, main: true,
    available: (ctx) => ctx.done('M04'),
    reward: {},
    steps: [
      {
        id: 'shrine', text: '해안 동굴의 수몰 사당으로 간다', reach: { ...SPOT.shrine, r: 10 },
        onStart: async (ctx) => { await ctx.say('jaehee', ['수몰 사당에 죽은 신들이 있다.', '말을 걸면 대답한다. 대답은 늘 값이 붙는다.']); },
      },
      {
        id: 'sign', text: '죽은 신 하나와 계약한다', check: (ctx) => !!ctx.vars.signed,
        onStart: async (ctx) => {
          await ctx.say('narrator', ['물에 반쯤 잠긴 석상 셋. 얼굴이 닳아 없어졌다. 누군가의 손이었던 모양이 남아 있다.']);
          const ids = ['hime', 'dolabom', 'ippalmun'];
          const opts = ids.map((g) => `${GODS[g].title} '${GODS[g].name}' — ${GODS[g].skill} / 금기: ${GODS[g].taboo}`);
          const r = await ctx.choose('narrator', '물이 묻는다. 무엇을 쥐겠느냐.', opts);
          const god = ids[r] || 'hime';
          ctx.contract(god, 0);
          ctx.setFlag('contract.first', god);
          await ctx.maleum([`[안내] 계약이 체결되었습니다. ${GODS[god].name}.`, `[안내] 금기: ${GODS[god].taboo}.`]);
          await ctx.whisper('…신이라고 부르지 마. 저것도 전에 사람이었어.');
          ctx.vars.signed = 1;
        },
      },
    ],
  },
  {
    id: 'M06', title: '첫 숙성', chapter: 3, main: true,
    available: (ctx) => ctx.done('M05'),
    reward: { flags: { 'ch3.done': true } },
    steps: [
      {
        id: 'well', text: '빈울 우물의 흰 등으로 간다', reach: { ...SPOT.binulWell, r: 8 },
        onStart: async (ctx) => { await ctx.maleum(['[안내] 숙성 자격이 확인되었습니다.', '[안내] 가까운 흰 등: 빈울 우물.']); },
      },
      { id: 'ripen', text: '…', script: 'firstRipen' },
    ],
  },

  // ================================================================ 4화 소금값
  {
    id: 'M07', title: '소금값', chapter: 4, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M06') && !ctx.demo(),
    reward: { weapon: 'harpoon' }, // 염막 신뢰 1 is set in the work step (trust.set), not added twice
    steps: [
      {
        id: 'work', text: (ctx) => `해안의 일을 돕는다 · 시신 ${ctx.vars.bodies | 0}/3 · 소각 ${Math.min(5, ctx.vars.burned | 0)}/5 · 잠수부 ${ctx.subDone('cave') ? '찾음' : '실종'}`,
        onStart: async (ctx) => {
          await ctx.say('okbun', ['해안에 시신이 밀려왔다. 우리 잠수부들이다.', '그리고 너희 같은 것들이 죽은 자리엔 벌레가 끓어. 태워야 해.', '한 사람은 아직 안 돌아왔다. 해안 동굴 쪽.']);
        },
        onEnter: (ctx) => ctx.coastWork(),
        all: [
          { id: 'bodies', check: (ctx) => (ctx.vars.bodies | 0) >= 3 },
          { id: 'burn', check: (ctx) => (ctx.vars.burned | 0) >= 5, on: { 'corpse:burn': (ctx) => { ctx.vars.burned = (ctx.vars.burned | 0) + 1; } } },
          {
            id: 'cave', reach: { ...SPOT.coastCave, r: 9 },
            onDone: async (ctx) => {
              await ctx.say('narrator', ['동굴 안쪽, 그물에 감긴 잠수부가 바위에 기대 숨을 쉬고 있다. 아직 살아 있다.', '당신이 그를 끌어내는 동안 그는 한 번도 당신 얼굴을 보지 않는다.']);
            },
          },
        ],
        onComplete: async (ctx) => {
          ctx.trustSet('yeommak', 1);
          await ctx.fade(true, true);
          await ctx.say('narrator', ['밤. 염막 공동 화덕. 처음으로 원주민들이 당신에게 자리를 비켜 준다.', '소금국이 돈다. 누구도 고맙다고 하지 않는다. 대신 국그릇이 당신 앞에서 멈춘다.']);
          await ctx.say('okbun', ['먹어라. 오늘은 네가 건져 온 사람들 몫이다.']);
          await ctx.say('narrator', ['잿빛 사냥개 한 마리가 당신 발치에 엎드린다. 하솔의 개, 잿불이다.']);
          await ctx.whisper('…잿불. 너 알아보는구나. …반만.');
          ctx.join('jaebul');
          await ctx.fade(false);
        },
      },
    ],
  },
  {
    id: 'M08', title: '작황표', chapter: 4, main: true,
    available: (ctx) => ctx.done('M07'),
    reward: { flags: { 'charm.slot3': true } },
    steps: [
      { id: 'rank', text: '…', script: 'rankReveal' },
      {
        id: 'jihan', text: '서지한을 찾아간다', talk: 'jihan',
        onTalk: async (ctx) => {
          await ctx.say('jihan', ['봤어요. 4위래요. 넷 중에.', '…상관없어요. 당신 다리 봐요. 또 피 나잖아요. 아니, 수액인가.']);
          await ctx.say('jihan', ['같이 다녀요. 내가 있으면 적어도 혼자 죽지는 않아요.']);
          const f = ctx.fourth();
          if (f && !ctx.flag('taken.' + f)) await ctx.say(f, f === 'yunchae' ? ['저도 갈게요. 불은 제가 들게요.'] : f === 'byeongtae' ? ['늙은이도 짐은 들 수 있소. 느려도.'] : ['저도요. 둘보다 셋이 관측 수가 높아요. …농담이에요.']);
          ctx.join('jihan');
          if (f) ctx.join(f);
        },
      },
    ],
  },
  {
    id: 'M09', title: '떠도는 시체', chapter: 4, main: true,
    available: (ctx) => ctx.done('M08'),
    reward: {},
    steps: [
      {
        id: 'flat', text: '소금 갯벌로 간다', reach: { ...SPOT.saltFlat, r: 45 },
        onStart: async (ctx) => { await ctx.say('okbun', ['늘봄이 내려왔다. 하늘에서 수십 년 돌던 시체 고래야.', '그게 갯벌에 누우면 바다가 숨을 못 쉰다.']); },
      },
      { id: 'boss', text: '좌초한 늘봄과 싸운다', ctrl: 'boss', boss: { id: 'neulbom', x: 430, z: 660, r: 45, stand: 'shell', count: 3 }, event: { type: 'boss:dead', match: (p) => p.id === 'neulbom' } },
      {
        id: 'choice', text: '늘봄의 숨을 정한다', check: (ctx) => !!ctx.vars.chosen,
        onStart: async (ctx) => {
          await ctx.say('narrator', ['늘봄의 숨구멍이 아직 열렸다 닫힌다. 거대한 눈이 소금물 속에서 당신을 본다.']);
          await ctx.say('jaehee', ['숨통을 끊으면 바다가 산다. 대신 소금비가 끝난다. 염막은 굶는다.', '잠재우면 해안은 독으로 남는다. 우리 신앙도 남는다.']);
          const r = await ctx.choose('narrator', '늘봄을 어떻게 하겠는가.', ['숨통을 끊는다', '잠재운다']);
          if (r === 0) { ctx.setFlag('neulbom.kill', true); ctx.essence(800); await ctx.say('okbun', ['…끊었구나. 내일부터 소금이 귀해지겠다.', '그래도 바다 냄새가 돌아오면, 애들은 좋아하겠지.']); }
          else { ctx.setFlag('neulbom.sleep', true); ctx.trust('yeommak', 1); await ctx.say('jaehee', ['잠재웠다. 우리 어머니들이 그랬듯이.', '너는 마름이 바라는 쪽을 고르지 않았다.']); if (ctx.st.contracts?.slots?.includes('hime')) await ctx.whisper('…희미가 웃었어. 처음 봤어, 그거.'); }
          ctx.vars.chosen = 1;
          try { ctx.game.sys.bosses?.choose?.('neulbom', r === 0 ? 'end' : 'sleep'); } catch (_) { /* bosses optional */ }
        },
      },
      { id: 'harvest', text: '…', script: 'coastHarvest' },
    ],
  },

  // ================================================================ 5화 쇠울음
  {
    id: 'M10', title: '쇠울음', chapter: 5, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M09'),
    reward: { weapon: 'axe', trust: { soeul: 1 } },
    steps: [
      { id: 'village', text: '쇠울음 광산촌으로 간다', reach: { ...SPOT.soeul, r: 28 } },
      {
        id: 'soemal', text: '외눈 대장장이를 찾는다', talk: 'soemal',
        onTalk: async (ctx) => {
          await ctx.say('soemal', ['…하늘 쇠.', '그거 내려놔 봐.']);
          await ctx.say('narrator', ['쇠말은 쇠파이프를 한참 들여다본다. 손이 한 번 떨리고, 멈춘다.', '그는 아무 말 없이 화덕에 쇠를 넣고, 두드리고, 식힌다. 손잡이에 가죽이 감긴다.']);
          await ctx.say('soemal', ['이제 네 손에 맞는다.', '…무서웠다. 하늘에서 떨어진 쇠는 다 마름 거라고 들었거든.', '두드려 보니 그냥 쇠다. 쇠는 거짓말 안 한다.']);
          ctx.setFlag('pipe.mended', true);
          ctx.restUnlock('smithy');
          await ctx.say('soemal', ['광장 게시판에 마름 의뢰서가 붙었다. 다들 그걸 받아.', '받기 전에 읽어라. 끝까지.']);
        },
      },
      {
        id: 'terms', text: '광장 게시판의 의뢰서를 읽는다',
        interact: {
          pos: { ...SPOT.board }, label: '의뢰서 읽기', radius: 3.5,
          onInteract: async (ctx) => {
            const res = await ctx.letter({ to: '수행자 귀하', from: TERMS.from, title: TERMS.title, body: TERMS.body, scroll: true, kind: 'scroll' });
            const read = !!res?.scrolledToEnd;
            const opts = read ? ['서명한다', '부속 조항 7 삭제를 요청한다'] : ['서명한다'];
            const r = await ctx.choose('maleum', '[안내] 의뢰서에 서명하시겠습니까.', opts, { voice: 'maleum' });
            if (read && r === 1) {
              ctx.setFlag('terms.struck', true);
              await ctx.maleum(['[안내] 조항 삭제 요청이 접수되었습니다.', '[안내] …요청이 승인되었습니다.', '[경고] 승인 사유: 기록 없음.']);
              await ctx.say('soemal', ['끝까지 읽었냐.', '…읽었으면 됐다.']);
            } else {
              ctx.setFlag('terms.accepted', true);
              await ctx.maleum(['[안내] 서명이 확인되었습니다.', '[안내] 성실한 수행을 기대합니다.']);
              if (read) await ctx.whisper('…읽고도 서명했어. 너 그거 알아.');
            }
          },
        },
      },
    ],
  },
  {
    id: 'M11', title: '과심석', chapter: 5, main: true,
    available: (ctx) => ctx.done('M10'),
    reward: { flags: { 'contract.slot2': true, 'ability.cloak': true } },
    steps: [
      {
        id: 'escort', text: (ctx) => ctx.vars.escortText || '광부 둘을 갱도 끝까지 데려간다', ctrl: 'mineEscort', check: (ctx) => !!ctx.vars.escortDone,
        onStart: async (ctx) => { await ctx.say('soemal', ['과심석을 캐러 둘이 내려간다. 같이 가라.', '둘 다 데리고 나와. 하나만 나오면 하나도 안 나온 거다.']); },
      },
      { id: 'gate', text: '장부의 문으로 올라간다', reach: { ...SPOT.ledgerGate, r: 16 } },
      {
        id: 'wind', text: '문 위의 바람과 마주한다', check: (ctx) => !!ctx.vars.windDone,
        onStart: async (ctx) => {
          await ctx.say('narrator', ['거대한 아치 위에 찢어진 돛 같은 것이 걸려 있다. 바람이 없는데 그것만 펄럭인다.']);
          const slots = ctx.st.contracts?.slots || [];
          const left = ['hime', 'dolabom', 'ippalmun'].filter((g) => !slots.includes(g));
          const opts = [`바람의 잔해 '꼬리바람' — ${GODS.kkoribaram.skill} / 금기: ${GODS.kkoribaram.taboo}`, ...left.map((g) => `${GODS[g].title} '${GODS[g].name}' — 금기: ${GODS[g].taboo}`), '아무것도 쥐지 않는다'];
          const ids = ['kkoribaram', ...left, null];
          const r = await ctx.choose('narrator', '두 번째 손이 비어 있다.', opts);
          const god = ids[r];
          if (god) { ctx.contract(god, 1); await ctx.maleum([`[안내] 계약 슬롯 2 개방. ${GODS[god].name}.`]); }
          else { ctx.refusal(); await ctx.maleum(['[안내] 계약을 보류하였습니다.']); }
          ctx.ability('cloak');
          await ctx.say('narrator', ['돛 조각이 당신 어깨에 내려앉는다. 낙하 망토. 떨어질 때 펼칠 수 있다.']);
          ctx.vars.windDone = 1;
        },
      },
    ],
    onDone: async (ctx) => {
      if (ctx.flag('terms.accepted') && !ctx.flag('terms.collected')) {
        ctx.setFlag('terms.collected', true);
        const pool = ['jaebul', 'jihan'].filter((id) => !ctx.flag('taken.' + id));
        const lost = pool[Math.floor(Math.random() * pool.length)] || 'jihan';
        ctx.setFlag('taken.' + lost, true);
        ctx.setFlag('terms.lost', lost);
        ctx.leave(lost);
        ctx.npcShow(lost, false);
        await ctx.maleum(['[안내] 보상 수령이 확인되었습니다.', '[안내] 부속 조항 7을 이행합니다.', `[안내] 동행자 '${MAIN_NPCS[lost].name}'의 소유권이 이전되었습니다.`]);
        await ctx.whisper('…읽었어야 했어.');
      }
      await ctx.cliff(5);
    },
  },

  // ================================================================ 6화 작황 1위
  {
    id: 'M12', title: '습격', chapter: 6, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M11'),
    // B4 1000 진액은 bosses 가 처치 시 지급한다. 통지와 setStage(2)는 이 퀘스트가 맡는다.
    reward: { flags: { 'charm.slot4': true } },
    steps: [
      {
        id: 'raid', text: (ctx) => ctx.vars.raidText || '쇠울음 광장을 지킨다', ctrl: 'sweetGangRaid', check: (ctx) => !!ctx.vars.raidDone,
        onStart: async (ctx) => {
          await ctx.say('minkyu', ['오랜만이에요. 숫자 봤어요. 많이 올랐더라.', '단맛패라고 불러요, 우리를. 이름은 원주민들이 붙였어.', '광장 사람들 실적이 좀 필요해요. 비켜 줄래요.']);
          await ctx.say('soemal', ['…쇠 들어.']);
        },
      },
      { id: 'boss', text: '작황 1위 탁민규와 싸운다', ctrl: 'boss', boss: { id: 'minkyu', x: 520, z: -220, r: 24, stand: 'hunter', count: 1 }, event: { type: 'boss:dead', match: (p) => p.id === 'minkyu' } },
      {
        id: 'after', text: '광장을 수습한다', check: (ctx) => !!ctx.vars.afterDone,
        onStart: async (ctx) => {
          ctx.setFlag('boss.minkyu', true);
          await ctx.say('minkyu', ['1위면… 집에 보내 준다며.', '…정확하다고 했잖아.']);
          await ctx.say('narrator', ['탁민규의 몸이 과피처럼 갈라진다. 갈라진 틈에서 흰 종잇조각이 쏟아진다. 그것으로 끝이다.']);
          await ctx.fade(true, true);
          const healer = ctx.flag('taken.jihan') ? 'soemal' : 'jihan';
          if (healer === 'jihan') {
            await ctx.say('jihan', ['앉아요. 꿰맬게요. 실은 원주민들한테 얻었어요.', '…아파도 움직이지 마요. 그래요. 잘하고 있어요.', '당신 1위래요. 축하 안 할게요.']);
          } else {
            await ctx.say('soemal', ['앉아. 꿰매는 건 쇠 다루는 거랑 같다.', '…서지한이라는 사람이 하던 걸 봤다. 흉내만 낸다.']);
          }
          await ctx.fade(false);
          await ctx.cliff(6);
          ctx.stage(2);
          ctx.vars.afterDone = 1;
        },
      },
    ],
  },

  // ================================================================ 7화 젖은 성소
  {
    id: 'M13', title: '순례자 길', chapter: 7, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M12'),
    reward: { flags: { 'hearth.iki': true } },
    steps: [
      { id: 'temple', text: '젖은 성소 숲의 이끼사원으로 간다', reach: { ...SPOT.ikiTemple, r: 22 } },
      {
        id: 'iryeong', text: '젖은 손 사제를 만난다', talk: 'iryeong',
        onTalk: async (ctx) => {
          await ctx.say('iryeong', ['마른 손으로 오셨군요. 물에 담그고 앉으세요.']);
          await ctx.say('narrator', ['이령이 당신 손을 물그릇에 넣는다. 차갑다. 그리고 오래 잡고 있는다.']);
          await ctx.say('iryeong', ['물이 당신 안의 둘을 기억하라고 비는 겁니다. 잊으라고 비는 게 아니라.', '어머니는 성소 물 밑에 계십니다. 그분께 가려면 순례자 길을 지나야 합니다.', '순례자들은 눈이 없습니다. 걸으세요. 뛰지 말고, 구르지 말고.']);
          ctx.restUnlock('iki');
          ctx.restUnlock('pilgrim');
        },
      },
      { id: 'stealth', text: (ctx) => ctx.vars.stealthText || '순례자 길을 소리 없이 지난다', ctrl: 'stealthWalk', check: (ctx) => !!ctx.vars.stealthDone },
      {
        id: 'memory', text: '동행자와 숨을 고른다', check: (ctx) => !!ctx.vars.memDone,
        onStart: async (ctx) => {
          const f = ctx.fourth();
          const who = f && !ctx.flag('taken.' + f) && !(f === 'boreum' && ctx.flag('boreum.harvested')) ? f : (ctx.flag('taken.jihan') ? null : 'jihan');
          const deaths = ctx.st.ledger?.deaths | 0;
          if (who === 'yunchae') await ctx.say('yunchae', ['저 이상한 거 기억해요.', deaths ? `당신이 ${deaths}번 죽는 거. 매번 다른 데서. 근데 당신은 매번 살아 있어요.` : '당신이 넘어지는 거. 근데 당신은 안 넘어졌대요.', '상태창은 0회래요. 그쵸. 그럼 제가 미친 거죠.']);
          else if (who) await ctx.say(who, ['…이상하지. 이 길, 처음 같지가 않아.', deaths ? `너 몇 번 죽었어. 나는 ${deaths}번 본 것 같아.` : '꿈에서 본 길 같아.']);
          await ctx.whisper('…상태창은 되감김 0회래. 거짓말이야.');
          ctx.vars.memDone = 1;
        },
      },
    ],
  },
  {
    id: 'M14', title: '잠긴 어머니', chapter: 7, main: true,
    available: (ctx) => ctx.done('M13'),
    reward: { essence: 700 },
    steps: [
      { id: 'mother', text: '수몰 성소의 잠긴 어머니에게 간다', reach: { ...SPOT.drownedShrine, r: 26 } },
      { id: 'talk', text: '…', script: 'drownedMotherTalk' },
    ],
    onDone: async (ctx) => { await ctx.cliff(7); },
  },

  // ================================================================ 8화 재눈
  {
    id: 'M15', title: '빙막', chapter: 8, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M14'),
    reward: { flags: { 'hearth.bingmak': true } },
    steps: [
      { id: 'camp', text: '재눈 고원의 빙막으로 간다', reach: { ...SPOT.bingmak, r: 22 } },
      {
        id: 'seolah', text: '빙막의 지도자를 만난다', talk: 'seolah',
        onTalk: async (ctx) => {
          await ctx.say('seolah', ['한설아. 여기 책임자야. 책임질 게 별로 없지만.', '몇 번 죽었어. …대답 안 해도 돼. 다들 상태창은 0이래.']);
          await ctx.fade(true, true);
          await ctx.say('narrator', ['눈보라 속 천막. 낙과 열두 명이 냄비 하나를 둘러앉는다. 라면 한 봉지.', '면은 열두 가닥씩 나눈다. 국물은 가장 늦게 온 사람, 당신 차례다.']);
          await ctx.say('seolah', ['맛있지. 원래 맛보다 맛있어. 기억이 반찬이라서 그래.', '…그 기억 팔지 마. 여기 사람들 다 그거 팔고 후회해.']);
          await ctx.fade(false);
          await ctx.say('seolah', ['봉화 얘기 해 줄게. 섬 다섯 군데에 탑이 있어. 원래 원주민 불이었대.', '그걸 원주민이랑 같이 붙이면, 그 날은 마름 글자가 안 떠. 단맛도 좀 빠지고.', '혼자 붙이면 반만 돼. 불은 원래 둘이 지키는 거래.']);
          ctx.restUnlock('bingmak');
        },
      },
      {
        id: 'forest', text: '얼어붙은 낙과의 숲으로 간다', reach: { ...SPOT.frozenForest, r: 28 },
        onComplete: async (ctx) => { await ctx.say('narrator', ['얼음 속에 사람들이 서 있다. 모두 손을 앞으로 내밀고 있다. 상태창을 열던 자세다.']); },
      },
    ],
  },
  {
    id: 'M16', title: '무명', chapter: 8, main: true,
    available: (ctx) => ctx.done('M15'),
    reward: {},
    steps: [
      { id: 'cave', text: '얼음동굴, 무명의 굴로 간다', reach: { ...SPOT.mumyeongCave, r: 14 }, onComplete: (ctx) => { ctx.setFlag('mumyeong.met', true); ctx.npcShow('mumyeong', true); } },
      {
        id: 'talk', text: '이름 칸이 비어 있는 자와 이야기한다', talk: 'mumyeong',
        onTalk: async (ctx) => {
          const burned = ctx.st.origin?.burnedLetters || [];
          const deaths = ctx.st.ledger?.deaths | 0;
          await ctx.say('mumyeong', ['□□. 내 이름 칸이다. 다 태웠다.', '너는 아직 남았구나.']);
          if (burned.length) await ctx.say('mumyeong', [`'${burned[0]}'. 네가 판 글자다.`, '마름은 그 글자로 너를 불렀던 사람들의 목소리까지 가져갔다.']);
          else await ctx.say('mumyeong', ['아직 한 글자도 안 팔았구나.', '…그럼 너는 나보다 멀리 갈 수도 있다.']);
          await ctx.say('mumyeong', [`너는 ${deaths}번 죽었다. 상태창은 0이라고 하겠지.`, '나는 이 섬을 처음부터 다시 걸은 적이 있다. 너처럼. 너보다 먼저.', '다 태우면 쭉정이가 된다. 쭉정이는 거둬지지 않는다. 대신 아무도 아니게 된다.']);
          const r = await ctx.choose('mumyeong', '뿌리까지 가면 나는 그 앞에 선다. 너는 나를 어떻게 하겠느냐.', ['손을 잡는다', '칼을 겨눈다']);
          if (r === 0) { ctx.setFlag('mumyeong.ally', true); await ctx.say('mumyeong', ['…차갑지. 미안하다.', '뿌리에서 보자. 나는 촉수를 끌겠다. 너는 핵을 부숴라.']); }
          else { ctx.setFlag('mumyeong.ally', false); ctx.setFlag('mumyeong.enemy', true); await ctx.say('mumyeong', ['그래. 그게 맞을지도 모른다.', '뿌리에서 보자. 나는 네가 쥔 것으로 너를 벨 것이다.']); }
          await ctx.whisper('…저 사람, 너야. 다른 판의 너.');
        },
      },
    ],
  },
  {
    id: 'M17', title: '첫 봉화', chapter: 8, main: true,
    available: (ctx) => ctx.done('M16'),
    reward: {},
    steps: [
      {
        id: 'beacon5', text: (ctx) => (ctx.beaconNative(5) ? `재눈 봉화탑에 ${josa(ctx.npcName(BELL_SPOTS[5].native), '과', '와')} 함께 불을 붙인다` : '재눈 봉화탑에 불을 붙인다 (혼자면 반만 탄다)'),
        check: (ctx) => beaconLit(ctx, 5),
        interact: { pos: { x: BELL_SPOTS[5].x, z: BELL_SPOTS[5].z }, label: '봉화 점화', radius: 6, priority: 2, onInteract: (ctx) => ctx.lightBeacon(5) },
      },
    ],
    onDone: async (ctx) => { await ctx.cliff(8); },
  },

  // ================================================================ 9화 낙과의 뜻
  {
    id: 'M18', title: '소금 대야', chapter: 9, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M17'),
    reward: { flags: { 'beacons.shown': true } },
    steps: [
      {
        id: 'village', text: '염막으로 돌아간다', reach: { ...SPOT.yeommak, r: 32 },
        onComplete: async (ctx) => { await ctx.say('narrator', ['마을이 조용하다. 그물 손질하는 소리도, 아이들 소리도 없다.']); },
      },
      {
        id: 'okbun', text: '옥분을 찾는다', talk: 'okbun',
        onTalk: async (ctx) => { await ctx.say('okbun', ['왔구나. 이리 와라.', '…얼굴 좀 보자.']); },
      },
      { id: 'basin', text: '…', script: 'basinReveal' },
    ],
  },
  {
    id: 'M19', title: '봉화', chapter: 9, main: true,
    available: (ctx) => ctx.done('M18'),
    reward: {},
    steps: [
      {
        id: 'beacons', text: (ctx) => `봉화탑 네 곳에 불을 붙인다 (${[1, 2, 3, 4].filter((n) => beaconLit(ctx, n)).length}/4) · 끝불 오두막은 언제든 갈 수 있다`,
        all: [1, 2, 3, 4].map((n) => ({
          id: 'b' + n, check: (ctx) => beaconLit(ctx, n),
          interact: { pos: { x: BELL_SPOTS[n].x, z: BELL_SPOTS[n].z }, label: '봉화 점화', radius: 6, priority: 2, onInteract: (ctx) => ctx.lightBeacon(n) },
        })),
      },
    ],
  },
  {
    id: 'M20', title: '하강', chapter: 9, main: true,
    available: (ctx) => ctx.done('M18'),
    reward: { regain: true },
    steps: [
      {
        id: 'hut', text: '깊은목 남쪽 테두리, 끝불 오두막으로 간다', reach: { ...SPOT.emberHut, r: 14 },
        onStart: async (ctx) => { if (ctx.active('M19')) await ctx.say('okbun', ['봉화는 다 올리고 가라.', '…아니다. 네가 정해라. 다만 우리를 데려가라.']); },
        onComplete: (ctx) => ctx.restUnlock('emberhut'),
      },
      { id: 'descent', text: '…', script: 'descent' },
      {
        id: 'floors', text: '깊은목 B1, B2를 지나 아래로', check: (ctx) => ctx.abyssFloor() >= 3,
      },
    ],
    onDone: async (ctx) => { await ctx.cliff(9); },
  },

  // ================================================================ 10화 뿌리
  {
    id: 'M21', title: '잔향의 층', chapter: 10, main: true, chapterStart: true,
    available: (ctx) => ctx.done('M20'),
    reward: {},
    steps: [
      { id: 'platform', text: '끝나지 않는 승강장을 지난다', script: 'platform' },
      { id: 'self', text: '…', script: 'selfMeet' },
    ],
  },
  {
    id: 'M22', title: '뿌리', chapter: 10, main: true,
    available: (ctx) => ctx.done('M21'),
    reward: {},
    steps: [
      { id: 'boss', text: '마름의 심장, 뿌리를 부순다', ctrl: 'boss', boss: { id: 'root', x: 0, z: 0, r: 36, interior: 4, stand: 'shell', count: 3 }, event: { type: 'boss:dead', match: (p) => p.id === 'root' } },
      { id: 'final', text: '…', script: 'hasolFinal' },
    ],
  },

  // ================================================================ side S01–S06 유품 전달
  ...RELICS.map(relicQuest),

  // ================================================================ side S07–S12
  {
    id: 'S07', title: '불 꺼진 편의점', chapter: 4, main: false,
    available: (ctx) => ctx.done('M07') && (ctx.flag('echo.escaped') || ctx.flag('quota.on')),
    reward: { salt: 30 },
    steps: [
      {
        // abyss.js sets 'echo.escaped' (a counter, >= 1) on a successful exit and emits 'echo:escape' {success}.
        id: 'escape', text: '잔향의 방, 불 꺼진 편의점에서 빠져나온다', flag: 'echo.escaped',
        event: { type: 'echo:escape', match: (p) => !!(p && p.success) },
        onStart: async (ctx) => { await ctx.maleum(['[안내] 필수 할당 미달 시 잔향의 방으로 이송됩니다.', '[안내] 쉼터(흰 등)에서 이송을 요청할 수 있습니다.']); },
      },
    ],
    onDone: async (ctx) => { await ctx.whisper('…그 차임 소리. 네 기억이었어. 출입문.'); },
  },
  {
    id: 'S08', title: '실종 잠수부의 그물', chapter: 4, main: false,
    available: (ctx) => ctx.done('M07'),
    reward: { trust: { yeommak: 1 } },
    steps: [
      {
        id: 'net', text: '해안 동굴 깊은 곳의 그물을 걷는다',
        interact: {
          pos: { ...SPOT.coastCaveDeep }, label: '그물 걷기', radius: 4,
          onInteract: async (ctx) => { await ctx.say('narrator', ['바위에 걸린 그물 안에 잠수부 한 사람. 오래전에 숨을 멈췄다.', '그물 매듭이 손에 익다. 하솔의 손이 먼저 매듭을 푼다.']); await ctx.whisper('…갈매 아저씨야. 나 잠수 가르쳐 준 사람.'); },
        },
      },
      {
        id: 'okbun', text: '옥분에게 알린다', talk: 'okbun',
        onTalk: async (ctx) => { await ctx.say('okbun', ['갈매구나.', '…그 그물, 하솔이 매듭 맨 거다. 그 애가 처음 맨 그물이야.', '고맙다. 이제 묻어 줄 수 있겠다.']); },
      },
    ],
  },
  {
    id: 'S09', title: '쇠말의 눈', chapter: 5, main: false,
    available: (ctx) => ctx.done('M11'),
    reward: { flags: { soemalEye: true, 'smith.eye': true } }, // data/items.js +3 cost: flagAlt 'smith.eye'
    steps: [
      {
        id: 'stone', text: '과심석 하나를 구해 온다', check: (ctx) => (ctx.st.items?.coreStone | 0) >= 1 || ctx.flag('coreStone.found'),
        interact: {
          pos: { x: 712, z: -150 }, label: '과심석 캐기', radius: 4,
          onInteract: async (ctx) => { await ctx.say('narrator', ['갱도 끝의 붉은 결정. 손을 대자 맥박처럼 미지근하다.']); ctx.setFlag('coreStone.found', true); },
        },
      },
      {
        id: 'give', text: '쇠말에게 과심석을 건넨다', talk: 'soemal',
        onTalk: async (ctx) => {
          if ((ctx.st.items?.coreStone | 0) >= 1) ctx.st.items.coreStone--;
          await ctx.say('soemal', ['…눈을 만들라고.', '이 돌로 의안을 깎으면 쇠의 결이 보인다더군. 해 보지.']);
          await ctx.fade(true, true);
          await ctx.say('narrator', ['밤새 망치 소리. 새벽에 쇠말은 붉은 눈 하나를 끼우고 나온다.']);
          await ctx.fade(false);
          await ctx.say('soemal', ['보인다. 네 쇠의 결도.', '이제 더 깊게 다듬어 줄 수 있다. 셋째 단까지.']);
        },
      },
    ],
  },
  {
    id: 'S10', title: '노병태의 마지막 택배', chapter: 8, main: false,
    available: (ctx) => ctx.flag('party.fourth') === 'byeongtae' && !ctx.flag('taken.byeongtae') && ctx.done('M15'),
    reward: { flags: { 'trait.carried_back.plus': true } },
    steps: [
      {
        id: 'parcel', text: '노병태의 짐을 받는다', talk: 'byeongtae',
        onTalk: async (ctx) => { await ctx.say('byeongtae', ['상자 하나가 남았소. 떨어질 때 품에 안고 있던 거요.', '받는 사람이 빙막에 있다더군. 이름은 모르오. 주소는 이 섬 어디라고만.', '같이 가 주겠소. 늙은이 걸음이라도.']); },
      },
      {
        id: 'walk', text: '노병태와 함께 빙막의 피난민 천막까지 간다', reach: { x: -132, z: -650, r: 8 },
        onEnter: (ctx) => ctx.npcFollow('byeongtae', true),
        onComplete: (ctx) => ctx.npcFollow('byeongtae', false),
      },
      {
        id: 'hand', text: '상자를 연다', check: (ctx) => !!ctx.vars.opened,
        onStart: async (ctx) => {
          await ctx.say('narrator', ['송장에는 받는 사람 칸이 비어 있다. 상자 안에는 아이 운동화 한 켤레.']);
          await ctx.say('byeongtae', ['손주 놈 거요. 생일 선물. 다음 달이었지.', '…받는 사람이 없으니, 여기 아이 하나 주시구려. 빙막에도 아이는 있소.', '사십 년 동안 한 번도 반송 안 했소. 이번에도 안 할 거요.']);
          ctx.vars.opened = 1;
        },
      },
    ],
  },
  {
    id: 'S11', title: '관측 수 10만', chapter: 4, main: false,
    available: (ctx) => ctx.flag('party.fourth') === 'boreum' && !ctx.flag('taken.boreum') && ctx.done('M08'),
    reward: { flags: { 'trait.observed': true } },
    steps: [
      {
        id: 'watch', text: (ctx) => `강보름과 함께 극적인 순간을 만든다 · 관측 ${Math.min(10, ctx.vars.watch | 0)}/10`,
        check: (ctx) => (ctx.vars.watch | 0) >= 10,
        on: {
          'combat:execute': (ctx) => { ctx.vars.watch = (ctx.vars.watch | 0) + 1; },
          'combat:parry': (ctx) => { ctx.vars.watch = (ctx.vars.watch | 0) + 1; },
          'boss:dead': (ctx) => { ctx.vars.watch = (ctx.vars.watch | 0) + 3; },
        },
        onStart: async (ctx) => { await ctx.say('boreum', ['마무리 일격 한 번, 튕겨내기 한 번이 다 숫자예요.', '열 번만. 열 번이면 십만이 될 것 같아요. 새가 그랬어요.']); },
      },
      {
        id: 'end', text: '…', check: (ctx) => !!ctx.vars.ended,
        onStart: async (ctx) => {
          await ctx.say('boreum', ['봤어요. 십만이에요. 다들 보고 있어요.', '…이상하다. 하나도 안 기뻐요.']);
          await ctx.maleum(['[안내] 관측 목표 달성 개체를 확인하였습니다.', '[안내] 수확을 개시합니다.']);
          await ctx.say('narrator', ['강보름의 피부가 매끈하게 빛난다. 웃는 얼굴로 굳는다. 손에 쥔 휴대폰 화면에 숫자 하나가 계속 올라간다.']);
          ctx.setFlag('boreum.harvested', true);
          ctx.leave('boreum');
          ctx.npcShow('boreum', false);
          await ctx.whisper('…보지 마. 너도 보이는 거야, 지금.');
          ctx.vars.ended = 1;
        },
      },
    ],
    // the reward flag alone is never read by stats: grant the trait itself ('observed', stats.addTrait)
    onDone: async (ctx) => { ctx.trait?.('observed'); },
  },
  {
    id: 'S12', title: '재희의 사제단', chapter: 4, main: false,
    available: (ctx) => ctx.done('M05'),
    reward: { salt: 200 },
    steps: [
      {
        id: 'rubbings', text: (ctx) => `죽은 신의 비문을 탁본한다 (${ctx.subCount(['t1', 't2', 't3', 't4', 't5', 't6'])}/6)`,
        onStart: async (ctx) => { await ctx.say('jaehee', ['불지기는 원래 열두 명이었다. 지금은 나 하나다.', '죽은 신들 비문을 떠 와라. 여섯. 우리 사제단이 쓰던 이름들이다.']); },
        all: [
          { x: 704, z: 766, t: '희미' }, { x: 756, z: -372, t: '꼬리바람' }, { x: -752, z: -452, t: '잠김' },
          { x: 46, z: -752, t: '벙어리종' }, { x: 8, z: 206, t: '끝불' }, { x: -306, z: 296, t: '저울' },
        ].map((s, i) => ({
          id: 't' + (i + 1),
          interact: { pos: { x: s.x, z: s.z }, label: '비문 탁본', radius: 3.5, onInteract: async (ctx) => { await ctx.say('narrator', [`돌에 새겨진 이름. '${s.t}'. 그 아래 작은 글씨로 사람 이름 하나와 숙성 단계가 적혀 있다.`]); } },
        })),
      },
      {
        id: 'back', text: '탁본을 재희에게 가져간다', talk: 'jaehee',
        onTalk: async (ctx) => { await ctx.say('jaehee', ['봤느냐. 신들 이름 밑에 사람 이름.', '먼저 1위였던 자들이다. 거둬져서 껍데기만 남은 자들. 우리는 그걸 신이라 불렀다.', '…알면서도 빌었다. 빌 데가 그것밖에 없었으니까.']); },
      },
    ],
  },
];

export const QUEST_BY_ID = Object.fromEntries(QUESTS.map((q) => [q.id, q]));

// Lines remembered for the credits (who said what that stayed).
export const MAIN_LINES = [
  { quest: 'M01', who: '서지한', text: '떨리는 건 아직 살아 있다는 거예요.' },
  { quest: 'M04', who: '옥분', text: '그래도 내 앞에서 내 애한테 쇠를 겨누지는 마.' },
  { quest: 'M07', who: '옥분', text: '오늘은 네가 건져 온 사람들 몫이다.' },
  { quest: 'M10', who: '쇠말', text: '두드려 보니 그냥 쇠다.' },
  { quest: 'M15', who: '한설아', text: '기억이 반찬이라서 그래.' },
  { quest: 'M18', who: '옥분', text: '아직 따뜻하구나.' },
];

export const CREDITS = [
  ['', '낙과 — 수확되지 않을 것'],
  ['몸의 주인', '하솔'],
  ['염막', '옥분 · 모래 · 잠수부들'],
  ['불지기', '재희'],
  ['쇠울음', '쇠말과 광부들'],
  ['이끼사원', '이령'],
  ['빙막', '한설아와 열두 사람'],
  ['같이 떨어진 사람들', '서지한 · 윤채 · 노병태 · 강보름 · 탁민규 · 이도하'],
  ['이름 없는 자', '□□'],
  ['그리고', '잿불'],
];

/** For tools: total Korean text volume per NPC id in quest scripts is checked by story.test.mjs. */
export const RIPEN_LINES = RIPEN_WHISPER;
