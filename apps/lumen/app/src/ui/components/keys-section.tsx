import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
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
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { pendingNotice } from '../key-removal';
import { keysQuery, savedKeyRows, refreshAfterKeyChange } from '../keys-api';
import { KeyAddDialog } from './key-add-dialog';
import { KeySlotRow } from './key-slot-row';
import { SettingsSection } from './settings-section';
import '../keys.css';

/** Settings > Models > AI keys: any number of named keys per provider, one of them in use. */
export function KeysSection() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const status = useQuery(keysQuery);
  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);

  const changeStore = async (store: 'file' | 'keychain') => {
    try {
      await api('/api/key-store', { method: 'PUT', body: { store } });
      toast.success(t('keys.savedToast'));
      await refreshAfterKeyChange(client);
    } catch (failure) {
      toast.error(errorMessage(failure));
    }
  };

  const notice = pendingNotice(status.data ?? null);
  const data = status.data;
  const rows = savedKeyRows(data?.providers ?? []);

  return (
    <SettingsSection id="keys" title={t('keys.title')} action={
        <Button size="sm" onClick={() => setAdding(true)} disabled={!data || data.slots === 'damaged'}>
          <Plus aria-hidden="true" />
          {t('keys.add')}
        </Button>
    }>
      {status.error ? <p className="p-4 text-destructive text-sm" role="alert">{errorMessage(status.error)}</p> : null}
      {data?.slots === 'damaged' && (
        <p className="p-4 text-destructive text-sm" role="alert">
          {t('error.key_slots_damaged')}
        </p>
      )}
      {notice && (
        <p className="p-4 text-destructive text-sm" role="status">
          {t(notice)}
        </p>
      )}
      {data?.slots === 'ok' && (rows.length ? (
        <ul className="keys-slots" aria-label={t('keys.savedList')}>
          {rows.map(({ provider, slot }) => (
            <li key={provider.name + '/' + slot.id}>
              <KeySlotRow provider={provider} slot={slot} />
            </li>
          ))}
        </ul>
      ) : !status.error && (
        <p className="keys-empty" role="status">{t('keys.empty')}</p>
      ))}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <span className={data.available || data.store === 'file' ? 'text-muted-foreground text-sm' : 'text-destructive text-sm'}>
            {data.store === 'file' ? t('keys.inFile') : t(data.available ? 'keys.inKeychain' : 'keys.unavailable')}
          </span>
          {data.store === 'file' ? (
            <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              {t('keys.useKeychain')}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => void changeStore('file')}>
              {t('keys.useFile')}
            </Button>
          )}
        </div>
      )}
      {data && adding && <KeyAddDialog open onOpenChange={setAdding} providers={data.providers} />}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('keys.useKeychain')}</AlertDialogTitle>
            <AlertDialogDescription>{t('keys.useKeychainBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void changeStore('keychain')}>{t('keys.useKeychainConfirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
