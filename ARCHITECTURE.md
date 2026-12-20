# BACKSTAB — Architecture

> Trust nobody. Blame everybody.

## Core decision: a pure, serialisable, deterministic engine

All game rules live in `src/engine` as **pure functions over a JSON-serialisable `MatchState`**.
Every public function takes a state and returns a **new** state (`Outcome`), never mutating its input.
Nothing in the engine touches the DOM, Node APIs, the clock, or `Math.random`:

- time is passed in as `now` (the server's clock, never the client's)
- randomness is derived from `match.seed` + a label, via `rngFor(seed, 'r2', challengeId, 'flip:p3')`

Consequences:

| Property | How it is achieved |
|---|---|
| Server-authoritative | The same engine runs in a Supabase Edge Function. Clients only ever receive `getPublicView` / `getPrivateView`. |
| Reproducible | Same seed + same actions = byte-identical state (tested). |
| Atomic, no double resolution | `state.version` increments per mutation → optimistic concurrency in Postgres (`UPDATE ... WHERE version = $expected`). `resolveRound` is guarded by `runtime.resolved`; `tick` is a no-op when nothing is due. |
| Persistable | State is plain JSON → one JSONB row per match (plus the relational tables from the spec for queries/statistics). |
| Testable | Whole matches are simulated headlessly with bot players (`tests/unit/helpers.ts → runMatch`). |

## State machine (`src/engine/state-machine/machine.ts`)

```
LOBBY → READY_CHECK → INITIALIZING → OBJECTIVES
   → [ ROUND_INTRO → CHALLENGE → RESOLUTION → REVEAL → SCORE_UPDATE ] × 4
   → FINAL_SCORING → RESULTS → LOBBY (rematch) | CLOSED
```

`enterPhase` calls `assertTransition`, so an illegal transition throws. LOBBY/READY_CHECK are room-level
(`rooms.status`); a match record starts at INITIALIZING. Multi-step challenges (e.g. *write* then *vote*) are
**stages inside CHALLENGE**, tracked by `runtime.stageIndex`.

`tick(state, now)` drives every time-based transition (phase deadlines, stage deadlines, reconnect grace) and
early completion (all connected actors submitted). The server calls it; it is idempotent.

## Challenge contract (`ChallengeDefinition`)

```ts
{ id, name, description, category, minPlayers, maxPlayers, instructions,
  stages: [{ id, label, durationSec, actors? }],        // duration + who acts
  allowedAbilities,                                     // challenge-aware abilities
  suggestable, failureBehaviour, weight,
  setup?(ctx), validate(ctx, stage, player, payload),   // payload is UNTRUSTED
  defaultPayload(ctx, stage, player),                   // AFK / bombed players
  onStageEnd?(ctx, stage), resolve(ctx) → { deltas, reveal, facts, winners },
  botPayload(ctx, stage, player, rng) }                 // simulated players & tests
```

Challenges return *intents* (`RawDelta[]` + public `reveal` + structured `facts`). They never mutate state.
The orchestrator scales (category multiplier × per-challenge weight × reward profile × modifiers × events),
clamps and applies them (`applyDeltas` is the only code that changes score/coins), and derives objectives,
alliances, awards and statistics from `facts`.

`setup()` can produce three kinds of data: **public** (everyone), **hidden** (server only, e.g. the real answer),
**secret** (one player, e.g. a dealt card).

### Implemented challenges (24 — 4 per category)

| Category | Challenges |
|---|---|
| BLUFF | The Fake Expert · Fake Definition · Poker Face · The Bazaar |
| PREDICTION | Read Your Friends · Majority Rules · Coin Oracle · Mind Meld |
| NEGOTIATION | The Deal (ultimatum) · The Pact · Split the Pot · Gift Economy |
| RISK | Double or Nothing · High Stakes · The Vault · The Lottery |
| VOTING | The Common Enemy · Most Trusted · Exile the Leader · Spotlight |
| STRATEGY | The Prisoner's Dilemma · Stag Hunt · Resource Grab · Sealed Auction |

Odd player counts: PD uses the House for the odd player; The Deal gives a bye; Mind Meld forms a trio.
Every player count 2–10 has ≥ 4 distinct categories available (tested), and a match never repeats a challenge.

## Other systems

- **Objectives** (`engine/objectives`): 10 definitions with `isFeasible(schedule)` (a Ghost is only dealt if a vote
  challenge is scheduled), difficulty-stratified assignment, evaluation from per-round records. Goal objectives complete
  when reached and fail at the end; "never" objectives fail instantly and complete at the end. Rewards are paid at
  FINAL_SCORING only.
- **Events** (`engine/events`): 8 events, each with min players, round window, incompatibilities, duration, dynamic
  eligibility and effect. Scheduling never repeats an event or pairs incompatible ones.
- **Abilities** (`engine/abilities`): BOMB / SHIELD / SPY / SWAP. Charges, one use per player per round, only during
  CHALLENGE before the deadline, per-challenge locks (e.g. SWAP is locked in coin-wager challenges).
- **Alliances**: declared (propose/accept, secret) or formed by a Pact. Any hostile act between two members betrays
  the alliance and is tracked (feeds Traitor, awards).
- **Views** (`engine/views.ts`): the *only* way state leaves the server. Tests assert no leakage of objectives,
  charges, hidden answers, others' secrets or others' submissions.

## Assumptions made (ambiguities resolved)

1. **Coins**: final ranking points = `score + floor(coins × 0.5)` (configurable `coinToPointRate`). Coins are a resource spent in
   wagers, bids, gifts and tickets, and never go below 0. Scores never go below 0 (configurable).
2. **Starting resources** are identical for all players in a match (fairness) but vary between matches by seed:
   3–5 coins, one ability with 2 charges (others 1), and a reward profile (STANDARD / HIGH_ROLLER / SLOW_BURN).
3. **Manipulator** ("convince two players to change their decisions") is measured as: a player you *suggested* a
   decision to submits exactly that decision, after your suggestion, in a challenge that allows suggestions.
4. **Collector items** = challenge-win trophies (3 needed, configurable).
5. **Shield** persists until it blocks something (it costs a charge to raise). A WANTED player (Rich Get Richer) is not protected.
6. **Traitor** = betray a member of an active alliance *and* finish the round with more points than them.
7. **Winner ties** are decided by: total → objective completed → coins → challenge wins → seeded hash.
8. **Chat / reactions / preset messages** are Phase 5. The engine already exposes `flags.chatDisabled` (Silent Treatment)
   and enforces it on suggestions.
9. **Timing**: stage durations are in the challenge definitions; `config.stageDurationScale` shrinks them for tests/dev.

## Roadmap

| Phase | Status |
|---|---|
| 1 Architecture & engine | ✅ done, 55 tests passing |
| 2 Frontend (React/Vite/Tailwind/Framer Motion) with simulated players | next |
| 3 Supabase: auth, guest identity, migrations, rooms, realtime, edge-function actions, reconnect | |
| 4 Wire engine into multiplayer | |
| 5 Social layer: reactions, presets, stats, rivalry, rematch | |
| 6 QA, security review, deployment | |
