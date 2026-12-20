/** Tiny WebAudio synth. No assets. Silent until the user has interacted, and globally mutable. */
type Sfx = 'tap' | 'submit' | 'reveal' | 'win' | 'lose' | 'alert' | 'tick';

const KEY = 'backstab.muted';
let ctx: AudioContext | null = null;
let muted = false;
const listeners = new Set<() => void>();

try {
  muted = localStorage.getItem(KEY) === '1';
} catch {
  /* storage unavailable */
}

export const isMuted = (): boolean => muted;
export function setMuted(v: boolean): void {
  muted = v;
  try {
    localStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}
export const subscribeMuted = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Call from a user gesture. */
export function unlockAudio(): void {
  if (ctx || typeof window === 'undefined') return;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  try {
    ctx = new AC();
  } catch {
    ctx = null;
  }
}

function note(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.06): void {
  if (!ctx) return;
  const t = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export function sfx(name: Sfx): void {
  if (muted || !ctx) return;
  if (ctx.state === 'suspended') void ctx.resume();
  switch (name) {
    case 'tap': note(520, 0, 0.06, 'triangle', 0.04); break;
    case 'submit': note(440, 0, 0.08, 'triangle'); note(660, 0.07, 0.12, 'triangle'); break;
    case 'reveal': note(330, 0, 0.12, 'sawtooth', 0.03); note(494, 0.1, 0.12, 'sawtooth', 0.03); note(740, 0.2, 0.25, 'sawtooth', 0.03); break;
    case 'win': [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.12, 0.25, 'triangle', 0.06)); break;
    case 'lose': note(220, 0, 0.25, 'sawtooth', 0.04); note(165, 0.2, 0.35, 'sawtooth', 0.04); break;
    case 'alert': note(880, 0, 0.1, 'square', 0.03); note(880, 0.16, 0.1, 'square', 0.03); break;
    case 'tick': note(1000, 0, 0.03, 'square', 0.02); break;
  }
}
