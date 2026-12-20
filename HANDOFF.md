# BACKSTAB — Development checklist & handoff

_Last updated: end of Phase 2._

## Checklist

### Phase 1 — Architecture & engine
- [x] Project scaffold (package.json, tsconfig strict, Vitest config, .gitignore, .env.example)
- [x] TypeScript contracts (`src/types`)
- [x] Seeded RNG, state machine, config / balance knobs
- [x] 24 challenges across 6 categories, registry + balanced selection
- [x] 10 objectives, 8 events, 4 abilities, alliances
- [x] Scoring framework (weights, profiles, modifiers, tie-breaks, history)
- [x] Public / private views (no leakage)
- [x] Awards + persistent-statistics rows derived from match records
- [x] 55 unit/simulation tests; `tsc --noEmit` clean
- [ ] Architecture doc reviewed by owner

### Phase 2 — Frontend (practice mode)  ✔ done, verified
- [x] Vite + React 19 + Tailwind v4 + Framer Motion + Lucide; palette tokens in `src/index.css`
- [x] `GameClient` interface (`src/services/client.ts`): the only thing the UI talks to. Phase 3 adds an online implementation.
- [x] `LocalGame` (`src/services/local-sim`): real engine in the browser + simulated bots. Labelled "Practice" everywhere.
- [x] Decision specs for all 24 challenges/stages (`src/features/challenges/specs.ts`) rendered by one generic `DecisionForm`
- [x] Screens: landing, objective, round intro, challenge (timer, abilities, whispers, alliances, chaos vote, spy intel), reveal (count-up), standings, results (winner, standings, awards, round table, timeline, rematch/leave)
- [x] WebAudio synth sounds (after first interaction, global mute persisted), reduced-motion support, mobile-first layout
- [x] Online room buttons are **disabled** and say the backend is not connected (no fake online features)
- [x] Fixed a Phase 1 balance bug found in the browser: Lottery payout is now capped at 8 raw points
- [ ] Not yet: dedicated lobby screen (arrives with Phase 3 rooms), quick reactions/chat (Phase 5)

### Phase 3 — Online backend (Supabase)  ◐ partly done
- [x] New Supabase project `backstab` (ref `ftzmxugsjvajgflfxvbk`, ap-south-1). Existing "Cards" project untouched.
- [x] Migration `supabase/migrations/20261220000001_init.sql` **applied** (rooms, room_players, matches, player_views, match_history, rate_limits; RLS on; clients read-only; Realtime on rooms/room_players/player_views)
- [x] Server logic `src/server/handlers.ts` over a `Store` interface; 9 tests with an in-memory store (full 4-player match, host-only actions, non-member rejection, AFK/reconnect, rate limit, no leakage)
- [x] Edge Function source `supabase/functions/game/index.ts` + bundle script (`npm run build:function`)
- [x] `OnlineSession` client (anonymous auth, realtime, heartbeat, deadline-driven `advance`) + Lobby UI + room codes + invite link
- [ ] **Edge Function NOT deployed.** The deploy tool refused to send the bundle by file reference (flagged as credential-like, 85 KB > 64 KB inline limit). Needs either the Supabase CLI (`supabase functions deploy game --project-ref ftzmxugsjvajgflfxvbk`) or pasting the bundle inline.
- [ ] Anonymous sign-ins must be enabled: Supabase dashboard → Authentication → Sign In / Providers → Allow anonymous sign-ins
- [ ] Online path never exercised against the live backend (sandbox cannot reach supabase.co). Do not call online play working until a two-device test passes.
- [ ] Run Supabase security advisors after deploy.

### Phase 4–6: see ARCHITECTURE.md roadmap (social layer, QA, README, Vercel deploy)
## Files created

```
package.json  tsconfig.json  vite.config.ts  .gitignore  .env.example
ARCHITECTURE.md  HANDOFF.md
src/types/index.ts
src/engine/index.ts  match.ts  views.ts  context.ts
src/engine/randomization/rng.ts
src/engine/state-machine/machine.ts
src/engine/rules/config.ts
src/engine/scoring/{scoring,apply}.ts
src/engine/stats/stats.ts
src/engine/abilities/abilities.ts
src/engine/events/events.ts
src/engine/objectives/objectives.ts
src/engine/challenges/{helpers,registry,bluff,prediction,negotiation,risk,voting,strategy}.ts
tests/unit/{helpers,engine.test,specs.test,localgame.test,ui.test}
src/services/{client,audio}.ts  src/services/local-sim/LocalGame.ts
src/features/{common,challenges,game,landing,results}/  src/hooks/game.tsx  src/App.tsx  src/main.tsx  index.html
```

## Commands

```bash
cd backstab
npm install
npm run typecheck    # tsc --noEmit
npm test             # vitest run (141 tests)
npm run dev          # app; add ?fast=1 for short timers in practice mode
npm run build        # production build to dist/
```

## Known limitations / things to watch

1. **Edge Function bundling**: engine imports are extensionless (Vite style). Deno needs a bundle step
   (e.g. `esbuild --bundle`) when we deploy it in Phase 3. Not yet attempted, so it is unverified.
2. **Nothing online yet.** No rooms, DB, auth or realtime exist; that is Phase 3. Do not call this a multiplayer game yet.
3. **Server must call `tick`.** Phase 3 needs a trigger when deadlines pass (clients calling an `advance` RPC + a
   pg_cron / scheduled safety net), since nobody else advances an abandoned match.
4. **Balance is untuned.** Point values are first-pass; use `config.categoryMultiplier` / `challengeWeights`
   after real playtests.
5. **Gift-economy / Bazaar** and a few other payouts are only unit-tested at the rules level plus bot simulations, not playtested for fun.
6. User text (Fake Expert answers) is length/control-char sanitised but **must be HTML-escaped by the UI** (React does this by default).
7. A host/room layer is required to decide who may call `createMatch` (host only) and to map room players → `PlayerInput`.

## Frontend env (public values only)

`.env.local` (gitignored) holds `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the project's publishable key). Set the same two in Vercel. The service-role key exists only inside the Edge Function runtime.

## Exact next step

Deploy the `game` Edge Function, enable anonymous sign-ins, then test a real 2-device match. Then Vercel deploy.

## Deployment status (2026-12-20)
- Live: https://backstab-ten.vercel.app (Vercel project `backstab`, auto-deploys from GitHub `main`).
- Game server: Vercel function `api/game.js` (generated by `scripts/build-api.mjs` from `server-src-game.ts`; re-run `npm run build` and commit it after any engine/server change). Env vars in Vercel: `SUPABASE_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (sensitive; rotate it, it was shared in chat).
- Supabase project `ftzmxugsjvajgflfxvbk`: migrations 1-2 applied, anonymous sign-ins enabled.
- Verified live (tests/e2e/online-match.ts, 4 anonymous players, auto-played): create/join/start, all 4 rounds to RESULTS, no private-data leak, 19 submits (1 DEADLINE_PASSED from driver polling lag).
- NOT yet verified: real browsers on two devices (UI + realtime sockets), reconnect after tab close, 10-player rooms. The Supabase Edge Function in supabase/functions/game is unused/not deployed.
