// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Landing } from '../../src/features/landing/Landing';
import { DecisionForm } from '../../src/features/challenges/DecisionForm';
import { GameProvider } from '../../src/hooks/game';
import { GameScreen } from '../../src/features/game/GameScreen';
import { LocalGame } from '../../src/services/local-sim/LocalGame';
import type { DecisionSpec } from '../../src/features/challenges/specs';

afterEach(cleanup);

describe('Landing', () => {
  it('labels practice honestly and keeps online buttons disabled', () => {
    render(<Landing onPractice={() => {}} />);
    expect(screen.getByText(/simulated players/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: /create room/i }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /join with code/i }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('requires a name before starting', () => {
    const onPractice = vi.fn();
    render(<Landing onPractice={onPractice} />);
    const start = screen.getByRole('button', { name: /start practice match/i }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('Your name'), { target: { value: 'Ana' } });
    expect(start.disabled).toBe(false);
    fireEvent.click(start);
    expect(onPractice).toHaveBeenCalledWith(expect.objectContaining({ name: 'Ana', bots: 3 }));
  });
});

describe('DecisionForm', () => {
  const spec: DecisionSpec = {
    submitLabel: 'Go',
    fields: [
      { kind: 'choice', key: 'tier', label: 'Risk', layout: 'list', options: [{ value: 'SAFE', label: 'SAFE' }, { value: 'HIGH', label: 'HIGH' }] },
      { kind: 'number', key: 'n', label: 'How many', min: 0, max: 2 },
    ],
  };
  it('disables submit until every field is complete, then submits the payload', () => {
    const onSubmit = vi.fn(() => null);
    render(<DecisionForm spec={spec} onSubmit={onSubmit} />);
    const go = screen.getByRole('button', { name: 'Go' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'HIGH' }));
    expect(go.disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }));
    fireEvent.click(go);
    expect(onSubmit).toHaveBeenCalledWith({ tier: 'HIGH', n: 1 });
  });
  it('shows a server rejection message', async () => {
    render(<DecisionForm spec={spec} onSubmit={() => 'Too greedy.'} />);
    fireEvent.click(screen.getByRole('radio', { name: 'SAFE' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Too greedy.');
  });
});

describe('GameScreen', () => {
  it('renders the secret objective first and a Practice badge', () => {
    const g = new LocalGame({ humanName: 'Me', humanAvatar: '🦁', botCount: 2, seed: 'ui', autoStart: false });
    render(<GameProvider client={g}><GameScreen /></GameProvider>);
    expect(screen.getByText(/your secret objective/i)).toBeTruthy();
    expect(screen.getByText('Practice')).toBeTruthy();
  });
});

describe('Landing with online configured', () => {
  it('enables create/join and validates the room code', async () => {
    const onCreate = vi.fn(async () => null);
    const onJoin = vi.fn(async () => null);
    render(<Landing onPractice={() => {}} online={{ onCreate, onJoin }} />);
    fireEvent.change(screen.getByPlaceholderText('Your name'), { target: { value: 'Ana' } });
    const join = screen.getByRole('button', { name: /join with code/i }) as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'ab-c1d!' } });
    expect((screen.getByLabelText('Room code') as HTMLInputElement).value).toBe('ABC1D');
    expect(join.disabled).toBe(false);
    fireEvent.click(join);
    await vi.waitFor(() => expect(onJoin).toHaveBeenCalledWith('ABC1D', 'Ana', expect.any(String)));
    const create = screen.getByRole('button', { name: /create room/i }) as HTMLButtonElement;
    await vi.waitFor(() => expect(create.disabled).toBe(false));
    fireEvent.click(create);
    await vi.waitFor(() => expect(onCreate).toHaveBeenCalled());
  });
});
