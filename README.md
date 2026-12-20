# Dubbing Kadai

Tamil Cinema. Your Voice. Your Chaos. A multiplayer dubbing party game: friends join a private room, get character roles, dub a muted scene with their own microphones at the same server-timed moment, then replay everyone's takes together and vote.

## How it works
- **Frontend:** Vite + React + TypeScript + Tailwind (`src/dk/*`). Hash routes, no server rendering.
- **Backend:** the existing Supabase project. All writes go through `SECURITY DEFINER` RPCs (`dk_*`); clients only have `SELECT` under RLS. Realtime pushes room, chat, session and track changes.
- **Timing:** the DB hands out a start time 8 seconds ahead; each browser estimates its clock offset from `dk_server_time()` and starts at that shared moment.
- **Recording:** each performer records only their own mic in the browser (`MediaRecorder`), keeps the take in IndexedDB, uploads it to the private `dk-recordings` bucket with retries, and registers it. The replay mixes all takes in the browser against the scene clock. There is no live voice transport.
- **Scenes:** four original sketch scripts plus four 60-second windows of famous Tamil scenes, embedded with the official YouTube player (muted, from the studios' own channels; nothing is downloaded or stored). A scene can only be published if its rights are `verified` or it is an official `embedded` YouTube clip (DB constraint). Admins add more from the Admin screen by pasting a YouTube link.
- **Instagram reels** cannot be used as synced scenes: Instagram's embed has no API to mute, seek or sync.

## Setup
1. Apply `supabase/migrations/*.sql` (rollback for the dubbing migration: `supabase/rollback/`).
2. Enable anonymous sign-ins (Authentication, Sign In / Providers).
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (public values) in Vercel.
4. To make someone a scene admin: `insert into public.dk_admins(user_id) values ('<auth user id>');` (the id is shown in Supabase Auth, or by `dk_my_stats()`).

## Develop
`npm run dev`, `npm test`, `npm run build`.

## Not built yet
Server-side FFmpeg mixing, automated Scene Hunter discovery (needs a YouTube Data API key), email login, public room browser. The earlier BACKSTAB card-game engine remains in `src/engine`, `src/server` and `api/game.js` but is not routed.
