import { ChatWorkspace } from '@tuturuuu/ui/chat/chat-workspace';
import { getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { requireChatUser } from '@/lib/access';
import { getDefaultChatConversationScope } from './chat-default-scope';

export default async function ChatWorkspacePage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();

  const { wsId } = await params;
  const user = await requireChatUser();
  const workspace = await getWorkspace(wsId, { useAdmin: true, user });

  if (!workspace?.joined) redirect('/');

  const t = await getTranslations('chat');

  return (
    <div className="-m-2 h-[calc(100dvh-var(--mobile-nav-height,calc(3.5rem+env(safe-area-inset-top,0px)))-0.75rem-var(--mobile-dock-clearance,0px))] md:-m-4 md:h-dvh">
      <ChatWorkspace
        currentUserId={user.id}
        defaultConversationScope={getDefaultChatConversationScope(workspace)}
        enableRootIntegrations
        failureLabels={{
          loadFailed: t('conversations_load_failed'),
          tryAgain: t('try_again'),
        }}
        showSidebar={false}
        variant="standalone"
        wsId={workspace.id}
      />
    </div>
  );
}
