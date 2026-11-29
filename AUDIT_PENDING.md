# WINDFALL 감사 결과

> **2026-11-28 처리 완료.** 아래 60건을 코드로 하나씩 확인했습니다. 1차 수정 때 이미 고쳐진 것은 그대로 두고, 남은 항목(공용 엔진 파일 walker/camera/game/input/save/physicsWorld 포함)은 모두 고쳤습니다. `npx vite build`와 `tools/*.check.mjs`, `tools/*.test.mjs` 전부 통과합니다.
> 주의: 이 문서의 각 항목 아래 "수정:" 문단은 원래 기록 과정에서 다른 항목과 뒤섞였습니다. 제목·영향·근거가 올바른 기준입니다.
> 설계와 달라진 값: 저울 체력 1400→1900, 늘봄 2600→3400(숙련 플레이 1.5분 목표). GDD 표는 아직 옛 값입니다.


로컬 감사 워크플로가 수정 단계 도중 중단됐습니다(사용자가 컴퓨터를 꺼야 해서 클라우드로 이전). 아래 확인된 항목 중 이미 고쳐진 파일은 git diff/커밋으로 확인하고, 나머지를 이어서 고쳐야 합니다.

## 수정 단계 진행 상황 (파일별)
- npcs.js: fixed 1, build true
- enemies.js: fixed 1, build true
- trust.js: fixed 1, build true
- contracts.js: fixed 3, build true
- items.js: fixed 2, build true
- lantern.js: fixed 1, build true
- companions.js: fixed 2, build true
- systemUI.js: fixed 3, build true
- combat.js: fixed 3, build true
- abyss.js: fixed 3, build true
- enemies.js: fixed 2, build true
- restSites.js: fixed 1, build true
- codec.js: fixed 3, build true
- regression.js: fixed 3, build true
- dialog.js: fixed 3, build true
- quests.js: fixed 4, build true
- stats.js: fixed 6, build true
- bosses.js: fixed 2, build true
- photo.js: fixed 6, build true
- cargo.js: fixed 5, build true
- quests.js: fixed 4, build true
- screens.js: fixed 4, build true

## 확인된 항목 60건 (verify 통과)

### 1. [major] src/data/cargo.js:128 — Two keepsake-return systems use the same S01–S06 IDs with different items and owners
- 영향: The player can hold two '수험표' keepsakes with contradictory owners and backstories, and two '보내지 못한 문자' phones with the same text going to different people. Handing the story's S01 (서울시청 사원증) to 문태경 silently closes the unrelated 야간조 사원증 delivery, with no reward.
- 근거: Story RELICS (letters.js:487-545, used by quests.js relicQuest): S01 사원증 '서울시청 별관' → 문태경 (letters.js:489-494); S02 '2027학년도 수험표' → 서하은, looking for brother 민재 (498-503); S03 '보내지 못한 문자'/깨진 휴대폰 → 이령 (507-512). A11 DELIVERIES (cargo.js:127-162, used by delivery.js): S01 '야간조의 사원증' → 김태성 (128-131); S02 '수험표' → 여은서, a student herself (134-137); S04 '보내지 못한 문자' → 박선우 (146-149), with the same '엄마 나 오늘 좀 늦' text as letters.js:510. delivery.js:13/324 closes its own S-id entry when the story flag 'relic.<sid>.given' is set, although the items differ.
- 수정: In src/data/quests.js, change the S07 step to `flag: 'echo.escaped'` (the counter is truthy once it is 1 or more). Another option is `event: { type: 'echo:escape', match: (p) => p && p.success }`. Change the availability check from `ctx.flag('echoRoom.entered')` to `ctx.flag('echo.escaped')`, or have abyss.enterEchoRoom set an 'echo.entered' flag and check that. Either fix 'echoroom:escape' in EVENT_TYPES in src/systems/quests.js to 'echo:escape' or remove the entry.

### 2. [minor] src/systems/codes.js:122 — Share-code prefix 'TW1' (Tailwind) is shown to players
- 영향: Players see the previous game's initials on every shared code in the code screen and the demo-end screen.
- 근거: codes.js:122 placeholder 'TW1-S-… 또는 TW1-G-…'; codec.js:40 emits `TW1-${kind}-…`; photo.js:764 'TW1-P-엽서 코드는 저장할 때 새겨져요'. Every save or ghost code the player copies starts with TW1-.
- 수정: In regression.harvestRestore, add `g.setFlag('ending.harvest', false); g.setFlag('ending.done', false);` on the soft path, after `if (!ok) this._softRestart();`. Putting it inside _softRestart also works, since _harvestFallback uses that function too. In quests.js:77, set handled only when quests actually takes ownership: `ev.on('ending:harvest', (e) => { const can = !this._ending && !this.game.state.ending && !this.game.flag('ending.harvest'); if (e && (can || this._ending)) e.handled = true; harvest(); });`. As a safety net, in regression._harvest, when ev.handled is true, still schedule `this.timeline.wait(4).then(() => { if (!g.state.ending) this._harvesting = false; })`. Then the latch cannot stick, and a death at sugar 100 or more can harvest again.

### 3. [blocker] src/systems/cutscenes.js:1319 — Every non-harvest ending teleports the player to Okbun's house without leaving the abyss interior, so the post-ending state lands back in the abyss
- 영향: After the credits of the return, together, usurp or ember ending, the player does not wake at Okbun's house. They wake back in the abyss void or the B4 arena, or die from the fall, and that position is autosaved (1324), so every later reload also starts in the abyss. The whole post-ending state is broken.
- 근거: hasolFinal (cutscenes.js:1200-1220) runs inside B4 while game.interior = {abyss:true,k:3}. runEnding then calls `g.player.teleport(Y.x - 3, undefined, Y.z - 3, 0.6)` at 1320-1321 and `g.save()` at 1324. Nothing in cutscenes.js or bosses.js calls game.exitInterior() or abyss.leave(). A grep for exitInterior or abyss.leave finds it only in abyss.js, regression.js:232, restSites.js:280 and debug.js. While physics.interior is true, groundAt ignores terrain (physicsWorld.js:80 `th = this.interior ? -99999 : height(x,z)`), so the teleport puts the player at y of about -99999, or on a roof collider. abyss.fixed (abyss.js:1015-1032) then either calls _voidCatch (25 damage, teleport to the B4 entry, 1052-1058) or clamps x/z into the B1 disc (r 76 around the origin), and the player drops roughly 1000 m to the B1 floor. Sky, terrain and water stay hidden, so the per-ending sky colour is never visible either.
- 수정: In isOpen (bosses.js:2876-2884), keep the quest-active and 'q.<quest>' === 'active' fallbacks only for bosses whose quest has no step before the boss step. For B4, rely on the explicit `boss.<id>.open` flag, which the 'boss' ctrl sets through bosses.open(B.id) when M12 reaches step 1. The simplest version is a per-boss data option such as `openOnQuestActive: false` on minkyu, or a check that the quest's current step uses ctrl 'boss' (for example via g.sys.quests.current()). Other bosses with a raid or escort step before their boss step should get the same treatment. As a backup, _gates could also skip starting a boss while non-boss hostiles of the 'sweet' faction are alive in the arena.

### 4. [minor] src/systems/restSites.js:466 — Fixed particle '와' after contract names that mostly end in a final consonant
- 영향: The 흰 등 contract-swap screen shows '돌아봄와 계약했다', '이빨문와 계약했다', '꼬리바람와 계약했다', '잠김와 계약했다', '벙어리종와 계약했다'.
- 근거: `M.note.textContent = `${x.name}와 계약했다. 금기: …`` Contract names (data/contracts.js:14-54): 희미, 돌아봄, 이빨문, 꼬리바람, 잠김, 벙어리종. Five of the six end in a final consonant.
- 수정: In contracts._applyAbilities, change line 77 to `const has = this.signed('kkoribaram') || !!g.flag('ability.cloak') || !!g.flag('cloak.owned');`. Optionally widen the per-frame check at line 512 the same way (`(this.signed('kkoribaram') || g.flag('ability.cloak')) && !p.abilities.cloak`), so a reset from anywhere else heals itself.

### 5. [minor] src/data/npcs.js:211 — The 탁민규 NPC body stays standing in the plaza during his own boss fight
- 영향: Throughout B4, the static 탁민규 NPC (talkable, with idle lines) stands next to the boss version of himself.
- 근거: minkyu's hide rule is `{ any: [{ need: 'q.M03', is: 'done', not: 'q.M10' }, { need: 'q.M12', is: 'done' }, { need: 'boss.minkyu' }] }`, and after M04 his home is (512,-232), inside the arena. The flag 'boss.minkyu' is set only by M12's 'after' step (data/quests.js:635). bosses.js sets 'boss.minkyu.seen' and 'boss.minkyu.dead' instead (2857, 3155) and never hides or despawns the NPC (no npcs.* calls in bosses.js).
- 수정: Simplest fix: in src/data/quests.js:838, change the S07 step to `flag: 'echo.escaped'`. abyss.js:737 already sets this flag to a counter of 1 or more on a successful escape, and the flag poll treats that as true. Then in quests.js:834, replace 'echoRoom.entered' with a flag that abyss.enterEchoRoom actually sets, or have abyss set 'echoRoom.entered' when it emits 'echo:enter'. Optionally, rename 'echoroom:escape' to 'echo:escape' in EVENT_TYPES in systems/quests.js:17. Finally, update tools/story.test.mjs:201 so the test reaches the escape through the real abyss exit path, or at least sets 'echo.escaped', instead of hiding the mismatch.

### 6. [minor] src/core/codec.js:50 — Bubbly 해요체 error and system messages leftover from Tailwind Post, next to the 한다체 UI
- 영향: The code screen mixes '이 섬에서는 열 수 없는 코드다.' with '코드가 손상됐어요. 다시 복사해 주세요.'. The storage-blocked toast and load failure keep the cozy tone.
- 근거: codec.js:47 '코드 형식이 맞지 않아요.', :50 '코드가 손상됐어요. 다시 복사해 주세요.', :53 '…열 수 없어요.'. These are surfaced verbatim by codes.js:135 (`status.textContent = e.message || '코드가 손상되었다.'`), whose own strings are 한다체 ('코드 형식이 맞지 않는다.'). Also save.js:91 '세이브 코드가 아니에요.', game.js:243 '저장이 막혀 있어요. 세이브 코드를 복사해 두세요', main.js:25 '불러오기에 실패했어요: '.
- 수정: Make the death path fall back to a normal rewind whenever the harvest ending will not run. In regression.js `_onDeath`, replace line 144 with `if (getSugar(g) >= 100 && !g.state.ending && !g.flag('ending.harvest') && !this._harvesting) { this._harvest('death'); return; }`, so the code goes on to the regular `this.seq = {...}` rewind otherwise. To be safer, have `_harvest` return `true` only when it actually starts a harvest, and return false on the early exit at line 337. If quests marks the event handled but `harvest()` declines, reset `this._harvesting = false` and return false (for example, have quests set `e.started = true` only when it calls `_runEnding`). Then `_onDeath` does `if (getSugar(g) >= 100 && this._harvest('death')) return;`. If sugar 100 after an ending should be allowed at all, also consider skipping the `+3 clockMax` sugar in `_wake` once `state.ending` is set.

### 7. [minor] src/systems/abyss.js:287 — descend() autosaves while M20 is still on its 'descent' script step; reloading replays the hut farewell inside the abyss void
- 영향: Quitting within about 60 s of landing in B1 (before the next autosave) makes the next load replay the whole descent cutscene in a black void and reset the player to the B1 entrance.
- 근거: descend() ends with `g.save?.()` (287), which runs inside SCRIPTS.descent (cutscenes.js:1106-1110) before the step completes, so the save holds M20 at step 1 ('descent', data/quests.js:800). On load, abyss.onLoad re-enters B1 from the saved y (1228-1230). quests.onLoad then re-enters step 1 with pendingScript, and descent runs again: standPlayer teleports to the hut (0,190) with the interior still on (terrain hidden). abyss.fixed clamps x/z into the B1 disc, and the farewell lines play in the void before descend(0) drops the player to the B1 entry again.
- 수정: In restSites._renderMain's hearth branch, add a '대장간' button when S.id === 'smithy' that calls this._handOff(() => g.sys.screens.openSmith()). Add a '상점' button (cost label '소금') at the village hearths that have a native shop (yeommak and smithy/soeul) that calls this._handOff(() => g.sys.screens.openShop('native', { village: S.id === 'smithy' ? 'soeul' : 'yeommak' })). Map from hearth id to village key to match the items.js `village` field. Alternatively, in villages.js register game.addInteractable entries at out.shop and special.smithy.anvil that call the same functions.

