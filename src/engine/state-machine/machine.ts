import type { Phase } from '../../types';

/**
 * The single source of truth for legal phase transitions.
 *
 *  LOBBY -> READY_CHECK -> INITIALIZING -> OBJECTIVES
 *    -> [ROUND_INTRO -> CHALLENGE -> RESOLUTION -> REVEAL -> SCORE_UPDATE] x rounds
 *    -> FINAL_SCORING -> RESULTS -> (LOBBY for rematch | CLOSED)
 *
 * LOBBY and READY_CHECK are room-level states (rooms.status); a match record
 * is created when the host starts and begins at INITIALIZING.
 * Stages inside CHALLENGE (e.g. "write" then "vote") are tracked by the round
 * runtime, not as separate phases.
 */
export const TRANSITIONS: Readonly<Record<Phase, readonly Phase[]>> = {
  LOBBY: ['READY_CHECK', 'CLOSED'],
  READY_CHECK: ['LOBBY', 'INITIALIZING', 'CLOSED'],
  INITIALIZING: ['OBJECTIVES'],
  OBJECTIVES: ['ROUND_INTRO'],
  ROUND_INTRO: ['CHALLENGE'],
  CHALLENGE: ['RESOLUTION'],
  RESOLUTION: ['REVEAL'],
  REVEAL: ['SCORE_UPDATE'],
  SCORE_UPDATE: ['ROUND_INTRO', 'FINAL_SCORING'],
  FINAL_SCORING: ['RESULTS'],
  RESULTS: ['LOBBY', 'CLOSED'],
  CLOSED: [],
};

export class InvalidTransitionError extends Error {
  constructor(
    public readonly from: Phase,
    public readonly to: Phase,
  ) {
    super(`Invalid phase transition: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: Phase, to: Phase): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: Phase, to: Phase): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** Phases in which players can currently act on the match. */
export const INTERACTIVE_PHASES: readonly Phase[] = ['ROUND_INTRO', 'CHALLENGE'];
