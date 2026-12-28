import { useQueryClient } from '@tanstack/react-query';
import { Ellipsis } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import { onSave } from '../../this-mac';
import { chatKeys, deleteChat, label } from './calls';
import { IconButton } from './copy-button';
import { drafts } from './drafts';
import type { Chat } from './types';
import { useWhy } from './why';

/** Pin, archive, delete and name, for any chat. The app itself asks before it deletes, so this page doesn't ask too. */
export function useChatWork() {
  const why = useWhy();
  const client = useQueryClient();
  const run = async (work: () => Promise<unknown>, after?: () => void) => {
    try {
      await work();
      after?.();
    } catch (error) {
      // "No" in the app's question is an answer, not a failure.
      if (!(error instanceof ApiError && error.code === 'cancelled'))
        toast.error(why(error));
    } finally {
      void client.invalidateQueries({ queryKey: chatKeys.all });
    }
  };
  return {
    change: (
      chat: string,
      to: Parameters<typeof label>[1],
      after?: () => void
    ) => void run(() => label(chat, to), after),
    remove: (chat: string, onGone: () => void) =>
      void run(
        () => deleteChat(chat),
        () => {
          drafts.forget(chat);
          onGone();
        }
      ),
  };
}

/** The field for a new name. It is there for as long as somebody names the chat. */
export function NameDialog({
  chat,
  onClose,
  onFocusBack,
}: {
  chat: Pick<Chat, 'id' | 'title'>;
  onClose: () => void;
  /** Where the keyboard goes afterwards. */
  onFocusBack: () => void;
}) {
  const { t } = useI18n();
  const { change } = useChatWork();
  const [title, setTitle] = useState(chat.title);
  const person = useRef(drafts.person()).current;
  const named = title.trim();
  // The page can close while a new name stands in its field. An empty name, and the one it has, are nothing to keep.
  const keep = useRef(async () => true);
  keep.current = async () => {
    if (person !== drafts.person() || !named || named === chat.title)
      return true;
    try {
      await label(chat.id, { title: named });
      onClose();
      return true;
    } catch {
      return false;
    }
  };
  useEffect(() => onSave(() => keep.current()), []);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onFocusBack();
        }}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (person === drafts.person() && named)
              change(chat.id, { title: named }, onClose);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('chat.app.rename')}</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            maxLength={120}
            aria-label={t('chat.app.name')}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('chat.app.cancel')}
            </Button>
            <Button type="submit" disabled={!named}>
              {t('chat.app.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The menu of one chat. */
export function ChatActions({
  chat,
  onGone,
  className = '',
}: {
  chat: Chat;
  onGone: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const { change, remove } = useChatWork();
  const [isNaming, setNaming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const renames = useRef(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            ref={button}
            name={t('chat.app.actions')}
            className={className}
          >
            <Ellipsis aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        {/* The field for the name comes once the menu has let go of the keyboard. */}
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={() => {
            if (renames.current) setNaming(true);
            renames.current = false;
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              renames.current = true;
            }}
          >
            {t('chat.app.rename')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => change(chat.id, { pinned: !chat.pinned })}
          >
            {t(chat.pinned ? 'chat.app.unpin' : 'chat.app.pin')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => change(chat.id, { archived: !chat.archived })}
          >
            {t(chat.archived ? 'chat.app.unarchive' : 'chat.app.archive')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => remove(chat.id, onGone)}
          >
            {t('chat.app.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isNaming && (
        <NameDialog
          chat={chat}
          onClose={() => setNaming(false)}
          onFocusBack={() => button.current?.focus()}
        />
      )}
    </>
  );
}