### 8. [major] src/systems/cutscenes.js:1356 — Wrong particle in the first-fight objective: '쭉정이 셋를'
- 영향: During the parry phase of the 1화 tutorial, the HUD quest line reads '쭉정이 셋를 상대한다 · 튕겨내기…'.
- 근거: cutscenes.js:1355-1356 `const phaseText = v.phase === 'one' ? '쭉정이 하나' : '쭉정이 셋'; v.tutText = `${phaseText}를 상대한다 · ${s.text}`;` This text is the M01 'tutorial' step objective (quests.js:268).
- 수정: Make firstRipen idempotent and keep a save from capturing it mid-script:
1. At the top of SCRIPTS.firstRipen, check for a 'ripen.firstDone' flag, or for st.ripen > 1 together with flag 'ch3.end.seen'. If it is set, skip the ripen and top-up block, and in demo mode also skip the cliff, then return so _completeStep finishes M06.
2. Set 'ripen.firstDone' right after the stats:ripen or stats:refuse result, at cutscenes.js:895.
3. In showDemoEnd, mark M06 done before game.save(): set q.M06='done' and the ch3.done flag. A simpler option is to drop the save there and let the save code be built from a state copy where M06 is done.
4. Optionally, have the 60 s autosave in game.js skip while quests.scriptCount > 0 or cutsceneDepth > 0.

### 9. [minor] src/systems/companions.js:88 — 노병태's companion lines use a different dialect from the rest of his dialogue
- 영향: The same NPC switches between 하오체 and a Chungcheong-style dialect depending on which team's file the line comes from.
- 근거: companions.js:88-91: '늙은이 걱정은 말어. 불은 내가 들지.', '밤길은 늙은 눈이 더 밝여.', '이 불 보고 몰려들 거여.', '뒤로 좀 빠지마.' His lines everywhere else use 하오체: quests.js:252 '허, 미안하오.', cutscenes.js:1460 '부탁하오', 1536 '등이 따뜻하오, 젊은이… 고맙소.', npcs.js:260-269 '고맙소', '미안하오', '구려'. '밝여' is not a valid form in either register.
- 수정: In runEnding, in the non-harvest else-branch before teleporting, add `if (g.sys.abyss?.leave) g.sys.abyss.leave(); else if (g.interior) g.exitInterior?.();`. Then teleport to okbunHouse and call `g.rig?.snap?.(g.player)`. In the harvest fallback else-branch, use `g.sys.restSites?.placePlayer?.(site?.id)` instead, or call the same leave/exitInterior first, then revive. abyss.leave already clears inEcho and zone and calls exitInterior. That emits the 'interior' {on:false} event, which brings sky, terrain and fog back before the per-ending sky colour and the save.

### 10. [major] src/player/camera.js:158 — Glide camera ignores interior: pinned to the surface terrain height ~1000 m above the player in the abyss shafts
- 영향: If the player opens the glider in a B1-B3 shaft, the camera is forced to y >= ~1.2 while the player is at y ≈ -1000 to -1800. The view breaks: the camera looks down from far above, or the LOS pull-in at lines 169-179 drops it under a slab somewhere in the column. The LOS loop (line 173, 0.8 m steps over a ~1000 m segment) can also run hundreds of _blocked() calls per frame. This path also allocates 3 Vector3 every frame (lines 151, 156, 163).
- 근거: camera.update() sends every 'glide' frame to the legacy path (line 132: `if (player.isWalker && player.state !== 'glide') { this._walkerUpdate(...) }`). That path clamps with surface terrain and has no interior check: line 158 `const gh = Math.max(height(desired.x, desired.z), 0) + 1.2; if (desired.y < gh) desired.y = gh;` and line 166 `const ph = Math.max(height(this.pos.x, this.pos.z), 0) + 1.0; if (this.pos.y < ph) this.pos.y = ph;`. The walker path does guard it (line 60: `physics.interior ? -1e9 : ...`). Gliding inside the abyss is a supported case: abyss.js:615-616 adds shaft updrafts (enabled while game.interior.abyss), and abyss.js:1033 clamps `p.wing.pos` while `p.state === 'glide'`. The floors are at y = -1000 - 260k.
- 수정: In items.js, change _knowsSalt so it accepts the same sources as the skills screen. That screen's check can lose the unlock if trust drops, which follows the comment on trust.has.

_knowsSalt() { const g = this.game, st = g.state; const n = st.skills?.native || []; let t = false; try { t = !!g.sys.trust?.has?.('yeommak.saltScatter'); } catch (_) {} return t || !!st.flags['trust.yeommak.saltScatter'] || n.includes('saltThrow') || n.includes('salt') || !!st.flags['skill.saltThrow']; }

Better still, read the flag id from NATIVE_SKILLS.saltThrow.flag (data/maleum.js) so the two checks cannot drift apart again.

### 11. [minor] src/systems/collect.js:277 — Gather-node and keepsake meshes keep rendering (and casting shadows) inside the abyss interior
- 영향: In B1-B4 and the echo room, these outdoor meshes are still submitted every frame. The instance bounding sphere spans the whole island, so it passes both the main and the shadow-camera frustum tests, giving extra draw calls in both passes while the player is 1000+ m underground. The glint Points are drawn unconditionally.
- 근거: _buildNodes creates one island-wide InstancedMesh per gather type with `im.castShadow = true; im.receiveShadow = true; ... im.computeBoundingSphere()` (277-283). _buildKeepsakes adds an island-wide castShadow InstancedMesh (299-309) and an additive glint Points with `frustumCulled = false` (315-317). collect.js has no 'interior' listener; the only interior reference is the region check at line 689. Other outdoor owners do hide their meshes on 'interior': nature.js:653-661, villages.js:746-751, bells.js:534-537, whale.js:194, creatures.js:607.
- 수정: In src/data/quests.js:865, change the reward to `reward: { flags: { soemalEye: true, 'smith.eye': true } }`. The other option is to set flagAlt to 'smith.plus3' in src/data/items.js:44. Use one key name in both places.

### 12. [minor] src/systems/stats.js:37 — Wrong particle in the HP ripen-cost line: '최대 체력 4이'
- 영향: Every time the player pays with HP to ripen, the stack shows '[안내] 최대 체력 4이 정산되었습니다.', which is ungrammatical and drops the minus sign.
- 근거: `'ripen.hp': ['[안내] 최대 체력 {n}이 정산되었습니다.', …]`, called with n = RIPEN_HP_COST = 4 (memories.js:118, stats.js:690). It also disagrees with the canonical maleum.js:98 '최대 체력 −{n} 정산을 확인하였습니다.'
- 수정: Record each enemy's id when it spawns, and treat an entry as dead once the object is reused or freed. For example, push `{ e, id: e.id }` at line 1679 and filter with `x.e.inUse && x.e.id === x.id && x.e.alive !== false && !(x.e.hp <= 0)`. Or make `aliveOf` itself check `e.inUse !== false` and a stored spawn id, so the tutorial fight, quotaTrial and sweetGangRaid get the same protection. Also prune dead entries from `spawned` each frame, as quotaTrial does at line 1516, so freed objects never stay in the list.

### 13. [major] src/systems/cutscenes.js:751 — Literal sound tag '[띠링]' is shown on screen in Maleum lines (fall sequence and the chapter 1 cliffhanger)
- 영향: In the verified prologue fall, the player reads '[띠링] [안내] 낙하 상태를 감지하였습니다…', with the onomatopoeia shown as the header. The chapter 1 end banner reads the same way. The chime already plays from _sound().
- 근거: cutscenes.js:751 `S.maleum(['[띠링] [안내] 낙하 상태를 감지하였습니다. 착지 보정을 준비합니다.'])` and quests.js:55 `cliff: ['[띠링] [안내] 선별을 시작합니다.', …]`. systemUI.line() (systemUI.js:193-196) treats the first bracket as the header, so it renders head='[띠링]', body='[안내] 낙하 상태를…'. big() (systemUI.js:248-251) prints tx.text as is. literalKey (maleum.js:259) only strips 안내/통지/경고, so stage 2/3 conversion also fails.
- 수정: In quests.js _enterStep, re-run onStart on resume when the step's completion depends on it. Change the resume branch to:

```js
if (resume) {
  if (step.all && this._allDone(step, v)) rt.healAll = true;
  else if (step.onStart && step.check && !step.reach && !step.event && !step.ctrl && !this._safeCheck(step, ctx)) startOnStart();
} else if (step.onStart) startOnStart();
```

Here startOnStart is the existing busy, _waitFree, onStart, finally block. An explicit `rerunOnResume: true` flag on cull, sign, choice, wind and after would work just as well.

Make the replayed onStart idempotent: give one-shot side effects a sub-var guard. For example, in M09 use `if (!ctx.vars.paid) { ctx.essence(800); ctx.vars.paid = 1; }`. The setFlag, contract and trait calls are already idempotent.

As a second layer, skip game.save() in the 60 s autosave and in bosses._saveT while any quest rt.busy is true. Retry the save shortly after instead of dropping it.

### 14. [major] src/systems/bosses.js:2881 — B4 탁민규 auto-starts during the M12 raid step: his arena gate opens as soon as M12 is active, and the raid is fought in the same plaza
- 영향: As the player walks into the plaza to defend it, the fog wall closes and the minkyu fight begins on top of both raid waves (two hunters plus four chaff per wave). The intended order raid → boss → 'after' is lost, and the hardest chapter-6 encounter becomes a pile-up.
- 근거: isOpen(id) returns true when `g.sys.quests?.isActive?.(BOSSES[id].quest)`, and minkyu's quest is 'M12' (data/bosses.js:128). Its arena is (520,-220) r 24 (data/bosses.js:129). _gates (bosses.js:3304-3317) starts any open boss when the player is within r - 3 of the arena centre. M12 step 0 is ctrl 'sweetGangRaid' at SPOT.soeul (520,-220), spawning enemies 18 m out (cutscenes.js:1708-1716). The boss is meant to come only in step 1 (data/quests.js:631). The boss:dead event fired during step 0 is ignored (step 0 has no event); step 1 then skips immediately via isDead (cutscenes.js:1600).
- 수정: In src/data/npcs.js:211, add `{ need: 'boss.minkyu.seen' }` to minkyu's `hide.any` list. That flag is set the moment `bosses.start('minkyu')` runs (systems/bosses.js:2857), and npcs `_applyStory` already re-checks the rule against flags. The raid onStart line (`ctx.say('minkyu', …)`, quests.js:627) runs before the boss starts, so it is unaffected. Later NPC appearances are already covered by the existing 'boss.minkyu' and 'q.M12 done' branches. Another option is to call `g.sys.npcs.get('minkyu')?.setVisible(false)` in the cutscenes.js `boss` ctrl when `B.id === 'minkyu'`, and to restore it on dispose if the boss is not dead.

### 15. [minor] src/systems/quests.js:719 — Quest-lit beacons (M17/M19) never emit 'beacon:lit' when the bells system handles them
- 영향: Story-lit beacons fire no 'beacon:lit' or 'bell:rung' event, so subscribers such as the village lights do not update until some other refresh.
- 근거: _lightBeacon calls bells.light(n, {force, companion, native, with}). bells treats this as fromQuest and skips its own emit (`if (!fromQuest) g.events.emit('beacon:lit', ...)`, bells.js:582, 631), on the assumption that quests emits it afterwards (bells.js:575). quests only emits 'bell:rung' and 'beacon:lit' inside `if (!handled)` (quests.js:719-728), which is false whenever bells lit the tower. villages.js:231-232 relies on those events to refresh village window lights.
- 수정: In src/systems/contracts.js _applyAbilities, change line 77 to: `const has = this.signed('kkoribaram') || !!g.flag('ability.cloak') || !!g.flag('cloak.owned');`. This keeps the story-granted cloak through re-evaluation. Optionally, also change the update() line 512 guard to use the same condition.

