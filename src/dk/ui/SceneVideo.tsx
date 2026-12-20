import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { VideoCtl } from '../replay';
import { youtubeId } from '../timeline';
import type { Scene } from '../types';

interface YTPlayer {
  playVideo(): void; pauseVideo(): void; seekTo(s: number, allowSeekAhead: boolean): void; mute(): void; destroy(): void;
  getCurrentTime(): number; getPlayerState(): number;
}
interface YTNamespace { Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer }
declare global { interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void } }

let apiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  apiPromise ??= new Promise<void>((resolve, reject) => {
    if (window.YT?.Player) return resolve();
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiPromise = null; reject(new Error('youtube_api_blocked')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

export interface SceneVideoProps { scene: Scene; onProblem?: (reason: string) => void; onPlaying?: (playing: boolean) => void }

/**
 * Shows the scene video muted and exposes a controller that follows the shared scene clock.
 * YouTube clips use the official embedded player (nothing is downloaded); other scenes use a plain video file.
 */
export const SceneVideo = forwardRef<VideoCtl, SceneVideoProps>(function SceneVideo({ scene, onProblem, onPlaying }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const fileEl = useRef<HTMLVideoElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const ready = useRef(false);
  const want = useRef<{ pos: number; play: boolean }>({ pos: 0, play: false });
  const [failed, setFailed] = useState(false);
  const startMs = scene.video_start_ms;
  const isYt = scene.video_provider === 'youtube';
  const id = isYt && scene.video_url ? youtubeId(scene.video_url) : null;

  const ctl: VideoCtl = {
    sync(posMs) {
      want.current = { pos: posMs, play: true };
      if (isYt) {
        const p = player.current;
        if (!p || !ready.current) return;
        const target = (startMs + posMs) / 1000;
        const st = p.getPlayerState();
        if (st !== 1 && st !== 3) { p.seekTo(target, true); p.playVideo(); }
        else if (Math.abs(p.getCurrentTime() - target) > 0.8) p.seekTo(target, true);
      } else if (fileEl.current) {
        const v = fileEl.current; v.muted = true;
        if (Math.abs(v.currentTime * 1000 - posMs) > 600) v.currentTime = posMs / 1000;
        if (v.paused) void v.play().catch(() => {});
      }
    },
    seek(posMs) {
      want.current = { pos: posMs, play: want.current.play };
      if (isYt) { if (player.current && ready.current) player.current.seekTo((startMs + posMs) / 1000, true); }
      else if (fileEl.current) fileEl.current.currentTime = posMs / 1000;
    },
    play() {
      want.current.play = true;
      if (isYt) { if (player.current && ready.current) player.current.playVideo(); }
      else void fileEl.current?.play().catch(() => {});
    },
    pause() {
      want.current.play = false;
      if (isYt) { if (player.current && ready.current) player.current.pauseVideo(); }
      else fileEl.current?.pause();
    },
  };
  useImperativeHandle(ref, () => ctl);

  useEffect(() => {
    if (!isYt || !id || !host.current) return;
    let dead = false;
    const el = document.createElement('div');
    host.current.appendChild(el);
    loadYouTubeApi().then(() => {
      if (dead || !window.YT) return;
      player.current = new window.YT.Player(el, {
        videoId: id, width: '100%', height: '100%',
        playerVars: { controls: 0, disablekb: 1, fs: 0, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3, mute: 1, start: Math.floor(startMs / 1000), origin: window.location.origin, enablejsapi: 1 },
        events: {
          onReady: () => {
            if (dead) return;
            player.current?.mute(); ready.current = true;
            if (want.current.play) { player.current?.seekTo((startMs + want.current.pos) / 1000, true); player.current?.playVideo(); }
          },
          onStateChange: (e: { data: number }) => onPlaying?.(e.data === 1),
          onError: (e: { data: number }) => { setFailed(true); onProblem?.(e.data === 101 || e.data === 150 ? 'embed_disabled' : 'unavailable'); },
        },
      });
    }).catch(() => { setFailed(true); onProblem?.('youtube_blocked'); });
    return () => { dead = true; ready.current = false; try { player.current?.destroy(); } catch { /* ignore */ } player.current = null; el.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, isYt, startMs]);

  if (!scene.video_url) return null;
  if (isYt && (!id || failed)) {
    return <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-4 text-center text-sm text-ash">The video could not be loaded here. You can still perform and record: follow the script and your teammates.</div>;
  }
  if (!isYt) return <video ref={fileEl} src={scene.video_url} muted playsInline className="absolute inset-0 size-full object-cover" aria-label="Muted scene video" />;
  return (
    <>
      <div ref={host} className="absolute inset-0 [&_iframe]:size-full" aria-label="Muted scene video" />
      {/* Swallow clicks so nobody can pause or unmute the shared video */}
      <div className="absolute inset-0" aria-hidden />
      {scene.source_url && <a href={scene.source_url} target="_blank" rel="noreferrer" className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[10px] text-ash hover:text-ivory">Source: YouTube</a>}
    </>
  );
});
