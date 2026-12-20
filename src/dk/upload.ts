import { sb } from './supabase';
import { api } from './api';
import { trackPath } from './timeline';
import { clearPending } from './pending';
import type { PendingTake } from './pending';

export type UploadState = 'idle' | 'uploading' | 'done' | 'failed';

/** Uploads one take with retries. Throws after the last attempt; the caller keeps the blob for a manual retry. */
export async function uploadTake(p: PendingTake, attempts = 4): Promise<void> {
  const path = trackPath(p.roomId, p.sessionId, p.userId, p.ext);
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      const { error } = await sb().storage.from('dk-recordings').upload(path, p.blob, { contentType: p.upload, upsert: true });
      if (error) throw error;
      await api.registerTrack(p.sessionId, path, Math.round(p.offsetMs), Math.round(p.durationMs), p.blob.size, p.upload);
      await clearPending(p.sessionId);
      return;
    } catch (e) {
      lastErr = e;
      if (i < attempts) await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  throw lastErr;
}