### 16. [major] src/game.js:220 — Loading a save, or saving, during the death rewind leaves the player dead for good
- 영향: The player is soft-locked: walker.step returns early while state is 'dead', and enemies go passive. Closing the tab from that pause menu leaves a save at the death or rewind spot with 1 HP, the mark already placed and the clock not advanced. In the second path, the day/night clock freezes.
- 근거: During the roughly 3.7 s rewind (regression FREEZE 0.5 + REWIND 2.5 + black 0.7), game.mode stays 'play' and cutsceneDepth is 0. Esc therefore opens screens.openPause (screens.js:177), and openPause calls game.save() at line 287. stats.onSave stores hp.cur = max(1, round(0)) = 1. On '타이틀로' → '이어하기', _applyStateToWorld calls player.unlock() (it only acts on 'locked') and then teleport(), and walker.js:115 keeps `this.state === 'dead' ? 'dead'`. regression.onLoad (regression.js:622) sets `this.seq = null`, so _wake/revive never runs. Nothing else resets the state; there is no setState('idle') in any system. Separately, if pause opens during the 0.5 s freeze phase, _startRewind stores S.skyPaused = true, which was set by _pauseWorld. _wake then restores sky.paused = true after the pause was closed, and regression.onNewGame never clears sky.paused.
- 수정: Walker has no sheathe concept, so the least intrusive fix is to drive it from trust.update. Keep a counter of time since the last 'player:attack' or 'player:swing' event. Inside a village (villageAt), with children visible (!childrenHidden()) and no lockTarget, once the counter passes a threshold such as 8 seconds, call _onSheathe(); its sheatheDay guard already limits it to once a day. The other option is to add a sheathe input or state to Walker that emits 'player:sheathe' and list that event in the ARCHITECTURE.md event contract.

### 17. [minor] src/game.js:305 — Fixed-step system calls are unguarded: one throwing fixed() kills update and render every frame
- 영향: Any exception in a fixed step (for example a boss fixedStep edge case in a later chapter) aborts the rest of tick() every frame. All system updates, camera, audio and renderer.render are skipped, so the screen freezes and the console logs '[tick]' 60 times a second with no recovery. This differs from update(), where one broken system degrades gracefully.
- 근거: Lines 303-306: `while (...) { this.player.step(step); for (const s of this.systems) if (s.fixed) s.fixed(step, this); ... }` has no try/catch. The update loop at lines 314-316 wraps each system and logs only once (`s._errLogged`). Systems with fixed(): bosses (3281, iterates boss fixedStep / ProjPool.fixed), combat (205), abyss (1015), contracts (516), maleumSkills (360), weaponFx (322), quests (559). The only catch is the outer `try { this.tick(dt); } catch (e) { console.error('[tick]', e); }` at line 274.
- 수정: In src/data/quests.js:217, remove the trust loop from `relicQuest`'s `onDone`. Delete the whole `onDone` property, or make it a no-op. `reward.trust` (line 200) stays, so the grant is applied once by `_applyReward`.

### 18. [blocker] src/systems/photo.js:443 — Every flask press (C) also opens photo mode
- 영향: Every drink of the salt-water flask also enters photo mode. That sets timeScale=0, hides the HUD, releases pointer lock and opens a modal, so the flask cannot be used in a fight. Rebinding the flask does not help because C stays hard-coded.
- 근거: photo.update: `if ((pr.has('KeyC') || game.input.pressed('photo')) && this.canEnter()) this.enter();` and line 454 `if (pr.has('KeyC')) this.exit()`. C is hard-coded here, but input.js:18 binds `flask: ['KeyC']` and photo is `['KeyP']` (GDD §7: photo is P). In game.tick, _feedPlayerInput sets pi.flaskPressed and player.step starts the drink. photo.update then runs in the same frame, and canEnter() only checks mode/modal/locked, so it is true mid-combat.
- 수정: In restSites._eat (src/systems/restSites.js:544), add `communal: !S.fallen` to the payload: `g.events.emit('eat', { site: S.id, food: S.food, native: !S.fallen, communal: !S.fallen });`. Every native hearth meal would then count toward 'fed'. If the GDD means only 염막 communal hearths, add a per-site flag instead, such as `communal: !!S.communal`, and set it on those sites. Either way, stats.js line 187 then counts it with no change needed there.

### 19. [minor] src/world/physicsWorld.js:51 — removeCollider scans every grid cell on the island per collider (O(cells × N)), causing hitches on boss-wall open and abyss re-layouts
- 영향: Every boss wall opening runs roughly 50 × ~4000 indexOf scans in a single frame, a noticeable hitch right at the boss-kill or retry moment; B3 prop rebuilds do the same in the abyss.
- 근거: `removeCollider(c) { ... for (const arr of this.static.values()) { const i = arr.indexOf(c); if (i >= 0) arr.splice(i, 1); } }`. The 32 m grid covers up to 64×64 = 4096 cells, and nature trees and rocks register colliders across almost all of them. Bulk callers: FogWall.open (bosses.js:502) removes about 2π·r/4.5 ≈ 40-50 segments on every boss death, abort or retry and on every load (_resetAll → walls[id].open(0)); abyss _rebuildProps (abyss.js:981) removes up to 32 prop colliders; the echo-room _applyShelfLayout (abyss.js:676) removes 4 per relayout.
- 수정: In src/systems/cutscenes.js:473, remove pts from the payload so `_actAt` uses TRUST_PTS.search (30): `g.events.emit('quest:search', { village: 'yeommak' });`. If the designer wants the three bodies to add up to exactly one level instead, use `pts: 34`. Either way, the level-1 floor at M07 completion (quests.js:475) can stay, since it never lowers trust.

### 20. [major] src/world/physicsWorld.js:56 — After Neulbom's moving colliders are added (never removed), every physics query on the island allocates and copies an array
- 영향: From chapter 4 onward, for the rest of the session, every ground, collision and LOS query anywhere on the map allocates a new array, copies the whole cell list into it (village cells hold dozens of boxes) and also tests 5 boxes 400+ m away. That is hundreds of array copies per frame plus many small objects, which means steady GC churn and frame spikes during combat with several awake enemies.
- 근거: `_near(x, z) { const arr = this.static.get(...); return arr ? (this.moving.length ? arr.concat(this.moving) : arr) : this.moving; }`. bosses.js:1452 creates 5 `moving: true` body colliders. bosses.js:3339 adds them (`if (id === 'neulbom' && (open || persistent) && !b._colAdded) { b.placeAtSpawn(); b._addColliders(); }`) once M09 is open or the corpse is dead/persistent. `_removeColliders` is only called from `_resetAll` (bosses.js:3400, load/new game); nothing removes them when the player leaves. Every caller goes through _near: groundAt/resolve/ceilingAt (physicsWorld.js:82,99,129), steer.blockedAt (steer.js:116, up to 18 calls per enemy per frame from avoid()), camera._blocked (camera.js:198, about 10 per frame), plus walker and companion steps at 120 Hz. In addition, `_local()` (line 63) returns a fresh {lx,lz} object for every box test, and groundAt builds new `best` and result objects (lines 81, 86, 88, 90) on every call.
- 수정: Add a global watch counter and grant the trait directly in S11.
1. In SystemUI, or in stats.bind, listen for 'combat:execute' and 'combat:parry' (+1 each) and 'boss:dead' (+3). On each, increment state.sys.watch and call sysLine(g, 'watch') if that line is wanted. Then let the existing systemUI.js:809 achievement check and _autoTraits pick it up.
2. Alternatively, in the S11 step handlers, also run g.state.sys.watch = (g.state.sys.watch | 0) + n.
3. In S11, replace reward.flags {'trait.observed': true} with an onDone (or end-step) call to ctx.trait('observed'). ctx.trait already sets the flag as well.

### 21. [major] src/systems/screens.js:310 — Pause → 타이틀로 over the bill auto-collects the favourite memory and saves
- 영향: Quitting to the title while a bill is pending silently takes the worst default option, the player's favourite memory, and writes it to the save. Pending skill offers are recorded as refused.
- 근거: The bill is a dialog.letter with options, so it opens with `escClose: !d.options?.length` = false (dialog.js:813). Esc → closeTopModal() returns false → ui:pause → openPause stacks on top of the bill. In '타이틀로', `this._closeAll()` also closes the letter. Its onClose calls _finish(req, req.result) with choice == null. _showBillLetter (regression.js:439-441) then still sees this.bill.thr === thr and calls `payBill(thr, 'memory', null, true)`. That burns state.memFav and calls g.save() after game.mode = 'title'. The same _closeAll fires maleumSkills.offer's onClose → refuse(level) (maleumSkills.js:124).
- 수정: In collect.js, add `stampIds` to `_ensure` (`if (!Array.isArray(C.stampIds)) C.stampIds = [];`) and add three methods. `stampIdFor(kind, key)` returns `'photo-' + String(key).toLowerCase()`. `grantStamp(id)` pushes the id if it is not already there, calls `game.save?.()`, emits a 'stamp' event and returns true when the stamp is new. `stampName(id)` looks up a name table, or derives the name from the creature for `photo-*` ids. In photo.js:961, show the toast only when `grantStamp` returns true. If collect does not provide `grantStamp`, push the id directly into `col.stampIds` there instead, so the postcard selector gets populated.

### 22. [major] src/systems/regression.js:381 — Harvest-ending soft restart (no hearth backup) leaves the 'ending.harvest' and 'ending.done' flags set, so harvest can never fire again and regression's _harvesting latch sticks
- 영향: A player who never rested at a hearth and hits sugar 100 gets one harvest ending. After that, sugar 100 does nothing, and the next death at sugar 100 (or any death while _harvesting is stuck and sugar is 100 or more) hits the same no-revive soft-lock. 'ending.done' also stays true, so _canRingPure treats every beacon as allowed, and so on.
- 근거: runEnding('harvest') sets flag 'ending.harvest' (cutscenes.js:1284) and 'ending.done' (1297). Without a hearth backup it calls regression.harvestRestore, then _softRestart (regression.js:381-391). That resets state.ending and 'ending.harvest.pending' but not 'ending.harvest' or 'ending.done'. Only restSites.restoreHearthBackup deletes 'ending.harvest' (restSites.js:352). Afterwards quests' harvest() is blocked by `!this.game.flag('ending.harvest')` (quests.js:72). quests' 'ending:harvest' listener still sets `e.handled = true` unconditionally (quests.js:77), so regression._harvest returns at 342 with `_harvesting = true` and never resets it (the reset at 348 is only on the non-handled branch).
- 수정: Make the descent script safe to resume. At the top of SCRIPTS.descent (cutscenes.js:1082), add `if (ctx.resumed && (g.interior?.abyss || g.flag('abyss.b1'))) return;`. The runner then completes the step and moves straight to 'floors'. 'abyss.b1' is set by quests.js:81 when the floor is entered.

Optionally also drop the `g.save?.()` from descend() when the story calls it. For example, descend(floor, {save:false}) from the script, saving after `_completeStep` instead. Then the slot never holds a mid-script step.

### 23. [major] src/systems/photo.js:443 — C (the flask key) also opens photo mode, so drinking a flask freezes the game
- 영향: In normal play, every C press makes the Walker start a flask (walker.js:288) and opens photo mode in the same frame. Photo mode is a modal that stops time, so healing in combat drops the player into a postcard UI. The integrator's tested path never pressed C, so this went unseen.
- 근거: photo.js:443 `if ((pr.has('KeyC') || game.input.pressed('photo')) && this.canEnter()) this.enter();` while core/input.js:18 binds `flask: ['KeyC']` (ARCHITECTURE §3: flask(C), photo(P)). photo.js:454 also exits on KeyC, and the help text at photo.js:631-632 says 'C/Esc 나가기'. screens.js:1047 lists photo as P.
- 수정: Make the pad walkable from the shore. In heightfield.js you could add a causeway stamp chain (or a ramp-shaped stamp) from the yeommak shore or the pier end out to (820,760) that keeps slopes under 40 deg. Or widen the lighthouse stamp (for example y:18, r0:12, r1:80 or more, so the 48 m drop spreads over enough distance), which only works if r1 reaches the shore. A third option is a walkable stair or ramp collider in buildLighthouse that runs from the waterline (r of about 20, y of about 0) up to the pad. If you would rather not touch the terrain, move SPOT.lighthouse, jaehee's home/anchor and the lighthouse hearth (815,755) onto reachable shore near yeommak. After the change, re-run the same slope flood-fill, starting from yeommak, to confirm that a point within r14 of the reach target and jaehee's door anchor can both be reached.

