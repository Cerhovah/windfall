// 진행도 서비스: 화 번호 대신 "지금 세계가 얼마나 열렸는가"를 한곳에서 답한다.
// tier(): 1..6 (플레이어 레벨, 쓰러뜨린 보스 수, 발견한 지역 수로 계산). 스토리 모드에서는 화 번호를 따른다.
export const progressSystem = {
  name: 'progress',
  init(game) { this.game = game; },
  isOpenWorld() { return (this.game.state?.mode || 'open') === 'open'; },
  tier() { const c = this.game.state?.chapter || 1; return Math.max(1, Math.min(6, Math.ceil(c / 2))); },
  update() {},
};
