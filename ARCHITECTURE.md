# 낙과(WINDFALL) — 구현 규약 (모든 작업자 필독)

설계 원본은 `GDD.md`(수치·좌표·대사·퀘스트 표)입니다. 리서치는 `RESEARCH.md`입니다. 이 문서는 **코드 규약과 모듈 간 계약(API)** 입니다.
엔진은 전작 "바람길 우편배달부"를 복사한 것입니다. 전작 시스템 파일(villages, npcs, dialog, quests, bells …)은 그대로 남아 있고, 각 담당이 GDD §28 재사용 맵대로 **개조**합니다.

## 0. 실행·확인
- `npm run dev` (127.0.0.1:5173). `?dev=1` 은 개발 단축키.
- 문법·번들 확인: `npx vite build` (rpg 폴더). **작업 끝에 반드시 통과.**
- 순수 로직은 Node로 확인: `node tools/xxx.mjs` (CSS import 모듈은 `node --import ./tools/_nocss.mjs ...`).
- 브라우저는 통합 담당만 씁니다. 작업자는 브라우저와 dev 서버를 열지 마세요.

## 1. 기술·톤 규칙
- 바닐라 ES 모듈 + `three`. 의존성 추가 금지. 외부 에셋·네트워크 0건. 텍스처는 Canvas2D/DataTexture, 소리는 WebAudio.
- 플레이어에게 보이는 글은 전부 한국어. GDD §27 금지어 금지, 고유 용어 통일.
- **다크 판타지 톤**: 채도 15~30% 흙빛·잿빛, 포인트 색은 GDD §3.1 의미 규칙만(잿불 주황=희망/원주민, 청백·보라=마름 시스템). 귀여운 바운스·느낌표·밝은 파스텔 금지(파스텔은 '수확된 땅' 전용 공포 기호).
- 좌표: m, +x 동, −z 북, +y 위, 해수면 0. 섬 2048×2048, 원점은 깊은목.
- 머티리얼: 로우폴리 `flatShading` + Lambert/Standard. 월드 머티리얼은 `patchRestore(material)`(world/restore.js) 적용.
- 성능: InstancedMesh/병합, 거리 컬링, 드로콜 총 250 이하. update에서 매 프레임 할당 최소화.
- 다른 시스템 호출은 항상 `game.sys.X?.method?.()` 방어 호출. 병렬로 작성 중이라 아직 없을 수 있습니다.

## 2. 시스템 구조
`src/systems/index.js`(통합 담당)가 등록. 시스템 객체: `{ name, init(game), update(dt, game), fixed(dt, game) /*120Hz*/, onNewGame(state, game), onLoad(state, game), onSave(state, game), prewarm(game) }`. `prewarm`은 있어도 되고 없어도 된다(아래).
init 순서: progress, playerFx, villages, nature, dialog, npcs, **stats, items, contracts, maleumSkills, systemUI, combat, weaponFx, steer, enemies, bosses, director, loot, pois, roadside, bounties, worldEvents, deja, regression, ranking, trust, restSites, lantern, abyss**, delivery, bells, whale, companions, creatures, collect, weather, quests, screens, charSetup, codes, photo, daily, music. (islands, courses는 2차 — 미등록)
- 불러올 때 땅의 복원 마스크를 다시 칠하는 시스템은 nature 뒤에 있어야 한다(nature가 `restore.resetRun()`으로 먼저 지운다).
- 다른 시스템이 품고 돌리는 것은 여기에 따로 등록하지 않는다: `tips`(progress), `updrafts`(pois), `projectiles`(enemies), `worldMap`(screens).
- **미리 데우기**: 불러오기 끝과 그래픽 문맥을 되찾은 뒤에 `game.prewarm()`이 돈다. 시스템마다 `prewarm(game)`을 부르고(늦게 만들던 것을 여기서 만든다), 되돌리는 함수를 주면 마지막에 부른다. 바깥 안개(Fog)로 한 번, 깊은목 안개(FogExp2)로 한 번 그려서 놀이 중에 셰이더를 새로 엮지 않게 한다. 저장·이벤트·물리는 건드리지 않는다.
- **장면 맨 위에 새로 거는 물체의 이름**: 바깥에서만 그리면 `game.js`의 `OUTDOOR_ONLY`(`sky.`, `terrain`, `water.sea`, `nature`, `villages.`, `poi-`, `collect.`, `neulbom`, `throat`)에, 실내에서만 그리면 `INDOOR_ONLY`(`abyss`, `echoRoom`)에 맞게 짓는다. 맞지 않으면 쓰지도 않을 셰이더가 한 벌 더 만들어진다.
`game.mode`: `'loading'|'title'|'play'|'paused'|'cutscene'`.

