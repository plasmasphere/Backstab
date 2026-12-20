import { serverNow } from './clock';

export interface Format { mime: string; ext: string; upload: string }
const CANDIDATES: Format[] = [
  { mime: 'audio/webm;codecs=opus', ext: 'webm', upload: 'audio/webm' },
  { mime: 'audio/webm', ext: 'webm', upload: 'audio/webm' },
  { mime: 'audio/mp4', ext: 'mp4', upload: 'audio/mp4' },
  { mime: 'audio/ogg;codecs=opus', ext: 'ogg', upload: 'audio/ogg' },
];

export function pickFormat(): Format | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return CANDIDATES.find((c) => MediaRecorder.isTypeSupported(c.mime)) ?? null;
}
export const recordingSupported = (): boolean =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && pickFormat() !== null;

export function openMic(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
}

/** Level meter for the player's own microphone (0..1). Nothing is shared with other players. */
export function createMeter(stream: MediaStream): { level: () => number; close: () => void } {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  return {
    level: () => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += ((v - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / buf.length) * 3);
    },
    close: () => { void ctx.close(); },
  };
}

export interface Take { blob: Blob; fmt: Format; startedServerMs: number; durationMs: number }

export class TakeRecorder {
  private rec: MediaRecorder;
  private chunks: Blob[] = [];
  private startedServerMs = 0;
  constructor(stream: MediaStream, private fmt: Format) {
    this.rec = new MediaRecorder(stream, { mimeType: fmt.mime });
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
  }
  get active(): boolean { return this.rec.state === 'recording'; }
  start(): void {
    this.startedServerMs = serverNow();
    this.rec.start(1000);
  }
  stop(): Promise<Take> {
    return new Promise((resolve) => {
      const done = () =>
        resolve({ blob: new Blob(this.chunks, { type: this.fmt.upload }), fmt: this.fmt, startedServerMs: this.startedServerMs, durationMs: serverNow() - this.startedServerMs });
      if (this.rec.state === 'inactive') return done();
      this.rec.onstop = done;
      this.rec.stop();
    });
  }
}