### 24. [blocker] src/systems/regression.js:144 — Dying at sugar 100 after any completed ending leaves the player permanently dead (no rewind, no harvest)
- 영향: Post-ending free play is a soft-lock. Once sugar reaches 100 (usurp requires 80 or more; deaths at full clock add +3, the Maleum shop and achievements add more), the next death shows nothing: the player stays in the 'dead' state with no revive and has to reload a slot.
- 근거: _onDeath: `if (getSugar(g) >= 100) { this._harvest('death'); return; }` returns before the rewind sequence starts. _harvest (337) does `if (this._harvesting || g.state.ending) return;`. runEnding sets `g.state.ending = id` (cutscenes.js:1283) and never clears it for return, together, usurp or ember. The only resets are in the harvest paths (cutscenes.js:1313, regression.js:383, restSites.js:351). quests also refuses to run harvest while state.ending is set (quests.js:72). walker.revive is called only from regression.js:230/233/387/388.
- 수정: In src/systems/abyss.js:228, gate the throat on the story only: `isOpen() { const g = this.game; return !!g.flag('abyss.open') || g.flag('q.M20') === 'done' || (g.state.chapter || 1) >= 10; }`. The 'descent' script already sets 'abyss.open' before it calls descend(0), so the quest path is unchanged. The q.M20/chapter-10 fallbacks cover saves made after the descent that are missing the flag. Before M20's descent, _checkThroat keeps throwing the player back out. You could swap its message for a hint toward 끝불 오두막 once chapter >= 9.

### 25. [major] src/systems/regression.js:626 — Per-slot ledger mirror and hearth backup survive a slot overwrite and get applied to the wrong character
- 영향: Importing an S code into a slot that held a character with more deaths gives the imported character the previous occupant's harvest clock, death count, echo levels and bills. After '새 낙과 등록' over a used slot, the harvest ending's '마지막 화덕에서 다시' can load the old character's whole state until the new character rests at a hearth.
- 근거: deleteSlot (save.js:74) only removes `windfall.save.v1.slotN`. codes.js:145-147 imports an S code with plain writeSlot. On load, regression.onLoad reads `windfall.ledger.v1.slotN` and `if (M.deaths > L.deaths)` replaces clock/deaths/echo/bills/due/deja/marks with the mirror. restSites keeps `windfall.hearth.v1.slotN` (restSites.js:94). Neither key is cleared by charSetup._submit/deleteSlot or by the code import. restoreHearthBackup also falls back to the in-memory `this._memBackup`, which is never cleared on newGame/onLoad and can hold another slot's state (restSites.js:345-346).
- 수정: In src/systems/items.js (line 166), set the target to `want = Math.min(CHARM_SLOTS_MAX, Math.max(charmSlotsForChapter(st.chapter||1), CHARM_SLOTS_BASE + (game.flag('charm.slot3')?1:0) + (game.flag('charm.slot4')?1:0)))`, or a max over the flag-implied minimums (slot3 => 3, slot4 => 4). Use whatever flag accessor the project has. For S10, make stats or traits look for flag 'trait.carried_back.plus' and raise carried_back's companionDefense (for example from 5 to 10). Another option is to add a 'carried_back_plus' trait entry and have S10 grant it with ctx.trait().

### 26. [major] src/game.js:416 — 꺾기 (execute) stays on E after rebinding '상호작용 · 꺾기'
- 영향: After the interact key is rebound, interacting moves to the new key but executing broken enemies still needs E, which breaks the core parry→execute loop. If another action is bound to E, that action also triggers an execute.
- 근거: `if (!locked && input.pressedThisFrame.has('KeyE')) pi.interactPressed = true;` uses a hard-coded key, while the settings rebind list offers `['interact', '상호작용 · 꺾기']` (screens.js:140). walker.js:289 runs `_tryExecute()` from interactPressed. The interactables code (game.js:446) uses input.pressed('interact').
- 수정: 1. Feed player.derived.nightVision into the night visibility that uses darkness(h): either scale down the darkness fog or light, or widen the lantern/ambient radius at night by (1 + nightVision).
2. Gliding has no stamina cost, so either drop glideStaminaMul from the not_twice trait and give it a real effect, or add a glide stamina drain in walker.js multiplied by derived.glideStaminaMul.
3. In bosses.js zoneTick, reduce the tick damage for poison zones (the 'neulbom.cloud' key, or zones flagged with a poison tag) by (1 - player.derived.poisonRes) before damage is applied.

### 27. [minor] src/systems/dialog.js:484 — Esc during a dialog choice silently commits the last option
- 영향: A player who presses Esc to pause or back out of a story choice (for example the bill village pick or contract choices) gets the last option chosen without confirming it.
- 근거: The dialog modal opens with `escClose: true` (line 464). Esc → game.tick closeTopModal() → _onModalClosed → `this._finish(r, r.type === 'choose' ? this._fallbackIndex(r) : undefined)`. _fallbackIndex returns the last enabled option (lines 423-428).
- 수정: Add a confirm dialog for the job change. Offer it in restSites (a white lamp, 흰 등) when 'husk.unlocked' is set and chapter >= 9 (GDD 10.6 allows confirming only after episode 9, and the change cannot be undone). On confirm, set 'husk.job' and 'husk.alertsOff', apply sugar −30 (GDD 16.5), and emit an event so the HUD and Maleum skills refresh. Also make the ending check accept 'job.chaff' or drop it, so the condition does not depend on two different flag names.

### 28. [minor] src/game.js:252 — The click that re-captures the mouse also swings the weapon
- 영향: Each click to resume after the pause menu, or after any lost pointer lock, does a light attack and uses stamina, sometimes right next to enemies.
- 근거: The canvas 'click' handler requests pointer lock when the mode is play and no modal is open. input.js:67-71 records the canvas mousedown as Mouse0 pressed whether or not the pointer is locked, and _feedPlayerInput (game.js:408) turns it into attackLPressed because the only gate is `mode !== 'play' || modalOpen`. After closing the pause menu with Esc, which does not count as a user gesture, pointer lock cannot be re-acquired automatically and the player has to click.
- 수정: In walker.js receiveHit, remove the unconditional line 672. Clear the attack and dodge only inside the branches that actually stagger. In the knockdown branch (`pd > P*2 || hit.knockdown`) and in the hitstun branch (`pd > P`), add `this.attack = null; this.weaponSeg.active = false; this.dodge = null;` before setState. Below-threshold hits then act as hyper-armor and the swing or roll keeps running. As a safety net, add a guard at the top of _attackStep: `if (!this.attack) { this.weaponSeg.active = false; this.setState('idle'); return; }`. Add the same guard at the top of _dodgeStep: `if (!this.dodge) { this.setState('idle'); return; }`. These guards stop any other path that nulls the attack or dodge object from freezing the game.

### 29. [major] src/systems/enemies.js:1793 — The white flash comes too late to dodge or parry on reaction, lunges hit much later than it, and bosses flash at the start of the windup
- 영향: The one tell the GDD defines (3.1, 0.1 s tip flash) means a different thing on every attack. Players who parry on the flash fail against bosses (0.5 s early) and against lunges (0.2-1.4 s early). On standing attacks they must react in under 0.14-0.2 s.
- 근거: Normal enemies flash at `e.atkT >= wu - 0.2` (l.1793). Damage lands on the first in-range active frame (l.1815), so standing attacks hit 0.2 s after the flash. I measured on the real Walker: with a 0.2 s flash-to-hit gap, a parry only succeeds if guard is pressed 0.06-0.20 s after the flash (window 0.14 s, tuning.js:48). A dodge press must come 0.08 s before to 0.14 s after the flash, because i-frames run 0.06-0.28 s after the press (tuning.js:46). Typical human reaction (0.20-0.25 s) is at or past the end of both windows. Lunges start at engage distance (l.1535) and only connect after travelling (l.1809). I simulated the measured contact delay after active start: chaff.pounce 0.20 s, wolf.leap 0.18 s, pilgrim.rush 0.39 s, deer.charge 1.37 s. That puts flash-to-hit at 0.38 / 0.40 / 0.59 / 1.57 s, which is the ~0.2 s offset the integrator saw. Bosses work differently: BossBase.startAct calls tell(a.tell, w) at windup start (bosses.js:696) and sets flashT=0.1 immediately (l.704). On bosses the flash therefore comes 0.6-1.0 s before the hit (scale slam 0.9, minkyu light 0.75, heavy 1.0). Deja ghosts are also wrong for lunges: ghostTimeline puts the strike at windup end (deja.js:44).
- 수정: Make two changes together. (1) game.js:416: `if (pr('interact')) pi.interactPressed = true;` so the binding and the gamepad are honoured. (2) walker.js:288-290: let a failed execute fall through to the jump, for example `if (inp.flaskPressed) this._startFlask(); else if (inp.interactPressed && this._tryExecute()) { /* executing */ } else if (inp.jumpPressed && this.exhaustT <= 0) { ...jump... }`. Without (2), pad A (jump and interact at once) would never jump unless an executable target is in range.

### 30. [minor] src/systems/combat.js:366 — Parrying boss projectiles adds +30 boss poise per projectile, and the 'front' check uses the boss position, not the projectile's
- 영향: Bullet-hell phases become the fastest way to break and execute bosses. Disc parry direction feels random.
- 근거: Projectiles call `dealPlayer(it.owner, ...)` (bosses.js:368). hitPlayer then passes attacker=owner into receiveHit, whose front test is relative to the boss (walker.js:641-646). A parry then calls enemies.onParried(owner) and BossBase.onParried adds BOSS_COMMON.parryPoise 30 (bosses.js:836-843). Root P3 letters come up to 45 per wave at a 0.07 s gap (data/bosses.js:186). Pressing parry every 0.4 s (full 0.14 s window) while holding guard gives about 2.5 parries/s, so 75 poise/s against poiseMax 260: a break in about 3.5 s. Scale ledger and disc parries farm the same way. A disc rolling at the player from behind can be parried while facing the boss, and one arriving from the front cannot be parried while facing away from the boss.
- 수정: In src/systems/photo.js, change line 443 to `if (game.input.pressed('photo') && this.canEnter()) this.enter();`. Change line 454 to `if (game.input.pressed('photo') || pr.has('Escape')) { this.exit(); return; }`, but first check that _keys() or the modal does not already handle Escape. Also fix README.md line 42 so C is the flask key and P is photo mode.

### 31. [minor] src/systems/screens.js:311 — 타이틀로 leaves abyss interior, tutorial prompt and clock pulse on the title screen
- 영향: Quitting from the combat tutorial, the quota trial, the abyss or clock 10 shows a broken title screen: an overlapping tutorial box or timer, a black fogged backdrop instead of the island, and a pulsing red edge.
- 근거: The quit path only sets `game.mode = 'title'` and calls title.show(). title.show does not call exitInterior, quests._reset/cine.resetAll, or regression._clockFx. The cine root is inserted above #screen-layer (cutscenes.js:286-287), so .qx-tut, .qx-timer and .qx-meter, set 'on' by challenge ctrls such as combatTutorial, are drawn over the title menu at left:28px, top:42%. If the player was on an abyss floor, game.interior stays set, so terrain, sky and water stay hidden with the interior fog (abyss.js _onInterior). The .ws-clock10 pulse (regression.js:569) stays on.
- 수정: Put the flash at a fixed lead L (about 0.3 to 0.35 s) before the expected contact, in all three systems.

1) enemies.js: in _startAttack, compute `e.flashAt = Math.max(0, e.windup + contactDelay - L)`. contactDelay is 0 when `a.move.dist <= 1.2`. Otherwise it is `Math.max(0, (distToPlayer - (a.range*e.scale + PLAYER_R)) / (a.move.dist / (a.move.t || a.active)))`. Then replace the check at l.1793 with a time check: during windup use `e.atkT >= e.flashAt`. If flashAt falls after windup, also check during the active phase using `wu + e.atkT >= e.flashAt`, and keep the e.flashDone guard.

2) bosses.js: in tell(), drop `flashT = 0.1` and the flash sound for kind 'flash'; record `A.flashAt = Math.max(0, w + (lunge contact delay) - L)` instead. In tickAct, fire `flashT = 0.1` plus the snd once when `!A.flashed && A.t >= A.flashAt`. Leave the red and maleum tells at windup start, since they are unparryable warnings.

3) deja.js: ghostTimeline(duration + contactDelay, ...). Pass `e.duration` plus the same contactDelay from the windup event payload, so ghost strikes line up with the real hit.

Option: if you keep the current timing, rewrite the cutscenes.js:1349 prompt so it doesn't promise that pressing on the flash will parry. Fixing the lead time is the better choice.

