import {
  SIDE_LIMITS,
  type SideAction,
  type SideList,
} from '../../../../../src/shared/side/list';
import { plain } from '../../app/side';
import type { useI18n } from '../../i18n';
import type { Group } from './groups';
import { PART_NAMES, type Part } from './library';
import type { Panel } from './module-panel';
import type { Chat } from './types';

type T = ReturnType<typeof useI18n>['t'];

/**
 * Each always means the same, so the sidebar can't do the opposite of what a
 * menu said. A chat is deleted in its own menu, where the click counts.
 */
export type ChatAction = 'rename' | 'pin' | 'unpin' | 'archive' | 'restore';

const menuOf = ({ pinned, archived }: Pick<Chat, 'pinned' | 'archived'>) =>
  `${archived ? 'archived' : 'listed'}${pinned ? '-pinned' : ''}`;

function menusOf(t: T): Record<string, SideAction[]> {
  const action = (id: ChatAction, text: string): SideAction => ({ id, text });
  const menu = (pinned: boolean, archived: boolean) => [
    menuOf({ pinned, archived }),
    [
      action('rename', t('chat.app.rename')),
      pinned
        ? action('unpin', t('chat.app.unpin'))
        : action('pin', t('chat.app.pin')),
      archived
        ? action('restore', t('chat.app.unarchive'))
        : action('archive', t('chat.app.archive')),
    ],
  ];
  return Object.fromEntries([
    menu(false, false),
    menu(true, false),
    menu(false, true),
    menu(true, true),
  ]);
}

/** The list of chats as the shared sidebar takes it: words, marks and ids, nothing else. */
export function sideOf(
  groups: readonly Group[],
  {
    chats,
    library,
    open,
    answers,
    clears,
    isFolded,
    isLoading,
    fault,
    t,
  }: {
    chats: ReadonlyMap<string, Chat>;
    open?: string;
    library?: { part?: Part };
    /** The words these chats were found with. */
    answers: string;
    clears?: number;
    /** Whether the archive is folded. */
    isFolded: boolean;
    isLoading: boolean;
    /** Why the chats couldn't be read. */
    fault?: string;
    t: T;
  }
): SideList {
  const countOf = (n: number) =>
    n === 1 ? t('chat.app.countOne') : t('chat.app.count', { n });
  const links = library
    ? (['chat', ...PART_NAMES] as const).map((page) => {
        const text = t(`chat.app.part.${page}`);
        const icon = page === 'chat' ? ('conversation' as const) : page;
        return { id: 'library-' + page, text, icon };
      })
    : [];
  let left = SIDE_LIMITS.rows - links.length;
  let isCut = false;
  const shown = groups.map(({ id, text, rows }) => {
    const isAway = id === 'archived';
    // The sidebar takes no list that is too long. The oldest are left out, and a search still finds them.
    const some = isAway && isFolded ? [] : rows.slice(0, left);
    left -= some.length;
    if (!(isAway && isFolded) && some.length < rows.length) isCut = true;
    return {
      id,
      text,
      ...(isAway && {
        isFolded,
        end: {
          shown: String(rows.length),
          said: countOf(rows.length),
        },
      }),
      rows: some.map((row) => {
        const chat = chats.get(row.id);
        const text = plain(row.text) || t('chat.app.untitled');
        return {
          id: row.id,
          text,
          // Keep the chat reachable when the sidebar shows only icons.
          icon: 'conversation' as const,
          end: row.end,
          menu: chat && menuOf(chat),
        };
      }),
    };
  });
  const count = groups.reduce((sum, { rows }) => sum + rows.length, 0);
  const isSearch = Boolean(answers.trim());
  const nothing = t(isSearch ? 'chat.app.notFound' : 'chat.app.none');
  const notice = t('chat.app.shared');
  const extra = count && fault ? fault : isCut ? t('chat.app.cut') : '';
  return {
    app: 'chat',
    name: library ? 'Lumen' : t('chat.app.list'),
    create: { id: 'new', text: t('chat.app.new') },
    search: { label: t('chat.app.find'), answers, clears },
    isLoading,
    // The message is for a list without a row. With chats still there, the fault stands below them.
    message: count
      ? undefined
      : fault
        ? {
            text: fault,
            isFault: true,
            action: { id: 'read-again', text: t('chat.app.readAgain') },
          }
        : isLoading
          ? undefined
          : { text: nothing },
    groups: library ? [{ id: 'library', rows: links }, ...shown] : shown,
    hint: extra ? `${notice} ${extra}` : notice,
    // The open chat can be in the archive that is folded, or not among those that were found.
    selected:
      library && !open
        ? `library-${library.part ?? 'chat'}`
        : shown.some(({ rows }) => rows.some(({ id }) => id === open))
          ? open
          : undefined,
    // The sidebar itself reads out only a message that is a fault.
    heard:
      count && fault
        ? fault
        : isSearch && !isLoading && !fault
          ? count
            ? countOf(count)
            : nothing
          : undefined,
    menus: menusOf(t),
  };
}

/** Keep the same four navigation rows while a module is loading or unavailable. */
export function moduleList(
  chat: SideList,
  part: Part,
  panel?: Panel
): SideList {
  const current = panel?.part === part ? panel : undefined;
  return {
    app: chat.app,
    name: chat.name,
    groups: [
      { ...chat.groups[0]!, id: `nav-${part}` },
      ...(current?.groups ?? []),
    ],
    create: current?.create,
    menus: current?.menus,
    selected: current?.selected ?? `library-${part}`,
  };
}
