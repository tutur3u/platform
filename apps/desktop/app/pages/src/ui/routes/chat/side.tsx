import { useQuery } from '@tanstack/react-query';
import { useHotkey } from '@tanstack/react-hotkeys';
import { useRouter } from '@tanstack/react-router';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SideEvent } from '../../../../../src/shared/side/list';
import { focusSide, useSide } from '../../app/side';
import { useI18n } from '../../i18n';
import { onClear } from '../../this-mac';
import { NameDialog, useChatWork } from './actions';
import { chatsQuery, runningQuery } from './calls';
import { groupsOf } from './groups';
import { type Part, PART_NAMES } from './library';
import type { Panel } from './module-panel';
import { placeOfChat } from './place';
import { type ChatAction, moduleList, sideOf } from './side-list';
import type { Chat } from './types';
import { useDay } from './use-day';
import { useWhy } from './why';

/** The most letters the main process takes in a search. */
const MOST = 120;

/** The chats in the sidebar of the window. It draws nothing here but the field for a new name. */
export function ChatSide({
  open,
  part,
  panel,
  onNew,
  clears,
}: {
  open?: string;
  part?: Part;
  panel?: Panel;
  onNew: () => void;
  clears: number;
}) {
  const { t, language } = useI18n();
  const why = useWhy();
  const { history } = useRouter();
  const { change } = useChatWork();
  const [typed, setTyped] = useState('');
  const [naming, setNaming] = useState<Chat>();
  /** What the person did with the archive. Before that it is open only if the open chat is in it. */
  const [folded, setFolded] = useState<boolean>();
  const chats = useQuery({
    ...chatsQuery(typed.trim().slice(0, MOST).trim()),
    placeholderData: (before) => before,
  });
  const running = useQuery({ ...runningQuery, enabled: chats.isSuccess });
  const answered = useRef('');
  if (!chats.isPlaceholderData) answered.current = typed;
  const answers = answered.current;
  const day = useDay();
  const fault =
    chats.error && t('chat.app.loadFailed', { why: why(chats.error) });
  const byId = useMemo(
    () => new Map(chats.data?.map((chat) => [chat.id, chat])),
    [chats.data]
  );
  const isFolded = folded ?? !(open && byId.get(open)?.archived);
  const list = useMemo(
    () =>
      sideOf(
        groupsOf(chats.data ?? [], {
          states: new Map(
            running.data?.map(({ chat, state }) => [chat, state])
          ),
          open,
          now: day,
          isSearch: Boolean(answers.trim()),
          t,
          language,
        }),
        {
          chats: byId,
          library: { part },
          open,
          answers,
          clears,
          isFolded,
          isLoading: chats.isPending,
          fault: fault || undefined,
          t,
        }
      ),
    [
      chats.data,
      chats.isPending,
      running.data,
      byId,
      part,
      open,
      day,
      answers,
      clears,
      isFolded,
      fault,
      t,
      language,
    ]
  );
  const act = (chat: Chat, action: ChatAction) => {
    if (action === 'rename') setNaming(chat);
    else if (action === 'pin' || action === 'unpin')
      change(chat.id, { pinned: action === 'pin' });
    else change(chat.id, { archived: action === 'archive' });
  };
  const lastChat = useRef<string | undefined>(undefined);
  useLayoutEffect(
    () =>
      onClear(() => {
        lastChat.current = undefined;
        setTyped('');
        setNaming(undefined);
        setFolded(undefined);
      }),
    []
  );
  const shown = useMemo(
    () => (part ? moduleList(list, part, panel) : list),
    [list, part, panel]
  );
  useSide(shown, (event: SideEvent) => {
    if (event.is === 'open') {
      if (event.id === 'library-chat') {
        if (part && lastChat.current && byId.has(lastChat.current))
          history.push(placeOfChat(lastChat.current));
        else if (part) onNew();
        return;
      }
      const page = PART_NAMES.find((name) => event.id === 'library-' + name);
      if (page) {
        if (!part) lastChat.current = open;
        if (page !== part) history.push('/chat/' + page);
      } else if (part) {
        if (panel?.part === part) panel.open(event.id);
      } else if (byId.has(event.id)) history.push(placeOfChat(event.id));
    } else if (part) {
      if (panel?.part !== part) return;
      if (event.is === 'do' && event.action === 'add-record') panel.add?.();
      if (event.is === 'menu' && event.action === 'remove-view')
        panel.remove?.(event.id);
    } else if (event.is === 'search') setTyped(event.text);
    else if (event.is === 'fold') setFolded(event.isFolded);
    else if (event.is === 'do') {
      if (event.action === 'new') onNew();
      else void chats.refetch();
    } else {
      const chat = byId.get(event.id);
      if (chat) act(chat, event.action as ChatAction);
    }
  });
  useHotkey('Mod+F', () => focusSide('search'), {
    ignoreInputs: false,
    enabled: !part,
  });
  return (
    naming && (
      <NameDialog
        key={naming.id}
        chat={naming}
        onClose={() => setNaming(undefined)}
        onFocusBack={() => focusSide('selected')}
      />
    )
  );
}
