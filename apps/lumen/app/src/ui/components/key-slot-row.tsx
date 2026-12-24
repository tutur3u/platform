import { useQueryClient } from '@tanstack/react-query';
import { Ellipsis } from '@tuturuuu/icons/lucide';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { CopyLeft } from '../../shared/key-copies';
import { api } from '../api';
import { useI18n } from '../i18n';
import { removalNotice } from '../key-removal';
import { chooseKey, type KeySlotStatus, type ProviderKeys, refreshAfterKeyChange, slotPath, type ViewResult } from '../keys-api';
import { KeyEditDialog } from './key-edit-dialog';
import { KeyViewDialog } from './key-view-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './single-line-menu';

type Guide = Extract<ViewResult, { result: 'keychain' | 'terminal' }>;

/** One saved key: its name, whether it is in use, and what can be done with it. The key itself is never shown here. */
export function KeySlotRow({ provider, slot }: { provider: ProviderKeys; slot: KeySlotStatus }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState<'rename' | 'replace' | null>(null);
  const [removing, setRemoving] = useState(false);
  const [guide, setGuide] = useState<Guide | null>(null);
  const label = slot.label || t('keys.defaultLabel');
  const active = provider.active === slot.id && slot.set;

  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  };

  const use = () =>
    run(async () => {
      await chooseKey(client, provider.name, slot.id);
      toast.success(t('keys.selected', { label }));
    });

  const remove = () =>
    run(async () => {
      const result = await api<{ copy?: CopyLeft }>(slotPath(provider.name, slot.id), { method: 'DELETE' });
      const notice = removalNotice(result);
      if (notice) toast.warning(t(notice), { duration: 20_000 });
      else if (!result.copy) toast.success(t('keys.removed'));
      if (result.copy) toast[result.copy.state === 'removed' ? 'success' : 'warning'](t(`keys.copy.${result.copy.state}`, { project: result.copy.project }), { duration: 20_000 });
      await refreshAfterKeyChange(client);
    });

  const view = () =>
    run(async () => {
      const result = await api<ViewResult>(`${slotPath(provider.name, slot.id)}/view`, { method: 'POST', body: { language } });
      if (result.result === 'shown') toast.success(t('keys.viewShown'));
      else if (result.result === 'declined') toast.info(t('keys.viewDeclined'));
      else setGuide(result);
    });

  return (
    <div className="keys-slot" data-active={active || undefined}>
      <div className="keys-slot-name">
        <span className="truncate font-medium text-sm" title={label}>{label}</span>
        {slot.pending ? (
          <Badge variant="warning">{t('keys.removing')}</Badge>
        ) : !slot.set ? (
          <Badge variant="outline">{t('keys.notSet')}</Badge>
        ) : active ? (
          <Badge variant="success">{t('keys.active')}</Badge>
        ) : !provider.active ? (
          <Badge variant="outline">{t('keys.noneActive')}</Badge>
        ) : null}
      </div>
      <div className="keys-slot-actions">
        {!active && slot.set && !slot.pending && (
          <Button variant="outline" size="sm" onClick={() => void use()}>
            {t('keys.useThis')}
          </Button>
        )}
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('keys.actions', { label, provider: provider.label })}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
            if (editing || removing || guide) event.preventDefault();
          }}>
            <DropdownMenuItem disabled={!slot.set} onSelect={() => { setMenuOpen(false); void view(); }}>
              {t('keys.view')}
            </DropdownMenuItem>
            {slot.id !== 'default' && <DropdownMenuItem onSelect={() => { setMenuOpen(false); setEditing('rename'); }}>{t('keys.rename')}</DropdownMenuItem>}
            <DropdownMenuItem disabled={slot.pending} onSelect={() => { setMenuOpen(false); setEditing('replace'); }}>
              {t('keys.replace')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => { setMenuOpen(false); setRemoving(true); }}>
              {t('keys.remove')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <KeyEditDialog mode={editing} provider={provider.name} slot={slot} label={label} onClose={() => setEditing(null)} />
      <KeyViewDialog guide={guide} onClose={() => setGuide(null)} />
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('keys.removeTitle', { label })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('keys.removeBody', { provider: provider.label, label })}
              {active && ` ${t('keys.removeActiveBody', { provider: provider.label })}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>{t('keys.removeConfirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
