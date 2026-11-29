import { bake, height, regionAt, normal, surfaceAt } from '../src/world/heightfield.js';
import { PLACES } from '../src/data/regions.js';
const t0 = performance.now(); bake(); console.log('bake ms', (performance.now()-t0).toFixed(0));
const pts = { start:[-300,330], cliffTop:[-425,492], cliffBelow:[-460,530], village:[-560,600], tower:[-760,380], coast:[560,560], quay:[640,700], canyon:[600,-300], guriul:[520,-220], mesa:[800,-420], forest:[-600,-300], snow:[0,-720], gimseorim:[-120,-640], summit:[0,0], r100:[100,0], r250:[250,0], east:[900,0], west:[-900,0], north:[0,-950], south:[0,950] };
for (const [k,[x,z]] of Object.entries(pts)) console.log(k.padEnd(10), height(x,z).toFixed(1).padStart(7), 'reg', regionAt(x,z), surfaceAt(x,z), 'ny', normal(x,z).y.toFixed(2));
// canyon stats
let mn=1e9,mx=-1e9; for(let i=0;i<2000;i++){const x=400+Math.random()*400,z=-500+Math.random()*400;const h=height(x,z);mn=Math.min(mn,h);mx=Math.max(mx,h);} console.log('canyon range',mn.toFixed(0),mx.toFixed(0));
// ramp profile start->village
for (let t=0;t<=1.001;t+=0.1){const x=-300+(-560+300)*t,z=330+(600-330)*t;console.log('ramp',t.toFixed(1),height(x,z).toFixed(1));}
const t1=performance.now(); let s=0; for(let i=0;i<200000;i++) s+=height(Math.random()*2000-1000,Math.random()*2000-1000); console.log('200k height ms',(performance.now()-t1).toFixed(0));
// ascii map
const chars=' .:-=+*#%@'; let out='';
for(let z=-1000;z<=1000;z+=50){let row='';for(let x=-1000;x<=1000;x+=25){const h=height(x,z);row+= h<0?'~':chars[Math.min(9,Math.floor(h/45))];}out+=row+'\n';} console.log(out);
