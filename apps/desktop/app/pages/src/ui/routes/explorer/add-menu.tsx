import { FileUp, FolderPlus, MessageSquarePlus, Plus } from '@tuturuuu/icons/lucide';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useRef } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../components/single-line-menu';
import { usePickSource } from '../../components/source-intake';
import { useI18n } from '../../i18n';
import { addWithChat } from '../../window-chat';

/** The ways to add something, from every part of Explorer. A chosen dataset goes along. */
export function AddMenu({ collection, onForm }: { collection?: string; onForm: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { pick, busy, typing } = usePickSource();
  const trigger = useRef<HTMLButtonElement>(null);
  /** What was chosen opens once the menu is gone and the keyboard is back at its button, where closing leads to again. */
  const next = useRef<() => void>(undefined);
  // Without a chooser on this computer, Sources takes the path of a folder instead.
  useEffect(() => { if (typing) void navigate({ to: '/explorer/sources' }); }, [typing, navigate]);
  const connect = () => pick('folder', (added) => void navigate(added.length === 1 ? { to: '/explorer/sources/$sourceId', params: { sourceId: added[0]! } } : { to: '/explorer/sources' }));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Filled or outlined, it has a border, so it is equally wide. */}
        <Button ref={trigger} size="sm" className={cn('h-9 sm:order-2', !collection && 'border border-transparent')} variant={collection ? 'outline' : 'default'}><Plus aria-hidden="true" />{t('data.add')}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
        const open = next.current;
        if (!open) return;
        next.current = undefined;
        event.preventDefault();
        trigger.current?.focus({ preventScroll: true });
        open();
      }}>
        <DropdownMenuItem onSelect={() => { next.current = () => addWithChat(collection); }}><MessageSquarePlus aria-hidden="true" />{t('adding.do')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => { next.current = onForm; }}><FileUp aria-hidden="true" />{t('adding.form')}</DropdownMenuItem>
        <DropdownMenuItem disabled={busy} onSelect={connect}><FolderPlus aria-hidden="true" />{t('auto.addFolder')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
