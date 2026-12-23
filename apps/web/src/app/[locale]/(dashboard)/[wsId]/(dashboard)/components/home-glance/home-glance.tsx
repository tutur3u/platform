'use client';

import { MiraRecentChats } from '../mira-recent-chats';
import { HomeAgenda } from './home-agenda';
import { HomeTasks } from './home-tasks';
import { HomeUnread } from './home-unread';
import { useMinute } from './use-home-glance';

/** What the desktop app's Home shows below the message box. */
export default function HomeGlance({
  onOpenChat,
  userId,
  wsId,
}: {
  onOpenChat?: (chatId: string) => void;
  /** Whose unread messages these are. */
  userId?: string;
  wsId: string;
}) {
  const now = useMinute();
  return (
    <div
      data-home-glance=""
      className="grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-x-8 gap-y-6 overflow-y-auto px-1 py-2 sm:px-4"
    >
      <HomeAgenda now={now} wsId={wsId} />
      <HomeTasks now={now} wsId={wsId} />
      <div className="min-w-0 space-y-6 empty:hidden">
        <HomeUnread userId={userId} wsId={wsId} />
        {onOpenChat && <MiraRecentChats asColumn onOpenChat={onOpenChat} />}
      </div>
    </div>
  );
}
