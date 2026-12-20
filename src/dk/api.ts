import { sb } from './supabase';
import type { Results, LeaderRow, MyStats } from './types';

const MESSAGES: Record<string, string> = {
  room_not_found: 'No open room with that code.',
  room_full: 'That room is full.',
  room_in_progress: 'That game has already started.',
  rate_limited: 'Slow down a little and try again.',
  bad_name: 'Use a name of 1 to 24 characters.',
  host_only: 'Only the host can do that.',
  players_not_ready: 'Everyone needs to press Ready first.',
  need_two_players: 'You need at least two players.',
  no_scenes: 'No published scenes are available yet.',
  muted: 'The host has muted you in chat.',
  max_below_players: 'There are already more players than that.',
  not_in_lobby: 'This can only be changed in the lobby.',
  too_early: 'The scene is still running.',
  waiting_for_uploads: 'Waiting for everyone to upload their takes.',
  no_self_vote: 'You cannot vote for yourself.',
  voting_closed: 'Voting is not open.',
  no_such_performance: 'That player has no recording to vote on.',
  admin_only: 'Admins only.',
  not_member: 'You are not in this room.',
  dk_scene_publish_requires_rights: 'A scene can only be published after its rights are verified.',
  not_authenticated: 'Please reload the page to sign in again.',
};

export function friendly(e: unknown): string {
  const m = typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  const k = Object.keys(MESSAGES).find((x) => m.includes(x));
  return k ? MESSAGES[k]! : 'Something went wrong. Please try again.';
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb().rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const api = {
  serverTime: () => rpc<number>('dk_server_time'),
  createRoom: (name: string, avatar: string, mode: string, max: number) =>
    rpc<{ room_id: string; code: string }>('dk_create_room', { p_name: name, p_avatar: avatar, p_mode: mode, p_max: max }),
  joinRoom: (code: string, name: string, avatar: string) =>
    rpc<{ room_id: string; code: string }>('dk_join_room', { p_code: code, p_name: name, p_avatar: avatar }),
  leaveRoom: (room: string) => rpc<void>('dk_leave_room', { p_room: room }),
  kick: (room: string, user: string) => rpc<void>('dk_kick', { p_room: room, p_user: user }),
  setMuted: (room: string, user: string, muted: boolean) => rpc<void>('dk_set_muted', { p_room: room, p_user: user, p_muted: muted }),
  heartbeat: (room: string) => rpc<void>('dk_heartbeat', { p_room: room }),
  setReady: (room: string, ready: boolean) => rpc<void>('dk_set_ready', { p_room: room, p_ready: ready }),
  updateRoom: (room: string, mode: string, scene: string | null, max: number, settings: Record<string, unknown> = {}) =>
    rpc<void>('dk_update_room', { p_room: room, p_mode: mode, p_scene: scene, p_max: max, p_settings: settings }),
  sendMessage: (room: string, body: string) => rpc<void>('dk_send_message', { p_room: room, p_body: body }),
  startSession: (room: string) => rpc<string>('dk_start_session', { p_room: room }),
  advance: (session: string, from: string) => rpc<string>('dk_advance_session', { p_session: session, p_from: from }),
  backToLobby: (room: string) => rpc<void>('dk_back_to_lobby', { p_room: room }),
  registerTrack: (session: string, path: string, offsetMs: number, durationMs: number, size: number, mime: string) =>
    rpc<void>('dk_register_track', { p_session: session, p_path: path, p_offset_ms: offsetMs, p_duration_ms: durationMs, p_size: size, p_mime: mime }),
  castVote: (session: string, category: string, target: string) =>
    rpc<void>('dk_cast_vote', { p_session: session, p_category: category, p_target: target }),
  results: (session: string) => rpc<Results>('dk_results', { p_session: session }),
  leaderboard: () => rpc<LeaderRow[]>('dk_leaderboard'),
  myStats: () => rpc<MyStats>('dk_my_stats'),
  saveScene: (scene: Record<string, unknown>) => rpc<string>('dk_admin_save_scene', { p_scene: scene }),
};
