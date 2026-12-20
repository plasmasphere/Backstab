import { trackPlan } from './timeline';

/** Anything that shows the muted scene video and can follow the scene clock (a file video or the YouTube player). */
export interface VideoCtl { sync(posMs: number): void; seek(posMs: number): void; play(): void; pause(): void }

export interface ReplayTrack { userId: string; url: string; offsetMs: number }

/** Plays every recorded take against one shared scene clock. The original video (if any) is always muted. */
export class ReplayEngine {
  private audios = new Map<string, HTMLAudioElement>();
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  private base = 0; // performance.now() minus scene position
  private pos = 0;
  private playing = false;
  private raf = 0;
  onTick: (posMs: number, playing: boolean) => void = () => {};

  constructor(private tracks: ReplayTrack[], private durationMs: number, private video: VideoCtl | null) {
    for (const t of tracks) {
      const a = new Audio(t.url);
      a.preload = 'auto';
      this.audios.set(t.userId, a);
    }
  }

  get position(): number { return this.playing ? performance.now() - this.base : this.pos; }
  get isPlaying(): boolean { return this.playing; }

  private clear() { this.timers.forEach(clearTimeout); this.timers = []; }

  private startAt(posMs: number) {
    this.clear();
    for (const t of this.tracks) {
      const a = this.audios.get(t.userId)!;
      const plan = trackPlan(t.offsetMs, posMs);
      a.pause();
      const go = () => { a.currentTime = plan.seekSec; void a.play().catch(() => {}); };
      if (plan.delayMs > 0) this.timers.push(setTimeout(go, plan.delayMs));
      else go();
    }
    if (this.video) { this.video.seek(posMs); this.video.play(); }
  }

  play(): void {
    if (this.playing) return;
    if (this.pos >= this.durationMs) this.pos = 0;
    this.base = performance.now() - this.pos;
    this.playing = true;
    this.startAt(this.pos);
    const tick = () => {
      const p = this.position;
      if (p >= this.durationMs) { this.pause(); this.pos = this.durationMs; this.onTick(this.durationMs, false); return; }
      this.onTick(p, true);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause(): void {
    if (this.playing) this.pos = Math.min(this.position, this.durationMs);
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.clear();
    this.audios.forEach((a) => a.pause());
    this.video?.pause();
    this.onTick(this.pos, false);
  }

  seek(ms: number): void {
    const was = this.playing;
    if (was) this.pause();
    this.pos = Math.max(0, Math.min(ms, this.durationMs));
    this.onTick(this.pos, false);
    if (was) this.play();
  }

  setMuted(userId: string, muted: boolean): void { const a = this.audios.get(userId); if (a) a.muted = muted; }

  destroy(): void {
    this.pause();
    this.audios.forEach((a) => { a.src = ''; });
    this.audios.clear();
  }
}
