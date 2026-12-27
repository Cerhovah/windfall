// Boss data (GDD 13, 14.2, 14.4, 17). Numbers here are the tuning surface for systems/bosses.js.
// Times in seconds, distances in metres, damage is raw boss attack power (combat applies player mitigation).
// Fairness rules enforced by tools/bosses.check.mjs: every windup (after phase speed multipliers) >= 0.6 s,
// every attack has a recovery window, no attack hits without a telegraph.
//
// Text: s1/s2/s3 = maleum stage (GDD 5.3). Lines are complete notification strings (header included).
// say lines go through game.maleum.stack; voice lines are spoken by characters (subtitle channel).

export const BOSS_ORDER = ['scale', 'neulbom', 'minkyu', 'root'];

// Shared rules (GDD 8.8, 8.9, 13 common)
export const BOSS_COMMON = {
  damageTakenMul: 0.85,      // GDD 8.8 x0.85 — applied ONCE by combat (hitDamage boss:true); bosses only apply it when hit.bossReduced === false
  breakTime: 3.0,            // broken (executable) duration
  poiseDecayDelay: 2.0,
  poiseDecayRate: 8,
  parryPoise: 30,            // player parry adds +30 to a boss's poise gauge
  phaseInvuln: 1.2,          // invulnerable transition
  phaseShot: 1.0,            // short rig.playShot during the transition
  introShot: 3.2,            // first encounter intro
  retryShot: 0.6,            // retry: short appearance only
  minWindup: 0.6,
  fogWallHeight: 14,
  triggerInset: 3,           // start when the player is this far inside the arena edge
  hudThrottle: 0.08,
  // 자유 탐험 전용 (이야기 모드는 쓰지 않는다)
  openPlunge: { mul: 2.0, hpFrac: 0.12, window: 0.5 }, // 내려찍기 상한: 부위 배율 앞 공격력 ×2, 부위 배율까지 곱한 뒤 최대 체력의 12%. window(초) 안의 여러 부위 타격은 한 번으로 친다
  openBreakGrow: 1.2,        // 붕괴할 때마다 붕괴 한도 ×1.2 (그 싸움 동안)
  openCoreQuiet: 3.0,        // 뿌리 2단계: 핵이 부서지면 이 시간 동안 새 뿌리 줄기가 솟지 않는다
};