## 3. game 객체 (src/game.js)
- `scene, camera, renderer, THREE, events, input, audio, ui, sky, water, terrain, physics, restore, state, settings`
- `game.hitstop(ms, slowMul=1, slowSec=0)` — 시뮬레이션 정지(히트스톱) 후 선택적 슬로모션.
- `game.enterInterior(info)` / `game.exitInterior()` — `physics.interior=true`면 지형 무시(콜라이더만). 이벤트 `interior {on, info}` → 하늘·물·지형 숨김은 abyss/world가 처리.
- `game.beginCutscene() → end()`, `game.addInteractable({pos, radius, label, enabled, onInteract, priority})`, `game.flag(k)`, `game.setFlag(k,v)`, `game.save()`, `game.newGame(slot, name, {mode})`, `game.loadSlot(slot)`, `game.startPlay()`.
- `game.keyLabel(action)` — 화면에 쓸 키 이름(묶인 키가 없으면 `없음`). 안내 글에 키를 직접 적지 않는다.
- 저장(`core/save.js`): 칸마다 직전 저장이 `<key>.bak`에 하나 남는다. `inspectSlot(slot) → {state, from: 'main'|'memory'|'bak'|null, damaged, raw}`. 망가진 저장은 예비본을 덮지 않는다. `game.saveOnHide()`는 탭을 가리거나 닫을 때 저장한다(5초에 한 번까지, 컷신·층 이동·되감김·죽음·자유 탐험의 보스전 중에는 하지 않는다).
- `game.invAdd/invTake/invCount` 은 전작 호환용(state.inv). **낙과 자원은 state.items / state.essence / state.salt 를 쓰고, 증감은 stats/items API로.**
- `game.rig` (카메라): `shake(amp,t)`, `punchZoom(deg)`, `playShot(...)`, `stopShot()`, `snap(player)`, `viewYaw()`. 락온 프레이밍은 `player.lockTarget` 을 보고 자동.
- 입력 액션(core/input.js): forward back left right sprint dodge(Space) jump(Alt,B) attackL(Mouse0) attackH(Mouse2) guard(F) lock(Mouse1,T) skill1(Q) skill2(R) skillM(G) weaponSkill(Z) flask(C) useItem(V) lantern(L) swap(X) interact(E) inventory(Tab,I) map(M) journal(J) pause(Esc) hotbar1..4 photo(P). `input.pressed(a)`, `released(a)`, `isDown(a)`. 마우스가 잡혀 있는 동안에는 묶인 키를 모두 브라우저에 넘기지 않는다. 점프의 B는 새 기본값이라, 키를 직접 바꿔 저장해 둔 사람에게는 들어가지 않는다.

