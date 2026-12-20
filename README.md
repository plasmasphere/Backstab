# BACKSTAB — Trust nobody. Blame everybody.

Party game for 2–10 players. 4 rounds, 24 challenges, secret objectives, alliances, abilities, chaos events.

## Run locally
```bash
npm install
npm run dev        # http://localhost:5173  (add ?fast=1 for short timers in practice mode)
npm test           # 151 tests
npm run build
```
Practice mode (simulated players) works with no configuration. Online rooms need the Supabase backend below.

## Online backend (Supabase)
1. Create a project; apply `supabase/migrations/*.sql`.
2. Enable **anonymous sign-ins** (Authentication → Sign In / Providers).
3. `npm run build:function`, then deploy `supabase/functions/game` with verify-JWT **on**
   (`supabase functions deploy game --project-ref <ref>`).
4. Put the project URL and publishable key in `.env.local` / Vercel env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
   Never put the service-role key in the frontend; the Edge Function receives it from Supabase automatically.

## Architecture
See `ARCHITECTURE.md` (engine, state machine, contracts) and `HANDOFF.md` (status, limitations, next steps).
