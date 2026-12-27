import { ArrowUpRight, Layers, Plus, SlidersHorizontal } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChatDetail } from '../../chat/types';
import { chooseLinked } from '../chat-api';
import { useI18n } from '../i18n';
import { newChatKeys } from '../lib/new-chat';
import { mindStatusQuery } from '../mind-api';
import { type Answers, useLinkedText } from '../lib/scope-text';
import { collectionsQuery } from '../queries';
import { shortcutText } from './shortcuts-section';
import { ThreadList } from './chat-list';

/** The earlier chats beside the large one, as in the sidebar of the Chat page. One opens in place of the chat that is shown. */
export function EarlierChats({ id, thread, onPick, onNew, onFull }: {
  id: string; thread?: string; onPick: (id: string) => void; onNew: () => void;
  /** Opens the shown chat on the Chat page. Only here where the header has no room for it. */
  onFull?: () => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [query] = useDebouncedValue(search, { wait: 200 });
  return (
    <nav id={id} className="chat-large-side" aria-label={t('large.earlier')}>
      <Button type="button" variant="outline" size="sm" className="justify-start" aria-label={t('bubble.new')} aria-keyshortcuts={newChatKeys().aria} onClick={onNew}><Plus aria-hidden="true" />{t('bubble.new')}<kbd className="ml-auto font-mono font-normal text-muted-foreground text-xs">{shortcutText(newChatKeys().keys)}</kbd></Button>
      {onFull && <Button type="button" variant="outline" size="sm" className="justify-start" onClick={onFull}><ArrowUpRight aria-hidden="true" />{t('bubble.full')}</Button>}
      <Input type="search" value={search} placeholder={t('chat.search')} aria-label={t('chat.search')} className="h-8 shrink-0" data-own-escape={search ? '' : undefined}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !search || event.nativeEvent.isComposing) return;
          event.preventDefault();
          setSearch('');
        }} />
      <ThreadList thread={thread} query={query} onNavigate={() => {}} onPick={onPick} />
    </nav>
  );
}

/** What an earlier chat is limited to, and what was chosen for it. Both are changed on the Chat page. Linked records can be left out here, too. */
export function ChatLimits({ detail, answers }: { detail?: ChatDetail; answers: Answers }) {
  const { t, collectionName, errorMessage } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const profile = useQuery(mindStatusQuery).data?.profileGoesAlong;
  const linked = useLinkedText(detail?.thread ?? { scope: { kind: 'all' } }, answers);
  const client = useQueryClient();
  const leaveOut = useMutation({ mutationFn: () => chooseLinked(client, detail!.thread.id, false), onError: (error) => toast.error(errorMessage(error)) });
  if (!detail) return null;
  const { thread: { scope }, studio } = detail;
  const names = scope.kind === 'collections' ? scope.ids.map((id) => {
    const found = collections?.find((item) => item.id === id);
    return found ? collectionName(found) : t('chat.removedCollection');
  }).join(', ') : '';
  const reads = scope.kind === 'records' ? t(profile ? 'ask.scopeSelectionProfile' : 'ask.scopeSelection', { n: scope.ids.length })
    : linked.whole(names);
  const chosen = studio.length > 0 ? t('studio.active', { n: studio.length }) : '';
  if (!reads && !chosen) return null;
  return (
    <div className="chat-limits">
      {reads && <p title={reads}><Layers aria-hidden="true" /><span>{reads}</span></p>}
      {detail.thread.linked && <Button type="button" size="sm" variant="outline" disabled={leaveOut.isPending} onClick={() => leaveOut.mutate()}>{t('ask.excludeLinked')}</Button>}
      {chosen && <p title={chosen}><SlidersHorizontal aria-hidden="true" /><span>{chosen}</span></p>}
    </div>
  );
}
