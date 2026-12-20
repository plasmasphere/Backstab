import { useEffect, useState } from 'react';
import { Admin } from './Admin';
import { Board } from './Board';
import { Home } from './Home';
import { Me } from './Me';
import { RoomPage } from './RoomPage';
import { useRoute } from './router';
import { configured, ensureUser } from './supabase';
import { Btn, Shell, Spinner } from './ui/Common';

export default function App() {
  const route = useRoute();
  const [uid, setUid] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const attempt = () => { setFail(null); ensureUser().then(setUid).catch((e: Error) => setFail(/anonymous/i.test(e.message) ? 'Guest sign-in is turned off for this project.' : 'Could not sign you in. Check your connection and try again.')); };
  useEffect(() => { if (configured) attempt(); }, []);

  if (!configured) return <Shell><p className="dk-card mt-10 p-6 text-center">This deployment is missing its Supabase settings (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY).</p></Shell>;
  return (
    <Shell>
      {fail ? (
        <div className="dk-card mx-auto mt-10 max-w-md space-y-3 p-6 text-center"><p>{fail}</p><Btn onClick={attempt}>Try again</Btn></div>
      ) : !uid ? <Spinner label="Signing you in" /> : route.name === 'room' ? <RoomPage id={route.id} uid={uid} />
        : route.name === 'board' ? <Board /> : route.name === 'me' ? <Me /> : route.name === 'admin' ? <Admin /> : <Home inviteCode={route.code} />}
    </Shell>
  );
}
