import { supabase } from './supabase';
const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data: { session } } = supabase ? await supabase.auth.getSession() : { data: { session: null } };
  let response: Response;
  try {
    response = await fetch(`${apiBase}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}), ...init.headers } });
  } catch {
    throw new Error(`Cannot reach the CodeMentor API at ${apiBase}. Start the backend with “npm.cmd run dev” from the project root, then retry.`);
  }
  const payload = await response.json().catch(() => null) as { data?: T; error?: { message?: string } } | null;
  if (!response.ok) throw new Error(payload?.error?.message || `Request failed (${response.status}).`);
  return payload?.data as T;
}