### 32. [minor] src/player/walker.js:289 — Pressing E to execute next to a corpse also burns the corpse and spends an ember pot or 8 lantern oil
- 영향: Executions silently burn consumables, and the HUD prompt shows the burn label instead of the execute.
- 근거: The walker handles E as execute in the fixed step (l.289). game._interactables then runs in the same tick and calls `best.onInteract` whenever `input.pressed('interact')` (game.js:446). The corpse-burn interactable is enabled whenever a corpse is within 2.6 m (enemies.js:418, 2134), and _interactBurn takes emberPot or 8 oil (enemies.js:1195-1199). Chaff come in groups of 3-6, so a broken chaff standing next to a fresh corpse is common.
- 수정: In walker.js _lockStep, when t exists, also drop the lock if `t.hidden || t.state === 'under' || t.state === 'buried' || t.state === 'dig'`. Then add a blocked timer, `this.lockBlockedT`. Each frame, call steer.js `lineOfSight(this.pos.x, this.pos.y + 1.3, this.pos.z, t.pos.x, t.pos.y + (t.height || 1) * 0.7, t.pos.z, this.game.physics)`, the same helper enemies.js:1402 uses. Add dt while the line is blocked and reset the timer to 0 when it is clear. Drop the lock once `lockBlockedT >= L.loseBlocked`. Emit 'player:lock' {target:null} on every drop and reset lockBlockedT whenever a new target is acquired. _lockStep needs dt passed in from the l.197 call site. Throttling the LOS check to about 10 Hz is optional.

### 33. [major] src/player/walker.js:323 — No hit protection during hitstun or knockdown, so follow-up hits are guaranteed (chapter-1 reaper takes about half the HP bar from one mistake)
- 영향: Packs (wolves 3-4, shells 1-2 plus chaff) and elites can chain-stun the player. A chapter-1 player cannot survive 4 reaper hits, and 2 of them come guaranteed from one knockdown.
- 근거: In hitstun (0.45 s) and knockdown (1.1 s, tuning.js:50) receiveHit applies damage and restarts the stun with no immunity. Get-up i-frames (0.5 s) only start after the knockdown ends (l.326), and normal hitstun has none. Probe on the real Walker: a buffered dodge mashed through hitstun starts 0.458 s after the hit, with i-frames from 0.517 to 0.742 s. Any second hit inside 0.517 s is unavoidable. Enemy windups shorter than that: wolf bite 0.40 (data/enemies.js:156, poise 10 > 8.6), hunter light1/2 0.392/0.358 (l.56), seedbug 0.35, wolf snap and chaff claw2 0.30. The two attack tokens (AI.tokens=2) do not coordinate timing, so the second holder fires whenever it reaches startD. Reaper (region 0, night, chapter 1): scythe1 poise 26 > 2*8.6 knocks down. scythe2 always follows (no nextChance) and lands 0.16+0.30+0.45 = 0.91 s later, inside the 1.1 s knockdown, at the typical 3.3 m engage distance. Raw 34+34 = 68, or 56.7 after the 16.7% default mitigation (def 2+6+4 = 12). Any 4 reaper hits total 28.3+28.3+36.7+28.3 = 121.6 > 116 HP. The base shell slam (poise 22 > 17.2) also knocks down, leaving a second shell 1.1 s of free hits.
- 수정: In walker._tryExecute, on success set a flag such as `this.consumedInteract = true` (clear it at the start of each frame), or have game.js check the player state. In game._interactables, skip `onInteract` when `p.state === 'execute'` or that flag is set. Better still, check the walker's input before the fixed loop: if `enemies.findExecutable(p.pos, p.yaw, TUNING.combat.executeRange)` returns a target, show an execute prompt and suppress the interactable prompt and call for that frame. That way E prefers the execute, and the HUD shows it.

### 34. [major] src/systems/photo.js:276 — Photo mode (P) still shows Tailwind Post cozy branding and a cute tone
- 영향: Any player who presses P (or C, per the key-conflict finding) sees another game's title, a post office and island name, exclamation marks and a bubbly 해요체 tone. This breaks GDD §3 (no exclamation marks, no cute tone) and §28 ('photo.js 그대로, 워터마크 옵션만 추가').
- 근거: Saved images and the preview draw: photo.js:276 '바람길 우편배달부 · Tailwind Post' watermark; :244 '바람우체국' postmark; :295 and :654 default stamp '바람우편'; :337 '바람우편 · 누리섬'; :308 '바람에 실어 보내요.'. UI text: :24 poses '반가워!', '신나!'; :666 '찰칵! 저장'; :632 'Space 찰칵!'; :908 '찰칵! 사진을 저장했어요'; :954 '도감에 「…」 사진이 붙었어요!'; :962 '희귀한 순간을 찍었어요!'; :524 '사진 모드 · 시간이 잠깐 멈췄어요'; :815 '게임을 시작한 뒤 우체국 우편함에서 볼 수 있어요'; postcard terms (엽서/우표) throughout. photoSystem is registered in systems/index.js and bound to P.
- 수정: Make the route walkable at under 40° using the Walker's own slope rule (normal(x,z,1.5).y >= cos 40°). Do one of these: (a) add the GDD 14.3 mine elevator as a physics.addCollider({moving:true, walkable:true, vx/vy/vz}) platform running from the soeul basin (y35) up to the oreShaft pit (y120). Then add a second lift or ramp from the shaft to the ledger plateau (y~175), or move SPOT.ledgerGate and the 'ledger' rest lamp down to the shaft floor. (b) Or add a chain of switchback ramp STAMPS (or walkable box colliders) along the escort path, so every segment from wp1 to wp5 stays under about 35°. (c) Or move the mineEscort path, SPOT.ledgerGate/landmarks LEDGER_GATE, and S05/S09 onto ground reachable from soeul. Whichever is chosen, re-run a 2 m flood-fill with the walker rule, check that every waypoint is within 10 m of a reachable cell and the gate within 16 m, and make sure no segment goes over 40° where the miners walk.

### 35. [minor] src/data/bosses.js:33 — Scale and Neulbom die under the 1.5 min floor for competent play
- 영향: The first two bosses can be cleared in about 55-70 s by a player who reads the tells, short of the 1.5-4 min target.
- 근거: Monte-Carlo in scratchpad sim/ttk2.mjs: player dodges every strike (22 stamina), chains pipe lights in recovery plus cooldown windows with the real stamina, delay and exhaust rules, applies boss x0.85, and breaks/executes at poiseMax. Results: Scale hp 1400 at AP 29.2 (start: str11 dex12 +0) has a median of 1.17 min (p10 1.11); at AP 37.0 (+1, str14) 1.04 min; at AP 42.7, 0.91 min. Neulbom hp 2600 (l.77) at AP 43.8: 1.21 min; at AP 49.1: 1.07 min. Minkyu P1 900 is 0.57-0.87 min, but P2 has a 90 s timer, so the total is within range. The model ignores weigh and approach time, so these are lower bounds.
- 수정: In screens.js, change the 타이틀로 handler so that quitting cancels pending decisions instead of resolving them.

- **Before calling `this._closeAll()`:** run `const R = game.sys.regression; if (R) R.bill = null;`. The pending `_showBillLetter` then hits its `!this.bill` guard and returns without paying. `L.due` still holds the threshold, so `regression.onLoad` → `_nextBill()` shows the bill again on continue. No payment happens, and the last save from the handler stays intact.
- **For the skill offer:** add a quit flag, for example `game._quitting = true` around `_closeAll()`, reset it afterwards. Make the onClose `if (!answered && !g._quitting) this.refuse(level);` in maleumSkills.js:124.
- **Alternative:** give `_closeAll({ cancel: true })` a mode that closes modals through `ui.closeModal` with their `onClose` suppressed. Any decision modal opened with `escClose:false` would then be dropped, not resolved. The owning systems re-offer it from saved state on load. This also covers the collect.js offer and the regression fallback panel.

### 36. [minor] src/systems/companions.js:1078 — Companion HP list overlaps the Hasol whisper
- 영향: Hasol's whispers, a main story channel that is shown often while companions follow, are drawn on top of the companion names and HP bars and are hard to read.
- 근거: `.cmp-hud{position:absolute;left:18px;top:34%;...}` with rows of about 27 px each. The Hasol whisper is `.dlg-whisper { left:3.2vw; top:38%; font-size:calc(var(--fs)*1.45) }` (dialog.js:273), also at the left edge. With two or more companions at 720p, the list runs from about 245 px to 300 px and more, which crosses the whisper's first line at about 274 px.
- 수정: In `src/systems/enemies.js` `_enemyParry`:
1. Shorten the player's stun so it ends before the riposte connects, and make the riposte windup longer than the stun. For example, `p.stunT = 0.45;` and `this._startAttack(e, e.def.attackById.h_light1 || e.def.attacks[0], 1.6);`. That gives a windup of 0.39*1.6 = 0.62 s, the flash tell at about 0.42 s, the player free at 0.45 s, and about 0.17 s to dodge or parry. This matches the boss duelist's 0.55 s stun with a delayed riposte.
2. Respect the token limit: `if (this.tokens.request(e)) { e.token = true; this._startAttack(e, ..., 1.6); } else { this._go(e, 'reposition'); e.repT = 0.4; }`. Without a token the hunter just staggers the player and backs off.
3. Optionally, have h_light1 started from a parry not chain into h_light2: pass a flag, or clear `next` for this one attack, so one parry is not followed by an extra hit.

### 37. [blocker] src/systems/cutscenes.js:1647 — M11 escort path and ledger gate are on a 120-180 m mesa above cliffs; the escort stalls and the gate is unreachable before the cloak exists
- 영향: M11 'escort' stops at wp3 (miners float up the cliff, the player cannot follow within 10 m). Even if it is skipped, the 'gate' and 'wind' steps cannot be reached, so chapter 5 cannot finish and M12 and later never start. S05 (690,-170) and S09 (712,-150) are also unreachable.
- 근거: The mineEscort path is [[560,-206],[600,-196],[636,-186],[664,-176],[690,-166],[712,-152]]. Heights along it are 35, 37, 82, 166, 120, 120, and segments 1-3 have max slopes of 75, 85 and 60 deg. A waypoint only advances when the player is within 10 m horizontally of the lead miner (`if (pd < 10 && !alive.length ...)`, line 1671). A lenient flood-fill (40 deg per 4 m) from the landing puts the nearest reachable point 16.5 m from wp3, 44 m from wp4 and 70 m from the shaft. The ore shaft (heightfield.js:43, y 120) is a pit inside a plateau at about 170. SPOT.ledgerGate (760,-380) at h=177 (quests.js:582, reach r16) has a nearest reachable point 107 m away, and the 'ledger' lamp (740,-360, h169) is unreachable too. The GDD 14.3 shortcut '갱도 승강기 (협곡 하부 ↔ 고갱 y120, physics.addCollider moving)' is not implemented anywhere: the only moving colliders are bosses.js:1452. The cloak that would allow gliding is granted later, in the 'wind' step at the gate itself (quests.js:595).
- 수정: Follow the existing per-system pattern (bosses.js:3321, npcs.js:1226). At the top of lantern.update, contracts.update and maleumSkills.update, add `const sdt = game.mode === 'paused' ? 0 : dt;`. Use sdt for the oil drain, the cd decrements, the _pending timers, _cast.t and _arcT. In contracts, the existing `if (dt <= 0) return;` then covers pause once dt is replaced by sdt. Keep raw dt only for the cosmetic _flickT. The alternative of passing dt=0 globally while paused is riskier, because dialog, screens and the map rely on update running in real time.

### 38. [minor] src/player/walker.js:238 — Lock-on is not dropped for burrowed or hidden targets, and the GDD 1.5 s line-of-sight loss is not implemented
- 영향: Against moles, the player swings at empty ground and cannot sprint (sprint is disabled while locked) until they manually unlock.
- 근거: _lockStep only drops the lock on `!t.alive || dist > L.lose` (l.238). TUNING.combat.lock.loseBlocked = 1.5 (tuning.js:52) is never read anywhere in src. A mole that digs (state 'under', hidden=true) or chaff that burrow stay alive, so the lock stays on them. findLockTarget and hittables exclude hidden enemies (enemies.js:791, 827), but the existing lock persists. _faceYaw then snaps every attack and the lock-on strafe toward an untargetable spot underground.
- 수정: **save.js**
- Make `deleteSlot(slot)` also remove `windfall.ledger.v1.slot${slot}` and `windfall.hearth.v1.slot${slot}`. Wrap each removal in its own try/catch.

