import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { notFound } from 'next/navigation';
import StatisticCard from '@/components/cards/StatisticCard';
import { getAppWorkspacePermissions, getWorkspaceActor } from '@/lib/workspace';

export async function ChatUsageStats({ wsId }: { wsId: string }) {
  const user = await getWorkspaceActor();
  const permissions = await getAppWorkspacePermissions(wsId, user);
  if (!permissions) notFound();
  const { containsPermission } = permissions;

  if (!containsPermission('ai_chat')) {
    return (
      <StatisticCard title="Chat Messages" value="***" className="opacity-50" />
    );
  }

  if (!user?.id) {
    return (
      <StatisticCard title="Chat Messages" value="***" className="opacity-50" />
    );
  }

  const admin = await createAdminClient({ noCookie: true });

  // Legacy AI chats have no workspace ID. They appear in the owner's personal workspace.
  const { data: personalWorkspace } = await admin
    .from('workspaces')
    .select('id')
    .eq('id', permissions.wsId)
    .eq('creator_id', user.id)
    .eq('personal', true)
    .eq('deleted', false)
    .maybeSingle();

  if (!personalWorkspace) {
    return <StatisticCard title="Chat Messages" value={0} />;
  }

  const { count } = await admin
    .from('ai_chat_messages')
    .select('id, ai_chats!chat_id!inner(creator_id)', {
      count: 'exact',
      head: true,
    })
    .eq('ai_chats.creator_id', user.id)
    .or('summary.is.null,summary.not.like.native-chat-shadow:*', {
      referencedTable: 'ai_chats',
    });

  return <StatisticCard title="Chat Messages" value={count || 0} />;
}
