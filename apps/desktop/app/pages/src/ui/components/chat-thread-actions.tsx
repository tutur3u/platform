import { Archive, ArchiveRestore, Download, Ellipsis, type LucideIcon, Pencil, Pin, PinOff, Trash2, WandSparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useQuery } from '@tanstack/react-query';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import type { ChatDetail, RunningAnswer } from '../../chat/types';
import { NO_MODEL } from '../../local-ai/catalog';
import { api } from '../api';
import { askForChat, CHAT_KEYS, type NamedChat, useArchiveChat, useAskedForChat, useDeleteChat, useNewTitle, useSaveChat } from '../chat-actions';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { settingsQuery } from '../settings-api';
import { useAnswering } from './conversation-session';
import { ExportPreview, type JsonExport } from './export-preview';
import { useChatRecordings } from './kept-recordings';
import { clock } from './voice-parts';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

interface ChatAction {
  id: 'rename' | 'title' | 'pin' | 'archive' | 'export' | 'delete';
  label: MessageKey;
  icon: LucideIcon;
  key?: string;
  destructive?: boolean;
  /** Not while an answer is being written. */
  off?: boolean;
  /** It takes the keyboard to a field of its own. */
  writes?: boolean;
  run: () => void;
}

/** Everything that can be done with a chat, in the order of its menus. */
function useChatActions(chat: NamedChat, { busy, empty, rename }: { busy: boolean; empty?: boolean; rename: () => void }): ChatAction[] {
  const save = useSaveChat();
  const settings = useQuery(settingsQuery).data?.values;
  // Nothing is read by a model while None is chosen for questions.
  const asks = settings !== undefined && settings['default.ask.provider'] !== NO_MODEL;
  return [
    { id: 'rename', label: 'chat.rename', icon: Pencil, key: CHAT_KEYS.rename, writes: true, run: rename },
    ...(asks ? [{ id: 'title', label: 'chat.newTitle', icon: WandSparkles, off: busy || empty, run: () => askForChat({ kind: 'title', chat }) } as const] : []),
    { id: 'pin', label: chat.pinned ? 'chat.unpin' : 'chat.pin', icon: chat.pinned ? PinOff : Pin, run: () => save.mutate({ chat, change: { pinned: !chat.pinned } }) },
    { id: 'archive', label: chat.archived ? 'chat.unarchive' : 'chat.archive', icon: chat.archived ? ArchiveRestore : Archive, off: busy || empty, run: () => askForChat({ kind: 'archive', chat }) },
    { id: 'export', label: 'records.exportJson', icon: Download, run: () => askForChat({ kind: 'export', chat }) },
    { id: 'delete', label: 'app.delete', icon: Trash2, destructive: true, off: busy, run: () => askForChat({ kind: 'delete', chat }) },
  ];
}

/** The menu of a chat, the same in the list and above the open chat. */
export function ChatMenu({ chat, busy, empty, onRename, open, onOpenChange, onClosed, name, ...button }: {
  chat: NamedChat; busy: boolean; onRename: () => void; open?: boolean; onOpenChange?: (open: boolean) => void;
  /** It is out of sight, and what was chosen comes next. */
  onClosed?: () => void;
  /** Nothing was said in it yet. */
  empty?: boolean;
  /** Which chat it belongs to, where there are several. */
  name?: string;
} & Pick<ComponentProps<typeof Button>, 'className'>) {
  const { t } = useI18n();
  const actions = useChatActions(chat, { busy, empty, rename: onRename });
  // An action runs once the menu has let go of the keyboard.
  const next = useRef<ChatAction>(undefined);
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon" variant="ghost" aria-label={name ? `${t('chat.actions')}: ${name}` : t('chat.actions')} title={t('chat.actions')} {...button}><Ellipsis aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" data-sidebar-floating="" onCloseAutoFocus={(event) => {
        const action = next.current;
        next.current = undefined;
        onClosed?.();
        if (action?.writes) event.preventDefault();
        action?.run();
      }}>
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} disabled={action.off} variant={action.destructive ? 'destructive' : undefined} aria-keyshortcuts={action.key}
            title={action.key ? `${t(action.label)} (${action.key})` : t(action.label)} onSelect={() => { next.current = action; }}>
            <action.icon aria-hidden="true" />{t(action.label)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What the menus of chats open. It stands once beside the page, so it stays when a list closes. */
export function ChatDialogs() {
  const { t, errorMessage } = useI18n();
  const asked = useAskedForChat();
  const remove = useDeleteChat();
  const nameAnew = useNewTitle();
  const archive = useArchiveChat();
  const [file, setFile] = useState<JsonExport>();
  const deleting = asked?.kind === 'delete' ? asked.chat : undefined;
  // The name stays in sight while the dialog closes.
  const named = useRef(deleting);
  if (deleting) named.current = deleting;
  // Lumen also writes answers that no window watches, and deleting the chat ends them.
  const here = useAnswering();
  const answers = useQuery({ queryKey: ['answers'], queryFn: () => api<RunningAnswer[]>('/api/answers'), enabled: Boolean(deleting), staleTime: 0 }).data;
  const [withSounds, setWithSounds] = useState(true);
  useEffect(() => { if (deleting) setWithSounds(true); }, [deleting]);
  const { sounds, looking, unread } = useChatRecordings(named.current?.id ?? '', Boolean(deleting));
  const writing = here.some(({ id }) => id === named.current?.id)
    || Boolean(answers?.some(({ chat, state }) => chat === named.current?.id && (state === 'waiting' || state === 'writing')));
  const latest = useRef({ errorMessage, nameAnew, archive });
  latest.current = { errorMessage, nameAnew, archive };
  useEffect(() => {
    if (!asked || asked.kind === 'delete') return;
    const { kind, chat } = asked;
    const { id } = chat;
    askForChat();
    if (kind === 'archive') return latest.current.archive(chat);
    if (kind === 'title') return void latest.current.nameAnew(chat);
    api<ChatDetail>(`/api/chat/${encodeURIComponent(id)}`).then(
      (detail) => setFile({ fileName: `lumen-chat-${id.slice(0, 8)}.json`, content: JSON.stringify(detail, null, 2) }),
      (error) => toast.error(latest.current.errorMessage(error)),
    );
  }, [asked]);
  return (
    <>
      <Dialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) askForChat(); }}>
        <DialogContent data-asks="">
          <DialogTitle>{t('chat.deleteTitle')}</DialogTitle>
          <DialogDescription>{t('chat.deleteBody')}</DialogDescription>
          <p className="line-clamp-2 font-medium text-sm wrap-anywhere">{named.current?.title || t('chat.untitled')}</p>
          {writing && <p className="text-sm" role="status">{t('chat.deleteWriting')}</p>}
          {sounds.length > 0 && (
            <div className="flex items-center gap-2">
              <Checkbox id="chat-sounds" checked={withSounds} onCheckedChange={(value) => setWithSounds(value === true)} />
              <Label htmlFor="chat-sounds">{t('kept.withChat', { n: sounds.length, time: clock(sounds.reduce((sum, { seconds }) => sum + seconds, 0)) })}</Label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => askForChat()}>{t('app.cancel')}</Button>
            <Button variant="destructive" disabled={looking} onClick={() => { if (deleting) remove.mutate({ ...deleting, sounds: unread || (withSounds && sounds.length > 0) }); askForChat(); }}>{t('app.delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </>
  );
}
