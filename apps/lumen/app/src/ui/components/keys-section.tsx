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
import { useI18n } from '../i18n';
import { pendingNotice } from '../key-removal';
import { keysQuery, savedKeyRows, refreshAfterKeyChange } from '../keys-api';
import { KeyAccessRow } from './key-access';
import { KeyAddDialog } from './key-add-dialog';
import { KeychainTrouble, keepKeysIn } from './keychain-trouble';
import { LostKey, OlderKey, ScopeRow, useLostKey, useSharedKey } from './ai-scope';
import { SettingsSection } from './settings-section';
import { KeySlotRow } from './key-slot-row';
import { settles } from '../lib/list-motion';
import '../keys.css';

/** Its key is for the web and never for a model. */
const WEB = 'firecrawl';

/** One provider's named keys, one of them in use. Where they are kept is said only when it is not the keychain. */
export function KeysSection({ provider, name, description, empty }: { provider: string; name: string; /** What the key is for, when it is not for a model, and what it means to have none. */ description?: string; empty?: string }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const status = useQuery(keysQuery);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const lost = useLostKey(provider);
  const shared = useSharedKey(provider);

  const changeStore = async (store: 'file' | 'keychain') => {
    setBusy(true);
    try {
      await keepKeysIn(store);
      toast.success(t('keys.savedToast'));
      await refreshAfterKeyChange(client);
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const notice = pendingNotice(status.data ?? null);
  const data = status.data;
  const current = data?.providers.find((item) => item.name === provider);
  const rows = savedKeyRows(data?.providers ?? []).filter((row) => row.provider.name === provider);

  return (
    <SettingsSection id="keys" title={t('models.keys')} description={description ?? t('models.cloudState', { name })}
      action={<Button size="sm" variant="outline" className="h-8" onClick={() => setAdding(true)} disabled={!data || data.slots === 'damaged' || lost}><Plus aria-hidden="true" />{t('keys.add')}</Button>}>
      <ScopeRow provider={provider} />
      <LostKey provider={provider} name={name} />
      <OlderKey provider={provider} />
      {data && adding && <KeyAddDialog open onOpenChange={setAdding} providers={data.providers.filter((item) => (item.name === WEB) === (provider === WEB))} initialProvider={provider} />}
      {status.error ? <p className="p-4 md:px-5 text-destructive text-sm" role="alert">{errorMessage(status.error)}</p> : null}
      {data?.slots === 'damaged' && (
        <p className="p-4 md:px-5 text-destructive text-sm" role="alert">
          {t('error.key_slots_damaged')}
        </p>
      )}
      {notice && (
        <p className="p-4 md:px-5 text-destructive text-sm" role="status">
          {t(notice)}
        </p>
      )}
      {data?.slots === 'ok' && (rows.length ? (
        <ul ref={settles} className="keys-slots" aria-label={t('keys.savedList')}>
          {rows.map(({ provider: owner, slot }) => (
            <li key={slot.id}>
              <KeySlotRow provider={owner} slot={slot} />
            </li>
          ))}
        </ul>
      ) : !status.error && !lost && (
        <p className="keys-empty" role="status">{empty ?? t('keys.empty')}</p>
      ))}
      {data && current && <KeyAccessRow provider={current} mac={data.mac === true} shared={shared} />}
      {data?.store === 'keychain' && !data.available && <div className="p-4 md:px-5"><KeychainTrouble busy={busy} onFile={() => void changeStore('file')} /></div>}
      {data?.store === 'file' && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-5">
          <p className="min-w-0 flex-1 basis-60 text-muted-foreground text-sm">{t('keys.inFile')}</p>
          {data.keychain === 'on' && <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(true)}>{t('keys.useKeychain')}</Button>}
        </div>
      )}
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
