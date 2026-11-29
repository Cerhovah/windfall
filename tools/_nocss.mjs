// Node loader hook: lets pure-logic tests import modules that `import '*.css'` (Vite-only).
// Usage: node --import ./tools/_nocss.mjs tools/screens.test.mjs
import { register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(
  'export async function load(url, ctx, next) { if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true }; return next(url, ctx); }'
), import.meta.url);
