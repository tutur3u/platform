import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useHotkey } from '@tanstack/react-hotkeys';
import { useRouter } from '@tanstack/react-router';
import { MessageSquarePlus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { usePlace } from '../../app/place';
import { hasSide } from '../../app/side';
import { TitleActions } from '../../app/title-actions';
import { useI18n } from '../../i18n';
import { preloadMarkdown } from '../../components/markdown';
import { ChatActions } from './actions';
import { chatQuery } from './calls';
import { drafts } from './drafts';
import { LibraryNav, LibraryPart, partAt } from './library';
import { ModuleSession } from './module-panel';
import { watchModels } from './model-news';
import { chatAt, placeOfChat } from './place';
import { readFailedAgain } from './read-again';
import { ChatSide } from './side';
import { Talk } from './talk';
import type { Chosen } from './types';

export { ChatColumn } from './list';

/** One conversation. The list of all stands in the sidebar of the window, or in the column beside it. */
export function ChatPage() {
  const client = useQueryClient();
  useEffect(() => watchModels(client, document), [client]);
  useEffect(() => readFailedAgain(client), [client]);
  const person = useSyncExternalStore(
    drafts.subscribe,
    drafts.person,
    drafts.person
  );
  // Reset search, rename, pending questions and undo history together.
  return <AccountChat key={person} person={person} />;
}

function AccountChat({ person }: { person: number }) {
  const { t } = useI18n();
  const place = usePlace();
  const chat = chatAt(place);
  const part = partAt(place);
  const { history } = useRouter();
  const [picked, setPicked] = useState<{ chat?: string; model: Chosen }>();
  /** Goes up when a new chat is asked for, so the field gets the keyboard also when a new one is open already. */
  const [wakes, setWakes] = useState(0);
  const thread = useQuery({ ...chatQuery(chat ?? ''), enabled: Boolean(chat) })
    .data?.thread;
  useEffect(() => {
    void preloadMarkdown();
  }, []);
  const begin = () => {
    if (chat || part) history.push(placeOfChat());
    else setWakes((count) => count + 1);
  };
  useHotkey('Mod+N', begin, { ignoreInputs: false });
  const open = (next?: string) =>
    next ? history.push(placeOfChat(next)) : history.replace(placeOfChat());
  return (
    <ModuleSession>
      {(panel) => (
        <>
          {hasSide() && (
            <ChatSide
              panel={panel}
              part={part}
              open={chat}
              onNew={begin}
              clears={person}
            />
          )}
          {!hasSide() && !chat && <LibraryNav open={part} />}
          {part ? (
            <>
              <TitleActions>
                <Button variant="ghost" size="sm" onClick={begin}>
                  <MessageSquarePlus aria-hidden="true" />
                  {t('chat.app.new')}
                </Button>
              </TitleActions>
              <LibraryPart key={part} part={part} />
            </>
          ) : (
            <Talk
              key={chat ?? ''}
              wakes={wakes}
              chat={chat}
              picked={picked && picked.chat === chat ? picked.model : null}
              onPick={(model) => setPicked({ chat, model })}
              onOpen={(made) => {
                setPicked((now) =>
                  now && !now.chat ? { ...now, chat: made } : now
                );
                open(made);
              }}
              actions={
                thread && <ChatActions chat={thread} onGone={() => open()} />
              }
            />
          )}
        </>
      )}
    </ModuleSession>
  );
}
