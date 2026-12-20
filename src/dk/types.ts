export interface Mode { id: string; name: string; tagline: string; description: string; sort: number }
export interface Room {
  id: string; code: string; host_id: string; status: 'lobby' | 'playing' | 'finished' | 'closed';
  max_players: number; mode: string | null; scene_id: string | null; settings: Record<string, unknown>; game: string;
}
export interface Player {
  room_id: string; user_id: string; name: string; avatar: string; joined_at: string; last_seen: string; ready: boolean; muted: boolean;
}
export interface Scene {
  id: string; title: string; movie_title: string | null; release_year: number | null; language: string; mode_ids: string[];
  description: string; video_url: string | null; poster_url: string | null; duration_ms: number;
  status: 'draft' | 'published' | 'rejected'; rights_status: 'unverified' | 'verified' | 'embedded' | 'rejected'; rights_note: string; source_url: string | null;
  video_provider: 'file' | 'youtube'; video_start_ms: number;
}
export interface Character { id: string; scene_id: string; name: string; description: string; sort: number }
export interface Line { id: string; scene_id: string; character_id: string; start_ms: number; end_ms: number; text: string; sort: number }
export interface Session {
  id: string; room_id: string; scene_id: string; status: 'live' | 'replay' | 'voting' | 'done';
  starts_at: string; duration_ms: number; assignments: Record<string, string>; created_at: string;
}
export interface Track {
  id: string; session_id: string; room_id: string; user_id: string; storage_path: string; mime: string;
  offset_ms: number; duration_ms: number | null; size_bytes: number | null; created_at: string;
}
export interface Message { id: number; room_id: string; user_id: string | null; name: string; body: string; kind: 'chat' | 'system'; created_at: string }
export interface LeaderRow { user_id: string; name: string; avatar: string; sessions: number; votes: number; wins: number }
export interface MyStats { sessions: number; votes: number; wins: number; by_category: Record<string, number>; is_admin: boolean; user_id: string }
export type Results = Record<string, Array<{ user_id: string; name: string; votes: number }>>;

export const CATEGORIES = [
  { id: 'funniest_voice', label: 'Funniest Voice', emoji: '😂' },
  { id: 'best_performance', label: 'Best Performance', emoji: '🎭' },
  { id: 'best_character_match', label: 'Best Character Match', emoji: '🎯' },
  { id: 'most_dramatic', label: 'Most Dramatic', emoji: '🔥' },
  { id: 'unexpected_comedy', label: 'Unexpected Comedy', emoji: '🤯' },
  { id: 'crowd_favourite', label: 'Crowd Favourite', emoji: '👏' },
] as const;

export const AVATARS = ['🦁', '🐯', '🦊', '🐘', '🦉', '🐼', '🐵', '🦚', '🐍', '🦜', '🐢', '🐬'];
