import { useEffect, useState } from 'react';
import { go } from './router';
import { api } from './api';
import { Lobby } from './Lobby';
import { Replay } from './Replay';
import { Studio } from './Studio';
import { Btn, Spinner } from './ui/Common';
import { useRoom } from './useRoom';

export function RoomPage({ id, uid }: { id: string; uid: string }) {
  const s = useRoom(id, uid);
  const [grace, setGrace] = useState(true);
  useEffect(() => { const t = setTimeout(() => setGrace(false), 2500); return () => clearTimeout(t); }, []);

  if (s.loading) return <Spinner label="Opening the room" />;
  if (!s.room || s.room.status === 'closed' || (s.notMember && !grace)) {
    return (
      <div className="dk-card mx-auto mt-10 max-w-md space-y-3 p-6 text-center">
        <h1 className="dk-title text-2xl">Room unavailable</h1>
        <p className="text-sm text-ash">This room is closed, or you are no longer in it.</p>
        <Btn onClick={() => go('/')}>Back home</Btn>
      </div>
    );
  }
  const room = s.room;
  const st = { ...s, room };
  if (room.status === 'lobby') return <Lobby s={st} uid={uid} />;
  if (!s.session) return <Spinner label="Setting the stage" />;
  if (s.session.status === 'live') {
    const ends = new Date(s.session.starts_at).getTime() + s.session.duration_ms;
    // After the end the Studio keeps uploading; it hands over to the theatre once the server advances the session.
    return <Studio s={st} uid={uid} key={s.session.id + ':' + String(ends > 0)} />;
  }
  return <Replay s={st} uid={uid} />;
}

export function leave(room: string): Promise<void> { return api.leaveRoom(room); }
