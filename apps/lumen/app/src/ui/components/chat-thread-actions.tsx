import { Download, Ellipsis, Pencil, Pin, PinOff, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import type { ChatDetail, ChatThread } from '../../chat/types';
import { useI18n } from '../i18n';
import { ExportPreview, type JsonExport } from './export-preview';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

export function ChatThreadActions({ detail, locked, update, remove }: {
  detail: ChatDetail; locked: boolean; update: (data: Partial<ChatThread>) => void; remove: () => void;
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<'rename' | 'delete'>();
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<JsonExport>();
  const { thread } = detail;

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label={t('chat.actions')} title={t('chat.actions')} disabled={locked}><Ellipsis /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => { setMenuOpen(false); setTitle(thread.title); setDialog('rename'); }}><Pencil />{t('chat.rename')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { setMenuOpen(false); update({ pinned: !thread.pinned }); }}>
            {thread.pinned ? <PinOff /> : <Pin />}{t(thread.pinned ? 'chat.unpin' : 'chat.pin')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => { setMenuOpen(false); setFile({ fileName: `lumen-chat-${thread.id.slice(0, 8)}.json`, content: JSON.stringify(detail, null, 2) }); }}>
            <Download />{t('records.exportJson')}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => { setMenuOpen(false); setDialog('delete'); }}><Trash2 />{t('app.delete')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && setDialog(undefined)}>
        <DialogContent>
          <DialogTitle>{t(dialog === 'rename' ? 'chat.rename' : 'chat.deleteTitle')}</DialogTitle>
          <DialogDescription>{t(dialog === 'rename' ? 'chat.renameHint' : 'chat.deleteBody')}</DialogDescription>
          {dialog === 'rename' && (
            <form id="chat-rename" noValidate onSubmit={(event) => {
              event.preventDefault();
              update({ title: title.trim() });
              setDialog(undefined);
            }}>
              <Input value={title} placeholder={t('hint.chat')} onChange={(event) => setTitle(event.target.value)} maxLength={120} aria-label={t('chat.name')} />
            </form>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(undefined)}>{t('app.cancel')}</Button>
            {dialog === 'rename'
              ? <Button type="submit" form="chat-rename">{t('app.save')}</Button>
              : <Button variant="destructive" onClick={() => { setDialog(undefined); remove(); }}>{t('app.delete')}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ExportPreview file={file} close={() => setFile(undefined)} />
    </>
  );
}