export const BOSSES = {
  // ------------------------------------------------------------------ B1
  scale: {
    id: 'scale', name: "선별관 '저울'", short: '저울', epithet: '선별장', chapter: 2, quest: 'M03',
    arena: { x: -300, z: 330, r: 28 },
    // 자유 탐험: 첫 쉼터(-280, 345)와 선별장 문(-300, 300)이 안개 벽 안에 들지 않게 고원 서쪽으로 옮긴 작은 자리. mark = 도전 표식(자리 중심 기준).
    open: { name: '저울', epithet: '낙과 들판', level: 5, hp: 1700, defense: 32, dmg: 0.75, hitCap: 30, fanOnce: true, arena: { x: -310, z: 326, r: 19 }, mark: [11, 7] },
    hp: 2400, poiseMax: 220, armor: 25, radius: 1.7, height: 4.4, essence: 600, rewardTrait: 'sorting_survivor', // 특성 '선별 생존자'
    walkSpeed: 1.9, turnRate: 1.6,
    phases: [{ id: 1, at: 1.0 }, { id: 2, at: 0.6 }],
    flinch: { time: 0.35, cooldown: 4 },
    attacks: {
      slam: { windup: 0.9, active: 0.14, recovery: 0.95, dmg: 26, poiseDmg: 28, radius: 3.0, reach: 3.4, tell: 'flash', heavy: true },
      sweep: { windup: 1.1, active: 0.5, recovery: 1.0, dmg: 22, poiseDmg: 22, range: 7.5, arcDeg: 270, band: 0.38, tell: 'red', unparryable: true, heavy: true },
      weigh: { markTime: 2.0, windup: 0.7, active: 0.12, recovery: 0.5, hits: 3, dmg: 14, poiseDmg: 12, radius: 2.4, reach: 3.0, tell: 'flash', switchHits: 3, maxMates: 3, mateDmg: 12 },
      disc: { period: 10, windup: 0.8, speed: 13, radius: 1.15, dmg: 18, poiseDmg: 20, bounces: 2, tell: 'flash', returnSpeed: 9 },
      ledger: { windup: 0.6, active: 0.05, recovery: 0.85, count: 7, spreadDeg: 72, speed: 14, dmg: 9, poiseDmg: 5, life: 2.8, radius: 0.45, tell: 'flash' },
      quota: { at: 0.2, telegraph: 1.5, dur: 8, dps: 15, repeat: 30 },
    },
    cooldown: { min: 0.9, max: 1.6 },
    text: {
      intro: {
        s1: ['[안내] 선별을 개시합니다.', '[안내] 선별관이 무게를 측정합니다.', '[안내] 통과 정원: 4명.'],
        s2: ['[통지] 선별 개시.', '[통지] 무게 측정.'],
        s3: ['[수확] 가벼운 것부터 덜어 낸다.'],
      },
      mark: { s1: '[안내] 측정 대상: {name}. 무게 미달.', s2: '[통지] 측정 대상: {name}.', s3: '[수확] {name}. 가볍다.' },
      markSwitch: { s1: '[안내] 측정 대상이 변경되었습니다.', s2: '[통지] 대상 변경.', s3: '[수확] 너부터 달아 보자.' },
      phase2: {
        s1: ['[안내] 측정 오차를 확인하였습니다.', '[안내] 접시를 분리합니다.'],
        s2: ['[통지] 오차 확인. 접시 분리.'],
        s3: ['[수확] 접시가 모자라다.'],
      },
      quota: {
        s1: ['[경고] 정원을 조정합니다.', '[경고] 지워진 구역에 머물지 마십시오.'],
        s2: ['[경고] 정원 조정. 구역 소거.'],
        s3: ['[수확] 남는 자리는 지운다.'],
      },
      dead: {
        s1: ['[안내] 선별이 종료되었습니다.', '[안내] 통과 인원을 확인합니다.'],
        s2: ['[통지] 선별 종료.'],
        s3: ['[수확] 저울이 기울었다.'],
      },
      youName: { s1: '낙과 님', s2: '낙과', s3: '너' },
    },
  },

  // ------------------------------------------------------------------ B2
  neulbom: {
    id: 'neulbom', name: "떠도는 시체 고래 '늘봄'", short: '늘봄', epithet: '소금 갯벌', chapter: 4, quest: 'M09',
    arena: { x: 430, z: 660, r: 45 },
    open: {
      name: "시체 고래 '늘봄'", epithet: '소금무덤 해안', level: 9, hp: 2300, defense: 25, dmg: 0.9, arena: { x: 430, z: 660, r: 38 }, mark: [27.7, -13.9],
      // 등에 올라탄 사람을 털어 낸다. 등에 머문 시간이 stay초, 또는 등에서 준 피해가 최대 체력의 share에 닿으면 몸을 떨기 시작하고(windup) 물을 뿜으며 떨어뜨린다.
      // 그 뒤 shut초 동안 숨구멍이 닫혀 약점이 아니다. 닫힌 숨구멍과 등가죽은 등에서 베면 피해가 hide배다. 내려와 있으면 참는 시간이 돌아온다(1초에 rest초). 곧바로 다시 올라도 again초는 견딘다.
      back: {
        stay: 5, share: 0.06, again: 3.5, rest: 0.5, shut: 24, hide: 0.5, windup: 1.7, active: 0.35, recovery: 1.2, dmg: 34, poiseDmg: 0,
        tell: 'red', unparryable: true, heavy: true, over: 2.4, column: 3, columnUp: 10, up: 10, fall: 12, softH: 14, warn: '고래가 등을 턴다. 뛰어내려라', shutText: '숨구멍이 닫혀 있다',
      },
    },
    hp: 3400, poiseMax: 300, armor: 999, radius: 4.2, height: 7, essence: 0,
    length: 40, turnRate: 0.11, // rad/s, a beached body barely turns
    phases: [{ id: 1, at: 1.0 }, { id: 2, at: 0.5 }],
    parts: {
      head: { offset: 15.5, side: 0, y: 2.6, radius: 4.0, height: 6.0, dmgMul: 1.0 },
      finL: { offset: 4.5, side: -6.8, y: 0.6, radius: 2.6, height: 2.2, dmgMul: 1.1 },
      finR: { offset: 4.5, side: 6.8, y: 0.6, radius: 2.6, height: 2.2, dmgMul: 1.1 },
      blowhole: { offset: 8.5, side: 0, y: 6.8, radius: 1.8, height: 1.6, dmgMul: 1.5, plungeMul: 3 },
      body: { offset: -2, side: 0, y: 1.0, radius: 4.6, height: 7.5, dmgMul: 0.8 },
    },
    attacks: {
      finSweep: { windup: 1.3, active: 1.0, recovery: 1.3, dmg: 30, poiseDmg: 40, band: 0.4, width: 2.2, tell: 'red', unparryable: true, heavy: true },
      headRam: { windup: 1.0, active: 0.35, recovery: 1.4, dmg: 34, poiseDmg: 60, length: 15, width: 7, lunge: 5, tell: 'flash', heavy: true, knockdown: true },
      spout: { windup: 0.9, active: 0.3, recovery: 1.1, telegraph: 1.0, radius: 6, dur: 8, dps: 8, tell: 'flash', updraft: { radius: 4, height: 30, strength: 9 } },
      surge: { windup: 1.2, active: 0.2, recovery: 1.0, rise: 1.6, dur: 10, fall: 1.4, level: 0.8, slow: 0.5, tell: 'red', period: 22 },
      summon: { count: 6, kind: 'chaff', fallbackKinds: ['jjukjeongi', 'husk', 'jjuk'] },
    },
    p2Updraft: { radius: 5, height: 60, strength: 22 },
    cooldown: { min: 1.6, max: 2.6 },
    choice: {
      options: [
        { id: 'end', label: '숨통을 끊는다' },
        { id: 'sleep', label: '잠재운다' },
      ],
      prompt: '늘봄의 숨구멍',
    },
    text: {
      intro: {
        s1: ['[경고] 대형 위협 개체: 늘봄.', '[안내] 해당 개체는 이미 사망하였습니다.', '[안내] 처리를 권장합니다.'],
        s2: ['[경고] 대형 위협. 사망 개체.', '[통지] 처리할 것.'],
        s3: ['[수확] 죽은 것도 아직 거둘 게 남았다.'],
      },
      phase2: {
        s1: ['[경고] 해수 유입. 이동이 제한됩니다.', '[경고] 개체 내부에서 쭉정이가 검출되었습니다.'],
        s2: ['[경고] 해수 유입. 쭉정이 검출.'],
        s3: ['[수확] 속에 든 것들이 나온다.'],
      },
      dead: {
        s1: ['[안내] 위협 해소. 지역 정화를 개시합니다.'],
        s2: ['[통지] 정화 개시.'],
        s3: ['[수확] 수확 개시.'],
      },
      chosen: {
        end: { s1: ['[안내] 개체 활동이 완전히 중단되었습니다.'], s2: ['[통지] 완전 중단.'], s3: ['[수확] 숨까지 거뒀다.'] },
        sleep: { s1: ['[안내] 개체가 휴면 상태로 분류되었습니다.'], s2: ['[통지] 휴면 분류.'], s3: ['[수확] 덜 익은 채로 두는군.'] },
      },
    },
  },

  // ------------------------------------------------------------------ B4
  minkyu: {
    id: 'minkyu', name: "작황 1위 '탁민규'", short: '탁민규', epithet: '쇠울음 광장', chapter: 6, quest: 'M12',
    arena: { x: 520, z: -220, r: 24 },
    // 자유 탐험: 대장간 화덕(530, -215)이 안개 벽 밖에 남도록 광장 남서쪽의 작은 결투 자리. 2단계 이름표·게이지는 평범한 말로.
    open: { name: '탁민규', epithet: '쇠울음골', level: 13, hp: 2600, defense: 25, dmg: 1.0, arena: { x: 511, z: -229, r: 16 }, mark: [8.5, 6], progressLabel: '폭주' },
    hp: 2400, poiseMax: 200, armor: 20, radius: 0.5, height: 1.8, essence: 1000,
    moveSpeed: 4.0, strafeSpeed: 2.6, turnRate: 7,
    phases: [{ id: 1, at: 1.0 }, { id: 2, at: 0.5 }],
    mirror: {
      parryChance: 0.35, rollChance: 0.32, rollDist: 3.6, rollTime: 0.45, rollCooldown: 2.2,
      ampoules: 3, ampouleAt: [0.8, 0.62, 0.5], drinkTime: 1.2, drinkHeal: 0.12, sugarStart: 72, sugarPerDrink: 6,
      feintChance: 0.4, feintAt: 0.4, flinchPoise: 18, flinchTime: 0.35, flinchCooldown: 2.5,
      engage: 3.2, strafeRadius: 4.2,
    },
    attacks: {
      light: { windup: 0.75, active: 0.12, recovery: 0.55, dmg: 19, poiseDmg: 14, range: 2.6, arcDeg: 110, tell: 'flash', combo: 2, comboWindup: 0.75 },
      heavy: { windup: 1.0, active: 0.14, recovery: 0.85, dmg: 36, poiseDmg: 32, range: 2.8, arcDeg: 70, tell: 'flash', heavy: true },
      riposte: { windup: 0.6, active: 0.12, recovery: 0.7, dmg: 26, poiseDmg: 24, range: 2.7, arcDeg: 120, tell: 'flash' },
      harvestSlash: { windup: 0.9, active: 0.16, recovery: 0.9, dmg: 43, poiseDmg: 40, range: 3.6, arcDeg: 150, tell: 'flash', heavy: true, cooldown: 12, cooldownP2: 5 },
      // maleum skill: violet system glow (GDD 3.1), not an attack — a buff followed by a 1.5 s kneel (punish window)
      forceRipen: { windup: 0.8, active: 0.1, recovery: 0.4, buff: 15, buffMul: 1.3, stunAfter: 1.5, cooldown: 60, cooldownP2: 20, tell: 'maleum' },
    },
    p2: { windupMul: 0.8, duration: 90, damageProgress: 70, sugarFrom: 90, sugarTo: 100 },
    cooldown: { min: 0.5, max: 1.2 },
    text: {
      intro: {
        s1: ['[경고] 작황 1위 낙과: 탁민규.', '[안내] 순위 변동 조건이 충족되었습니다.'],
        s2: ['[경고] 작황 1위 낙과.', '[통지] 순위 변동 조건 충족.'],
        s3: ['[수확] 1위가 왔다. 잘 익었다.'],
      },
      voiceIntro: ['너도 봤지. 1위는 집에 간다고.', '미안하다. 순서가 그래.'],
      phase2: {
        s1: ['[수확] 숙성 완료 개체를 확인하였습니다.'],
        s2: ['[수확] 숙성 완료 개체를 확인하였습니다.'],
        s3: ['[수확] 숙성 완료 개체를 확인하였습니다.'],
      },
      voiceP2: ['뜨거워… 안에서부터 익는다.', '보지 마. 아직 안 끝났어.'],
      progressLabel: '수확 진행률',
      sugarLabel: '당도',
      lastHarvested: ['1위면… 집에 보내 준다며.'],
      lastExecuted: ['…아직 덜 익었네, 나.', '그럼 됐다. 저것들 입에는 안 들어가겠지.'],
      harvested: { s1: ['[안내] 수확이 완료되었습니다.'], s2: ['[통지] 수확 완료.'], s3: ['[수확] 맛있다.'] },
      executed: { s1: ['[경고] 수확 대상이 손실되었습니다.'], s2: ['[경고] 대상 손실.'], s3: ['[수확] 아깝다.'] },
    },
  },

  // ------------------------------------------------------------------ B6
  root: {
    id: 'root', name: "마름의 심장 '뿌리'", short: '뿌리', epithet: '깊은목 B4', chapter: 10, quest: 'M22',
    // resolved at runtime from game.sys.abyss.arena(3) (B4 = abyss floor index 3); fallback mirrors abyss FLOORS[3] (GDD 14.4: y = -1000 - 260*3)
    arena: { x: 5, z: -293, r: 36, y: -1780, interior: true, floor: 3 },
    // 자유 탐험: 단계별 체력 [창, 핵 합계(표시용), 잔향], 핵 하나의 체력, 무기가 닿는 판정 높이(줄기 판정은 끝이 둥근 긴 통이라 발치에서 1 m 넘게 물러난다: 바닥의 무기가 겉 판에 닿게 낮춘다), 3단계 글자 탄막(이야기 모드의 '태운 기억 수' 자리에 넣는 값)
    open: { name: "깊은목의 '뿌리'", epithet: '깊은목 바닥', level: 17, phaseHp: [2800, 1640, 2400], coreHp: 410, defense: 0, hitHeight: 2.4, dmg: 1.15, hitCap: 46, letters: 4, p2Hint: '핵 넷을 먼저 부숴야 한다 — 줄기는 그동안 다치지 않는다' },
    hp: 2000, phaseHp: [2000, 2000, 1500], poiseMax: 260, armor: 999, radius: 3.6, height: 14, essence: 0,
    phases: [{ id: 1, name: '창' }, { id: 2, name: '무명' }, { id: 3, name: '잔향' }],
    cooldown: { min: 1.2, max: 2.0 },
    floor: { panel: 4, thickness: 0.5, drop: 2, flipTelegraph: 0.9, flipTime: 0.4, downTime: 2.6, dmg: 8, cells: 3 },
    cores: { count: 4, hp: 500, ring: 14, radius: 1.4, height: 2.6 },
    attacks: {
      bladeLine: { windup: 0.8, count: 5, gap: 0.16, speed: 22, dmg: 20, poiseDmg: 14, radius: 0.7, life: 3.2, tell: 'flash', recovery: 0.9 },
      bladeFan: { windup: 0.9, count: 9, spreadDeg: 90, speed: 17, dmg: 15, poiseDmg: 10, radius: 0.65, life: 3.4, tell: 'flash', recovery: 1.0 },
      floorFlip: { windup: 0.9, recovery: 1.2, tell: 'red' },
      tentacle: { windup: 0.9, active: 0.3, recovery: 0.6, radius: 2.2, dmg: 32, poiseDmg: 34, tell: 'red', unparryable: true, period: 3.4, allyBias: 0.6 },
      letters: { windup: 0.8, perBurned: 3, maxPerWave: 45, gap: 0.07, speed: 12, dmg: 10, poiseDmg: 8, radius: 0.55, life: 4.0, tell: 'flash', period: 5.0 },
    },
    shields: { regen: 30, orbitRadius: 1.35, max: 24 },
    mumyeong: {
      hp: 1200, poiseMax: 120, radius: 0.45, height: 1.85, moveSpeed: 4.4,
      attacks: {
        light: { windup: 0.7, active: 0.12, recovery: 0.55, dmg: 18, poiseDmg: 16, range: 2.6, arcDeg: 110, tell: 'flash', combo: 3, comboWindup: 0.65 },
        heavy: { windup: 1.0, active: 0.14, recovery: 0.85, dmg: 30, poiseDmg: 30, range: 2.8, arcDeg: 70, tell: 'flash', heavy: true },
        riposte: { windup: 0.6, active: 0.12, recovery: 0.7, dmg: 20, poiseDmg: 22, range: 2.7, arcDeg: 120, tell: 'flash' },
        plunge: { windup: 1.0, active: 0.2, recovery: 1.1, dmg: 32, poiseDmg: 40, radius: 3.5, tell: 'red', unparryable: true, heavy: true, cooldown: 14 },
        ember: { windup: 0.8, buff: 12, burnDps: 4, burnTime: 4, cooldown: 35, tell: 'flash' },
        rewind: { windup: 0.6, back: 3, cooldown: 40 },
        devour: { windup: 1.0, active: 0.14, recovery: 0.9, dmg: 30, poiseDmg: 34, range: 2.8, arcDeg: 80, heal: 0.25, tell: 'flash', heavy: true, cooldown: 20 },
      },
      mirror: { parryChance: 0.25, rollChance: 0.3, rollDist: 3.6, rollTime: 0.45, rollCooldown: 2.5, feintChance: 0.3, feintAt: 0.4, flinchPoise: 16, flinchTime: 0.35, flinchCooldown: 2.5, engage: 3.0, strafeRadius: 4.5, ampoules: 0, ampouleAt: [] },
      cooldown: { min: 0.6, max: 1.3 },
    },
    text: {
      intro: {
        s1: ['[안내] 뿌리에 도달하였습니다.', '[안내] 주인께서 기뻐하십니다.'],
        s2: ['[통지] 뿌리 도달.'],
        s3: ['[수확] 여기까지 익었구나.', '[수확] 먼저 온 것들도 다 여기 있다.'],
      },
      phaseName: ['창', '무명', '잔향'],
      p2Ally: ['이름 없는 쪽이 앞을 맡지.', '핵을 부숴. 넷이다.'],
      p2Enemy: ['네 손에 익은 건 내 손에도 익었어.', '기억나지 않겠지. 그게 우리다.'],
      p2Say: { s1: ['[경고] 외부 개체 난입.'], s2: ['[경고] 외부 개체.'], s3: ['[수확] 껍질만 남은 게 왔군.'] },
      p3Say: { s1: ['[안내] 정산 내역을 반환합니다.'], s2: ['[통지] 정산 반환.'], s3: ['[수확] 네가 판 것들이다. 돌려주마.'] },
      p3Hasol: '…남겨 둔 건, 너를 지켜.',
      p3HasolNone: '…괜찮아. 우리 둘이면 돼.',
      dead: { s1: ['[안내] 이 정보는 정확—'], s2: ['[통지] 정확, 정확, 정확'], s3: ['[수확] 보지 마.'] },
      mumyeongName: '무명',
      mumyeongTag: '□□',
      letterFallback: '기억',
    },
  },
};

