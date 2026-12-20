// Bundles the game server (engine + handlers + Supabase store) into api/game.js for the Vercel function.
import { build } from 'esbuild';
await build({
  entryPoints: ['server-src-game.ts'], outfile: 'api/game.js', bundle: true, format: 'esm', platform: 'node', target: 'node20',
  external: ['@supabase/supabase-js'], legalComments: 'none',
});
console.log('Built api/game.js');
