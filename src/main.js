// Entry point: build the Game, register systems, load, run.
import { Game } from './game.js';
import { hudSystem } from './ui/hud.js';
import { titleSystem } from './ui/title.js';
import { debugSystem } from './ui/debug.js';
import { registerSystems } from './systems/index.js';

const canvas = document.getElementById('game');
const game = new Game(canvas);

game.addSystem(titleSystem);
game.addSystem(hudSystem);
registerSystems(game);
game.addSystem(debugSystem);

const fill = document.getElementById('load-fill');
const text = document.getElementById('load-text');
game.load((p, msg) => { fill.style.width = `${Math.round(p * 100)}%`; if (msg) text.textContent = msg; })
  .then(() => {
    document.getElementById('loading').classList.add('done');
    game.start();
  })
  .catch((e) => {
    console.error(e);
    text.textContent = '불러오기에 실패했다: ' + e.message;
  });
