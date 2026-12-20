import { useState, useSyncExternalStore } from 'react';
import { Landing } from './features/landing/Landing';
import type { PracticeSettings } from './features/landing/Landing';
import { GameScreen } from './features/game/GameScreen';
import { Lobby } from './features/lobby/Lobby';
import { GameProvider } from './hooks/game';
import { LocalGame } from './services/local-sim/LocalGame';
import { OnlineSession } from './services/online/OnlineSession';
import { onlineConfig } from './services/online/config';

/** `?fast=1` shortens timers for demos and QA (practice mode only). */
function practiceConfig() {
  const fast = new URLSearchParams(window.location.search).get('fast');
  return fast ? { stageDurationScale: 0.25, phaseDurationsMs: { objectives: 4000, roundIntro: 3000, reveal: 6000, scoreUpdate: 3000 } } : undefined;
}

function OnlineRoom({ session }: { session: OnlineSession }) {
  const view = useSyncExternalStore(session.subscribe.bind(session), () => session.getView());
  if (!view) return <Lobby session={session} />;
  return (
    <GameProvider client={session}>
      <GameScreen />
    </GameProvider>
  );
}

export default function App() {
  const [game, setGame] = useState<LocalGame | null>(null);
  const [session, setSession] = useState<OnlineSession | null>(null);

  const open = async (): Promise<OnlineSession> => {
    if (!onlineConfig) throw new Error('Online play is not configured.');
    const s = session ?? (await OnlineSession.connect(onlineConfig.url, onlineConfig.key));
    s.setOnExit(() => setSession(null));
    return s;
  };

  if (session) return <OnlineRoom session={session} />;
  if (game) {
    return (
      <GameProvider client={game}>
        <GameScreen />
      </GameProvider>
    );
  }
  return (
    <Landing
      online={
        onlineConfig
          ? {
              onCreate: async (name, avatar) => {
                const s = await open();
                const r = await s.createRoom(name, avatar);
                if (r.ok) setSession(s);
                return r.ok ? null : (r.error ?? 'Could not create a room.');
              },
              onJoin: async (code, name, avatar) => {
                const s = await open();
                const r = await s.joinRoom(code, name, avatar);
                if (r.ok) setSession(s);
                return r.ok ? null : (r.error ?? 'Could not join.');
              },
            }
          : undefined
      }
      onPractice={(s: PracticeSettings) => {
        const g = new LocalGame({ humanName: s.name, humanAvatar: s.avatar, botCount: s.bots, config: practiceConfig() });
        g.setOnExit(() => setGame(null));
        setGame(g);
      }}
    />
  );
}
