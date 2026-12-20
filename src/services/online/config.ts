const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Online mode is only offered when the project's public URL and publishable key are configured. */
export const onlineConfig: { url: string; key: string } | null = url && key ? { url, key } : null;