## 4. 플레이어 = Walker (src/player/walker.js, 통합 담당)
`game.player` 공개 필드·메서드:
- `pos, vel, yaw (forward=(sin,cos)), state, stateT, speed, hp, hpMax, stamina, staminaMax, iframe, guarding, parryT, counterT, noise (적 청각용 반경 m), lockTarget, lantern(bool, lantern 시스템이 씀), attack, dodge, weaponSeg {base, tip, prevTip, active}, weaponId, weapon (data/weapons.js 항목), abilities {cloak(활공) …}, mods {moveMul, staminaRegenMul, dodgeCostAdd, …}, safe, surface, onWater`
- states: `idle move air glide dodge attack guard hitstun knockdown flask execute swim dead locked`
- `attack`: `{ weaponId, kind:'light'|'heavy'|'run'|'roll', step, move (프레임 데이터), phase:'windup'|'active'|'recovery', t, charge, hitIds:Set, counter }` — **combat이 hitIds에 맞힌 대상 id를 넣어 한 동작 1회만 맞힘.**
- `attackPower() → {mul, poise}` (차지·반격 배율 반영)
- `receiveHit({dmg, poiseDmg, unparryable, attacker, dir, kind, knockdown}) → {result:'dodge'|'parry'|'block'|'guardbreak'|'hit'|'knockdown'|'dead'|'ignored', dmg}` — 무적·튕겨내기·막기·경직을 Walker가 판정. **dmg는 combat이 방어 경감까지 계산한 최종값.**
- 공중에서 `Space`나 점프 키(0.15초 뒤, 활공 능력이 있으면)는 두 모드 모두 활공을 편다.
- **내리찍기(자유 탐험)**: 발밑까지 2.5 m 넘게 떠서 공격. 상태는 `air`이고 `player.plunge = {phase:'fold'|'drop', t, y0, vy0, fall0, steer, target}`. 수치는 `TUNING.combat.plunge`: 0.15초 접고 24 m/s로 떨어지며 3 m까지 방향을 튼다. 피해 ×(1.4 + 0.12/m, 최대 3.2), 강인도 24 + 3/m(최대 60), 반지름 1.8 m, 기력 24, 굳는 시간 0.55초. 실내·이야기 모드에서는 없다. 이미 14 m/s 넘게 떨어지던 중이면 낙하 피해는 그대로 받는다. 활공에서 바로 내리찍으면 낙하 피해가 없다. 이벤트 `player:plungestart {weapon, y0}`, `player:plungedrop {weapon}`, `player:plunge {height, hits}`.
- `applyDamage(dmg, src)`, `heal(n)`, `useStamina(n)→bool`, `die(src)`, `revive(x,y,z,yaw)`(회귀가 호출), `teleport(x,y?,z,yaw?)`, `lock(reason)`, `unlock()`, `startGlide(force)`.
- Walker가 읽는 외부 값(없으면 기본값): `game.sys.stats.derived {hpMax, staminaMax, staminaRegenMul, poise, weightRatio, dodgeCostAdd, attackStaminaMul, blockStaminaMul, flaskMul, fallDmgMul}`, `game.sys.items.currentWeaponId()`, `game.sys.items.consumeFlask()→bool`, `game.sys.enemies.findLockTarget(pos, dir, range, coneDeg)`, `nextLockTarget(cur, sign, pos, dir)`, `findExecutable(pos, yaw, range)`.
- 이벤트: `player:state, attack{kind,step,weapon,move}, swing, dodge{back}, backstep, parry{attacker}, block, guardbreak, evade, hurt{dmg,hp}, death{pos}, revive, heal, flask, flaskEmpty, exhausted, execute{target}, lock{target}, jump, land{type:'soft'|'normal'|'hard'|'fatal'|'glide'|'tumble', impact}, splash`.

## 5. 모듈 간 계약 (각 담당이 이 시그니처 그대로 구현)