**codes.js:145**
- In the S-code import, call `deleteSlot(s.slot)` before `writeSlot(s.slot, st)`. This clears the old character's ledger mirror and hearth backup.
- If the import is meant to keep the save-scum guard for the same character, an alternative is to overwrite the ledger key with `st.ledger` instead.

**restSites.js**
- In `onNewGame` (and therefore `onLoad`), set `this._memBackup = null`.
- Better still, store `_memBackup` as `{ slot, json }` and only use it when `slot === this.game.slot`.
- In `restoreHearthBackup`, return false when neither a backup stored for the current slot nor a slot-matched memory copy exists.

**regression.js and cutscenes.js**
- In `regression._harvestFallback` and `cutscenes.js:1307`, check `hasHearthBackup()` before calling `restoreHearthBackup()`.
- Optionally clear `regression._mirror` in `onNewGame`/`onLoad` as well; it is only used without DOM.

### 39. [blocker] src/data/quests.js:400 — M04 'lighthouse' reach (r14) and jaehee are on a sea pillar the player cannot climb, so chapter 3 cannot progress
- 영향: After the M04 okbun talk, the 'lighthouse' step can never complete and jaehee cannot be talked to. M04 stays open forever, so M05-M11 and every later quest never start. The lighthouse hearth (815,755) is unreachable too. Because restUnlock('yeommak') happens only in jaehee's onTalk, there is also no coastal rest site before M07.
- 근거: Step `{ id:'lighthouse', reach:{...SPOT.lighthouse (820,760), r:14} }` comes next, then talk:'jaehee'. heightfield.js:37 stamps the lighthouse as `y:18, r0:12, r1:30` over a sea floor at about -30. I sampled height() after bake() in 12 directions from (820,760): r0-12 = 18, r14 = 15-17, r16 = 11-12, r18 = 5, r20 = -2. The flank is 75-76 deg all the way round. walker.js:361 blocks uphill moves when normal.y < cos(40 deg). walker.js:442 only lifts a swimmer onto ground where g.y > -0.6, so the player stops at the waterline at about r = 19.6. A 4 m flood-fill from the landing puts the nearest reachable point 20 m from the center (the reach radius is 14). jaehee's anchor is the lighthouse door on the top pad (villages.js:647, buildings.js `door: pl.w(0,0,rb+1.5)`). The pier (data/villages.js:503) ends at about (759,740), 64 m short. buildLighthouse adds no walkable stair or ramp collider.
- 수정: In game.js:416 replace the hard-coded key with the binding: `if (pr('interact')) pi.interactPressed = true;`. In walker.js:289-290, only let execute take the branch when it succeeds, so pad A still jumps when nothing can be executed: `else if (inp.interactPressed && this._tryExecute()) { /* executing */ } else if (inp.jumpPressed && this.exhaustT <= 0) { ...jump... }`. Alternatively, in game.js check only keyboard codes: `if (!locked && input._codes('interact').some(c => input.pressedThisFrame.has(c))) pi.interactPressed = true;`. Separately, the prompt at game.js:445 hard-codes `<span class="key">E</span>`. It should show the bound key label, since it is also wrong after a rebind.

### 40. [minor] src/systems/abyss.js:1183 — B2 noise meter is drawn above every menu and modal
- 영향: On B2, the [소음] meter stays visible on top of the pause menu, the Tab book, dialog boxes and the bill letter.
- 근거: `.ws-noise{position:fixed; top:96px; ... z-index:11}` is appended to document.body (line 1191), while all UI, including #modal-layer, is inside `#ui { z-index: 10 }` (style.css:34). On B2, `_showNoise(game.hudVisible !== false)` (line 1174) stays on while paused, because pausing does not clear hudVisible, even though the main HUD hides itself in 'paused'.
- 수정: Primary fix: make the downed state invulnerable. In walker.js receiveHit's knockdown branch (l.673-676), after `this.stunT = C.knockdown; this.setState('knockdown');`, add `this.iframe = Math.max(this.iframe, C.knockdown + C.getupInvuln);`. This gives 1.6 s of protection while down and getting up, so the l.326 get-up grant becomes redundant but harmless. Alternatively, add an early return in receiveHit `if (this.state === 'knockdown') return { result: 'ignored', dmg: 0 };` and keep the get-up i-frames.

Optional follow-ups:
- (b) Give a short stun immunity after hitstun ends (`this.iframe = Math.max(this.iframe, 0.15)` when hitstun ends at l.326) to reduce pack chain-stuns.
- (c) In systems/enemies.js l.1826, skip a `next` attack while `p.state === 'knockdown'`, or give scythe2 a nextChance.

Note in the GDD (section 328) that knockdown includes ground invulnerability, so the spec and code agree.

### 41. [blocker] src/player/walker.js:672 — Taking a hit with low poise damage while attacking or dodging crashes the game every frame
- 영향: Hard freeze in normal play: being hit by a chaff claw mid-swing, or dodging the Scale P2 paper fan a little late. The integrator never hit this path, which is why the console showed 0 errors.
- 근거: receiveHit() always runs `this.attack = null; this.weaponSeg.active = false; this.dodge = null;` (l.672). It only changes state when pd > P (l.673-681). Player poise is 8 + 0.3*(vit-10), so 8.6 for the default origin and at least 8.3 for every origin (stats.js:410). Any hit with poiseDmg <= poise therefore leaves state 'attack' with attack=null, or state 'dodge' with dodge=null. On the next step _groundStates calls _attackStep (l.321, which reads `a.move` at l.515) or _dodgeStep (l.322, which reads `d.t` at l.478). Both throw. I ran the real Walker in Node (scratchpad sim/walker_probe.mjs) with a chaff claw (poiseDmg 8): 'hit result: hit, state after: attack, attack: null' then 'STEP THROWS: Cannot read properties of null (reading 'move')'. The same happens during the dodge tail outside i-frames: 'reading 't''. The throw lands inside game.tick, which the loop's try/catch (game.js:274) only logs, so every later tick stops at the same spot and the game freezes for good. Attacks that trigger it at base poise: chaff claw1/claw2 (8, the tutorial and swarm enemy), seedbug nip 4, wolf snap 6, scale ledger papers 5, root letters 8. At vit 20 (poise 11) it also covers wolf bite 10 and root bladeFan 10. With medium armor (poise 16) it covers nearly every light attack: shell slash 14, crab 14/16, hunter lights 12, minkyu light 14.
- 수정: Change the data in data/bosses.js:182 by one of these:
- Lower bladeLine poiseDmg to 7 or less, so it stays at or below the light-tier base poise of 8 and never causes hitstun.
- Raise gap to about 0.5 or more, above the 0.45 s hitstun, so the player can recover and dodge between blades.

A more general option is a short hit-invulnerability window (about 0.2-0.3 s) after receiveHit applies hitstun. That one change would also stop other multi-projectile chains such as root.letters.

### 42. [minor] src/systems/bosses.js:2629 — Root bladeLine stun-locks all 5 blades after the first hit
- 영향: One misread blade becomes a forced 80-damage chain with no input possible.
- 근거: bladeLine spawns 5 blades on one line with `delay: i * a.gap`, gap 0.16 s at 22 m/s (data/bosses.js:182: dmg 16, poiseDmg 14). poiseDmg 14 exceeds player poise for light builds (8 + 0.3*(vit-10), i.e. 11 at vit 20), so every blade causes a 0.45 s hitstun. Blades 2-5 arrive 0.16/0.32/0.48/0.64 s after blade 1. Each one lands during the stun from the previous blade, and hitstun knockback (walker.js:680, 2.5 m/s along attacker to player) keeps the player on the line. Result: 5 x 16 = 80 raw guaranteed.
- 수정: In src/data/enemies.js:62, change h_run move to { dist: 3.0, t: 0.12 } so the whole 3 m is requested during active. The sim then closes about 2.5 m during active, enough to hit from engage startD 4.76 m. An alternative is raising h_run active to 0.18, but that changes timing taken from WEAPONS.pipe.run, so changing t is the safer fix.

### 43. [major] src/systems/items.js:482 — Salt throw (소금 뿌리기) never unlocks: items checks a flag that trust never sets
- 영향: The salt pinch quick-item (seed bug kill, chaff 2-second stagger, GDD 11.4) can never be used, even at 염막 trust 3+. Collected salt pinches are dead inventory.
- 근거: items._knowsSalt (items.js:482) requires state.skills.native to include 'saltThrow' or 'salt', or flag 'skill.saltThrow'. Nothing writes state.skills.native or 'skill.saltThrow'. The trust unlock at 염막 level 3 is id 'yeommak.saltScatter' (trust.js:30), and _applyLevel sets flag 'trust.yeommak.saltScatter' (trust.js:197). useItem('saltPinch') bails at items.js:464 with '소금을 어떻게 뿌리는지 아직 모른다.'
- 수정: In src/systems/cutscenes.js, change lines 1355-1356 to:
const phaseText = v.phase === 'one' ? '쭉정이 하나를' : '쭉정이 셋을';
v.tutText = `${phaseText} 상대한다 · ${s.text}`;
Severity should be minor (cosmetic text), not major.

### 44. [major] src/systems/screens.js:1056 — Smithy (openSmith) and native shop (openShop('native')) are never opened by anything
- 영향: Weapon upgrades +1 to +5 (items.upgrade via 쇠말, GDD 11.1) and every salt-priced native purchase (nubi/miner armor, salt lamp, salt_knot/shell_bell/net_piece charms, oil, ember pots) cannot be reached in normal play. Salt can only be spent on the hearth ritual and scar healing. This also makes the S09 '강화 +3 해금' reward and the soeul.upgrade3 trust unlock pointless.
- 근거: screens.js:1056 defines openSmith() and screens.js:1119 defines openShop(kind='native'). A repo-wide grep finds exactly one caller of either: restSites.js:423 `g.sys.screens.openShop('maleum')` on the white-lamp menu. The hearth menu (restSites.js:428-436) offers scar healing, meals, salt ritual and Hasol talk, but no smith or shop. npcs.talkTo (npcs.js:995-1029) only emits npc:talk and plays chatter lines. villages.js:455/465/529 computes `out.shop` / `smithy` positions but never registers an interactable there. The full list of game.addInteractable callers has no shop or smith entry.
- 수정: In photo.js:443, replace the condition with `if (game.input.pressed('photo') && this.canEnter()) this.enter();` so that only the bound photo action (P) opens it. In photo.js:454, replace pr.has('KeyC') with game.input.pressed('photo'), keeping Esc as the existing exit, so P toggles photo mode off. Change the help text at about photo.js:631-632 from 'C/Esc' to 'P/Esc'. Optionally, also return false from canEnter() when player.state is 'flask', 'attack', 'dodge' or 'hitstun', or when combat is active.

### 45. [major] src/systems/contracts.js:77 — The M11 cloak is lost on any contract change unless the player signed 꼬리바람
- 영향: A player who took 희미/돌아봄/이빨문 or nothing at the gate loses gliding as soon as they swap a contract at a white lamp or break a taboo (e.g. resting at a lamp under 희미). It stays lost until a reload. Glide-dependent traversal and abyss shafts then deal full fall damage.
- 근거: M11 'wind' grants the cloak to everyone (data/quests.js:595 `ctx.ability('cloak')` sets player.abilities.cloak and flag 'ability.cloak'; the reward also sets 'ability.cloak'). contracts._applyAbilities does `p.abilities.cloak = this.signed('kkoribaram') || !!g.flag('cloak.owned')`, and it runs on every sign() (line 154), on openSwap (199) and on breakContract (424). Nothing sets 'cloak.owned', and contracts ignores 'ability.cloak'. Only quests.onLoad (quests.js:99) restores it.
- 수정: In `_buildNoiseHud`, use `(game.ui?.hudLayer || document.body).appendChild(el)` and lower the z-index (for example `z-index:1`), or drop it once the meter is inside `#hud-layer`. That puts it under `#ui`'s layering, so modals cover it. At abyss.js:1174, change the call to `this._showNoise(game.mode === 'play' && game.hudVisible !== false && !game.ui?.modalOpen)`. That hides the meter when paused and while any modal is open, the same rule the companions panel uses.

