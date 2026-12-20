// Bundles the server logic + engine for the Supabase Edge Function (Deno).
// Output: supabase/functions/game/{handlers.mjs,shared.mjs}. index.ts imports ./handlers.mjs.
import { build } from 'esbuild';
import { rename, readFile, writeFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = await mkdtemp(join(tmpdir(), 'backstab-fn-'));
await build({
  entryPoints: ['src/server/entry.ts', 'src/server/part2.ts'],
  bundle: true, splitting: true, format: 'esm', target: 'es2022', minify: true, platform: 'neutral',
  chunkNames: 'shared', outdir: tmp,
});
const out = 'supabase/functions/game';
await rename(join(tmp, 'shared.js'), join(out, 'shared.mjs'));
const entry = (await readFile(join(tmp, 'entry.js'), 'utf8')).replaceAll('"./shared.js"', '"./shared.mjs"');
await writeFile(join(out, 'handlers.mjs'), entry);
await rm(tmp, { recursive: true, force: true });
console.log('Built', out);