### stats (A5) `game.sys.stats`
- `derived` (매 프레임 최신): `hpMax, staminaMax, staminaRegenMul, poise, defense, weightRatio, dodgeCostAdd, attackStaminaMul, blockStaminaMul, flaskMul, fallDmgMul, str, dex, vit, sen, wil`
- `addEssence(n, src)`, `spendEssence(n)→bool`, `addSalt(n)`, `spendSalt(n)→bool`, `addSugar(delta, reason)` (이벤트 `sugar{v,delta}`), `ripen()`(숙성 UI 흐름 시작, 흰 등에서 restSites가 호출), `burnMemory(id)`, `regainMemory()`, `memories()` 목록, `displayName()`(태운 글자 제거), `addTrait(id)`, `penalizeMaxHp(n)`.
- 자유 탐험: `respecInfo()`, `respec()`(처음 무료, 다음부터 은화 30 + 10 × 레벨, 이벤트 `stats:respec`), `figures(fx, ds)`, `statGain(k)`. `derived.skillMul`은 감응(1점 +4%), `derived.procDurMul`은 의지(1점 +5%). 20점을 넘으면 절반.
- 이벤트 `essence{v,delta}`, `stats:ripen{level}`, `memory:burn{id}`, `memory:regain{id}`, `trait{id}`.
### items (A5) `game.sys.items`
- `currentWeaponId()`, `weaponAP()`(GDD §8.8 AP), `swapWeapon()`, `giveWeapon(id)`, `consumeFlask()→bool`, `refill()`(휴식 시 병·기름 충전), `useQuick()`, `equipArmor(slot,id)`, `upgrade(weaponIdx, {cap})`, `upgradeInfo(...)`, `upgradeMax()`(자유 탐험 8, 이야기 5), `charms()`, `defense()`.
- `previewGear({main, armor, charm, stats}) → {now, next, delta}`: 장비를 바꿨을 때의 정확한 수치. 상태를 바꾸지 않는다.
### contracts / maleumSkills (A5)
- `contracts.sign(godId, slot)`, `contracts.use(slot)`, 금기 감시(이벤트 구독), `contracts.list()`. Q/R 입력 처리. 자유 탐험에서 깨진 계약의 저주는 쉼터에서 2번 쉬면 풀리고 다시 맺을 수 있다(`state.contracts.heal[god]`, 이벤트 `contract:heal`). `maleumSkills.grant(id)`, G 입력.
### combat (A2) `game.sys.combat`
- `fixed(dt)`: 플레이어 `weaponSeg` 스윕 vs `game.sys.enemies.hittables()` 캡슐 → `enemies.applyHit(e, hit)`. 피해 공식 GDD §8.8.
- `hitPlayer(attacker, atk) → result` — 적·보스 공격이 맞았을 때 호출. atk: `{id, dmg, poiseDmg, unparryable, knockdown, kind}`. 플레이어 방어 경감 → `player.receiveHit` → 결과별 연출(히트스톱 §8.7, 흔들림, 소리, 수액 파티클). 튕겨내기 성공 시 `enemies.onParried(attacker)`.
- `plungeHit(p, attack, radius) → 맞은 수`: 내리찍기의 범위 판정(타격 종류 `'plunge'`).
- 맞는 쪽에 `defense`가 있으면 방어/(방어 + 60)만큼 덜 받는다(보스와 그 부위).
- 무기의 겉모습과 자세는 `data/weapons.js`의 LOOK 표에 있고 판정은 바꾸지 않는다. `move.ring {r, mul, poise}`는 직접 맞지 않은 대상만 때리는 땅 고리.
- `execute(target)` (player:execute 이벤트에서) — 꺾기 피해 3배, 히트스톱+슬로모, 펀치 줌.
- 이벤트 `combat:hit{src,dst,dmg,poise,kind}`, `combat:parry`, `combat:execute`, `combat:kill`.
### enemies (A3) `game.sys.enemies`
- Enemy 객체: `{ id, kind, pos:Vector3, yaw, radius, height, hp, hpMax, poise, poiseMax, broken(bool), alive, isBoss, isElite, attack (현재 공격 데이터|null), applyHit?(hit) }`
- `hittables()` → 살아 있는 적(보스 포함) 배열, `register(entity)` / `unregister(entity)` (보스가 자기 엔티티를 등록), `applyHit(e, hit) → {killed, broke}` (`hit: {dmg, poiseDmg, kind, dir, back, counter, source}`; 엔티티에 applyHit가 있으면 위임), `onParried(e)`, `findLockTarget`, `nextLockTarget`, `findExecutable(pos, yaw, range)`, `spawn(kind, x, z, opts)`, `despawnAll()`, `respawnAll()`(휴식 시), `nearby(pos, r)`.
- 이벤트 `enemy:windup{enemy, attackId, duration, attack}`, `enemy:attack`, `enemy:stagger`, `enemy:broken`, `enemy:dead{enemy, kind, essence}`, `enemy:aggro`.
- 자유 탐험에서 더해지는 것: `spawn(kind, x, z, {signature: 'boss01'..'boss06'})`(숨은 우두머리의 고유 동작, 체력 절반에서 한 번 포효), 원거리 공격(`data/enemies.js RANGED`, `systems/projectiles.js`: 사냥꾼의 쇠 던지기, 게의 소금물. 막기 순간에 맞추면 되돌아가 1.5배), `kindRoom(kind)`(살아 있는 적은 한꺼번에 5종류까지), 닿을 수 없는 상대 앞에서 물러나 기다리는 상태 `hold`. 이벤트 `enemy:shot`, `enemy:shotback`, `enemy:pull`, `enemy:phase`.
- 스폰 구역(`SPAWN_ZONES`)은 `table`이 이야기, `open`이 자유 탐험이다. 새 구역은 맨 끝에만 더한다(`enemies.check`가 이야기의 자리를 고정해 두었다).
- 흰 섬광은 두 모드 모두 맞기 0.40초 앞을 지킨다. 원거리 공격을 알리는 소리(`proj.warn`)는 섬광 소리와 달라야 한다.
- 적 공격 판정이 플레이어 캡슐(반경 0.4, 높이 1.7)에 닿으면 `game.sys.combat.hitPlayer(e, atk)` 호출.
### director (연출가) `game.sys.director`
- `hold(초)`: 그동안 새 매복을 보내지 않는다. `holding`, `lastAmbushAt`(`game.time` 기준, 없으면 `-Infinity`, 저장하지 않는다).
### bosses (A4) `game.sys.bosses`
- `start(id)`, `active` (현재 보스|null), 아레나 안개벽, 페이즈, 체력바(`game.sys.hud?.setBoss(name, hp, max, extra)` 없으면 자체 DOM). 이벤트 `boss:start{id}`, `boss:phase{id,phase}`, `boss:dead{id}`.
- 보스가 모습을 드러냈는지는 `b._shown`으로 묻는다(`b.root`는 미리 데우기 때 이미 만들어진다). 실내 자리의 높이는 `arena.y`를 쓴다(바깥에서 땅을 물으면 던전 위의 언덕이 나온다).
### systemUI / HUD / screens (A6)
- `game.sys.systemUI.say(key, vars)`, `stack(lines[])`, `big(lines[])`(화면 중앙 큰 알림), `stage`(1|2|3, state.sys.stage), `setStage(n)`. 편의 별칭 `game.maleum = { say, stack, big }` 를 init에서 설정.
- `game.sys.hud.setBoss(name, hp, max)` / `setBoss(null)`, `setQuest(title, text)`, `setMarker(id, {x,z,icon,color})` (전작 HUD 호환 유지), `cue(text, {key, sec, pos, tone})`(한 줄 신호. `pos`를 주면 방향이 붙는다).
- 글자 크기는 `--ts`(0.8~1.4), 그 글을 담는 상자는 `--tb = max(1, --ts)`. 놀이 중 글은 `max(12px, calc(Npx * var(--ts)))`. 끝없이 도는 CSS 애니메이션은 보이지 않을 때 멈춘다.
- screens: 탭 책(상태·장비·기술·계약·잔향첩·작황표·실적·지도), 일시정지, 설정, 대장간 `openSmith()`, 상점 `openShop('native'|'maleum')`, 데모 끝. charSetup = 낙과 등록. codes = S/G 코드.
### regression / restSites / lantern / abyss / bells(봉화) / whale (A9)
- `player:death` → regression이 되감김 연출 → `player.revive(...)` at `restSites.lastSite()`. `regression.clock`.
- `restSites.sites`, `rest(siteId)` → 이벤트 `rest{site, kind:'lamp'|'hearth'}` (enemies.respawnAll, items.refill 등 구독), `lastSite()`, `fastTravel(siteId)`. 자유 탐험: `rest(id, {until: 'morning'|'dusk'})`(7시 / 18시), `waitInfo(until)`, `travelSpots()`(직접 찾아간 전망 지점), `fastTravelTo(point)`.
- `lantern.on`, 기름, PointLight 1개. `bells.light(n)` 봉화.
- `abyss.guide()`는 지금 층에서 다음 구멍까지의 길 안내 지점을 준다. B1의 벽·문·이끼·안내는 표 `B1_RINGS` 하나를 함께 읽는다.
### story (A7): data/quests.js(M01~M22), cutscenes.js, systems/quests.js(엔진 그대로), dialog.js, npcs.js, data/npcs.js, data/letters.js
### world (A8): heightfield, terrain, restore(RGBA 채널), sky, water, buildings, vegetation, regions, villages, nature
- 지형 조각은 이어서 만드는 일감이고 한 프레임에 1.5 ms만 쓴다(`terrain.sliceMs`, 가까운 땅이 비면 ×2.5까지). 카메라가 96 m 넘게 건너뛰면 자리잡을 때까지 통째로 만든다. 풀은 40 m 앞에서부터 한 프레임에 8줄씩 만든다. 검사는 `tools/stream.sim.mjs`.
- 자유 탐험의 땅 색: `data/regions.js openLook`을 `sky.js`가 섞어 `restore.js openGrade`에 넣는다. 이야기·타이틀·실내에서는 0이다. 수확된 땅에는 걸지 않는다. 같은 계산을 CPU에서 하는 `gradedAlbedo()`를 `tools/world.check.mjs`가 견준다.
- 밤의 보스전(자유 탐험): 보스 재질은 `patchCharacter` 열쇠 `'boss'`. `charLight.uBossFill / uBossRim / uBossClear`로 30 m에서도 배경과 구별된다.
### A10: core/audio.js, audio/*, music, weather, creatures
### A11: companions, collect(채집·유품), daily(필수 할당), trust, delivery(유품 전달)