### 46. [major] src/systems/quests.js:228 — Steps that set their completion var inside onStart soft-lock if saved mid-onStart and reloaded (M03 cull, M05 sign, M09 choice, M11 wind)
- 영향: If the player quits or reloads after that save, before the next save, the step resumes with onStart skipped and the check is never true. 'Decide the quota' after B1, or the neulbom choice, or the contract choice, stays on the HUD forever and the main story is permanently stuck.
- 근거: _enterStep on resume (`if (resume) { ...healAll } else if (step.onStart) {...}`) never re-runs onStart. These steps complete only through `check: ctx.vars.X`, and X is set at the end of their onStart: M03 'cull' (data/quests.js:340, vars.culled at line 365), M05 'sign' (423/434 vars.signed), M09 'choice' (517/524 vars.chosen), M11 'wind' (584/597 vars.windDone), and also M12 'after' (648). Saves happen in 'play' mode while those onStart dialogs are open: game.js:311 autosaves every 60 s with mode==='play', and the dialog is only a modal, not a mode change. bosses.js:3179/3366 sets `_saveT = 2.5` on every boss death and saves 2.5 s later. That is exactly while M03 cull / M09 choice onStart (started on the next frame after boss:dead) is speaking or waiting on choose().
- 수정: ui.js keeps the opts object by reference (`entry.opts`), so the dialog can change escClose while the modal stays open:
1. In _ensureModal, keep the opts object: `this._modalOpts = { silent: true, escClose: true, onClose: () => this._onModalClosed() }; this.modalClose = ui.openModal(this.elRoot, this._modalOpts);`
2. In _showChoices, set `this._modalOpts.escClose = false`.
3. Where choices are cleared (_updateChoice when pickT > 0.2) and in _showPage / _startNext, set it back to `true`.
4. Also check `this.cur?.type === 'choose' && this.cur.done && this.cur.pi === this.cur.pages.length - 1` in _onModalClosed and return without resolving, as a safety net.
5. Hide the 'Esc 건너뛰기' hint while choices are shown.

With escClose false, closeTopModal() returns false and game.js falls through to the pause menu in play mode, which is acceptable. Separately, cancelAll's fallback during quest skip is still a design decision. A skippable cut could await choices outside the skip window, or the skip could be ignored while a choose request is current.

### 47. [minor] src/systems/cutscenes.js:473 — M07 body recovery sends quest:search with pts:1, which trust treats as 1 point (1% of a level)
- 영향: Recovering the three divers' bodies adds 3 trust points instead of 90 (or 3 levels, if a level was meant). The 실종자 수색 trust source (GDD 15) is effectively a no-op.
- 근거: cutscenes.js:473 emits `quest:search { village: 'yeommak', pts: 1 }`. trust._actAt (trust.js:283) calls `this.addPts(v, e?.pts ?? pts, reason)`, so the payload's pts:1 overrides TRUST_PTS.search = 30 (trust.js:52). addPts works on a 100-points-per-level scale.
- 수정: companions.js:88 join: ['늙은이 걱정은 마시오. 불은 내가 들겠소.']; :89 night: ['밤길은 늙은 눈이 더 밝소.', '이 불 보고 몰려들 거요. 내 쪽으로 오라지.']; :91 retreat: ['뒤로 좀 빠지겠소.']. Leave line 90 (downed) and line 92 (revive) as they are, because plain-form self-talk fits a downed or revive moment.

### 48. [major] src/data/quests.js:217 — Relic side quests grant village trust twice (reward.trust and onDone)
- 영향: Delivering S05 raises 쇠울음 trust by 2 levels instead of 1 (out of a max of 3). That skips gates such as the smith +3/+4 trust requirements and the smithy hearth.
- 근거: relicQuest sets `reward: { salt: R.salt, regain: R.regain, trust: R.trust }` (line 200), and quests._applyReward applies each trust entry through _trust (quests.js:320). The same quest's `onDone` (line 217) loops R.trust again with ctx.trust(v, d). quests._finish calls _applyReward and then def.onDone. RELICS S05 has `trust: { soeul: 1 }` (letters.js:531).
- 수정: In src/systems/restSites.js, add `import { josa } from './screens.js';` (or from '../data/npcs.js'). Then change line 466 to `M.note.textContent = `${josa(x.name, '과', '와')} 계약했다. 금기: ${x.taboo || '—'}`;`. This gives '돌아봄과 / 이빨문과 / 꼬리바람과 / 희미와 계약했다'. The nameOf(cur) text in the button label on line 463 has no particle after it, so it needs no change.

### 49. [minor] src/data/quests.js:865 — S09 reward flag 'smith.plus3' does not match the upgrade gate's flagAlt 'smith.eye'
- 영향: S09's stated reward (강화 +3 해금, GDD S09) does nothing. +3 still needs 쇠울음 trust 2.
- 근거: S09 '쇠말의 눈' sets `reward: { flags: { soemalEye: true, 'smith.plus3': true } }` (line 865). The +3 upgrade cost has `trust: 2, flagAlt: 'smith.eye'` (data/items.js:44), and items.upgradeInfo checks `c.flagAlt && g.flag(c.flagAlt)` (items.js:237). Nothing sets 'smith.eye', and nothing reads 'smith.plus3'.
- 수정: In src/systems/stats.js:37, change the stage-1 string to '[안내] 최대 체력 −{n} 정산을 확인하였습니다.' so it matches maleum.js:98. Keep the stage-2 and stage-3 strings as they are. Another option is to route this line through the canonical maleum.js table (sysSay/systemUI.say) so the two copies cannot drift apart again.

### 50. [minor] src/data/enemies.js:62 — Hunter running attack (h_run) never connects from its engage distance
- 영향: The hunter's gap-closer is a dead animation unless the player walks into it.
- 근거: h_run has active 0.12 but move {dist: 3.0, t: 0.18}. The lunge only applies while in active (enemies.js:1809, phase changes at atkT >= a.active), so only about 2/3 of the 3 m happens, less after accel-30 lag. Engage starts it at reach*0.85 = 5.6*0.85 = 4.76 m (l.1535). My contact simulation (sim/lunge.mjs) gives 'whiff': the hunter stops at about 2.6 m against a hit reach of 2.0+0.4 = 2.4 m.
- 수정: 1. Block pause while the rewind runs. In screens.js, the ui:pause handler (line 177) and the pointerlockchange handler (line 183) should both return early when `game.sys.regression?.isRewinding?.()` is true. Add the same guard at the top of openPause.

2. Stop saves taken mid-rewind. Make the 60 s autosave (game.js:311) skip during the rewind too, or have game.save() return early unless the call comes from regression._wake.

3. Fix the clock pause value. In regression._startRewind, take the value from the screens pause state when a pause is open: `S.skyPaused = (g.sys.screens?._pauseDepth > 0) ? !!g.sys.screens._prevSkyPaused : g.sky.paused;`. In regression.onNewGame, add `if (game.sky) game.sky.paused = false;`.

4. Never load into a dead player. In game._applyStateToWorld, before the teleport: `if (this.player.state === 'dead') { this.player.state = 'idle'; this.player.lockReason = null; }`. Also reset `this._hitstop = 0; this._slowT = 0;`.

### 51. [major] src/systems/systemUI.js:809 — state.sys.watch is never incremented, so the 'watch10' achievement and the 'observed' trait can never be earned; S11's trait reward flag is never read
- 영향: The 관측 대상 achievement (watch10) never triggers. Trait '관측 대상' (essence +10%, enemy damage +5%) is unobtainable, including through S11, whose stated reward is that trait (GDD S11).
- 근거: Readers of st.sys.watch: collect.js:602 (achievement ctx), stamps.js:110 (cond 'watch'), stats.js:858 (trait 'observed', when:{state:'watch10'}) and systemUI.js:809. A grep for writes finds only the init `s.watch = s.watch || 0` (systemUI.js:110) and stats.js:297. S11 counts in its own quest-local ctx.vars.watch (data/quests.js:920-922). Its reward is `flags: {'trait.observed': true}` (line 914), and nothing reads that flag. Only ctx.trait() calls stats.addTrait.
- 수정: 1. Separate the id spaces. In src/data/cargo.js, move the DELIVERIES sids to free ids, for example S07, S08, S09, S10, S11 and S12 (GDD §20 side slots). Do the same in the k19, k25, k34, k35, k43 and k53 `delivery:` fields (cargo.js:35, 42, 58 and the others).
2. Remove the story cross-link in src/systems/delivery.js:
   - addKeepsake, line 408
   - the update loop, line 644
   - the dup check in _complete, line 571
   Either delete these, or make them match only an explicit `storyRelic: 'S0x'` field on a delivery that really is the same object. The header comment at delivery.js:12-13 also needs updating.
3. Make the items distinct.
   - k25/S02: rename it, for example to '모의고사 성적표' or '독서실 출입카드' for 여은서, so it no longer reads as a second 수험표.
   - k35 '반쯤 쓴 문자' (cargo.js:58-59): change the text so it is not '엄마 나 오늘 좀 늦'. For example: '형 나 지금 출발' going to 박선우's brother.
4. Keep the story owners as the only ones: 서하은 for the 수험표 and 이령 for the phone.
5. Save migration: saves that already have st.deliveries['S01'|'S02'|'S04'] or 'delivery.S0x' flags need them remapped to the new ids on load. The startup restore at delivery.js:311-316 is the place to do this.

### 52. [major] src/systems/screens.js:1289 — Demo end save and its save code resume inside M06's firstRipen script, so the first ripen replays (free essence, second forced memory cost) instead of starting at chapter 4
- 영향: Players carrying a demo save into the full game redo the first ripen and pay a second memory or name letter. Any reload during the ripen modal grants free essence plus an extra forced ripen.
- 근거: showDemoEnd() calls game.save() and offers exportSaveCode(st) labelled '4화 「소금값」부터'. At that point firstRipen is still awaiting (cutscenes.js:933 waitFor modal close), so state.quests.M06 = {s:1} (step 'ripen' script) and q.M06='active'. On load, quests.onLoad -> _enterStep(...,true) sets pendingScript (quests.js:217), and update() re-runs SCRIPTS.firstRipen. That tops up essence for free (`if ((st.essence||0) < need) stats.addEssence(need - st.essence, 'story')`, cutscenes.js:884), opens a second ripen (889), and replays the chapter 3 ending. In the demo, '타이틀로' only sets game.mode='title' while the script hangs, and 'continue' loads the same slot and loops the demo end. The same replay happens in the full game if the 60 s autosave lands while the ripen modal is open: the pre-cut part runs in 'play' mode.
- 수정: In the canvas mousedown handler in input.js, do not record a mouse press while the pointer is not locked and a lock is about to be requested. Give `Input` a flag, for example `this.swallowUnlockedClicks = () => game.mode === 'play' && !game.ui.modalOpen`, set by game.js. Then in mousedown: `if (!this.locked && document.pointerLockElement !== canvas && this.swallowUnlockedClicks?.()) { this._swallowedBtn = e.button; return; }`, so the button never enters `down` or `pressedThisFrame`. Match it in mouseup: `if (e.button === this._swallowedBtn) { this._swallowedBtn = null; return; }`. Keep the existing canvas 'click' handler so it still calls `requestLock()`. Only the click that acquires the lock is dropped, so attacks still work where pointer lock is unavailable or refused, and in the `tap()` and `simulate()` dev helpers. Also stop setting `attackHHeld` for that swallowed right-click.

### 53. [major] src/systems/enemies.js:1041 — Hunter parry riposte always connects, and it ignores the 2-token limit
- 영향: About one in four of the player's frontal hits on a hunter turns into a guaranteed 35-45 damage hit, with no counterplay except not attacking. This breaks the bosses.js rule 'no attack hits without a telegraph'.
- 근거: _enemyParry (25% on any frontal player melee hit, l.905) sets `p.stunT = 0.75; p.setState('hitstun')` (l.1041-1042). It then starts h_light1 at windupMul 0.55 (l.1046). h_light1 windup = 0.16*1.7+0.12 = 0.392 (data/enemies.js:56), times 0.55 = 0.216 s, so the hit lands about 0.53 s before the player can act. The flash at wu-0.2 fires at 0.016 s. Damage: 28 * regionMul 1.25 = 35 raw in the coast, 44.8 in the canyon. h_light1 then chains to h_light2 (poise 12, another hitstun). l.1045 calls `this.tokens.request(e)` and ignores a false result, so a third attacker can be active. For comparison, the boss duelist version (bosses.js:3018 stun 0.55, riposte at 0.2+0.6 = 0.8 s) leaves 0.25 s to react.
- 수정: 1. Carry the projectile's position through.
   - In bosses.dealPlayer, add `projPos: extra.proj?.p ?? extra.projPos ?? null` to `atk`.
   - In ScaleBoss disc contact (bosses.js:1248), call `this.sys.dealPlayer(this, a, 'scale.disc', { projPos: d.pos /* disc world pos */ })`.

