'use client';

import { Mail, MessageCircle } from '@tuturuuu/icons';
import type { ChatUnreadConversation } from '@tuturuuu/internal-api/chat';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { useHomeUnread } from './use-home-unread';

function UnreadRow({
  count,
  href,
  icon: Icon,
  name,
  source,
}: {
  count?: number;
  href: string;
  icon: typeof Mail;
  name: string;
  /** Read out before the name, as the icon says it only to the eye. */
  source?: string;
}) {
  const t = useTranslations('dashboard.home_glance');
  const label = source ? `${source}: ${name}` : name;
  return (
    <li>
      <a
        href={href}
        aria-label={
          count === undefined
            ? label
            : `${label}, ${t('unread_count', { count })}`
        }
        className="flex min-h-11 min-w-0 items-center gap-3 rounded-md px-1 text-sm transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {count !== undefined && (
          <span className="min-w-6 shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-center font-semibold text-primary-foreground text-xs tabular-nums">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </a>
    </li>
  );
}

/** Where messages wait. Nothing unread, or no access, shows nothing at all. */
export function HomeUnread(person: { userId?: string; wsId: string }) {
  const t = useTranslations('dashboard.home_glance');
  const id = useId();
  const { chat, mail } = useHomeUnread(person);
  const conversations = chat?.conversations ?? [];
  if (!conversations.length && !mail) return null;

  const workspace = `/${encodeURIComponent(person.wsId)}`;
  const nameOf = ({ name, type }: ChatUnreadConversation) =>
    name ?? t(`unnamed_chat.${type}`);

  return (
    <section aria-labelledby={id}>
      <h3
        id={id}
        className="mb-2 flex min-h-8 items-center font-bold text-base"
      >
        {t('unread')}
      </h3>
      <ul className="divide-y divide-border/50">
        {conversations.map((conversation) => (
          <UnreadRow
            key={conversation.id}
            count={conversation.unread}
            href={`${workspace}/chat?${new URLSearchParams({ scope: conversation.scope, conversationId: conversation.id })}`}
            icon={MessageCircle}
            name={nameOf(conversation)}
            source={t('chat')}
          />
        ))}
        {chat?.more && (
          <UnreadRow
            href={`${workspace}/chat`}
            icon={MessageCircle}
            name={t('more_in_chat')}
          />
        )}
        {!!mail && (
          <UnreadRow
            count={mail}
            href={`${workspace}/mail`}
            icon={Mail}
            name={t('mail')}
          />
        )}
      </ul>
    </section>
  );
}