### progress (자유 탐험 전환, docs/OPEN_WORLD.md) `game.sys.progress`
- `state.mode`: `'open'`(새 게임 기본, 이야기 없음) | `'story'`(10화 이야기, 옛 세이브). 판별은 `import { isOpen, chapterEq } from './progress.js'`.
- `isOpenWorld()`, `tier()` 1~6, `chapterEq()`, `regionLevel(id)`, `bossesDown()`, `discoverRegion(id)`, `abyssOpen()`, `objectives()`, `ui()`, `xpDrop()`.
- 시스템은 `state.chapter`·`q.Mxx`를 직접 읽지 않고 이 서비스에 묻는다. 이야기 엔진의 스위치는 `quests.storyOn()` 하나다.
- 화면 낱말: `src/data/strings.js`의 `plain(game, text)`(자유 탐험에서 진액 → 경험치, 소금 → 은화, 숙성 → 레벨). `ui.toast`와 `hud.loot`는 이미 거친다. 그 밖의 화면 글은 직접 불러 쓴다.
- `nextGoal() → {kind, text, x, z, id, name} | null`: '다음' 안내 한 줄과 나침반 표식 `next`. 이야기 모드이거나 설정 `hudNextGoal`이 꺼졌거나 할 일이 없으면 `null`. **다른 시스템은 이 안내를 바꾸지 않는다.** 알릴 것이 있으면 제 표식(`hud.setMarker`)과 한 줄 신호(`hud.cue`)를 쓴다.
- `game.sys.tips`(`systems/tips.js`, progress가 품는다): 기록마다 한 번 뜨는 도움말. 이벤트 `progress:canLevel {level}`은 레벨마다 한 번.
- 자유 탐험의 성장: `stats.canLevelUp()`, `stats.levelUp(statId)`, `stats.openLevelUp()`. 죽음: `regression`의 짧은 갈래(`death:respawn`).

