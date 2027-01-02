'use client';

import { useQuery } from '@tanstack/react-query';
import { Megaphone, Plus, SearchX } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { isPortalDisabledError } from './api';
import { plain } from './class-model';
import { LoadingRows } from './loading-rows';
import {
  listMessages,
  type MessageDraft,
  type SentMessage,
} from './message-api';
import { NOBODY, type OpenMessage } from './message-model';
import { formatMessageTime } from './message-time';

const SHOW = ['all', 'draft', 'sent'] as const;
type Show = (typeof SHOW)[number];

const draftOf = (draft: MessageDraft): OpenMessage => ({
  id: draft.id,
  revision: draft.revision,
  title: draft.title,
  body: draft.body,
  content: draft.content,
  audience: {
    everyone: draft.everyone,
    classIds: draft.classIds,
    parentIds: draft.parentIds,
  },
  dirty: false,
});
const sentOf = (sent: SentMessage): OpenMessage => ({
  id: sent.id,
  revision: 0,
  title: sent.title,
  body: sent.body,
  content: sent.content,
  audience: NOBODY,
  dirty: false,
  sent,
});

/** Drafts first, then sent messages with how many parents have read them. */
export function Announcements({
  onOpen,
  wsId,
}: {
  onOpen: (message: OpenMessage) => void;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const [show, setShow] = useState<Show>('all');
  const [search, setSearch] = useState('');
  const messages = useQuery({
    queryKey: ['parent-portal', wsId, 'announcements'],
    queryFn: () => listMessages(wsId),
    retry: false,
  });

  if (messages.isPending) return <LoadingRows />;
  if (messages.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3" role="alert">
        <p className="text-destructive text-sm">
          {t(
            isPortalDisabledError(messages.error)
              ? 'portal_disabled'
              : 'unavailable'
          )}
        </p>
        <Button
          disabled={messages.isFetching}
          onClick={() => void messages.refetch()}
          size="sm"
          variant="outline"
        >
          {t('records.retry')}
        </Button>
      </div>
    );
  }

  const { announcements, drafts } = messages.data;
  const compose = (
    <Button
      onClick={() =>
        onOpen({
          id: crypto.randomUUID(),
          revision: 0,
          title: '',
          body: '',
          audience: NOBODY,
          dirty: false,
        })
      }
    >
      <Plus />
      {t('messages.new')}
    </Button>
  );
  if (announcements.length + drafts.length === 0) {
    return (
      <Empty
        action={compose}
        description={t('messages.empty_hint')}
        icon={Megaphone}
        title={t('messages.empty')}
      />
    );
  }

  const needle = plain(search.trim());
  const matches = (message: {
    title: string;
    body: string;
    classNames: string[];
  }) =>
    [message.title, message.body, ...message.classNames].some((text) =>
      plain(text).includes(needle)
    );
  const audience = (
    message: { everyone: boolean; classNames: string[] },
    chosen: boolean
  ) =>
    message.everyone
      ? t('messages.everyone')
      : [
          ...message.classNames,
          ...(chosen ? [t('messages.chosen_parents')] : []),
        ].join(', ') || t('messages.nobody_chosen');
  const rows = [
    ...(show === 'sent' ? [] : drafts.filter(matches)).map((draft) => {
      const time = formatMessageTime(draft.savedAt, locale);
      return {
        open: draftOf(draft),
        state: <Badge variant="secondary">{t('messages.draft')}</Badge>,
        when: draft.savedBy
          ? t('messages.saved_by', { name: draft.savedBy, time })
          : t('messages.saved_at', { time }),
        to: audience(draft, draft.parentIds.length > 0),
      };
    }),
    ...(show === 'draft' ? [] : announcements.filter(matches)).map((sent) => ({
      open: sentOf(sent),
      state: sent.withdrawn ? (
        <Badge variant="outline">{t('state.revoked')}</Badge>
      ) : (
        <span className="text-sm tabular-nums">
          {t('messages.read', { read: sent.read, recipients: sent.recipients })}
        </span>
      ),
      when: t('messages.sent_at', {
        time: formatMessageTime(sent.sentAt, locale),
      }),
      to: audience(sent, sent.chosen),
    })),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="search">
        <Input
          aria-label={t('messages.search')}
          className="min-w-48 flex-1"
          maxLength={100}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('messages.search')}
          type="search"
          value={search}
        />
        <Select onValueChange={(next) => setShow(next as Show)} value={show}>
          <SelectTrigger
            aria-label={t('messages.filter.label')}
            className="w-auto max-w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SHOW.map((value) => (
              <SelectItem key={value} value={value}>
                {t(`messages.filter.${value}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {compose}
      </div>
      {rows.length === 0 ? (
        <Empty dashed icon={SearchX} title={t('messages.no_match')} />
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map(({ open, state, to, when }) => (
            <li className="flex items-start gap-3 px-4 py-3" key={open.id}>
              <div className="min-w-0 flex-1 space-y-1">
                <button
                  className="wrap-anywhere rounded-sm text-left font-medium underline-offset-4 outline-ring hover:underline focus-visible:outline-2"
                  onClick={() => onOpen(open)}
                  type="button"
                >
                  {open.title || t('messages.untitled')}
                </button>
                <p className="wrap-anywhere line-clamp-1 text-muted-foreground text-sm">
                  {open.body}
                </p>
                <p className="wrap-anywhere text-muted-foreground text-xs">
                  {when} · {to}
                </p>
              </div>
              <div className="shrink-0">{state}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