2. Use that position for the direction and front tests in combat.hitPlayer.
   - Set `const src = atk.projPos ? { pos: atk.projPos } : attacker;`.
   - Compute `dir` from `src.pos`.
   - Set `hit.facingSrc = src`.
   - In walker.receiveHit, use `(hit.facingSrc || hit.attacker).pos` for the front test.
   - Keep `hit.attacker = attacker` so that kill credit, events and onParried still target the boss.

3. Limit poise gained from parrying projectiles, in the 'parry' case of hitPlayer.
   - If `atk.proj || atk.projPos` is set, skip `enemies.onParried(attacker)`, or give only a small amount, e.g. `attacker.addParryPoise?.(5)` with a shared per-boss cooldown of about 0.5 s.
   - Otherwise keep the current call.
   - Alternatively, add a `poiseMul` parameter to BossBase.onParried and pass 0 to 0.15 for projectiles.

### 54. [minor] src/systems/stats.js:187 — Trait 'fed' (공동 식탁 5회) can never be earned: no 'table' event, and no 'eat' payload carries communal/table
- 영향: Trait '밥 먹은 자' (+10% heal on rest) is unobtainable.
- 근거: stats counts 'table' from `ev.on('table')`, which is never emitted (stats.js:186), or from `eat` with p.communal || p.table (stats.js:187). The only live 'eat' emitter, the hearth meal, sends `{ site, food, native }` (restSites.js:544). items.eat (items.js:431), which can pass communal, has no callers. traits.js:51 needs count 'table' >= 5.
- 수정: Change these strings to 한다체.
- codec.js:47 → '코드 형식이 맞지 않는다.'
- codec.js:50 → '코드가 손상되었다. 다시 복사할 것.'
- codec.js:53 → '이 브라우저에서는 압축 코드를 열 수 없다.'
- save.js:91 → '세이브 코드가 아니다.'
- game.js:243 → '저장이 막혀 있다. 세이브 코드를 복사해 둘 것.'
- main.js:25 → '불러오기에 실패했다: '

Optionally, in a separate pass, sweep the remaining 해요체 UI copy in src/systems/courses.js and src/systems/photo.js, for example photo.js:809 '엽서 코드가 아니에요.'. Only the system and UI strings need changing. NPC dialogue in 존댓말 (npcs.js, quests.js, companions.js) is intentional and should stay.

### 55. [major] src/data/quests.js:838 — S07 '불 꺼진 편의점' waits on flag 'echoRoom.escaped', which nothing ever sets
- 영향: S07 can start once quota.on is set, but its only step can never complete. The side quest stays stuck and its reward (salt 30 plus the onDone whisper) is never granted.
- 근거: quests.js:838 step `flag: 'echoRoom.escaped'`. The quest's availability at line 834 also reads 'echoRoom.entered', which nothing sets either. On a successful exit abyss.js:737 sets a different key, `g.setFlag('echo.escaped', (g.flag('echo.escaped') || 0) + 1)`, and emits 'echo:escape' {forced, success} at abyss.js:744. No quest step listens for that event, and quests.js EVENT_TYPES lists 'echoroom:escape' (line 17), which is never emitted.
- 수정: 1. Required (matches GDD §23 and §28). In `drawWatermark` (photo.js:276), replace the hard-coded title line with a branding chosen by an option. Default to '낙과 / WINDFALL'. Add `this.opt.watermark` with two values: 'title' draws '낙과 / WINDFALL', and 'maleum' draws a 마름-style system line in 청백 #cfe3ff, for example '[마름] 기록됨 · 모라운 과원'. Pass it through `_overlayOpts` (line 753) and add a toggle to the photo UI near line 665.
2. Drop the other-game place and brand names:
   - postmark '바람우체국' (:244) → '모라운 과원'
   - default stamp '바람우편' (:295, :654 '우표: 바람우편', :753) → '잔향'
   - ':337 바람우편 · 누리섬' → '모라운 과원'
   - default message (:308) → '' (no default)
3. To meet the GDD line 1051 checklist (no 느낌표, no 희미한 귀여움), remove the exclamation marks and the cute tone:
   - POSES (:24) → ['기본', '돌아보기', '고개 숙이기', '멈춰 서기']. Update the matching comment at :702.
   - '찰칵! 저장' (:666) → '저장'
   - 'Space 찰칵!' (:632) → 'Space 저장'
   - :908 → '사진을 저장했다.'
   - :962 → '드문 모습을 남겼다. 「…」'
   - :524 and :632 '시간이 잠깐 멈췄어요' → '시간이 멈췄다'
   - :815 → remove the 우체국 우편함 reference, for example '게임을 시작한 뒤 열 수 있다.'
4. Optional: rename '엽서 코드' (:665, :795–813) to '장면 코드'. If you do, keep the decoder's 'P' kind and the 'TW1-P' prefix so existing codes still decode.

### 56. [major] src/systems/contracts.js:77 — The story-granted 낙하 망토 (cloak) is removed by any later contract re-evaluation
- 영향: A player who picked a god other than kkoribaram in M11 (or none) loses gliding the next time they sign or swap a contract or break a taboo, until they reload. A kkoribaram signer whose contract breaks (two deaths in one day) loses the cloak that the story granted on its own.
- 근거: M11 calls ctx.ability('cloak') (data/quests.js:595), which sets player.abilities.cloak=true and flag 'ability.cloak' (quests.js:937) whichever god was chosen. contracts._applyAbilities (contracts.js:74-78) then overwrites it: `p.abilities.cloak = this.signed('kkoribaram') || !!g.flag('cloak.owned')`. Nothing ever sets 'cloak.owned'. _applyAbilities runs on every sign() (154), on a lamp swap (199) and on breakContract (424). Only quests.onLoad (quests.js:99) restores the cloak from 'ability.cloak', and only after a reload.
- 수정: Use the table keys so the stage-based restyling also works.
- `cutscenes.js:751`: `S.maleum(['fall.detect']).catch(() => {});`. `stack()` routes keys in `MSG` through `say()`, which gives the correct header for each stage. Alternatively use the literal `'[안내] 낙하 상태를 감지하였습니다. 착지 보정을 준비합니다.'`.
- `quests.js:55`: change the first cliff entry to `'[안내] 선별을 시작합니다.'`. Using `'select.start'` as a key would make it kind `judge` and play the thud sound, so keep the literal if the banner should play the chime.
- Optional hardening: in `systemUI.line()`/`_text()`, strip a leading `[띠링]` with `t = t.replace(/^\[띠링\]\s*/, '')` before parsing the header, so any other GDD text copied the same way is also safe.

### 57. [minor] src/systems/stats.js:421 — Trait and armor effects computed into stats.derived that no system reads (nightVision, glideStaminaMul, poisonRes)
- 영향: The starting origin trait '야간 근무자의 눈', trait '두 번은 안 떨어진다' (glide stamina −50%) and poison resistance gear do nothing.
- 근거: stats.js:421 sets d.nightVision (trait night_eye, the default 'conv' origin: '밤 시야 +15%'). stats.js:438 sets d.glideStaminaMul (trait not_twice). stats.js:437 sets d.poisonRes. A grep for these names outside stats.js and data/ returns 0 hits. Gliding has no stamina cost at all (no 'stamina' in wingboard.js).
- 수정: In game.js tick(), guard each fixed call the same way update() is guarded:
`for (const s of this.systems) if (s.fixed) { try { s.fixed(step, this); } catch (e) { if (!s._fixedErrLogged) { console.error('[system fixed]', s.name, e); s._fixedErrLogged = true; } } }`.
Also guard `this.player.step(step)`, for example with `try { this.player.step(step); } catch (e) { if (!this._playerStepErr) { console.error('[player step]', e); this._playerStepErr = true; } }`. That way the `_acc -= step; n++` bookkeeping always runs and _acc cannot grow without bound. Optionally, inside bosses.fixed, wrap each `b.fixedStep(dt)` separately, so one bad boss does not block the projectile pools and the burn/zone ticks after it.

### 58. [minor] src/systems/photo.js:961 — Rare-photo stamp is announced but never granted: collect has no stampIdFor, grantStamp or stampName
- 영향: Players are told they received a rare photo stamp, but nothing is recorded.
- 근거: photo.js:959-961 calls `g.sys.collect?.stampIdFor?.(...)` and `g.sys.collect?.grantStamp?.(id)`, and photo.js:683 calls collect.stampName. collect.js defines none of these; it holds achievements and keepsakes only. The optional chaining turns the grant into a no-op, while the toast at photo.js:962 still says the stamp was received.
- 수정: In CameraRig.update's legacy path, compute `const base = (x, z) => physics.interior ? -1e9 : Math.max(height(x, z), 0);` and use `base(desired.x, desired.z) + 1.2` at line 158 and `base(this.pos.x, this.pos.z) + 1.0` at line 166. You could also cap the LOS loop to the max distance, e.g. `const len = Math.min(Math.hypot(dx, dy, dz), dist * 1.6)`. Separately, replace `player.pos.clone()`, `new THREE.Vector3(...)` and `this.pos.clone()` (lines 151, 156, 163) with cached scratch vectors (this._gt, this._gd, this._go), the same way _walkerUpdate does.

### 59. [minor] src/systems/cutscenes.js:1693 — mineEscort keeps references to pooled Enemy objects, which can be reused by unrelated world spawns and stall the escort
- 영향: After the first ambush's corpses are recycled into a world enemy (a site or seedbug elsewhere), the escort treats it as a live ambusher and stops advancing or completing. The miners may also take damage from it. The HUD gives no hint.
- 근거: Ambush enemies go into `spawned` (line 1679), and the array is only cleared in restart(). Progress and completion require `!aliveOf(spawned).length` (lines 1671, 1693). enemies._free (enemies.js:738-750) returns dead objects to freeEnts, and spawn() reuses them with `this.freeEnts.pop()` (enemies.js:661), setting alive=true and hp full. Corpses are freed 30 s after death (hatch -> ash -> _free, enemies.js:1385/1667), and rest or revive calls despawnAll. aliveOf only checks e.alive/e.hp.
- 수정: In companions.js `_injectCss`, anchor the list from the bottom so it grows upward and stops just above the whisper: replace `top:34%` with `top:auto;bottom:calc(62% + 10px)` in `.cmp-hud`. The whisper's top is at 38%, so the list ends 10 px above it. At 720p, 3 rows then run from about 193 to 263 px. That stays clear of `.hud-tl`, which starts at 22 px and is about 80 px tall, and of the whisper at 274 px or more. An alternative is to fade the list while a whisper plays: in `_updateHud`, also hide it when `game.dialog?._wCur` is set, or listen for `hasol:whisper`. The repositioning is simpler and keeps HP visible during fights.

### 60. [major] src/data/quests.js:838 — S07 waits for flag 'echoRoom.escaped' which no system sets; abyss sets 'echo.escaped' and emits 'echo:escape'
- 영향: The side quest '불 꺼진 편의점' starts in chapter 4 and can never complete, even after escaping the echo room. Its reward and Hasol line are lost, and it sits in the quest list permanently.
- 근거: S07 step: `flag: 'echoRoom.escaped'`. abyss.js:737 `g.setFlag('echo.escaped', (g.flag('echo.escaped')||0)+1)` and abyss.js:744 `emit('echo:escape', ...)`. Nothing writes 'echoRoom.escaped' or 'echoRoom.entered' (grep over src). quests.js EVENT_TYPES lists 'echoroom:escape', which nothing emits. S07 becomes available once 'quota.on' is set by rankReveal in M08 (cutscenes.js:947).
- 수정: Add one 'return to title' path and have both 타이틀로 buttons (screens.js:311 and :1288) use it. In titleSystem.show(), or in a new game.returnToTitle() that show() calls when coming from play, run these steps:
- if (game.interior) game.exitInterior();
- game.sys.quests?._reset?.(), which cancels running ctrls and waiters and calls cine.resetAll(). This clears the prompt, timer, meter, bars, rings, blackout and subway.
- remove the 'on' class from game.sys.regression?.pulseEl, and dismiss any open bill or deja overlay.
- emit game.events.emit('title:enter') so bosses, enemies and companions can hide their roots or despawn tutorial spawns.
Do not run this on the first show from 'game:ready'. Gate it on a flag such as `if (game.state && prevMode !== 'loading')`.

