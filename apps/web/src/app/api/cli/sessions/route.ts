import { connection } from 'next/server';
import { handleCliSessionList } from '@/lib/cli-sessions/session-handlers';
import { supabaseCliSessionStore } from '@/lib/cli-sessions/store';

export async function GET(request: Request) {
  await connection();
  return handleCliSessionList(request, supabaseCliSessionStore);
}
