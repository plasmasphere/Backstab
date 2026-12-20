import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Volume2, VolumeX, Coins } from 'lucide-react';
import { useView, useClient, useMuted } from '../../hooks/game';
import { setMuted } from '../../services/audio';
import { cx } from '../common/ui';
import { PlayerStrip } from './PlayerStrip';
import { ChallengeView } from './ChallengeView';
import { IntroView, ObjectiveView, RevealView, ResolvingView, ScoreView } from './PhaseViews';
import { Results } from '../results/Results';
import { Eyebrow } from '../common/ui';

const PHASE_LABEL: Record<string, string> = {
  OBJECTIVES: 'Secret objective', ROUND_INTRO: 'Next challenge', CHALLENGE: 'Decide', RESOLUTION: 'Resolving', REVEAL: 'Reveal', SCORE_UPDATE: 'Standings', FINAL_SCORING: 'Final scoring', RESULTS: 'Results',
};

export function GameScreen() {
  const view = useView();
  const client = useClient();
  const muted = useMuted();
  const reduce = useReducedMotion();
  const me = view.players.find((p) => p.id === view.me.id)!;
  const showStrip = view.phase !== 'RESULTS' && view.phase !== 'OBJECTIVES';

  let body;
  switch (view.phase) {
    case 'OBJECTIVES': body = <ObjectiveView view={view} />; break;
    case 'ROUND_INTRO': body = view.current ? <IntroView view={view} /> : <ResolvingView />; break;
    case 'CHALLENGE': body = view.current ? <ChallengeView view={view} /> : <ResolvingView />; break;
    case 'RESOLUTION': body = <ResolvingView />; break;
    case 'REVEAL': body = <RevealView view={view} />; break;
    case 'SCORE_UPDATE': body = <ScoreView view={view} />; break;
    case 'FINAL_SCORING': case 'RESULTS': body = <Results view={view} />; break;
    default: body = <ResolvingView />;
  }

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col gap-4 px-4 pt-3 pb-8">
      <header className="sticky top-0 z-10 -mx-4 flex items-center justify-between gap-3 bg-ink/95 px-4 py-2 backdrop-blur">
        <div className="min-w-0">
          <Eyebrow tone="gold">{view.round > 0 && view.phase !== 'RESULTS' ? `Round ${view.round}/${view.totalRounds}` : 'Backstab'}</Eyebrow>
          <p className="truncate text-sm font-bold">{PHASE_LABEL[view.phase] ?? view.phase}</p>
        </div>
        <div className="flex items-center gap-3">
          {client.mode === 'online' && <span className="rounded-full border border-gold/40 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-gold">Online</span>}
          {client.mode === 'practice' && <span className="rounded-full border border-ivory/20 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-ash" title="Simulated players, running locally">Practice</span>}
          <span className="flex items-center gap-1 text-sm tabular"><Coins size={16} className="text-gold" aria-hidden />{me.coins}</span>
          <button type="button" onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute sound' : 'Mute sound'} aria-pressed={muted} className="grid h-10 w-10 place-items-center rounded-full border border-ivory/20 hover:bg-ivory/10">
            {muted ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}
          </button>
        </div>
      </header>
      {showStrip && <PlayerStrip view={view} />}
      <AnimatePresence mode="wait">
        <motion.main key={`${view.phase}:${view.round}`} initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? undefined : { opacity: 0 }} transition={{ duration: 0.2 }} className={cx('flex-1')}>
          {body}
        </motion.main>
      </AnimatePresence>
    </div>
  );
}
