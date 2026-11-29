// Seeds Math.random for the headless checks. Import it FIRST (before any src module), so module-level
// `const rnd = Math.random` captures the seeded generator too. Statistical checks (parry rate, flank arcs...)
// then give the same result on every run instead of failing once in a while.
// SEED=<int> picks another sequence, SEED=random uses the native generator (and prints nothing).
const env = typeof process !== 'undefined' ? process.env.SEED : undefined;
if (env !== 'random') {
  let a = (Number.parseInt(env ?? '', 10) || 20261129) >>> 0;
  const seed = a;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  if (env) console.log('[seed] Math.random seeded with', seed);
}
