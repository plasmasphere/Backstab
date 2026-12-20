import type { AbilityId, AbilityUse, EngineError, MatchState, PlayerId, RoundRuntime } from '../../types';
import { ABILITY_IDS } from '../../types';
import { currentDef, currentStage, stageActors } from '../context';
import { OBJECTIVES } from '../objectives/objectives';
import { applyDeltas } from '../scoring/apply';

export const ABILITY_INFO: Record<AbilityId, { name: string; description: string; needsTarget: boolean }> = {
  BOMB: { name: 'Bomb', description: "Disrupt another player's action this stage: it counts as if they did nothing.", needsTarget: true },
  SHIELD: { name: 'Shield', description: 'Block the next BOMB, SWAP or SPY aimed at you. Stays up until it blocks something.', needsTarget: false },
  SPY: { name: 'Spy', description: "Peek at a player's coins, score, ability count, whether they've acted and a hint about their objective.", needsTarget: true },
  SWAP: { name: 'Swap', description: 'Exchange coins with a player (up to a fixed number of coins moves). Locked in coin-based challenges.', needsTarget: true },
};

const err = (code: EngineError['code'], message: string): EngineError => ({ code, message });

const notice = (rt: RoundRuntime, playerId: PlayerId, text: string) => {
  (rt.notices[playerId] ??= []).push(text);
};

/**
 * Validate and apply an ability. Everything is server-side:
 *  - only during the active challenge, before the stage deadline
 *  - the challenge decides which abilities are legal (never bypass its rules)
 *  - limited charges, and at most ONE ability use per player per round
 *  - targets must be real participants (and BOMB targets must still have an action to disrupt)
 * Effects resolve immediately and deterministically. Mutates `s`.
 */
export function useAbility(s: MatchState, user: PlayerId, ability: AbilityId, target: PlayerId | null, now: number): EngineError | null {
  const rt = s.runtime;
  if (s.phase !== 'CHALLENGE' || !rt || rt.resolved) return err('WRONG_PHASE', 'Abilities can only be used during a challenge.');
  if (rt.stageDeadline !== null && now >= rt.stageDeadline) return err('DEADLINE_PASSED', 'Time is up for this stage.');
  if (!ABILITY_IDS.includes(ability)) return err('INVALID_INPUT', 'Unknown ability.');
  const me = s.players[user];
  if (!me || !rt.participants.includes(user)) return err('NOT_A_PLAYER', 'You are not in this round.');

  const def = currentDef(s);
  if (rt.modifiers.includes('NO_ABILITIES')) return err('ABILITY_LOCKED', 'Abilities are disabled this round.');
  if (!def.allowedAbilities.includes(ability)) return err('ABILITY_LOCKED', `${ABILITY_INFO[ability].name} is locked in ${def.name}.`);
  if (me.charges[ability] <= 0) return err('NO_CHARGES', `No ${ABILITY_INFO[ability].name} charges left.`);
  if (rt.usedAbility[user]) return err('ABILITY_ALREADY_USED', 'You already used an ability this round.');

  const info = ABILITY_INFO[ability];
  let targetState = null as MatchState['players'][string] | null;
  if (info.needsTarget) {
    if (!target || target === user || !rt.participants.includes(target) || !s.players[target]) return err('INVALID_TARGET', 'Pick another player in this round.');
    targetState = s.players[target] as MatchState['players'][string];
    if (targetState.connection === 'left') return err('INVALID_TARGET', 'That player has left.');
  } else if (target !== null && target !== user) {
    return err('INVALID_TARGET', 'Shield protects only you.');
  }

  const stage = currentStage(s);
  if (ability === 'BOMB') {
    if (!stageActors(s).includes(target as PlayerId)) return err('INVALID_TARGET', 'That player has no action to disrupt right now.');
    if ((rt.bombed[stage.id] ?? []).includes(target as PlayerId)) return err('INVALID_TARGET', 'That player is already disrupted.');
  }
  if (ability === 'SWAP' && (targetState as { coins: number }).coins === me.coins) return err('INVALID_TARGET', 'You and that player hold the same number of coins.');

  // --- commit ---
  me.charges[ability] -= 1;
  rt.usedAbility[user] = true;
  const use: AbilityUse = { user, ability, target: ability === 'SHIELD' ? user : (target as PlayerId), stageId: stage.id, at: now, blocked: false };

  if (ability === 'SHIELD') {
    me.shieldActive = true;
    notice(rt, user, 'Your shield is up. It will block the next hostile ability.');
    rt.abilityUses.push(use);
    return null;
  }

  const victim = targetState as MatchState['players'][string];
  rt.hostile.push({ actor: user, target: victim.id });

  const wanted = rt.flags.wanted === victim.id;
  if (victim.shieldActive && !wanted) {
    victim.shieldActive = false;
    use.blocked = true;
    rt.abilityUses.push(use);
    notice(rt, victim.id, `Your shield blocked a ${ABILITY_INFO[ability].name}!`);
    notice(rt, user, `${victim.name}'s shield blocked your ${ABILITY_INFO[ability].name}.`);
    rt.feed.push({ at: now, text: `A shield blocked a ${ABILITY_INFO[ability].name} aimed at ${victim.name}.` });
    return null;
  }

  if (ability === 'BOMB') {
    (rt.bombed[stage.id] ??= []).push(victim.id);
    notice(rt, victim.id, 'You were hit by a BOMB. Your action this stage is disrupted.');
    notice(rt, user, `Your BOMB hit ${victim.name}.`);
    rt.feed.push({ at: now, text: `${victim.name} was hit by a BOMB!` });
  } else if (ability === 'SPY') {
    (rt.intel[user] ??= []).push({
      target: victim.id,
      round: rt.round,
      coins: victim.coins,
      score: victim.score,
      totalCharges: Object.values(victim.charges).reduce((a, b) => a + b, 0),
      hasActed: rt.subs[stage.id]?.[victim.id] !== undefined,
      objectiveHint: OBJECTIVES[victim.objectiveId].tag,
    });
    notice(rt, user, `You peeked at ${victim.name}.`);
  } else {
    const diff = victim.coins - me.coins;
    const shift = Math.max(-s.config.swapMaxTransfer, Math.min(s.config.swapMaxTransfer, diff));
    applyDeltas(
      s,
      [
        { playerId: user, points: 0, coins: shift, reason: `SWAP with ${victim.name}` },
        { playerId: victim.id, points: 0, coins: -shift, reason: `SWAP with ${me.name}` },
      ],
      'ability',
      rt.round,
    );
    notice(rt, victim.id, 'Someone swapped coins with you.');
    notice(rt, user, `You swapped coins with ${victim.name} (${shift > 0 ? '+' : ''}${shift}).`);
    rt.feed.push({ at: now, text: `${victim.name} was hit by a SWAP.` });
  }
  rt.abilityUses.push(use);
  return null;
}
