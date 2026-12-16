import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getWorkspaceActor } from '@/lib/workspace';

export const getChats = async () => {
  const user = await getWorkspaceActor();
  if (!user) return { data: [], count: 0 };
  return listOwnedChats(user.id);
};

export const listOwnedChats = async (userId: string) => {
  const admin = await createAdminClient({ noCookie: true });

  const { data, count, error } = await admin
    .from('ai_chats')
    .select('*', { count: 'exact' })
    .eq('creator_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error(error);
    return { data: [], count: 0 };
  }

  return { data, count };
};