### 열린 들판의 내용 (자유 탐험 전용, docs/OPEN_WORLD_CONTENT.md)
- `game.sys.pois`: `list()`, `rewardInfo(id) → {text, tier, first}`, `travelPoints()`, `vents()`(솟는 바람 12곳, `systems/updrafts.js`), `drawCalls()`(12까지). 장소 표는 `tools/pois.seeds.mjs`를 고치고 `node tools/pois.gen.mjs`로 만든다. `src/data/pois.js`를 손으로 고치지 않는다.
- `game.sys.roadside`: `points() → [{id, x, z, region, what:'pack'|'gather'|'loot', foes, cleared, live}]`, `huntPoints(region, kind)`, `enabled()`. 자리는 길 모양에서 계산하고(늘 같다) 저장하는 것은 가져간 날(`state.roadside.taken`)뿐이다. `placeBlocked(x, z)`와 `spawnPack(...)`은 들판의 사건도 함께 쓴다.
- `game.sys.bounties`: `board(village)`, `active()`, `take(village, slot)`, `describe(b)`, `wants(region)`. 받은 의뢰는 표가 바뀌어도 그대로 둔다.
- `game.sys.worldEvents`: `current() → {kind, name, x, z, region, left} | null`, `start(kind?, at?)`(검사용), `enabled()`. 저장하지 않는다. 이벤트 `worldEvent:start {kind, x, z, region}`, `worldEvent:done {kind, region}`, `worldEvent:expire {kind}`.