/** 자유 탐험에서 쓰는 보스 이름·권장 레벨(없으면 이야기 모드 값). */
export function bossOpenName(id) { const B = BOSSES[id]; return B?.open?.name || B?.short || B?.name || id; }
export function bossOpenLevel(id) { return BOSSES[id]?.open?.level || 1; }

/** Phase index (0-based) for a single-pool boss given hp fraction. */
export function phaseForFraction(def, frac) {
  let idx = 0;
  const ph = def.phases || [];
  for (let i = 0; i < ph.length; i++) if (ph[i].at != null && frac <= ph[i].at + 1e-9) idx = i;
  return idx;
}

/** Harvest progress gain for B4 phase 2: time-based plus damage-based (percent points). */
export function harvestProgressStep(def, dt, dmg) {
  const p = def.p2;
  const byTime = (100 / p.duration) * dt;
  const p2Hp = def.hp * (def.phases[1]?.at ?? 0.5);
  const byDmg = p2Hp > 0 ? (dmg / p2Hp) * p.damageProgress : 0;
  return byTime + byDmg;
}

/** P3 letter barrage size (GDD 13 B6: burned memories x 3 per wave). */
export function letterCount(def, burned) {
  const L = def.attacks.letters;
  return Math.min(L.maxPerWave, Math.max(0, burned | 0) * L.perBurned);
}

/** Pick the stage text from a {s1,s2,s3} object (falls back to s1). */
export function stageText(obj, stage = 1) {
  if (!obj) return null;
  if (typeof obj === 'string' || Array.isArray(obj)) return obj;
  return obj['s' + stage] || obj.s1 || null;
}