## 6. 파일 소유 (자기 파일만 수정. 공용 파일은 "통합 요청"으로 보고)
| 담당 | 파일 |
|---|---|
| A1 통합(메인 세션) | player/walker.js, player/camera.js, player/tuning.js, player/wingboard.js, core/input.js, core/save.js, game.js, main.js, systems/index.js, ui/ui.js, ui/debug.js, data/weapons.js, world/physicsWorld.js |
| A2 전투 코어·타격감 | systems/combat.js, systems/weaponFx.js, systems/deja.js, systems/playerFx.js, player/avatar.js |
| A3 적 | systems/enemies.js, systems/steer.js, data/enemies.js |
| A4 보스 | systems/bosses.js, data/bosses.js |
| A5 성장·계약·아이템 | systems/stats.js, items.js, contracts.js, maleumSkills.js, data/items.js, data/contracts.js, data/memories.js, data/traits.js, tools/combat.sim.mjs |
| A6 마름 UI·HUD·화면 | systems/systemUI.js, data/maleum.js, ui/hud.js, ui/title.js, ui/style.css, ui/screens.css, systems/screens.js, charSetup.js, codes.js, ranking.js |
| A7 이야기 | data/quests.js, systems/quests.js, systems/cutscenes.js, systems/dialog.js, systems/npcs.js, data/npcs.js, data/letters.js, tools/banned.test.mjs |
| A8 월드 리스킨 | world/heightfield.js, terrain.js, restore.js, sky.js, water.js, buildings.js, vegetation.js, data/regions.js, data/villages.js, data/landmarks.js, systems/villages.js, systems/nature.js |
| A9 깊은목·불씨터·회귀·봉화 | systems/abyss.js, restSites.js, regression.js, lantern.js, bells.js, whale.js, world/jetstreams.js |
| A10 소리·날씨·생물 | core/audio.js, audio/*, systems/music.js, systems/weather.js, systems/creatures.js, data/creatures.js |
| A11 동료·채집·할당·신뢰·유품 | systems/companions.js, collect.js, daily.js, trust.js, delivery.js, data/stamps.js, data/cargo.js |
| 자유 탐험 | systems/progress.js, tips.js, director.js, loot.js, pois.js, updrafts.js, roadside.js, bounties.js, worldEvents.js, worldMap.js, projectiles.js, data/pois.js, data/bounties.js, data/loot.js, data/strings.js |
